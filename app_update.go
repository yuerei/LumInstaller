package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// currentGOOS can be overridden in tests to exercise platform checks cleanly.
var currentGOOS = goruntime.GOOS

// allowedUpdateHosts restricts self-update downloads and checksums to GitHub
// release hosts. Tests may temporarily add a loopback test server host.
var allowedUpdateHosts = map[string]bool{
	"github.com":                           true,
	"objects.githubusercontent.com":        true,
	"release-assets.githubusercontent.com": true,
}

// runSwapAndRelaunch is the platform swap+relaunch hook (swappable in tests).
var runSwapAndRelaunch = swapAndRelaunch

// AppUpdateProgress is emitted on "appupdate:progress" during a self-update.
type AppUpdateProgress struct {
	Percent float64 `json:"percent"`
	Done    bool    `json:"done"`
	Message string  `json:"message"`
}

func (a *App) emitAppUpdate(percent float64, done bool, msg string) {
	if a.ctx == nil {
		return
	}
	runtime.EventsEmit(a.ctx, "appupdate:progress", AppUpdateProgress{
		Percent: percent,
		Done:    done,
		Message: msg,
	})
}

const allowedGitHubReleasePrefix = "/yuerei/luminstaller/releases/download/"

func validateParsedUpdateURL(u *url.URL) error {
	host := strings.ToLower(u.Hostname())
	if !allowedUpdateHosts[host] {
		return fmt.Errorf("refusing untrusted update host (%s)", host)
	}
	if host == "github.com" {
		cleaned := strings.ToLower(path.Clean(u.Path))
		if !strings.HasPrefix(cleaned, allowedGitHubReleasePrefix) {
			return fmt.Errorf("refusing untrusted GitHub release path (%s)", u.Path)
		}
	}
	return nil
}

func validateUpdateURL(raw string) error {
	if err := requireHTTPS(raw); err != nil {
		return err
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid URL: %w", err)
	}
	return validateParsedUpdateURL(u)
}

// buildSwapScript returns the PowerShell updater script executed on Windows.
// Paths and PID are passed via LUM_OLD_EXE, LUM_NEW_EXE, and LUM_PID
// environment variables so special characters, Unicode, %, &, and quotes
// cannot break or inject into the script.
func buildSwapScript() string {
	return `$ErrorActionPreference = 'Stop'
$pidInt = 0
if ([int]::TryParse($env:LUM_PID, [ref]$pidInt) -and $pidInt -gt 0) {
    Wait-Process -Id $pidInt -Timeout 15 -ErrorAction SilentlyContinue
}
$copied = $false
for ($i = 0; $i -lt 15; $i++) {
    try {
        Copy-Item -LiteralPath $env:LUM_NEW_EXE -Destination $env:LUM_OLD_EXE -Force
        $copied = $true
        break
    } catch {
        Start-Sleep -Milliseconds 500
    }
}
if ($copied) {
    Remove-Item -LiteralPath $env:LUM_NEW_EXE -Force -ErrorAction SilentlyContinue
}
try {
    Start-Process -FilePath $env:LUM_OLD_EXE
} catch {
}
Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
`
}

// ApplyAppUpdate downloads the new app exe from exeURL, verifies it against the
// SHA-256 published at sha256URL, then swaps it in for the running executable
// and relaunches. Because a running .exe can't overwrite itself on Windows, a
// small helper script performs the replace after this process exits.
//
// Both URLs must be HTTPS on an allowed GitHub release host, and sha256URL is
// mandatory. On any verification failure the download is discarded and the
// running app is left untouched.
func (a *App) ApplyAppUpdate(exeURL, sha256URL string) error {
	if !a.appUpdating.CompareAndSwap(false, true) {
		return fmt.Errorf("an update is already in progress")
	}
	defer a.appUpdating.Store(false)

	if currentGOOS != "windows" {
		return fmt.Errorf("self-update is only supported on Windows")
	}

	if strings.TrimSpace(sha256URL) == "" {
		return fmt.Errorf("checksum URL is required — update rejected")
	}
	if err := validateUpdateURL(exeURL); err != nil {
		return err
	}
	if err := validateUpdateURL(sha256URL); err != nil {
		return err
	}

	self, err := os.Executable()
	if err != nil {
		return fmt.Errorf("cannot locate current executable: %w", err)
	}
	if resolved, err := filepath.EvalSymlinks(self); err == nil {
		self = resolved
	}
	if err := canWriteDir(filepath.Dir(self)); err != nil {
		return fmt.Errorf("cannot write to install folder %q: %w", filepath.Dir(self), err)
	}

	tmpExe, err := os.CreateTemp("", "LumInstaller-update-*.exe")
	if err != nil {
		return fmt.Errorf("creating temp update file: %w", err)
	}
	newExe := tmpExe.Name()
	_ = tmpExe.Close()
	keepNewExe := false
	defer func() {
		if !keepNewExe {
			_ = os.Remove(newExe)
		}
	}()

	// Download the new exe into our unique temp file.
	a.emitAppUpdate(0, false, "Downloading update…")
	updateClient := newHTTPSClientWithCheck(15*time.Minute, validateParsedUpdateURL)
	_, _, err = downloadFileWithClient(a.reqCtx(), updateClient, exeURL, newExe, "", func(downloaded, total int64) {
		if total > 0 {
			a.emitAppUpdate(float64(downloaded)/float64(total)*100, false, "Downloading update…")
		}
	})
	if err != nil {
		return fmt.Errorf("downloading update: %w", err)
	}

	// Verify integrity before we ever execute the downloaded file.
	a.emitAppUpdate(100, false, "Verifying…")
	want, err := fetchExpectedSha(a.reqCtx(), sha256URL)
	if err != nil {
		return fmt.Errorf("fetching checksum: %w", err)
	}
	got, err := fileSha256(newExe)
	if err != nil {
		return fmt.Errorf("hashing update: %w", err)
	}
	if !strings.EqualFold(got, want) {
		return fmt.Errorf("checksum mismatch — update rejected")
	}

	// Hand off to the platform-specific swap+relaunch helper, then quit so the
	// helper can replace the (now-unused) executable.
	a.emitAppUpdate(100, true, "Restarting…")
	if err := runSwapAndRelaunch(self, newExe); err != nil {
		return fmt.Errorf("applying update: %w", err)
	}
	keepNewExe = true
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
	return nil
}

// fetchExpectedSha downloads a sha256sum-format file and returns the hex digest.
func fetchExpectedSha(ctx context.Context, sha256URL string) (string, error) {
	if err := requireHTTPS(sha256URL); err != nil {
		return "", err
	}
	if ctx == nil {
		ctx = context.Background()
	}
	client := newHTTPSClientWithCheck(30*time.Second, validateParsedUpdateURL)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sha256URL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "LumInstaller")

	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("server returned %s", resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if err != nil {
		return "", err
	}
	// Format is "<hex>  <filename>"; take the first whitespace-delimited field.
	fields := strings.Fields(string(data))
	if len(fields) == 0 {
		return "", fmt.Errorf("empty checksum file")
	}
	digest := fields[0]
	if len(digest) != 64 {
		return "", fmt.Errorf("invalid checksum length")
	}
	if _, err := hex.DecodeString(digest); err != nil {
		return "", fmt.Errorf("invalid checksum hex: %w", err)
	}
	return digest, nil
}

func fileSha256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
