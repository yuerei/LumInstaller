package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// steamPatchURL is the release asset containing the Steam patch payload.
var steamPatchURL = "https://github.com/yuerei/LumInstaller/releases/download/v0.1.0/SteamPatch.zip"

// steamPatchSHA256 is the pinned lowercase SHA-256 hex digest of SteamPatch.zip.
var steamPatchSHA256 = "0e5ef3cdfb24b8ba421992f3ced71fe822b6942d9535bd2352e71e6edb4a5b04"

// checkSteamRunning reports whether steam.exe is currently running (swappable in tests).
var checkSteamRunning = isSteamRunningWithErr

// defaultSteamPath is the usual 64-bit Windows install location for Steam.
const defaultSteamPath = `C:\Program Files (x86)\Steam`

// cacheCleanerExe is the executable shipped inside SteamPatch.zip that we run
// once and then delete.
const cacheCleanerExe = "DeleteSteamAppCache.exe"

// DetectSteamPath returns Steam's install directory. It prefers the registry
// value, then the standard Program Files location, and finally returns the
// default path even if it does not exist so the UI always has a value to show.
func (a *App) DetectSteamPath() string {
	if p := steamPathFromRegistry(); p != "" {
		if info, err := os.Stat(p); err == nil && info.IsDir() {
			return p
		}
	}
	if info, err := os.Stat(defaultSteamPath); err == nil && info.IsDir() {
		return defaultSteamPath
	}
	// Return the default even if missing so the UI can show a sensible value.
	return defaultSteamPath
}

// parseSteamPathRegOutput parses `reg query` output for SteamPath.
// Returns "" if missing or empty (never ".").
func parseSteamPathRegOutput(out string) string {
	// Output line looks like: "    SteamPath    REG_SZ    C:/Program Files (x86)/Steam"
	for _, line := range strings.Split(out, "\n") {
		if strings.Contains(line, "SteamPath") {
			if i := strings.Index(line, "REG_SZ"); i >= 0 {
				val := strings.TrimSpace(line[i+len("REG_SZ"):])
				if val == "" {
					return ""
				}
				// Steam stores forward slashes; normalize to the OS separator.
				return filepath.Clean(filepath.FromSlash(val))
			}
		}
	}
	return ""
}

// steamPathFromRegistry reads HKCU\Software\Valve\Steam\SteamPath via `reg query`.
// Returns an empty string if unavailable (keeps this file free of extra deps).
func steamPathFromRegistry() string {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out, err := hiddenCommand(ctx, "reg", "query", `HKCU\Software\Valve\Steam`, "/v", "SteamPath").Output()
	if err != nil {
		return ""
	}
	return parseSteamPathRegOutput(string(out))
}

func isSteamRunningWithErr() (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out, err := hiddenCommand(ctx, "tasklist", "/FI", "IMAGENAME eq steam.exe", "/NH").Output()
	if err != nil {
		return false, fmt.Errorf("checking whether Steam is running: %w", err)
	}
	return strings.Contains(strings.ToLower(string(out)), "steam.exe"), nil
}

// IsSteamRunning reports whether a steam.exe process is currently running.
func (a *App) IsSteamRunning() bool {
	running, err := checkSteamRunning()
	if err != nil {
		return false
	}
	return running
}

// CloseSteam terminates steam.exe (and its child processes). It is a no-op if
// Steam is not running. Steam itself is designed to be killed safely.
func (a *App) CloseSteam() error {
	if !a.IsSteamRunning() {
		return nil
	}
	ctx, cancel := context.WithTimeout(a.reqCtx(), 10*time.Second)
	defer cancel()
	// /T kills child processes too; /F forces termination.
	if err := hiddenCommand(ctx, "taskkill", "/IM", "steam.exe", "/T", "/F").Run(); err != nil {
		return fmt.Errorf("could not close Steam: %w", err)
	}
	// Poll up to 5s until Steam actually exits and releases file handles.
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if !a.IsSteamRunning() {
			return nil
		}
		time.Sleep(200 * time.Millisecond)
	}
	return fmt.Errorf("Steam did not exit in time — please close it manually")
}

// buildRelaunchAsAdminCmd constructs the PowerShell UAC relaunch command,
// passing exePath via LUM_EXE environment variable so no path characters
// (including ASCII or Unicode curly quotes) are ever interpolated into the
// PowerShell command string.
func buildRelaunchAsAdminCmd(ctx context.Context, exePath string) *exec.Cmd {
	cmd := hiddenCommand(ctx, "powershell", "-NoProfile", "-Command",
		"Start-Process -FilePath $env:LUM_EXE -Verb RunAs")
	cmd.Env = append(os.Environ(), "LUM_EXE="+exePath)
	return cmd
}

// RelaunchAsAdmin restarts the application with a UAC elevation prompt, then
// signals the current (non-elevated) instance to quit. Returns an error if the
// user declines the prompt or the relaunch fails (the current instance keeps
// running in that case).
func (a *App) RelaunchAsAdmin() error {
	exePath, err := os.Executable()
	if err != nil {
		return fmt.Errorf("cannot locate executable: %w", err)
	}

	ctx, cancel := context.WithTimeout(a.reqCtx(), 30*time.Second)
	defer cancel()
	cmd := buildRelaunchAsAdminCmd(ctx, exePath)
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("elevation was cancelled or failed")
	}

	// Elevated instance launched — quit this one so there aren't two windows.
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
	return nil
}

