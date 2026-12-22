package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func withTestTLSServer(t *testing.T, handler http.Handler) *httptest.Server {
	t.Helper()
	ts := httptest.NewTLSServer(handler)
	prevTransport := httpTransport
	httpTransport = ts.Client().Transport
	t.Cleanup(func() {
		httpTransport = prevTransport
		ts.Close()
	})
	return ts
}

func TestDownload_RejectsHTTPSDowngradeRedirect(t *testing.T) {
	plain := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("plaintext payload"))
	}))
	defer plain.Close()

	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, plain.URL+"/mod.zip", http.StatusFound)
	}))

	dest := t.TempDir()
	app := &App{}
	_, err := app.Download("mod1", tlsSrv.URL+"/mod.zip", dest, "mod.zip", "")
	if err == nil || !strings.Contains(err.Error(), "non-HTTPS") {
		t.Fatalf("expected non-HTTPS redirect rejection, got: %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(dest, "mod.zip")); !os.IsNotExist(statErr) {
		t.Errorf("file should not be written when redirect is rejected")
	}
}

func TestDownload_RejectsInvalidFilenames(t *testing.T) {
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("ok"))
	}))

	dest := t.TempDir()
	app := &App{}
	badNames := []string{
		"..",
		".",
		"   ",
		"../escape.zip",
		`..\escape.zip`,
		"sub/file.zip",
		"mod:ads.zip",
		"bad?.zip",
		"bad*.zip",
		"trailing.",
		"trailing ",
		"ctrl\nname.zip",
	}
	for _, name := range badNames {
		if _, err := app.Download("mod1", tlsSrv.URL+"/mod.zip", dest, name, ""); err == nil {
			t.Errorf("Download(%q) should have been rejected", name)
		}
	}
}

func TestDownload_AtomicWritePreservesExistingOnStreamError(t *testing.T) {
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Advertise 1024 bytes but close after 5 bytes to trigger unexpected EOF mid-stream.
		w.Header().Set("Content-Length", "1024")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("short"))
	}))

	dest := t.TempDir()
	existing := filepath.Join(dest, "mod.zip")
	if err := os.WriteFile(existing, []byte("original-good-data"), 0o644); err != nil {
		t.Fatal(err)
	}

	app := &App{}
	if _, err := app.Download("mod1", tlsSrv.URL+"/mod.zip", dest, "mod.zip", ""); err == nil {
		t.Fatalf("expected mid-stream read error")
	}

	got, err := os.ReadFile(existing)
	if err != nil {
		t.Fatalf("existing file should still exist: %v", err)
	}
	if string(got) != "original-good-data" {
		t.Errorf("existing file corrupted: got %q, want %q", string(got), "original-good-data")
	}

	entries, err := os.ReadDir(dest)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "mod.zip" {
		t.Errorf("expected temp file to be cleaned up, dir entries: %d", len(entries))
	}
}

func TestDownload_CreatesDestDirLazilyAndSetsUserAgent(t *testing.T) {
	var gotUA string
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		_, _ = w.Write([]byte("downloaded-bytes"))
	}))

	dest := filepath.Join(t.TempDir(), "nested", "mods")
	app := &App{}
	outPath, err := app.Download("mod1", tlsSrv.URL+"/pack.zip", dest, "", "")
	if err != nil {
		t.Fatalf("Download: %v", err)
	}
	if filepath.Base(outPath) != "pack.zip" {
		t.Errorf("expected derived filename pack.zip, got %q", outPath)
	}
	if gotUA != "LumInstaller" {
		t.Errorf("User-Agent = %q, want LumInstaller", gotUA)
	}
	data, err := os.ReadFile(outPath)
	if err != nil || string(data) != "downloaded-bytes" {
		t.Errorf("unexpected file contents: %q, err=%v", string(data), err)
	}
}

func TestFetchCatalog_ValidWritesCache(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)

	payload := `{"version":1,"mods":[{"id":"rlcraft","name":"RLCraft"}]}`
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(payload))
	}))

	prevURL := catalogURL
	catalogURL = tlsSrv.URL + "/catalog.json"
	t.Cleanup(func() { catalogURL = prevURL })

	app := &App{}
	got, err := app.FetchCatalog()
	if err != nil {
		t.Fatalf("FetchCatalog: %v", err)
	}
	if got != payload {
		t.Errorf("got %q, want %q", got, payload)
	}

	cachePath := filepath.Join(tmp, "LumInstaller", "catalog.json")
	cached, err := os.ReadFile(cachePath)
	if err != nil {
		t.Fatalf("expected cache file to be written: %v", err)
	}
	if string(cached) != payload {
		t.Errorf("cache mismatch: got %q", string(cached))
	}
}

