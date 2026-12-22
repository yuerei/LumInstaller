package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App struct
type App struct {
	ctx               context.Context
	appUpdating       atomic.Bool
	steamPatching     atomic.Bool
	downloadMu        sync.Mutex
	downloadCancels   map[string]context.CancelFunc
	downloadCancelSeq map[string]uint64
	nextDownloadSeq   uint64
}

// NewApp creates a new App application struct
func NewApp() *App {
	return &App{
		downloadCancels:   make(map[string]context.CancelFunc),
		downloadCancelSeq: make(map[string]uint64),
	}
}

// startup is called when the app starts. The context is saved
// so we can call the runtime methods (events, dialogs).
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

// reqCtx returns a non-nil context for outbound HTTP requests and commands.
func (a *App) reqCtx() context.Context {
	if a != nil && a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

// httpTransport overrides the Transport used by newHTTPSClient in tests
// (e.g. to trust httptest.NewTLSServer's self-signed certificate).
var httpTransport http.RoundTripper

// newHTTPSClientWithCheck returns an HTTP client that enforces HTTPS across
// all redirects, caps redirect chains at 10 hops, and optionally runs check on
// each redirect target URL.
func newHTTPSClientWithCheck(timeout time.Duration, check func(*url.URL) error) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: httpTransport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return fmt.Errorf("stopped after 10 redirects")
			}
			if req.URL.Scheme != "https" {
				return fmt.Errorf("refusing redirect to non-HTTPS URL (%s)", req.URL.Scheme)
			}
			if check != nil {
				return check(req.URL)
			}
			return nil
		},
	}
}

// newHTTPSClient returns an HTTP client that enforces HTTPS across all
// redirects and caps redirect chains at 10 hops.
func newHTTPSClient(timeout time.Duration) *http.Client {
	return newHTTPSClientWithCheck(timeout, nil)
}

func requireHTTPS(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid URL: %w", err)
	}
	if u.Scheme != "https" {
		return fmt.Errorf("refusing non-HTTPS URL (%s)", u.Scheme)
	}
	if u.Host == "" {
		return fmt.Errorf("invalid URL: missing host")
	}
	return nil
}

