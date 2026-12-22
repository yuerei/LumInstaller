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
	if err := extractZipFile(zipPath, dest, app.minecraftExtractOptions("test")); err != nil {
		t.Fatalf("extractZipFile: %v", err)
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
	err := extractZipFile(zipPath, dest, app.minecraftExtractOptions("test"))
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

func TestInstallZipMod_BepInExPackSubdir(t *testing.T) {
	dest := t.TempDir()
	zipPath := filepath.Join(dest, "BepInExPack_GTFO.zip")
	makeZip(t, zipPath, map[string]string{
		"manifest.json":                                   `{"name":"BepInExPack_GTFO"}`,
		"icon.png":                                        "png",
		"README.md":                                       "readme",
		"BepInExPack_GTFO/winhttp.dll":                    "winhttp",
		"BepInExPack_GTFO/doorstop_config.ini":            "[General]",
		"BepInExPack_GTFO/BepInEx/core/BepInEx.Core.dll":  "core-dll",
		"BepInExPack_GTFO/dotnet/System.Private.Core.dll": "dotnet-dll",
	})

	app := &App{}
	gotPath, err := app.InstallZipMod("gtfo-bepinex", zipPath, dest, ".", "BepInExPack_GTFO")
	if err != nil {
		t.Fatalf("InstallZipMod: %v", err)
	}

	wantPath := filepath.Join(dest, "BepInEx")
	if gotPath != wantPath {
		t.Errorf("gotPath = %q, want %q", gotPath, wantPath)
	}

	for _, rel := range []string{
		"winhttp.dll",
		"doorstop_config.ini",
		"BepInEx/core/BepInEx.Core.dll",
		"dotnet/System.Private.Core.dll",
	} {
		if _, err := os.Stat(filepath.Join(dest, filepath.FromSlash(rel))); err != nil {
			t.Errorf("expected %q to be extracted: %v", rel, err)
		}
	}

	for _, skipped := range []string{"manifest.json", "icon.png", "README.md", "BepInExPack_GTFO"} {
		if _, err := os.Stat(filepath.Join(dest, skipped)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("expected %q not to be extracted into destFolder", skipped)
		}
	}

	if _, err := os.Stat(zipPath); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("expected source zip to be deleted after successful extraction")
	}
}

func TestInstallZipMod_PluginSkipsThunderstoreMetadata(t *testing.T) {
	dest := t.TempDir()
	zipPath := filepath.Join(dest, "LobbyExpansion.zip")
	makeZip(t, zipPath, map[string]string{
		"manifest.json":            `{"name":"LobbyExpansion"}`,
		"icon.png":                 "png",
		"README.md":                "readme",
		"CHANGELOG.md":             "changelog",
		"GTFO.LobbyExpansion.dll":  "plugin-dll",
	})

	app := &App{}
	gotPath, err := app.InstallZipMod("gtfo-lobby-expansion", zipPath, dest, "BepInEx/plugins", "")
	if err != nil {
		t.Fatalf("InstallZipMod: %v", err)
	}

	wantPath := filepath.Join(dest, "BepInEx", "plugins", "GTFO.LobbyExpansion.dll")
	if gotPath != wantPath {
		t.Errorf("gotPath = %q, want %q", gotPath, wantPath)
	}

	data, err := os.ReadFile(wantPath)
	if err != nil {
		t.Fatalf("read extracted plugin: %v", err)
	}
	if string(data) != "plugin-dll" {
		t.Errorf("plugin content = %q, want %q", string(data), "plugin-dll")
	}

	pluginsDir := filepath.Join(dest, "BepInEx", "plugins")
	for _, meta := range []string{"manifest.json", "icon.png", "README.md", "CHANGELOG.md"} {
		if _, err := os.Stat(filepath.Join(pluginsDir, meta)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("expected Thunderstore metadata %q to be skipped", meta)
		}
	}

	if _, err := os.Stat(zipPath); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("expected source zip to be deleted after successful extraction")
	}
}

