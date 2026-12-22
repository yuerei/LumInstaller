package main

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func allowTestUpdateHost(t *testing.T, serverURL string) {
	t.Helper()
	u, err := url.Parse(serverURL)
	if err != nil {
		t.Fatal(err)
	}
	host := strings.ToLower(u.Hostname())
	prev := allowedUpdateHosts[host]
	allowedUpdateHosts[host] = true
	t.Cleanup(func() {
		if !prev {
			delete(allowedUpdateHosts, host)
		}
	})
}

func TestFileSha256(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "f.bin")
	// "abc" has a well-known SHA-256.
	if err := os.WriteFile(p, []byte("abc"), 0o644); err != nil {
		t.Fatal(err)
	}
	const want = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
	got, err := fileSha256(p)
	if err != nil {
		t.Fatalf("fileSha256: %v", err)
	}
	if got != want {
		t.Errorf("fileSha256 = %q, want %q", got, want)
	}
}

func TestRequireHTTPS(t *testing.T) {
	if err := requireHTTPS("https://example.com/x.exe"); err != nil {
		t.Errorf("https should be allowed: %v", err)
	}
	if err := requireHTTPS("http://example.com/x.exe"); err == nil {
		t.Errorf("http should be rejected")
	}
	if err := requireHTTPS("file:///etc/passwd"); err == nil {
		t.Errorf("file scheme should be rejected")
	}
}

func TestApplyAppUpdate_FailsFastOnNonWindows(t *testing.T) {
	prevGOOS := currentGOOS
	currentGOOS = "linux"
	t.Cleanup(func() { currentGOOS = prevGOOS })

	app := &App{}
	err := app.ApplyAppUpdate(
		"https://github.com/yuerei/LumInstaller/releases/download/v2.4.0/LumInstaller.exe",
		"https://github.com/yuerei/LumInstaller/releases/download/v2.4.0/LumInstaller.exe.sha256",
	)
	if err == nil || !strings.Contains(err.Error(), "Windows") {
		t.Fatalf("expected non-Windows fail-fast error, got: %v", err)
	}
}

func TestApplyAppUpdate_RejectsEmptySha256URL(t *testing.T) {
	prevGOOS := currentGOOS
	currentGOOS = "windows"
	t.Cleanup(func() { currentGOOS = prevGOOS })

	app := &App{}
	err := app.ApplyAppUpdate(
		"https://github.com/yuerei/LumInstaller/releases/download/v2.4.0/LumInstaller.exe",
		"",
	)
	if err == nil || !strings.Contains(err.Error(), "checksum URL is required") {
		t.Fatalf("expected fail-closed error on empty sha256URL, got: %v", err)
	}
}

func TestApplyAppUpdate_RejectsNonGitHubHost(t *testing.T) {
	prevGOOS := currentGOOS
	currentGOOS = "windows"
	t.Cleanup(func() { currentGOOS = prevGOOS })

	app := &App{}
	err := app.ApplyAppUpdate(
		"https://evil.example.com/LumInstaller.exe",
		"https://evil.example.com/LumInstaller.exe.sha256",
	)
	if err == nil || !strings.Contains(err.Error(), "untrusted update host") {
		t.Fatalf("expected untrusted host error, got: %v", err)
	}
}

func TestApplyAppUpdate_RejectsHTTPRedirect(t *testing.T) {
	prevGOOS := currentGOOS
	currentGOOS = "windows"
	t.Cleanup(func() { currentGOOS = prevGOOS })

	plain := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("downgraded-binary"))
	}))
	defer plain.Close()

	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/app.exe" {
			http.Redirect(w, r, plain.URL+"/app.exe", http.StatusFound)
			return
		}
		h := sha256.Sum256([]byte("downgraded-binary"))
		_, _ = w.Write([]byte(hex.EncodeToString(h[:]) + "  app.exe\n"))
	}))
	allowTestUpdateHost(t, tlsSrv.URL)

	tmpDir := t.TempDir()
	t.Setenv("TEMP", tmpDir)
	t.Setenv("TMP", tmpDir)
	t.Setenv("TMPDIR", tmpDir)

	app := &App{}
	err := app.ApplyAppUpdate(tlsSrv.URL+"/app.exe", tlsSrv.URL+"/app.exe.sha256")
	if err == nil || !strings.Contains(err.Error(), "non-HTTPS") {
		t.Fatalf("expected non-HTTPS redirect rejection, got: %v", err)
	}
}

func TestApplyAppUpdate_ChecksumMismatchRemovesTempFile(t *testing.T) {
	prevGOOS := currentGOOS
	currentGOOS = "windows"
	t.Cleanup(func() { currentGOOS = prevGOOS })

	swapCalled := false
	prevSwap := runSwapAndRelaunch
	runSwapAndRelaunch = func(oldExe, newExe string) error {
		swapCalled = true
		return nil
	}
	t.Cleanup(func() { runSwapAndRelaunch = prevSwap })

	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/app.exe":
			_, _ = w.Write([]byte("tampered-exe-bytes"))
		case "/app.exe.sha256":
			// SHA-256 of "different-bytes", not "tampered-exe-bytes".
			h := sha256.Sum256([]byte("different-bytes"))
			_, _ = w.Write([]byte(hex.EncodeToString(h[:]) + "  app.exe\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	allowTestUpdateHost(t, tlsSrv.URL)

	tmpDir := t.TempDir()
	t.Setenv("TEMP", tmpDir)
	t.Setenv("TMP", tmpDir)
	t.Setenv("TMPDIR", tmpDir)

	app := &App{}
	err := app.ApplyAppUpdate(tlsSrv.URL+"/app.exe", tlsSrv.URL+"/app.exe.sha256")
	if err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("expected checksum mismatch error, got: %v", err)
	}
	if swapCalled {
		t.Errorf("swapAndRelaunch must not be called on checksum mismatch")
	}

	entries, err := os.ReadDir(tmpDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "LumInstaller-update-") {
			t.Errorf("temp update file leaked after checksum failure: %s", e.Name())
		}
	}
}

