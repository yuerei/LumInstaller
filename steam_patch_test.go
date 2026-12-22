package main

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseSteamPathRegOutput(t *testing.T) {
	// Empty REG_SZ value must return "" (never ".").
	emptyOut := "\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    \r\n\r\n"
	if got := parseSteamPathRegOutput(emptyOut); got != "" {
		t.Errorf("empty SteamPath = %q, want empty string", got)
	}

	// Valid path with forward slashes is normalized.
	validOut := "\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    C:/Program Files (x86)/Steam\r\n"
	want := filepath.Clean(filepath.FromSlash("C:/Program Files (x86)/Steam"))
	if got := parseSteamPathRegOutput(validOut); got != want {
		t.Errorf("valid SteamPath = %q, want %q", got, want)
	}

	// Missing entry returns "".
	if got := parseSteamPathRegOutput("ERROR: The system was unable to find the specified registry key"); got != "" {
		t.Errorf("missing SteamPath = %q, want empty string", got)
	}
}

func TestWrappedPermissionErrorMatchesErrPermission(t *testing.T) {
	wrapped := fmt.Errorf("create %q: %w", "C:\\Steam\\x.dll", os.ErrPermission)
	if !errors.Is(wrapped, os.ErrPermission) {
		t.Fatalf("errors.Is must match wrapped os.ErrPermission")
	}
}

func TestSteamPatchSHA256Pinned(t *testing.T) {
	if len(steamPatchSHA256) != 64 {
		t.Fatalf("steamPatchSHA256 length = %d, want 64", len(steamPatchSHA256))
	}
	if steamPatchSHA256 != strings.ToLower(steamPatchSHA256) {
		t.Errorf("steamPatchSHA256 should be lowercase hex")
	}
	if _, err := hex.DecodeString(steamPatchSHA256); err != nil {
		t.Errorf("steamPatchSHA256 is not valid hex: %v", err)
	}
}

func TestApplySteamPatch_RejectsChecksumMismatch(t *testing.T) {
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("tampered-steam-patch-zip"))
	}))

	prevURL := steamPatchURL
	steamPatchURL = tlsSrv.URL + "/SteamPatch.zip"
	t.Cleanup(func() { steamPatchURL = prevURL })

	prevCheck := checkSteamRunning
	checkSteamRunning = func() (bool, error) { return false, nil }
	t.Cleanup(func() { checkSteamRunning = prevCheck })

	steamDir := t.TempDir()
	tmpDir := t.TempDir()
	t.Setenv("TEMP", tmpDir)
	t.Setenv("TMP", tmpDir)
	t.Setenv("TMPDIR", tmpDir)

	app := &App{}
	err := app.ApplySteamPatch(steamDir)
	if err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("expected checksum mismatch rejection, got: %v", err)
	}

	// Nothing should be extracted into steamDir.
	steamEntries, err := os.ReadDir(steamDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(steamEntries) != 0 {
		t.Errorf("expected steamDir to remain untouched, found %d entries", len(steamEntries))
	}

	// Temp zip must be cleaned up.
	tmpEntries, err := os.ReadDir(tmpDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range tmpEntries {
		if strings.HasPrefix(e.Name(), "LumInstaller-SteamPatch-") {
			t.Errorf("temp patch zip leaked: %s", e.Name())
		}
	}
}

func TestApplySteamPatch_FailsClosedWhenSteamCheckErrors(t *testing.T) {
	prevCheck := checkSteamRunning
	checkSteamRunning = func() (bool, error) { return false, errors.New("tasklist failed") }
	t.Cleanup(func() { checkSteamRunning = prevCheck })

	app := &App{}
	err := app.ApplySteamPatch(t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "tasklist failed") {
		t.Fatalf("expected error when tasklist check fails, got: %v", err)
	}
}

func TestApplySteamPatch_RejectsWhileSteamRunning(t *testing.T) {
	prevCheck := checkSteamRunning
	checkSteamRunning = func() (bool, error) { return true, nil }
	t.Cleanup(func() { checkSteamRunning = prevCheck })

	app := &App{}
	err := app.ApplySteamPatch(t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "still running") {
		t.Fatalf("expected Steam running rejection, got: %v", err)
	}
}

func TestBuildRelaunchAsAdminCmd_UsesEnvVarNotInterpolation(t *testing.T) {
	// Include ASCII apostrophe, Unicode right single quote (U+2019), semicolon, and PowerShell payload.
	hostilePath := "C:\\Users\\bob\u2019 ; Write-Output INJECTED #\\a'b\\LumInstaller.exe"
	cmd := buildRelaunchAsAdminCmd(context.Background(), hostilePath)

	for _, arg := range cmd.Args {
		if strings.Contains(arg, "INJECTED") || strings.Contains(arg, hostilePath) {
			t.Errorf("exePath must not be interpolated into command args: %v", cmd.Args)
		}
	}

	joinedArgs := strings.Join(cmd.Args, " ")
	if !strings.Contains(joinedArgs, "$env:LUM_EXE") || !strings.Contains(joinedArgs, "-Verb RunAs") {
		t.Errorf("expected Start-Process using $env:LUM_EXE -Verb RunAs, got: %v", cmd.Args)
	}

	wantEnv := "LUM_EXE=" + hostilePath
	foundEnv := false
	for _, kv := range cmd.Env {
		if kv == wantEnv {
			foundEnv = true
			break
		}
	}
	if !foundEnv {
		t.Errorf("expected %q in cmd.Env", wantEnv)
	}
}