func TestInstallZipMod_SecurityAndEdgeCases(t *testing.T) {
	dest := t.TempDir()
	zipPath := filepath.Join(dest, "mod.zip")
	makeZip(t, zipPath, map[string]string{
		"BepInExPack_GTFO/winhttp.dll": "ok",
	})

	app := &App{}

	// Empty destFolder rejected.
	if _, err := app.InstallZipMod("m", zipPath, "  ", ".", ""); err == nil {
		t.Errorf("expected error for empty destFolder")
	}

	// Traversal and absolute extractTo rejected.
	for _, badTo := range []string{
		"../escape",
		`..\escape`,
		"a/../../escape",
		"/etc/evil",
		`\Windows\System32`,
		`C:\Windows`,
		"C:relative",
	} {
		if _, err := app.InstallZipMod("m", zipPath, dest, badTo, ""); err == nil {
			t.Errorf("InstallZipMod should reject extractTo=%q", badTo)
		}
	}

	// Invalid extractSubdir rejected.
	for _, badSub := range []string{"../bad", "a/../b", "./sub", "a//b", "bad\x00name"} {
		if _, err := app.InstallZipMod("m", zipPath, dest, ".", badSub); err == nil {
			t.Errorf("InstallZipMod should reject extractSubdir=%q", badSub)
		}
	}

	// Non-matching extractSubdir returns an error and preserves the source zip.
	if _, err := app.InstallZipMod("m", zipPath, dest, ".", "WrongPrefix"); err == nil || !strings.Contains(err.Error(), "no files matched") {
		t.Fatalf("expected no-files-matched error, got: %v", err)
	}
	if _, err := os.Stat(zipPath); err != nil {
		t.Errorf("source zip should not be deleted when extraction fails: %v", err)
	}

	// Zip-slip inside extractSubdir is still caught.
	evilZip := filepath.Join(dest, "evil.zip")
	makeZip(t, evilZip, map[string]string{
		"BepInExPack_GTFO/../escape.txt": "pwned",
	})
	if _, err := app.InstallZipMod("evil", evilZip, dest, ".", "BepInExPack_GTFO"); err == nil || !strings.Contains(err.Error(), "illegal path") {
		t.Fatalf("expected zip-slip error inside extractSubdir, got: %v", err)
	}
	if _, err := os.Stat(evilZip); err != nil {
		t.Errorf("evil zip should not be deleted on error: %v", err)
	}
}

func TestVerifyGameFile(t *testing.T) {
	root := t.TempDir()
	gtfoDir := filepath.Join(root, "GTFO")
	if err := os.MkdirAll(gtfoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	exePath := filepath.Join(gtfoDir, "GTFO.exe")
	if err := os.WriteFile(exePath, []byte("MZ"), 0o644); err != nil {
		t.Fatal(err)
	}

	app := &App{}

	// Existing regular file succeeds (including trimmed spaces).
	if err := app.VerifyGameFile(gtfoDir, "GTFO.exe"); err != nil {
		t.Errorf("expected nil for existing GTFO.exe, got: %v", err)
	}
	if err := app.VerifyGameFile(" "+gtfoDir+" ", " GTFO.exe "); err != nil {
		t.Errorf("expected nil for trimmed paths, got: %v", err)
	}

	// Empty relFile is a no-op even when destFolder is empty.
	if err := app.VerifyGameFile(gtfoDir, ""); err != nil {
		t.Errorf("expected nil for empty relFile, got: %v", err)
	}
	if err := app.VerifyGameFile("", "   "); err != nil {
		t.Errorf("expected nil for whitespace-only relFile, got: %v", err)
	}

	// Empty destFolder returns an error when relFile is set.
	if err := app.VerifyGameFile("   ", "GTFO.exe"); err == nil || !strings.Contains(err.Error(), "game folder is not set") {
		t.Errorf("expected game-folder-not-set error, got: %v", err)
	}

	// Missing file returns an error mentioning GTFO.exe.
	emptyDir := t.TempDir()
	if err := app.VerifyGameFile(emptyDir, "GTFO.exe"); err == nil || !strings.Contains(err.Error(), "GTFO.exe") {
		t.Errorf("expected missing-file error mentioning GTFO.exe, got: %v", err)
	}

	// Directory with the same name as the expected file is rejected.
	dirAsFileRoot := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dirAsFileRoot, "GTFO.exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := app.VerifyGameFile(dirAsFileRoot, "GTFO.exe"); err == nil || !strings.Contains(err.Error(), "GTFO.exe") {
		t.Errorf("expected error when GTFO.exe is a directory, got: %v", err)
	}

	// Traversal, absolute paths, dot, and control characters are rejected.
	for _, badRel := range []string{
		"../GTFO.exe",
		`..\GTFO.exe`,
		"sub/../../GTFO.exe",
		`C:\Games\GTFO\GTFO.exe`,
		"/etc/passwd",
		`\Windows\System32\cmd.exe`,
		".",
		"./",
		"./.",
		"GTFO\x00.exe",
		"GTFO.exe\x7f",
		"GTFO.exe\n",
	} {
		if err := app.VerifyGameFile(gtfoDir, badRel); err == nil {
			t.Errorf("VerifyGameFile should reject relFile=%q", badRel)
		}
	}

	// Control characters in destFolder are rejected.
	if err := app.VerifyGameFile(gtfoDir+"\x00", "GTFO.exe"); err == nil {
		t.Errorf("VerifyGameFile should reject destFolder with control characters")
	}
}