func TestFetchCatalog_RejectsInvalidJSONAndShape(t *testing.T) {
	cases := []struct {
		name string
		body string
	}{
		{"invalid-json", "{not-json"},
		{"array-not-object", "[]"},
		{"missing-mods", `{"error":"rate limited"}`},
		{"null-mods", `{"mods":null}`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tmp := t.TempDir()
			t.Setenv("APPDATA", tmp)

			tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = w.Write([]byte(tc.body))
			}))
			prevURL := catalogURL
			catalogURL = tlsSrv.URL + "/catalog.json"
			t.Cleanup(func() { catalogURL = prevURL })

			app := &App{}
			if _, err := app.FetchCatalog(); err == nil {
				t.Fatalf("expected FetchCatalog to reject %s", tc.name)
			}
			cachePath := filepath.Join(tmp, "LumInstaller", "catalog.json")
			if _, err := os.Stat(cachePath); !os.IsNotExist(err) {
				t.Errorf("invalid catalog payload must not be cached")
			}
		})
	}
}

func TestFetchCatalog_CorruptCacheDoesNotMaskFetchError(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)

	cacheDir := filepath.Join(tmp, "LumInstaller")
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cacheDir, "catalog.json"), []byte("{corrupt"), 0o644); err != nil {
		t.Fatal(err)
	}

	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "boom", http.StatusBadGateway)
	}))
	prevURL := catalogURL
	catalogURL = tlsSrv.URL + "/catalog.json"
	t.Cleanup(func() { catalogURL = prevURL })

	app := &App{}
	_, err := app.FetchCatalog()
	if err == nil {
		t.Fatalf("expected error when both remote and cache are invalid")
	}
	if !strings.Contains(err.Error(), "502") || !strings.Contains(err.Error(), "corrupt") {
		t.Errorf("expected original 502 error and corrupt cache note, got: %v", err)
	}
}

func TestIsPrismLauncherInstalled_RequiresMarkerFile(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)

	app := &App{}
	prism := filepath.Join(tmp, "PrismLauncher")
	if err := os.MkdirAll(filepath.Join(prism, "instances"), 0o755); err != nil {
		t.Fatal(err)
	}
	if app.IsPrismLauncherInstalled() {
		t.Fatalf("empty PrismLauncher dir must not count as installed")
	}

	cfg := filepath.Join(prism, "prismlauncher.cfg")
	if err := os.WriteFile(cfg, []byte("[General]\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !app.IsPrismLauncherInstalled() {
		t.Fatalf("PrismLauncher with prismlauncher.cfg should count as installed")
	}
}

func TestPatchPrismAccount_RejectsControlChars(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)
	prism := filepath.Join(tmp, "PrismLauncher")
	if err := os.MkdirAll(prism, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(prism, "prismlauncher.cfg"), []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}

	app := &App{}
	for _, bad := range []string{"alice\nbob", "alice\rbob", "alice\tbob", "alice\x00", "alice\x7f"} {
		if err := app.PatchPrismAccount(bad); err == nil {
			t.Errorf("PatchPrismAccount(%q) should reject control chars", bad)
		}
	}
}