// writeFileAtomic writes data to a unique temp file in filepath.Dir(destPath),
// closes it, and atomically renames it into place.
func writeFileAtomic(destPath string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(destPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".luminstaller-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	ok := false
	defer func() {
		if !ok {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmp.Write(data); err != nil {
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		return err
	}
	ok = true
	return nil
}

// downloadFile streams rawURL (HTTPS only) to a unique temp file in
// filepath.Dir(destPath), checks Close, and atomically renames it to destPath.
// On any failure the temp file is deleted and any existing destPath is left
// untouched. If onProgress is non-nil it is throttled to ~100ms.
func downloadFile(ctx context.Context, timeout time.Duration, rawURL, destPath string, onProgress func(downloaded, total int64)) (int64, int64, error) {
	return downloadFileWithClient(ctx, newHTTPSClient(timeout), rawURL, destPath, "", onProgress)
}

func downloadFileWithClient(ctx context.Context, client *http.Client, rawURL, destPath, expectedSha256 string, onProgress func(downloaded, total int64)) (int64, int64, error) {
	if err := requireHTTPS(rawURL); err != nil {
		return 0, 0, err
	}
	expectedSha256 = strings.TrimSpace(expectedSha256)
	if expectedSha256 != "" {
		if len(expectedSha256) != 64 {
			return 0, 0, fmt.Errorf("invalid expected checksum length")
		}
		if _, err := hex.DecodeString(expectedSha256); err != nil {
			return 0, 0, fmt.Errorf("invalid expected checksum hex: %w", err)
		}
	}
	if ctx == nil {
		ctx = context.Background()
	}

	dir := filepath.Dir(destPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return 0, 0, fmt.Errorf("cannot create destination folder: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid request: %w", err)
	}
	req.Header.Set("User-Agent", "LumInstaller")

	resp, err := client.Do(req)
	if err != nil {
		return 0, 0, fmt.Errorf("request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return 0, 0, fmt.Errorf("server returned %s", resp.Status)
	}

	tmpFile, err := os.CreateTemp(dir, ".luminstaller-dl-*.tmp")
	if err != nil {
		return 0, 0, fmt.Errorf("cannot create file: %w", err)
	}
	tmpPath := tmpFile.Name()
	ok := false
	defer func() {
		if !ok {
			_ = tmpFile.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	total := resp.ContentLength
	var downloaded int64
	buf := make([]byte, 64*1024)
	lastEmit := time.Now()
	var hasher hash.Hash
	if expectedSha256 != "" {
		hasher = sha256.New()
	}

	for {
		if err := ctx.Err(); err != nil {
			return 0, total, err
		}
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			chunk := buf[:n]
			if _, writeErr := tmpFile.Write(chunk); writeErr != nil {
				return 0, total, fmt.Errorf("write failed: %w", writeErr)
			}
			if hasher != nil {
				_, _ = hasher.Write(chunk)
			}
			downloaded += int64(n)
			if onProgress != nil && time.Since(lastEmit) > 100*time.Millisecond {
				onProgress(downloaded, total)
				lastEmit = time.Now()
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return 0, total, fmt.Errorf("read failed: %w", readErr)
		}
	}

	if err := ctx.Err(); err != nil {
		return 0, total, err
	}
	if err := tmpFile.Close(); err != nil {
		return 0, total, fmt.Errorf("closing downloaded file: %w", err)
	}
	if hasher != nil {
		got := hex.EncodeToString(hasher.Sum(nil))
		if !strings.EqualFold(got, expectedSha256) {
			return 0, total, fmt.Errorf("checksum mismatch — download rejected")
		}
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		return 0, total, fmt.Errorf("finalizing download: %w", err)
	}
	ok = true
	return downloaded, total, nil
}

// ChooseFolder opens a native folder-picker dialog and returns the
// selected path (empty string if the user cancels).
func (a *App) ChooseFolder() (string, error) {
	if a.ctx == nil {
		return "", fmt.Errorf("application context not initialized")
	}
	return runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Choose download folder",
	})
}

// DefaultGameFolder returns a sensible default install directory for a given
// game without creating it on disk (directories are created lazily on write).
// Returns an empty string if there is no known default for the game (the
// caller should then prompt the user).
//
// For Minecraft it uses a launcher's "instances" folder under %APPDATA%,
// preferring one that already exists (Ely PrismLauncher, then PrismLauncher).
// If neither is installed yet, it falls back to PrismLauncher's path.
func (a *App) DefaultGameFolder(game string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(game)) {
	case "minecraft":
		base := os.Getenv("APPDATA")
		if base == "" {
			return "", fmt.Errorf("APPDATA environment variable not set")
		}

		// Candidate launcher instances folders, in order of preference.
		candidates := []string{
			filepath.Join(base, "ElyPrismLauncher", "instances"),
			filepath.Join(base, "PrismLauncher", "instances"),
		}

		// Prefer a folder that already exists.
		for _, c := range candidates {
			if info, err := os.Stat(c); err == nil && info.IsDir() {
				return c, nil
			}
		}

		// None exist yet: return PrismLauncher's path without creating it so we
		// don't falsely create %APPDATA%\PrismLauncher before installation.
		return candidates[len(candidates)-1], nil
	case "gtfo":
		if steamPath := a.DetectSteamPath(); steamPath != "" {
			gtfoDir := filepath.Join(steamPath, "steamapps", "common", "GTFO")
			if info, err := os.Stat(gtfoDir); err == nil && info.IsDir() {
				return gtfoDir, nil
			}
		}
		return "", nil
	default:
		return "", nil
	}
}

// catalogURL is the remote source of truth for the mod catalog. Served over a
// CDN so we get caching and avoid GitHub raw rate limits.
var catalogURL = "https://cdn.jsdelivr.net/gh/yuerei/luminstaller-catalog@main/catalog.json"

// appDataDir returns (and creates) the app's data directory under %APPDATA%.
func appDataDir() (string, error) {
	base := os.Getenv("APPDATA")
	if base == "" {
		// Fall back to the OS user config dir on non-Windows / unusual setups.
		var err error
		base, err = os.UserConfigDir()
		if err != nil {
			return "", fmt.Errorf("cannot locate app data directory: %w", err)
		}
	}
	dir := filepath.Join(base, "LumInstaller")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("cannot create app data directory: %w", err)
	}
	return dir, nil
}

// catalogCachePath is where the last successfully-fetched catalog is stored so
// the app still works offline.
func catalogCachePath() (string, error) {
	dir, err := appDataDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "catalog.json"), nil
}

// isValidCatalogJSON checks that data is a valid JSON object containing a
// non-null "mods" array.
func isValidCatalogJSON(data []byte) bool {
	if !json.Valid(data) {
		return false
	}
	var envelope struct {
		Mods json.RawMessage `json:"mods"`
	}
	if err := json.Unmarshal(data, &envelope); err != nil || len(envelope.Mods) == 0 {
		return false
	}
	var mods []json.RawMessage
	return json.Unmarshal(envelope.Mods, &mods) == nil && mods != nil
}

// FetchCatalog downloads the catalog JSON from the remote CDN and returns it as
// a raw string for the frontend to parse. On any network failure it falls back
// to the last cached copy on disk. On success it refreshes that cache.
//
// Returning the raw JSON (rather than a typed struct) keeps the schema's single
// source of truth in the frontend's TypeScript types.
func (a *App) FetchCatalog() (string, error) {
	if err := requireHTTPS(catalogURL); err != nil {
		return a.cachedCatalog(err)
	}

	client := newHTTPSClient(20 * time.Second)
	req, err := http.NewRequestWithContext(a.reqCtx(), http.MethodGet, catalogURL, nil)
	if err != nil {
		return a.cachedCatalog(fmt.Errorf("invalid catalog request: %w", err))
	}
	req.Header.Set("User-Agent", "LumInstaller")

	resp, err := client.Do(req)
	if err != nil {
		return a.cachedCatalog(fmt.Errorf("catalog request failed: %w", err))
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return a.cachedCatalog(fmt.Errorf("catalog server returned %s", resp.Status))
	}

	// Cap the response to a sane size (8 MiB) to avoid a hostile/huge payload.
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return a.cachedCatalog(fmt.Errorf("reading catalog failed: %w", err))
	}

	// Validate it is a JSON object with a "mods" array before trusting/caching it.
	if !isValidCatalogJSON(body) {
		return a.cachedCatalog(fmt.Errorf("catalog is not a valid catalog JSON object"))
	}

	// Refresh the on-disk cache atomically (best effort — a cache write failure is not fatal).
	if path, cerr := catalogCachePath(); cerr == nil {
		_ = writeFileAtomic(path, body, 0o644)
	}

	a.emitCatalogSource("remote")
	return string(body), nil
}