func TestExtractZipFile_RejectsSymlinks(t *testing.T) {
	dir := t.TempDir()
	zipPath := filepath.Join(dir, "symlink.zip")
	f, err := os.Create(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	hdr := &zip.FileHeader{Name: "link.txt", Method: zip.Deflate}
	hdr.SetMode(os.ModeSymlink | 0o777)
	w, err := zw.CreateHeader(hdr)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("../secret.txt"))
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()

	err = extractZipFile(zipPath, filepath.Join(dir, "out"), extractOptions{})
	if err == nil || !strings.Contains(err.Error(), "illegal symlink") {
		t.Fatalf("expected symlink rejection, got: %v", err)
	}
}

func TestValidateInstanceName_RejectsDotBeforeControlWhitespace(t *testing.T) {
	if _, err := validateInstanceName("RLCraft.\t"); err == nil {
		t.Errorf("expected trailing dot + tab to be rejected")
	}
	if _, err := validateInstanceName("RLCraft.\n"); err == nil {
		t.Errorf("expected trailing dot + newline to be rejected")
	}
}

func TestInstallMinecraftPack_RestoresModsOnOverwriteFailure(t *testing.T) {
	root := t.TempDir()
	existingMods := filepath.Join(root, "MyPack", ".minecraft", "mods")
	if err := os.MkdirAll(existingMods, 0o755); err != nil {
		t.Fatal(err)
	}
	origJar := filepath.Join(existingMods, "working.jar")
	if err := os.WriteFile(origJar, []byte("good-jar"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Build a zip that fails mid-extraction via a zip-slip entry.
	badZip := filepath.Join(root, "bad-update.zip")
	makeZip(t, badZip, map[string]string{
		"mods/new.jar":  "new",
		"../escape.txt": "evil",
	})

	app := &App{}
	if _, err := app.InstallMinecraftPack("mypack", badZip, "MyPack", "1.20.1", "forge", "47.4.0"); err == nil {
		t.Fatalf("expected overwrite extraction to fail")
	}
	got, err := os.ReadFile(origJar)
	if err != nil || string(got) != "good-jar" {
		t.Fatalf("expected original working.jar to be restored on failed overwrite, got %q err=%v", string(got), err)
	}
}

func TestInstallZipMod_MultiFileFlatPluginAndLeadingDotSlash(t *testing.T) {
	root := t.TempDir()
	gtfoDir := filepath.Join(root, "GTFO")
	zipPath := filepath.Join(root, "multi.zip")
	makeZip(t, zipPath, map[string]string{
		"./manifest.json": `{"name":"Multi"}`,
		"./MyPlugin.pdb":  "pdb",
		"./MyPlugin.dll":  "dll",
	})

	app := &App{}
	marker, err := app.InstallZipMod("multi", zipPath, gtfoDir, "BepInEx/plugins", "")
	if err != nil {
		t.Fatalf("InstallZipMod: %v", err)
	}
	wantMarker := filepath.Join(gtfoDir, "BepInEx", "plugins", "MyPlugin.dll")
	if marker != wantMarker {
		t.Errorf("marker = %q, want %q", marker, wantMarker)
	}
	if _, err := os.Stat(filepath.Join(gtfoDir, "BepInEx", "plugins", "manifest.json")); !os.IsNotExist(err) {
		t.Errorf("./manifest.json should be skipped")
	}

	// Zero matched files should not leave an empty target directory behind.
	emptyTarget := filepath.Join(root, "EmptyGame")
	noMatchZip := filepath.Join(root, "nomatch.zip")
	makeZip(t, noMatchZip, map[string]string{"other/a.txt": "a"})
	if _, err := app.InstallZipMod("nomatch", noMatchZip, emptyTarget, "sub/dir", "MissingSubdir"); err == nil {
		t.Fatalf("expected error on 0 matched files")
	}
	if _, err := os.Stat(filepath.Join(emptyTarget, "sub", "dir")); !os.IsNotExist(err) {
		t.Errorf("empty targetDir should not be created when 0 files match")
	}
}
