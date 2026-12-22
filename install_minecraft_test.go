package main

import (
	"archive/zip"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// makeZip builds a zip at path from a name->content map.
func makeZip(t *testing.T, path string, entries map[string]string) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("create zip: %v", err)
	}
	defer f.Close()
	zw := zip.NewWriter(f)
	for name, content := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create entry %q: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("zip write %q: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
}

func TestExtractZip_ExtractsAndStripsServerFiles(t *testing.T) {
	dir := t.TempDir()
	zipPath := filepath.Join(dir, "pack.zip")
	makeZip(t, zipPath, map[string]string{
		"mods/example.jar":  "jarbytes",
		"config/foo.cfg":    "cfg",
		"server.properties": "should-be-skipped",
		"eula.txt":          "should-be-skipped",
		"options.txt":       "keep-me",
	})

	dest := filepath.Join(dir, ".minecraft")
	app := &App{}
	if err := app.extractZip("test", zipPath, dest); err != nil {
		t.Fatalf("extractZip: %v", err)
	}

	// Kept files exist.
	for _, p := range []string{"mods/example.jar", "config/foo.cfg", "options.txt"} {
		if _, err := os.Stat(filepath.Join(dest, filepath.FromSlash(p))); err != nil {
			t.Errorf("expected %q to be extracted: %v", p, err)
		}
	}
	// Server-only files stripped.
	for _, p := range []string{"server.properties", "eula.txt"} {
		if _, err := os.Stat(filepath.Join(dest, p)); !os.IsNotExist(err) {
			t.Errorf("expected server-only %q to be skipped", p)
		}
	}
}

func TestExtractZip_RejectsZipSlip(t *testing.T) {
	dir := t.TempDir()
	zipPath := filepath.Join(dir, "evil.zip")
	// A path-traversal entry.
	makeZip(t, zipPath, map[string]string{
		"../escape.txt": "pwned",
	})

	dest := filepath.Join(dir, ".minecraft")
	app := &App{}
	err := app.extractZip("test", zipPath, dest)
	if err == nil || !strings.Contains(err.Error(), "illegal path") {
		t.Fatalf("expected zip-slip rejection, got: %v", err)
	}
	// Ensure nothing escaped.
	if _, serr := os.Stat(filepath.Join(dir, "escape.txt")); !os.IsNotExist(serr) {
		t.Errorf("zip-slip wrote outside destination")
	}
}