func TestPatchPrismAccount_BacksUpAndMergesExistingAccounts(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)
	prism := filepath.Join(tmp, "PrismLauncher")
	if err := os.MkdirAll(prism, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(prism, "prismlauncher.cfg"), []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}

	orig := `{
    "accounts": [
        {
            "active": true,
            "msa": {"token": "keep-secret"},
            "type": "MSA"
        },
        {
            "active": false,
            "profile": {"id": "other-offline-id", "name": "Alex"},
            "type": "Offline"
        }
    ],
    "formatVersion": 3
}
`
	accountsPath := filepath.Join(prism, "accounts.json")
	if err := os.WriteFile(accountsPath, []byte(orig), 0o644); err != nil {
		t.Fatal(err)
	}

	app := &App{}
	// Include quote and backslash to verify proper JSON encoding.
	wantUser := `Steve"\1`
	if err := app.PatchPrismAccount(wantUser); err != nil {
		t.Fatalf("PatchPrismAccount: %v", err)
	}

	// Verify backup was written verbatim.
	bak, err := os.ReadFile(accountsPath + ".bak")
	if err != nil {
		t.Fatalf("expected accounts.json.bak: %v", err)
	}
	if string(bak) != orig {
		t.Errorf("backup does not match original")
	}

	// Verify merged JSON is valid and preserves existing accounts.
	data, err := os.ReadFile(accountsPath)
	if err != nil {
		t.Fatalf("read accounts.json: %v", err)
	}
	var parsed struct {
		Accounts      []map[string]any `json:"accounts"`
		FormatVersion int              `json:"formatVersion"`
	}
	if err := json.Unmarshal(data, &parsed); err != nil {
		t.Fatalf("accounts.json is not valid JSON: %v\n%s", err, string(data))
	}
	if parsed.FormatVersion != 3 {
		t.Errorf("formatVersion = %d, want 3", parsed.FormatVersion)
	}
	if len(parsed.Accounts) != 3 {
		t.Fatalf("expected 3 merged accounts (MSA + Alex + new Offline), got %d", len(parsed.Accounts))
	}

	// MSA account preserved and deactivated.
	msa := parsed.Accounts[0]
	if msa["type"] != "MSA" || msa["active"] != false {
		t.Errorf("unexpected MSA entry: %+v", msa)
	}
	if msaData, _ := msa["msa"].(map[string]any); msaData["token"] != "keep-secret" {
		t.Errorf("MSA token not preserved: %+v", msa)
	}

	// Existing other offline account preserved and deactivated.
	alex := parsed.Accounts[1]
	if alex["active"] != false {
		t.Errorf("expected existing offline account active=false, got %+v", alex)
	}

	// New offline account added and active with properly JSON-escaped username.
	added := parsed.Accounts[2]
	if added["active"] != true || added["type"] != "Offline" {
		t.Errorf("unexpected added offline account: %+v", added)
	}
	prof, _ := added["profile"].(map[string]any)
	if prof["name"] != wantUser {
		t.Errorf("profile.name = %q, want %q", prof["name"], wantUser)
	}

	// Running PatchPrismAccount again updates our offline account in place (no duplicate).
	if err := app.PatchPrismAccount("RenamedUser"); err != nil {
		t.Fatalf("second PatchPrismAccount: %v", err)
	}
	data2, _ := os.ReadFile(accountsPath)
	var parsed2 struct {
		Accounts []map[string]any `json:"accounts"`
	}
	if err := json.Unmarshal(data2, &parsed2); err != nil {
		t.Fatal(err)
	}
	if len(parsed2.Accounts) != 3 {
		t.Errorf("expected 3 accounts after in-place update, got %d", len(parsed2.Accounts))
	}
}

func TestDownload_VerifiesExpectedSha256(t *testing.T) {
	payload := []byte("verified-mod-payload")
	sum := sha256.Sum256(payload)
	wantHex := hex.EncodeToString(sum[:])

	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(payload)
	}))

	dest := t.TempDir()
	app := &App{}

	// Matching SHA-256 succeeds.
	outPath, err := app.Download("mod1", tlsSrv.URL+"/mod.zip", dest, "mod.zip", wantHex)
	if err != nil {
		t.Fatalf("Download with matching sha256 failed: %v", err)
	}
	if got, _ := os.ReadFile(outPath); string(got) != string(payload) {
		t.Fatalf("downloaded payload mismatch")
	}

	// Mismatching SHA-256 fails and preserves existing file.
	badHex := strings.Repeat("0", 64)
	if _, err := app.Download("mod1", tlsSrv.URL+"/mod.zip", dest, "mod.zip", badHex); err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("expected checksum mismatch error, got: %v", err)
	}
	if got, _ := os.ReadFile(outPath); string(got) != string(payload) {
		t.Errorf("existing file should be preserved on checksum mismatch")
	}

	// Invalid hex rejects before hitting network.
	if _, err := app.Download("mod1", tlsSrv.URL+"/mod.zip", dest, "other.zip", "not-a-sha"); err == nil {
		t.Errorf("expected invalid checksum error")
	}
}

