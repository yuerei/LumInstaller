package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// InstalledMod is a persisted record of something the user installed, so the
// app can reflect installed state across restarts.
type InstalledMod struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Game         string `json:"game"`
	Version      string `json:"version,omitempty"`
	Loader       string `json:"loader,omitempty"`
	Minecraft    string `json:"minecraft,omitempty"`
	InstanceName string `json:"instanceName,omitempty"`
	// Path is the install location (instance dir for modpacks, else the file/folder).
	Path string `json:"path,omitempty"`
	// InstalledAt is an RFC3339 timestamp of the last successful install.
	InstalledAt string `json:"installedAt"`
}

// installedStore guards concurrent access to installed.json.
var installedStore sync.Mutex

func installedPath() (string, error) {
	dir, err := appDataDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "installed.json"), nil
}

// GetInstalledMods returns all persisted install records (empty slice if none).
func (a *App) GetInstalledMods() ([]InstalledMod, error) {
	installedStore.Lock()
	defer installedStore.Unlock()
	return readInstalled()
}

// readInstalled loads the records without locking (callers hold the lock).
func readInstalled() ([]InstalledMod, error) {
	path, err := installedPath()
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []InstalledMod{}, nil
		}
		return nil, err
	}
	var mods []InstalledMod
	if err := json.Unmarshal(data, &mods); err != nil {
		// A corrupt file shouldn't brick the app; start fresh.
		return []InstalledMod{}, nil
	}
	if mods == nil {
		mods = []InstalledMod{}
	}
	return mods, nil
}

// writeInstalled persists records atomically (write temp + rename).
func writeInstalled(mods []InstalledMod) error {
	path, err := installedPath()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(mods, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(path, data, 0o644)
}

// RecordInstalledMod persists an install record from the frontend after a
// successful install/download. All fields except id are optional metadata.
func (a *App) RecordInstalledMod(id, name, game, version, loader, minecraft, instanceName, path string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return fmt.Errorf("id is required")
	}

	installedStore.Lock()
	defer installedStore.Unlock()

	mods, err := readInstalled()
	if err != nil {
		return err
	}
	rec := InstalledMod{
		ID:           id,
		Name:         name,
		Game:         game,
		Version:      version,
		Loader:       loader,
		Minecraft:    minecraft,
		InstanceName: instanceName,
		Path:         path,
		InstalledAt:  time.Now().UTC().Format(time.RFC3339),
	}

	replaced := false
	for i := range mods {
		if mods[i].ID == rec.ID {
			mods[i] = rec
			replaced = true
			break
		}
	}
	if !replaced {
		mods = append(mods, rec)
	}
	return writeInstalled(mods)
}

// RemoveInstalled deletes a record by id (no error if it wasn't present).
func (a *App) RemoveInstalled(id string) error {
	installedStore.Lock()
	defer installedStore.Unlock()

	mods, err := readInstalled()
	if err != nil {
		return err
	}
	out := mods[:0]
	for _, m := range mods {
		if m.ID != id {
			out = append(out, m)
		}
	}
	return writeInstalled(out)
}

// InstanceExists reports whether a PrismLauncher instance folder already exists
// for the given instance name inside instancesRoot. Used to warn before an
// overwrite. instancesRoot is the user's chosen Minecraft folder.
func (a *App) InstanceExists(instancesRoot, instanceName string) bool {
	dir, _, err := resolveInstanceDir(instancesRoot, instanceName)
	if err != nil {
		return false
	}
	info, err := os.Stat(dir)
	return err == nil && info.IsDir()
}

// ReconcileInstalled drops records whose on-disk install location no longer
// exists (e.g. the user deleted the instance or mod file). It returns the
// surviving records. Records with an empty Path, existing regular files or
// directories, or paths that hit transient stat errors are kept.
func (a *App) ReconcileInstalled() ([]InstalledMod, error) {
	installedStore.Lock()
	defer installedStore.Unlock()

	mods, err := readInstalled()
	if err != nil {
		return nil, err
	}

	kept := make([]InstalledMod, 0, len(mods))
	changed := false
	for _, m := range mods {
		if m.Path == "" {
			kept = append(kept, m) // nothing to verify; keep it
			continue
		}
		if _, statErr := os.Stat(m.Path); errors.Is(statErr, os.ErrNotExist) {
			changed = true // path gone -> prune
			continue
		}
		kept = append(kept, m)
	}

	if changed {
		if err := writeInstalled(kept); err != nil {
			return nil, err
		}
	}
	return kept, nil
}