func TestExtractZipFile_EnforcesEntryAndTotalLimitsWithoutTruncation(t *testing.T) {
	dir := t.TempDir()
	zipPath := filepath.Join(dir, "caps.zip")
	// Write an entry using a streaming zip header (UncompressedSize64 starts at 0).
	makeZip(t, zipPath, map[string]string{
		"a.bin": strings.Repeat("A", 64),
	})

	// Entry exceeds maxEntryBytes (32 < 64) -> must error, never silently truncate.
	dest1 := filepath.Join(dir, "out1")
	err := extractZipFile(zipPath, dest1, extractOptions{maxEntryBytes: 32, maxTotalBytes: 1024})
	if err == nil || !strings.Contains(err.Error(), "exceeds maximum allowed size") {
		t.Fatalf("expected per-entry limit error, got: %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(dest1, "a.bin")); !errors.Is(statErr, os.ErrNotExist) {
		t.Errorf("oversized partial file should have been removed")
	}

	// Cumulative limit across multiple entries (each <= maxEntryBytes, sum > maxTotalBytes).
	zip2 := filepath.Join(dir, "total.zip")
	makeZip(t, zip2, map[string]string{
		"part1.bin": strings.Repeat("1", 30),
		"part2.bin": strings.Repeat("2", 30),
	})
	dest2 := filepath.Join(dir, "out2")
	err = extractZipFile(zip2, dest2, extractOptions{maxEntryBytes: 40, maxTotalBytes: 50})
	if err == nil || !strings.Contains(err.Error(), "exceeds maximum allowed size") {
		t.Fatalf("expected cumulative archive limit error, got: %v", err)
	}
}

func TestInstallMinecraftPack_RejectsInvalidInstanceName(t *testing.T) {
	dir := t.TempDir()
	zipPath := filepath.Join(dir, "pack.zip")
	makeZip(t, zipPath, map[string]string{"options.txt": "ok"})

	app := &App{}
	for _, bad := range []string{"", "   ", ".", "..", "../escape", "bad:name", "trailing.", "trailing "} {
		if _, err := app.InstallMinecraftPack("mod1", zipPath, bad, "1.20.1", "forge", "47.2.0"); err == nil {
			t.Errorf("InstallMinecraftPack should reject instanceName=%q", bad)
		}
	}
}

func TestInstallMinecraftPack_RejectsUnknownLoader(t *testing.T) {
	dir := t.TempDir()
	zipPath := filepath.Join(dir, "pack.zip")
	makeZip(t, zipPath, map[string]string{"options.txt": "ok"})

	app := &App{}
	if _, err := app.InstallMinecraftPack("mod1", zipPath, "TestPack", "1.20.1", "neoforge", "21.0"); err == nil {
		t.Errorf("expected InstallMinecraftPack to reject unknown loader")
	}
	if err := writeMMCPack(dir, "1.20.1", "quilt", "0.25.0"); err == nil {
		t.Errorf("expected writeMMCPack to reject unknown loader")
	}
}

func TestInstallMinecraftPack_OverwriteClearsOldMods(t *testing.T) {
	instancesRoot := t.TempDir()
	instDir := filepath.Join(instancesRoot, "RLCraft")
	modsDir := filepath.Join(instDir, ".minecraft", "mods")
	savesDir := filepath.Join(instDir, ".minecraft", "saves")
	if err := os.MkdirAll(modsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(savesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	staleMod := filepath.Join(modsDir, "old-version.jar")
	if err := os.WriteFile(staleMod, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	saveFile := filepath.Join(savesDir, "world.dat")
	if err := os.WriteFile(saveFile, []byte("precious-world"), 0o644); err != nil {
		t.Fatal(err)
	}

	zipPath := filepath.Join(instancesRoot, "rlcraft-new.zip")
	makeZip(t, zipPath, map[string]string{
		"mods/new-version.jar": "new",
	})

	app := &App{}
	gotDir, err := app.InstallMinecraftPack("rlcraft", zipPath, "RLCraft", " 1.12.2 ", "forge", "14.23.5.2860")
	if err != nil {
		t.Fatalf("InstallMinecraftPack overwrite: %v", err)
	}
	if gotDir != instDir {
		t.Errorf("gotDir = %q, want %q", gotDir, instDir)
	}
	if _, err := os.Stat(staleMod); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("stale mod jar should be cleared on overwrite")
	}
	if _, err := os.Stat(filepath.Join(modsDir, "new-version.jar")); err != nil {
		t.Errorf("new mod jar missing: %v", err)
	}
	if _, err := os.Stat(saveFile); err != nil {
		t.Errorf("existing world save should be preserved on overwrite: %v", err)
	}
}

func TestInstallMinecraftPack_FailedZipDoesNotLeavePartialInstanceDir(t *testing.T) {
	instancesRoot := t.TempDir()
	app := &App{}

	// Case 1: invalid/corrupt zip -> instance dir must never be created.
	badZip := filepath.Join(instancesRoot, "corrupt.zip")
	if err := os.WriteFile(badZip, []byte("not a zip"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := app.InstallMinecraftPack("bad", badZip, "CorruptPack", "1.20.1", "forge", "47.2.0"); err == nil {
		t.Fatalf("expected error for corrupt zip")
	}
	if _, err := os.Stat(filepath.Join(instancesRoot, "CorruptPack")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("corrupt zip left behind instance dir")
	}

	// Case 2: valid zip that fails mid-extraction (zip-slip) -> newly created instance dir removed.
	evilZip := filepath.Join(instancesRoot, "evil.zip")
	makeZip(t, evilZip, map[string]string{
		"mods/ok.jar":   "ok",
		"../escape.txt": "bad",
	})
	if _, err := app.InstallMinecraftPack("evil", evilZip, "EvilPack", "1.20.1", "forge", "47.2.0"); err == nil {
		t.Fatalf("expected zip-slip error")
	}
	if _, err := os.Stat(filepath.Join(instancesRoot, "EvilPack")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("failed extraction left behind partial instance dir")
	}
}

func TestWriteMMCPack_PinsMinecraftAndForge(t *testing.T) {
	dir := t.TempDir()
	if err := writeMMCPack(dir, "1.12.2", "forge", "14.23.5.2860"); err != nil {
		t.Fatalf("writeMMCPack: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "mmc-pack.json"))
	if err != nil {
		t.Fatalf("read mmc-pack.json: %v", err)
	}
	s := string(data)
	for _, want := range []string{"net.minecraft", "1.12.2", "net.minecraftforge", "14.23.5.2860"} {
		if !strings.Contains(s, want) {
			t.Errorf("mmc-pack.json missing %q; got:\n%s", want, s)
		}
	}
	if strings.Contains(s, "fabric") {
		t.Errorf("forge pack should not reference fabric; got:\n%s", s)
	}
}

func TestWriteMMCPack_PinsFabric(t *testing.T) {
	dir := t.TempDir()
	if err := writeMMCPack(dir, "1.20.1", "fabric", "0.16.9"); err != nil {
		t.Fatalf("writeMMCPack: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "mmc-pack.json"))
	if err != nil {
		t.Fatalf("read mmc-pack.json: %v", err)
	}
	s := string(data)
	// Fabric needs loader + intermediary (pinned to MC version), no Forge.
	for _, want := range []string{
		"net.minecraft", "1.20.1",
		"net.fabricmc.fabric-loader", "0.16.9",
		"net.fabricmc.intermediary",
	} {
		if !strings.Contains(s, want) {
			t.Errorf("mmc-pack.json missing %q; got:\n%s", want, s)
		}
	}
	if strings.Contains(s, "net.minecraftforge") {
		t.Errorf("fabric pack should not reference forge; got:\n%s", s)
	}
}

func TestWriteMMCPack_DefaultsToForge(t *testing.T) {
	dir := t.TempDir()
	// Empty loader string should be treated as forge.
	if err := writeMMCPack(dir, "1.12.2", "", "14.23.5.2860"); err != nil {
		t.Fatalf("writeMMCPack: %v", err)
	}
	data, _ := os.ReadFile(filepath.Join(dir, "mmc-pack.json"))
	if !strings.Contains(string(data), "net.minecraftforge") {
		t.Errorf("empty loader should default to forge; got:\n%s", string(data))
	}
}

func TestWriteMMCPack_VanillaWhenNoLoaderVersion(t *testing.T) {
	dir := t.TempDir()
	if err := writeMMCPack(dir, "1.20.1", "fabric", ""); err != nil {
		t.Fatalf("writeMMCPack: %v", err)
	}
	data, _ := os.ReadFile(filepath.Join(dir, "mmc-pack.json"))
	s := string(data)
	if strings.Contains(s, "fabric") || strings.Contains(s, "forge") {
		t.Errorf("no loader version should produce a vanilla pack; got:\n%s", s)
	}
}

func TestWriteInstanceCfg(t *testing.T) {
	dir := t.TempDir()
	if err := writeInstanceCfg(dir, "RLCraft"); err != nil {
		t.Fatalf("writeInstanceCfg: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "instance.cfg"))
	if err != nil {
		t.Fatalf("read instance.cfg: %v", err)
	}
	if !strings.Contains(string(data), "name=RLCraft") {
		t.Errorf("instance.cfg missing name; got:\n%s", string(data))
	}
}