func TestPatchPrismAccount_FreshCorruptReadErrAndNoDuplicateID(t *testing.T) {
	// 1. Fresh install (no accounts.json yet) creates valid JSON with MSA stub + Offline.
	tmp1 := t.TempDir()
	t.Setenv("APPDATA", tmp1)
	prism1 := filepath.Join(tmp1, "PrismLauncher")
	if err := os.MkdirAll(prism1, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(prism1, "prismlauncher.cfg"), []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}
	app := &App{}
	if err := app.PatchPrismAccount("FreshUser"); err != nil {
		t.Fatalf("fresh PatchPrismAccount: %v", err)
	}
	var parsed1 struct {
		Accounts []map[string]any `json:"accounts"`
	}
	raw1, _ := os.ReadFile(filepath.Join(prism1, "accounts.json"))
	if err := json.Unmarshal(raw1, &parsed1); err != nil || len(parsed1.Accounts) != 2 {
		t.Fatalf("expected 2 accounts (MSA stub + Offline), got %d err=%v", len(parsed1.Accounts), err)
	}

	// 2. Corrupt accounts.json is backed up and replaced with a fresh valid file.
	if err := os.WriteFile(filepath.Join(prism1, "accounts.json"), []byte("{bad-json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := app.PatchPrismAccount("Recovered"); err != nil {
		t.Fatalf("corrupt PatchPrismAccount: %v", err)
	}
	if bak, _ := os.ReadFile(filepath.Join(prism1, "accounts.json.bak")); string(bak) != "{bad-json" {
		t.Errorf("expected corrupt accounts.json backed up, got %q", string(bak))
	}

	// 3. Existing accounts without MSA stub gets MSA stub added; matching username before prismOfflineProfileID does NOT duplicate prismOfflineProfileID.
	multi := `{
		"accounts": [
			{"active": false, "profile": {"id": "user-custom-id", "name": "Alice"}, "type": "Offline"},
			{"active": true, "profile": {"id": "` + prismOfflineProfileID + `", "name": "OldLum"}, "type": "Offline"}
		],
		"formatVersion": 3
	}`
	if err := os.WriteFile(filepath.Join(prism1, "accounts.json"), []byte(multi), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := app.PatchPrismAccount("Alice"); err != nil {
		t.Fatalf("multi-offline PatchPrismAccount: %v", err)
	}
	raw3, _ := os.ReadFile(filepath.Join(prism1, "accounts.json"))
	var parsed3 struct {
		Accounts []map[string]any `json:"accounts"`
	}
	if err := json.Unmarshal(raw3, &parsed3); err != nil {
		t.Fatal(err)
	}
	ourIDCount := 0
	hasMSA := false
	for _, a := range parsed3.Accounts {
		if a["type"] == "MSA" {
			hasMSA = true
		}
		if p, _ := a["profile"].(map[string]any); p != nil && p["id"] == prismOfflineProfileID {
			ourIDCount++
		}
	}
	if !hasMSA {
		t.Errorf("expected MSA stub to be inserted")
	}
	if ourIDCount != 1 {
		t.Errorf("expected exactly 1 prismOfflineProfileID entry, got %d", ourIDCount)
	}

	// 4. Non-ErrNotExist read error (e.g. accounts.json is a directory) returns error instead of wiping.
	tmp2 := t.TempDir()
	t.Setenv("APPDATA", tmp2)
	prism2 := filepath.Join(tmp2, "PrismLauncher")
	if err := os.MkdirAll(filepath.Join(prism2, "accounts.json"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(prism2, "prismlauncher.cfg"), []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := app.PatchPrismAccount("Alice"); err == nil || !strings.Contains(err.Error(), "reading accounts.json") {
		t.Fatalf("expected reading accounts.json error, got: %v", err)
	}
}

func TestCancelDownload_AbortsInFlightAndCleansTempFile(t *testing.T) {
	started := make(chan struct{})
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", "1048576")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(make([]byte, 8192))
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		select {
		case <-started:
		default:
			close(started)
		}
		<-r.Context().Done()
	}))

	dest := t.TempDir()
	app := NewApp()
	// Canceling an unknown modID is a safe no-op.
	app.CancelDownload("nonexistent")

	type dlResult struct {
		path string
		err  error
	}
	resCh := make(chan dlResult, 1)
	go func() {
		p, err := app.Download("mod-cancel", tlsSrv.URL+"/big.zip", dest, "big.zip", "")
		resCh <- dlResult{path: p, err: err}
	}()

	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for download request to start")
	}

	// Wait until the partial temp file is created on disk before canceling.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		entries, err := os.ReadDir(dest)
		if err == nil && len(entries) > 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}

	app.CancelDownload("mod-cancel")

	var res dlResult
	select {
	case res = <-resCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for canceled download to return")
	}

	if res.err == nil || !strings.Contains(res.err.Error(), "DOWNLOAD_CANCELED") {
		t.Fatalf("expected DOWNLOAD_CANCELED error, got path=%q err=%v", res.path, res.err)
	}
	if res.path != "" {
		t.Errorf("expected empty path on cancel, got %q", res.path)
	}

	entries, err := os.ReadDir(dest)
	if err != nil {
		t.Fatalf("ReadDir: %v", err)
	}
	if len(entries) != 0 {
		t.Errorf("expected partial temp file to be removed, found %d entries", len(entries))
	}
}

func TestOpenFolder_Validation(t *testing.T) {
	app := NewApp()

	if err := app.OpenFolder(""); err == nil {
		t.Errorf("OpenFolder(\"\") should reject empty path")
	}
	if err := app.OpenFolder("   "); err == nil {
		t.Errorf("OpenFolder(\"   \") should reject whitespace-only path")
	}

	missing := filepath.Join(t.TempDir(), "does-not-exist")
	if err := app.OpenFolder(missing); err == nil {
		t.Errorf("OpenFolder(%q) should reject non-existent path", missing)
	}

	filePath := filepath.Join(t.TempDir(), "not-a-dir.txt")
	if err := os.WriteFile(filePath, []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := app.OpenFolder(filePath); err == nil {
		t.Errorf("OpenFolder(%q) should reject regular file", filePath)
	}
}
