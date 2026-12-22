package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestDefaultGameFolder_PrefersElyWhenPresent(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)

	ely := filepath.Join(tmp, "ElyPrismLauncher", "instances")
	if err := os.MkdirAll(ely, 0o755); err != nil {
		t.Fatal(err)
	}

	app := &App{}
	got, err := app.DefaultGameFolder("Minecraft")
	if err != nil {
		t.Fatalf("DefaultGameFolder: %v", err)
	}
	if got != ely {
		t.Errorf("expected Ely instances %q, got %q", ely, got)
	}
}

func TestDefaultGameFolder_PrefersPrismOverFallbackWhenElyAbsent(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)

	prism := filepath.Join(tmp, "PrismLauncher", "instances")
	if err := os.MkdirAll(prism, 0o755); err != nil {
		t.Fatal(err)
	}

	app := &App{}
	got, err := app.DefaultGameFolder("Minecraft")
	if err != nil {
		t.Fatalf("DefaultGameFolder: %v", err)
	}
	if got != prism {
		t.Errorf("expected Prism instances %q, got %q", prism, got)
	}
}

func TestDefaultGameFolder_FallsBackToPrismWithoutCreatingDir(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("APPDATA", tmp)

	app := &App{}
	got, err := app.DefaultGameFolder("Minecraft")
	if err != nil {
		t.Fatalf("DefaultGameFolder: %v", err)
	}
	want := filepath.Join(tmp, "PrismLauncher", "instances")
	if got != want {
		t.Errorf("expected fallback %q, got %q", want, got)
	}
	// Fallback must NOT be created eagerly (otherwise PrismLauncher is falsely detected).
	if _, err := os.Stat(got); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("fallback folder should not be created eagerly; stat err = %v", err)
	}
	if _, err := os.Stat(filepath.Join(tmp, "PrismLauncher")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("PrismLauncher parent dir should not be created; stat err = %v", err)
	}
	if app.IsPrismLauncherInstalled() {
		t.Errorf("IsPrismLauncherInstalled should stay false after DefaultGameFolder")
	}
}

func TestDefaultGameFolder_UnknownGame(t *testing.T) {
	app := &App{}
	got, err := app.DefaultGameFolder("GTA V")
	if err != nil {
		t.Fatalf("DefaultGameFolder: %v", err)
	}
	if got != "" {
		t.Errorf("expected empty default for unknown game, got %q", got)
	}
}

func TestDefaultGameFolder_GTFOOnlyReturnsExistingDir(t *testing.T) {
	app := &App{}
	got, err := app.DefaultGameFolder("GTFO")
	if err != nil {
		t.Fatalf("DefaultGameFolder(GTFO): %v", err)
	}
	if got != "" {
		info, statErr := os.Stat(got)
		if statErr != nil || !info.IsDir() {
			t.Errorf("DefaultGameFolder(GTFO) returned non-existent dir %q: %v", got, statErr)
		}
	}
}