// cachedCatalog returns the on-disk cached catalog, wrapping fetchErr if the
// cache is unavailable or corrupt so the caller sees the original failure cause.
func (a *App) cachedCatalog(fetchErr error) (string, error) {
	path, err := catalogCachePath()
	if err != nil {
		return "", fetchErr
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("%w (no cached catalog available)", fetchErr)
	}
	if !isValidCatalogJSON(data) {
		return "", fmt.Errorf("%w (cached catalog is corrupt)", fetchErr)
	}
	a.emitCatalogSource("cache")
	return string(data), nil
}

func (a *App) emitCatalogSource(source string) {
	if a.ctx == nil {
		return
	}
	runtime.EventsEmit(a.ctx, "catalog:source", source)
}

// DownloadProgress is the payload we emit to the frontend as a download runs.
type DownloadProgress struct {
	ModID      string  `json:"modId"`
	Downloaded int64   `json:"downloaded"`
	Total      int64   `json:"total"`
	Percent    float64 `json:"percent"`
	SpeedBps   float64 `json:"speedBps"`
	EtaSeconds float64 `json:"etaSeconds"`
	Done       bool    `json:"done"`
}

func validateDownloadFilename(name string) error {
	if name == "" || name == "." || name == ".." {
		return fmt.Errorf("invalid filename %q", name)
	}
	if strings.ContainsAny(name, `/\:*?"<>|`) {
		return fmt.Errorf("filename contains invalid characters")
	}
	if strings.HasSuffix(name, ".") || strings.HasSuffix(name, " ") {
		return fmt.Errorf("filename cannot end with a dot or space")
	}
	for _, r := range name {
		if r < 0x20 || r == 0x7f {
			return fmt.Errorf("filename contains invalid control characters")
		}
	}
	return nil
}