func TestBuildSwapScript_UsesEnvVarsAndSafePowerShell(t *testing.T) {
	script := buildSwapScript()

	required := []string{
		"$env:LUM_PID",
		"$env:LUM_NEW_EXE",
		"$env:LUM_OLD_EXE",
		"Wait-Process",
		"Copy-Item -LiteralPath $env:LUM_NEW_EXE -Destination $env:LUM_OLD_EXE -Force",
		"Start-Sleep -Milliseconds 500",
		"if ($copied)",
		"Start-Process -FilePath $env:LUM_OLD_EXE",
		"Remove-Item -LiteralPath $PSCommandPath",
	}
	for _, want := range required {
		if !strings.Contains(script, want) {
			t.Errorf("swap script missing %q", want)
		}
	}
	for _, forbidden := range []string{"timeout ", "@echo off", "%~f0"} {
		if strings.Contains(script, forbidden) {
			t.Errorf("swap script must not contain batch construct %q", forbidden)
		}
	}
}

func TestValidateUpdateURL_RestrictsGitHubRepoPath(t *testing.T) {
	if err := validateUpdateURL("https://github.com/yuerei/LumInstaller/releases/download/v2.4.0/LumInstaller.exe"); err != nil {
		t.Errorf("official release URL should pass: %v", err)
	}
	for _, bad := range []string{
		"https://github.com/attacker/evil/releases/download/v1.0.0/LumInstaller.exe",
		"https://github.com/yuerei/LumInstaller/releases/download/../../attacker/evil/x.exe",
	} {
		if err := validateUpdateURL(bad); err == nil {
			t.Errorf("expected %q to be rejected", bad)
		}
	}
}

func TestApplyAppUpdate_RejectsUntrustedRedirectHost(t *testing.T) {
	prevGOOS := currentGOOS
	currentGOOS = "windows"
	t.Cleanup(func() { currentGOOS = prevGOOS })

	// untrustedSrv is NOT added to allowedUpdateHosts.
	untrustedSrv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("evil-binary"))
	}))
	defer untrustedSrv.Close()

	// Point redirect from trusted loopback host to an untrusted HTTPS hostname.
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://evil.example.com/LumInstaller.exe", http.StatusFound)
	}))
	allowTestUpdateHost(t, tlsSrv.URL)

	app := &App{}
	err := app.ApplyAppUpdate(tlsSrv.URL+"/app.exe", tlsSrv.URL+"/app.exe.sha256")
	if err == nil || !strings.Contains(err.Error(), "untrusted update host") {
		t.Fatalf("expected untrusted redirect host rejection, got: %v", err)
	}
}

func TestApplyAppUpdate_ValidChecksumHandsOffAndGuardsConcurrency(t *testing.T) {
	prevGOOS := currentGOOS
	currentGOOS = "windows"
	t.Cleanup(func() { currentGOOS = prevGOOS })

	payload := []byte("valid-update-exe")
	sum := sha256.Sum256(payload)
	sumHex := hex.EncodeToString(sum[:])

	var handedNewExe string
	prevSwap := runSwapAndRelaunch
	runSwapAndRelaunch = func(oldExe, newExe string) error {
		handedNewExe = newExe
		return nil
	}
	t.Cleanup(func() {
		runSwapAndRelaunch = prevSwap
		if handedNewExe != "" {
			_ = os.Remove(handedNewExe)
		}
	})

	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/app.exe":
			_, _ = w.Write(payload)
		case "/app.exe.sha256":
			_, _ = w.Write([]byte(sumHex + "  app.exe\n"))
		}
	}))
	allowTestUpdateHost(t, tlsSrv.URL)

	tmpDir := t.TempDir()
	t.Setenv("TEMP", tmpDir)
	t.Setenv("TMP", tmpDir)
	t.Setenv("TMPDIR", tmpDir)

	app := &App{}
	// Concurrency guard rejects when appUpdating is already held.
	app.appUpdating.Store(true)
	if err := app.ApplyAppUpdate(tlsSrv.URL+"/app.exe", tlsSrv.URL+"/app.exe.sha256"); err == nil || !strings.Contains(err.Error(), "already in progress") {
		t.Fatalf("expected concurrency rejection, got: %v", err)
	}
	app.appUpdating.Store(false)

	if err := app.ApplyAppUpdate(tlsSrv.URL+"/app.exe", tlsSrv.URL+"/app.exe.sha256"); err != nil {
		t.Fatalf("expected valid update to succeed, got: %v", err)
	}
	if handedNewExe == "" {
		t.Fatalf("expected swapAndRelaunch to be called")
	}
	if _, err := os.Stat(handedNewExe); err != nil {
		t.Errorf("expected newExe to remain on disk for swap script: %v", err)
	}
}

func TestFetchExpectedSha_RejectsMalformedChecksums(t *testing.T) {
	cases := []struct {
		name string
		body string
	}{
		{"empty", "   \n"},
		{"short", "deadbeef  app.exe\n"},
		{"non-hex", strings.Repeat("z", 64) + "  app.exe\n"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = w.Write([]byte(tc.body))
			}))
			allowTestUpdateHost(t, tlsSrv.URL)
			if _, err := fetchExpectedSha(nil, tlsSrv.URL+"/app.exe.sha256"); err == nil {
				t.Errorf("expected error for malformed checksum (%s)", tc.name)
			}
		})
	}
}