// ApplySteamPatch downloads SteamPatch.zip, verifies its pinned SHA-256,
// extracts it into steamPath, runs the bundled cache cleaner, then deletes the
// cleaner. steamPath may be empty, in which case the detected/default path is
// used.
//
// It refuses to run while Steam is open. It writes only if the target folder is
// writable; if a write would require administrator rights it returns a
// NEEDS_ADMIN error so the UI can offer to relaunch elevated.
func (a *App) ApplySteamPatch(steamPath string) error {
	if !a.steamPatching.CompareAndSwap(false, true) {
		return fmt.Errorf("Steam patch is already in progress")
	}
	defer a.steamPatching.Store(false)

	steamPath = strings.TrimSpace(steamPath)
	if steamPath == "" {
		steamPath = a.DetectSteamPath()
	}

	if info, err := os.Stat(steamPath); err != nil || !info.IsDir() {
		return fmt.Errorf("Steam folder not found at %q — set the correct path first", steamPath)
	}

	running, err := checkSteamRunning()
	if err != nil {
		return fmt.Errorf("cannot verify whether Steam is running: %w", err)
	}
	if running {
		return fmt.Errorf("Steam is still running — please close Steam completely and try again")
	}

	// Only elevation-gate if we actually can't write to the Steam folder. Many
	// installs live outside Program Files and need no admin rights at all, so we
	// probe first and prompt for UAC only when the probe fails with permission.
	if err := canWriteDir(steamPath); err != nil {
		if errors.Is(err, os.ErrPermission) {
			return fmt.Errorf("NEEDS_ADMIN: administrator rights are required to patch %q", steamPath)
		}
		return fmt.Errorf("cannot write to Steam folder: %w", err)
	}

	a.emitSteam(false, "Downloading patch…")

	// Download the patch zip into a unique OS temp file (no catalog events).
	tmpFile, err := os.CreateTemp("", "LumInstaller-SteamPatch-*.zip")
	if err != nil {
		return fmt.Errorf("creating temp patch file: %w", err)
	}
	tmpZip := tmpFile.Name()
	_ = tmpFile.Close()
	defer os.Remove(tmpZip)

	if _, _, err := downloadFile(a.reqCtx(), 15*time.Minute, steamPatchURL, tmpZip, nil); err != nil {
		return fmt.Errorf("downloading patch: %w", err)
	}

	a.emitSteam(false, "Verifying patch…")
	gotHash, err := fileSha256(tmpZip)
	if err != nil {
		return fmt.Errorf("hashing patch: %w", err)
	}
	if !strings.EqualFold(gotHash, steamPatchSHA256) {
		return fmt.Errorf("Steam patch checksum mismatch — patch rejected")
	}

	a.emitSteam(false, "Extracting into Steam folder…")
	if err := extractZipFile(tmpZip, steamPath, extractOptions{}); err != nil {
		if errors.Is(err, os.ErrPermission) {
			return fmt.Errorf("NEEDS_ADMIN: administrator rights are required to patch %q", steamPath)
		}
		return fmt.Errorf("extracting patch: %w", err)
	}

	cleaner := filepath.Join(steamPath, cacheCleanerExe)
	if _, err := os.Stat(cleaner); err != nil {
		return fmt.Errorf("%s was not found after extraction", cacheCleanerExe)
	}
	defer func() {
		var rmErr error
		for i := 0; i < 5; i++ {
			rmErr = os.Remove(cleaner)
			if rmErr == nil || errors.Is(rmErr, os.ErrNotExist) {
				return
			}
			time.Sleep(200 * time.Millisecond)
		}
		if a.ctx != nil {
			runtime.LogWarningf(a.ctx, "could not delete %s: %v", cacheCleanerExe, rmErr)
		}
	}()

	a.emitSteam(false, "Running "+cacheCleanerExe+"…")
	runCtx, cancel := context.WithTimeout(a.reqCtx(), 2*time.Minute)
	defer cancel()
	cmd := hiddenCommand(runCtx, cleaner)
	cmd.Dir = steamPath
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("running %s: %w", cacheCleanerExe, err)
	}

	a.emitSteam(false, "Cleaning up…")
	// Give the OS a moment to release the handle before deleting (defer also retries).
	time.Sleep(300 * time.Millisecond)
	_ = os.Remove(cleaner)

	a.emitSteam(true, "Steam patch applied")
	return nil
}

// canWriteDir probes whether the current process can create files in dir by
// writing and removing a temporary file. Returns the underlying error (so
// callers can check errors.Is(err, os.ErrPermission)) or nil if writable.
func canWriteDir(dir string) error {
	f, err := os.CreateTemp(dir, ".luminstaller-write-probe-*")
	if err != nil {
		return err
	}
	name := f.Name()
	f.Close()
	return os.Remove(name)
}

// SteamPatchProgress is emitted on "steam:progress" during the patch flow.
type SteamPatchProgress struct {
	Done    bool   `json:"done"`
	Message string `json:"message"`
}

func (a *App) emitSteam(done bool, msg string) {
	if a.ctx == nil {
		return
	}
	runtime.EventsEmit(a.ctx, "steam:progress", SteamPatchProgress{
		Done:    done,
		Message: msg,
	})
}