// Download fetches the file at url into destFolder, emitting
// "download:progress" events keyed by modID as it goes. If filename is
// non-empty it is validated and used as the output name; otherwise the name is
// derived from the URL. When expectedSha256 is non-empty, the downloaded bytes
// must match that SHA-256 hex digest before the file is finalized. It returns
// the path of the downloaded file.
func (a *App) Download(modID, rawURL, destFolder, filename, expectedSha256 string) (string, error) {
	if strings.TrimSpace(destFolder) == "" {
		return "", fmt.Errorf("no destination folder set")
	}

	if err := requireHTTPS(rawURL); err != nil {
		return "", err
	}
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return "", fmt.Errorf("invalid URL: %w", err)
	}

	var name string
	if filename != "" {
		if strings.TrimSpace(filename) == "" {
			return "", fmt.Errorf("invalid filename")
		}
		if err := validateDownloadFilename(filename); err != nil {
			return "", err
		}
		name = filename
	} else {
		name = path.Base(parsed.Path)
		if name == "" || name == "." || name == "/" || name == ".." {
			name = "download.bin"
		}
		if err := validateDownloadFilename(name); err != nil {
			return "", err
		}
	}

	destAbs, err := filepath.Abs(destFolder)
	if err != nil {
		return "", fmt.Errorf("cannot resolve destination folder: %w", err)
	}
	destPath := filepath.Join(destFolder, name)
	targetAbs, err := filepath.Abs(destPath)
	if err != nil {
		return "", fmt.Errorf("cannot resolve download path: %w", err)
	}
	prefix := destAbs
	if !strings.HasSuffix(prefix, string(os.PathSeparator)) {
		prefix += string(os.PathSeparator)
	}
	if !strings.HasPrefix(targetAbs, prefix) {
		return "", fmt.Errorf("download path escapes destination folder")
	}

	ctx, cancel := context.WithCancel(a.reqCtx())
	a.downloadMu.Lock()
	if a.downloadCancels == nil {
		a.downloadCancels = make(map[string]context.CancelFunc)
	}
	if a.downloadCancelSeq == nil {
		a.downloadCancelSeq = make(map[string]uint64)
	}
	if prev, ok := a.downloadCancels[modID]; ok {
		prev()
	}
	a.nextDownloadSeq++
	seq := a.nextDownloadSeq
	a.downloadCancels[modID] = cancel
	a.downloadCancelSeq[modID] = seq
	a.downloadMu.Unlock()
	defer func() {
		a.downloadMu.Lock()
		if a.downloadCancelSeq[modID] == seq {
			delete(a.downloadCancels, modID)
			delete(a.downloadCancelSeq, modID)
		}
		a.downloadMu.Unlock()
		cancel()
	}()

	start := time.Now()
	downloaded, total, err := downloadFileWithClient(ctx, newHTTPSClient(30*time.Minute), rawURL, destPath, expectedSha256, func(dl, tot int64) {
		if ctx.Err() == nil {
			a.emitProgress(modID, dl, tot, start, false)
		}
	})
	if err != nil {
		if errors.Is(err, context.Canceled) || ctx.Err() != nil {
			return "", fmt.Errorf("DOWNLOAD_CANCELED: %w", context.Canceled)
		}
		return "", err
	}

	// Final 100% event.
	a.emitProgress(modID, downloaded, total, start, true)
	return destPath, nil
}

// CancelDownload aborts an active Download for modID, if one is running.
func (a *App) CancelDownload(modID string) {
	a.downloadMu.Lock()
	cancel := a.downloadCancels[modID]
	a.downloadMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// OpenFolder opens an existing local directory in the system file explorer.
func (a *App) OpenFolder(path string) error {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return fmt.Errorf("folder path is empty")
	}
	cleanPath := filepath.Clean(trimmed)
	info, err := os.Stat(cleanPath)
	if err != nil {
		return fmt.Errorf("folder does not exist: %w", err)
	}
	if !info.IsDir() {
		return fmt.Errorf("path is not a directory")
	}
	if abs, err := filepath.Abs(cleanPath); err == nil {
		cleanPath = abs
	}
	return openFolderPlatform(cleanPath)
}

// prismDir returns the PrismLauncher data directory inside %APPDATA%.
func prismDir() (string, error) {
	appData := os.Getenv("APPDATA")
	if appData == "" {
		return "", fmt.Errorf("APPDATA environment variable not set")
	}
	return filepath.Join(appData, "PrismLauncher"), nil
}

// isPrismDirInstalled checks for a real PrismLauncher marker file inside dir,
// not merely the directory's existence.
func isPrismDirInstalled(dir string) bool {
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return false
	}
	for _, marker := range []string{"prismlauncher.cfg", "accounts.json"} {
		if fi, err := os.Stat(filepath.Join(dir, marker)); err == nil && !fi.IsDir() {
			return true
		}
	}
	return false
}

// IsPrismLauncherInstalled reports whether PrismLauncher appears to be
// installed under %APPDATA%\PrismLauncher (verified via marker files).
func (a *App) IsPrismLauncherInstalled() bool {
	dir, err := prismDir()
	if err != nil {
		return false
	}
	return isPrismDirInstalled(dir)
}

const prismOfflineProfileID = "0c79d88a112537a0a302f01afa6bc94a"

func buildPrismOfflineAccount(username string) map[string]any {
	return map[string]any{
		"active": true,
		"profile": map[string]any{
			"capes": []any{},
			"id":    prismOfflineProfileID,
			"name":  username,
			"skin": map[string]any{
				"id":      "",
				"url":     "",
				"variant": "",
			},
		},
		"type": "Offline",
		"ygg": map[string]any{
			"extra": map[string]any{
				"clientToken": "8be89b1112474b5fb8f061699ff41bda",
				"userName":    username,
			},
			"iat":   1738858981,
			"token": "0",
		},
	}
}

func buildPrismMSAStub() map[string]any {
	return map[string]any{
		"entitlement": map[string]any{
			"canPlayMinecraft": true,
			"ownsMinecraft":    true,
		},
		"msa-client-id": "",
		"type":          "MSA",
	}
}

func buildFreshPrismAccounts(username string) map[string]any {
	return map[string]any{
		"accounts": []any{
			buildPrismMSAStub(),
			buildPrismOfflineAccount(username),
		},
		"formatVersion": 3,
	}
}

func isOurPrismOfflineAccount(acct map[string]any) bool {
	acctType, _ := acct["type"].(string)
	if !strings.EqualFold(acctType, "Offline") {
		return false
	}
	profile, _ := acct["profile"].(map[string]any)
	if profile == nil {
		return false
	}
	id, _ := profile["id"].(string)
	return id == prismOfflineProfileID
}

func isMatchingOfflineAccount(acct map[string]any, username string) bool {
	acctType, _ := acct["type"].(string)
	if !strings.EqualFold(acctType, "Offline") {
		return false
	}
	profile, _ := acct["profile"].(map[string]any)
	if profile == nil {
		return false
	}
	if id, _ := profile["id"].(string); id == prismOfflineProfileID {
		return true
	}
	if name, _ := profile["name"].(string); strings.EqualFold(name, username) {
		return true
	}
	return false
}

// PatchPrismAccount writes or merges an offline account entry with the given
// username into %APPDATA%\PrismLauncher\accounts.json, backing up any existing
// accounts.json to accounts.json.bak first.
func (a *App) PatchPrismAccount(username string) error {
	for _, r := range username {
		if r < 0x20 || r == 0x7f {
			return fmt.Errorf("username contains invalid control characters")
		}
	}
	username = strings.TrimSpace(username)
	if username == "" {
		return fmt.Errorf("username is required")
	}

	dir, err := prismDir()
	if err != nil {
		return err
	}
	if !isPrismDirInstalled(dir) {
		return fmt.Errorf("PrismLauncher is not installed")
	}

	destPath := filepath.Join(dir, "accounts.json")
	backupPath := destPath + ".bak"

	var doc map[string]any
	if existing, readErr := os.ReadFile(destPath); readErr == nil {
		if err := writeFileAtomic(backupPath, existing, 0o644); err != nil {
			return fmt.Errorf("backing up accounts.json: %w", err)
		}
		var parsed map[string]any
		if err := json.Unmarshal(existing, &parsed); err == nil && parsed != nil {
			doc = parsed
		}
	} else if !errors.Is(readErr, os.ErrNotExist) {
		return fmt.Errorf("reading accounts.json: %w", readErr)
	}

	if doc == nil {
		doc = buildFreshPrismAccounts(username)
	} else if rawAccounts, ok := doc["accounts"].([]any); ok {
		hasOurID := false
		for _, item := range rawAccounts {
			if acct, isObj := item.(map[string]any); isObj && isOurPrismOfflineAccount(acct) {
				hasOurID = true
				break
			}
		}
		updated := false
		hasMSA := false
		accounts := make([]any, 0, len(rawAccounts)+2)
		for _, item := range rawAccounts {
			acct, isObj := item.(map[string]any)
			if !isObj {
				accounts = append(accounts, item)
				continue
			}
			if acctType, _ := acct["type"].(string); strings.EqualFold(acctType, "MSA") {
				hasMSA = true
			}
			matched := false
			if !updated {
				if hasOurID {
					matched = isOurPrismOfflineAccount(acct)
				} else {
					matched = isMatchingOfflineAccount(acct, username)
				}
			}
			if matched {
				accounts = append(accounts, buildPrismOfflineAccount(username))
				updated = true
				continue
			}
			acct["active"] = false
			accounts = append(accounts, acct)
		}
		if !hasMSA {
			accounts = append([]any{buildPrismMSAStub()}, accounts...)
		}
		if !updated {
			accounts = append(accounts, buildPrismOfflineAccount(username))
		}
		doc["accounts"] = accounts
		if doc["formatVersion"] == nil {
			doc["formatVersion"] = 3
		}
	} else {
		doc = buildFreshPrismAccounts(username)
	}

	data, err := json.MarshalIndent(doc, "", "    ")
	if err != nil {
		return fmt.Errorf("encoding accounts.json: %w", err)
	}
	data = append(data, '\n')

	if err := writeFileAtomic(destPath, data, 0o644); err != nil {
		return fmt.Errorf("cannot write accounts.json: %w", err)
	}
	return nil
}

func (a *App) emitProgress(modID string, downloaded, total int64, start time.Time, done bool) {
	if a.ctx == nil {
		return
	}
	elapsed := time.Since(start).Seconds()
	var speed, eta, percent float64
	if elapsed > 0 {
		speed = float64(downloaded) / elapsed
	}
	if total > 0 {
		percent = float64(downloaded) / float64(total) * 100
		if speed > 0 {
			eta = float64(total-downloaded) / speed
		}
	}
	runtime.EventsEmit(a.ctx, "download:progress", DownloadProgress{
		ModID:      modID,
		Downloaded: downloaded,
		Total:      total,
		Percent:    percent,
		SpeedBps:   speed,
		EtaSeconds: eta,
		Done:       done,
	})
}
