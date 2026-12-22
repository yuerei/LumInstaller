package main

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const (
	defaultMaxZipEntryBytes int64 = 256 << 20 // 256 MiB per archive entry
	defaultMaxZipTotalBytes int64 = 2 << 30   // 2 GiB cumulative per archive
)

// extractOptions configures generic zip extraction behavior.
type extractOptions struct {
	skip          func(name string) bool
	onProgress    func(extracted, total int)
	onExtracted   func(relPath string, isDir bool)
	stripPrefix   string
	maxEntryBytes int64
	maxTotalBytes int64
}

// InstallProgress is emitted on "install:progress" while a modpack is being
// extracted into a PrismLauncher instance.
type InstallProgress struct {
	ModID     string  `json:"modId"`
	Extracted int     `json:"extracted"`
	Total     int     `json:"total"`
	Percent   float64 `json:"percent"`
	Done      bool    `json:"done"`
	Message   string  `json:"message"`
}

// serverOnlyFiles are files/dirs that only make sense for a dedicated server.
// They are harmless but cluttering in a client instance, so we skip them.
// Keys are matched case-insensitively against the entry's root path element.
var serverOnlyFiles = map[string]bool{
	"server.properties": true,
	"for servers only - set these in server.properties.txt": true,
	"eula.txt":            true,
	"start.bat":           true,
	"start.sh":            true,
	"server-icon.png":     true,
	"ops.json":            true,
	"whitelist.json":      true,
	"banned-ips.json":     true,
	"banned-players.json": true,
	"usercache.json":      true,
}

func isServerOnly(name string) bool {
	// Only consider top-level files (no path separator) for server-only pruning,
	// so we don't accidentally drop a legitimately-named file deep in config/.
	if strings.ContainsAny(name, "/\\") {
		return false
	}
	return serverOnlyFiles[strings.ToLower(name)]
}

// thunderstoreMetaFiles are top-level Thunderstore package metadata files
// skipped when extracting plugin zips directly into a shared plugins folder.
var thunderstoreMetaFiles = map[string]bool{
	"manifest.json": true,
	"icon.png":      true,
	"readme.md":     true,
	"changelog.md":  true,
}

func isThunderstoreMetadata(name string) bool {
	if strings.ContainsAny(name, "/\\") {
		return false
	}
	return thunderstoreMetaFiles[strings.ToLower(name)]
}

// resolveExtractDir validates extractTo as a relative subpath within destFolder
// and returns the resolved target directory. Empty or "." resolves to destFolder.
func resolveExtractDir(destFolder, extractTo string) (string, error) {
	if strings.TrimSpace(destFolder) == "" {
		return "", fmt.Errorf("destination folder is required")
	}
	for _, r := range extractTo {
		if r < 0x20 || r == 0x7f {
			return "", fmt.Errorf("extractTo contains invalid control characters")
		}
	}

	destAbs, err := filepath.Abs(destFolder)
	if err != nil {
		return "", fmt.Errorf("cannot resolve destination folder: %w", err)
	}

	trimmed := strings.TrimSpace(extractTo)
	if trimmed == "" || trimmed == "." {
		return filepath.Clean(destFolder), nil
	}
	if strings.HasPrefix(trimmed, "/") || strings.HasPrefix(trimmed, "\\") {
		return "", fmt.Errorf("extractTo must be a relative path")
	}
	if len(trimmed) >= 2 && trimmed[1] == ':' &&
		((trimmed[0] >= 'a' && trimmed[0] <= 'z') || (trimmed[0] >= 'A' && trimmed[0] <= 'Z')) {
		return "", fmt.Errorf("extractTo must not include a drive prefix")
	}
	if filepath.IsAbs(trimmed) || filepath.VolumeName(trimmed) != "" {
		return "", fmt.Errorf("extractTo must be a relative path")
	}

	norm := strings.ReplaceAll(trimmed, "\\", "/")
	for _, seg := range strings.Split(norm, "/") {
		if seg == ".." {
			return "", fmt.Errorf("extractTo escapes destination folder")
		}
	}

	target := filepath.Join(destFolder, filepath.FromSlash(norm))
	targetAbs, err := filepath.Abs(target)
	if err != nil {
		return "", fmt.Errorf("cannot resolve extract path: %w", err)
	}
	prefix := destAbs
	if !strings.HasSuffix(prefix, string(os.PathSeparator)) {
		prefix += string(os.PathSeparator)
	}
	if targetAbs != destAbs && !strings.HasPrefix(targetAbs, prefix) {
		return "", fmt.Errorf("extractTo escapes destination folder")
	}
	return target, nil
}

// VerifyGameFile checks that relFile exists as a non-directory file inside
// destFolder before installing mods. Empty relFile is a no-op (returns nil).
func (a *App) VerifyGameFile(destFolder, relFile string) error {
	for _, r := range relFile {
		if r < 0x20 || r == 0x7f {
			return fmt.Errorf("file path contains invalid control characters")
		}
	}
	relFile = strings.TrimSpace(relFile)
	if relFile == "" {
		return nil
	}

	for _, r := range destFolder {
		if r < 0x20 || r == 0x7f {
			return fmt.Errorf("game folder contains invalid control characters")
		}
	}
	destFolder = strings.TrimSpace(destFolder)
	if destFolder == "" {
		return fmt.Errorf("game folder is not set")
	}

	target, err := resolveExtractDir(destFolder, relFile)
	if err != nil {
		return err
	}
	destAbs, err := filepath.Abs(destFolder)
	if err != nil {
		return fmt.Errorf("cannot resolve game folder: %w", err)
	}
	targetAbs, err := filepath.Abs(target)
	if err != nil {
		return fmt.Errorf("cannot resolve game file path: %w", err)
	}
	if targetAbs == destAbs {
		return fmt.Errorf("invalid game file path %q", relFile)
	}

	info, err := os.Stat(target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("%s not found in %q — select the game folder in Settings", relFile, destFolder)
		}
		return fmt.Errorf("checking %s: %w", relFile, err)
	}
	if info.IsDir() {
		return fmt.Errorf("%s not found in %q — select the game folder in Settings", relFile, destFolder)
	}
	return nil
}

// validateExtractSubdir normalizes an optional archive subdirectory prefix
// (e.g. "BepInExPack_GTFO") and rejects empty/dot/traversal segments or control chars.
func validateExtractSubdir(raw string) (string, error) {
	for _, r := range raw {
		if r < 0x20 || r == 0x7f {
			return "", fmt.Errorf("extractSubdir contains invalid control characters")
		}
	}
	norm := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	norm = strings.Trim(norm, "/")
	if norm == "" {
		return "", nil
	}
	for _, seg := range strings.Split(norm, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return "", fmt.Errorf("invalid extractSubdir %q", raw)
		}
	}
	return norm, nil
}

// validateInstanceName validates a PrismLauncher instance folder name,
// rejecting empty names, dot segments, Windows-illegal characters, control
// characters, and trailing dots/spaces.
func validateInstanceName(raw string) (string, error) {
	for _, r := range raw {
		if r < 0x20 || r == 0x7f {
			return "", fmt.Errorf("instance name contains invalid control characters")
		}
	}
	if strings.TrimSpace(raw) == "" {
		return "", fmt.Errorf("instance name is required")
	}
	if strings.HasSuffix(raw, ".") || strings.HasSuffix(raw, " ") {
		return "", fmt.Errorf("instance name cannot end with a dot or space")
	}
	name := strings.TrimSpace(raw)
	if strings.HasSuffix(name, ".") {
		return "", fmt.Errorf("instance name cannot end with a dot or space")
	}
	if name == "." || name == ".." {
		return "", fmt.Errorf("invalid instance name %q", name)
	}
	if strings.ContainsAny(name, `/\:*?"<>|`) {
		return "", fmt.Errorf("instance name contains invalid characters")
	}
	return name, nil
}

// resolveInstanceDir validates instanceName and ensures the resolved instance
// directory stays strictly inside instancesRoot.
func resolveInstanceDir(instancesRoot, instanceName string) (string, string, error) {
	if strings.TrimSpace(instancesRoot) == "" {
		return "", "", fmt.Errorf("instances root is required")
	}
	name, err := validateInstanceName(instanceName)
	if err != nil {
		return "", "", err
	}
	rootAbs, err := filepath.Abs(instancesRoot)
	if err != nil {
		return "", "", fmt.Errorf("cannot resolve instances root: %w", err)
	}
	target := filepath.Join(instancesRoot, name)
	targetAbs, err := filepath.Abs(target)
	if err != nil {
		return "", "", fmt.Errorf("cannot resolve instance path: %w", err)
	}
	prefix := rootAbs
	if !strings.HasSuffix(prefix, string(os.PathSeparator)) {
		prefix += string(os.PathSeparator)
	}
	if targetAbs == rootAbs || !strings.HasPrefix(targetAbs, prefix) {
		return "", "", fmt.Errorf("instance name escapes instances folder")
	}
	return target, name, nil
}

func normalizeLoader(loader string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(loader)) {
	case "", "forge":
		return "forge", nil
	case "fabric":
		return "fabric", nil
	default:
		return "", fmt.Errorf("unsupported mod loader %q", loader)
	}
}

func (a *App) minecraftExtractOptions(modID string) extractOptions {
	return extractOptions{
		skip: isServerOnly,
		onProgress: func(extracted, total int) {
			a.emitInstall(modID, extracted, total, false, "Extracting…")
		},
	}
}

// InstallMinecraftPack turns a downloaded CurseForge/server-pack zip into a
// usable PrismLauncher instance:
//
//	instances/<instanceName>/
//	├── instance.cfg
//	├── mmc-pack.json        (pins Minecraft + Forge/Fabric)
//	└── .minecraft/          (the extracted pack contents)
//
// The source zip is deleted on success. mcVersion pins Minecraft; loader is
// "forge" (default when empty) or "fabric", and loaderVersion pins that loader.
// If loaderVersion is empty, only Minecraft is pinned (vanilla). On success it
// returns the created instance directory.
func (a *App) InstallMinecraftPack(modID, zipPath, instanceName, mcVersion, loader, loaderVersion string) (string, error) {
	mcVersion = strings.TrimSpace(mcVersion)
	if mcVersion == "" {
		return "", fmt.Errorf("minecraft version is required")
	}
	normalizedLoader, err := normalizeLoader(loader)
	if err != nil {
		return "", err
	}

	// The zip was downloaded into the user's chosen Minecraft folder, which is
	// a launcher's "instances" directory (PrismLauncher or Ely PrismLauncher).
	// Create the instance alongside the zip so we honor whichever launcher the
	// user picked, rather than assuming PrismLauncher.
	instancesRoot := filepath.Dir(zipPath)
	instanceDir, cleanName, err := resolveInstanceDir(instancesRoot, instanceName)
	if err != nil {
		return "", err
	}

	// Open and validate the zip BEFORE creating or mutating any instance dir.
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		return "", fmt.Errorf("cannot open archive: %w", err)
	}
	zipClosed := false
	closeZip := func() {
		if !zipClosed {
			_ = r.Close()
			zipClosed = true
		}
	}
	defer closeZip()

	_, statErr := os.Stat(instanceDir)
	existedBefore := statErr == nil
	if statErr != nil && !errors.Is(statErr, os.ErrNotExist) {
		return "", fmt.Errorf("checking instance folder: %w", statErr)
	}

	mcDir := filepath.Join(instanceDir, ".minecraft")
	if err := os.MkdirAll(mcDir, 0o755); err != nil {
		return "", fmt.Errorf("cannot create instance folder: %w", err)
	}

	modsDir := filepath.Join(mcDir, "mods")
	var modsBackup string
	succeeded := false
	defer func() {
		if !succeeded {
			if !existedBefore {
				_ = os.RemoveAll(instanceDir)
			} else if modsBackup != "" {
				_ = os.RemoveAll(modsDir)
				_ = os.Rename(modsBackup, modsDir)
			}
		} else if modsBackup != "" {
			_ = os.RemoveAll(modsBackup)
		}
	}()

	// On overwrite/update, move existing .minecraft/mods aside so stale jars
	// don't cause duplicate-mod crashes, while allowing rollback on failure.
	if existedBefore {
		if _, err := os.Stat(modsDir); err == nil {
			backupDir := filepath.Join(mcDir, fmt.Sprintf(".mods-backup-%d", time.Now().UnixNano()))
			if err := os.Rename(modsDir, backupDir); err != nil {
				return "", fmt.Errorf("backing up existing mods folder: %w", err)
			}
			modsBackup = backupDir
		} else if !errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("checking existing mods folder: %w", err)
		}
	}

	if err := extractZipReader(r, mcDir, a.minecraftExtractOptions(modID)); err != nil {
		return "", err
	}
	a.emitInstall(modID, len(r.File), len(r.File), false, "Writing instance metadata…")

	if err := writeInstanceCfg(instanceDir, cleanName); err != nil {
		return "", fmt.Errorf("writing instance.cfg: %w", err)
	}
	if err := writeMMCPack(instanceDir, mcVersion, normalizedLoader, loaderVersion); err != nil {
		return "", fmt.Errorf("writing mmc-pack.json: %w", err)
	}

	succeeded = true
	// Close the zip handle before removing it (required on Windows).
	closeZip()

	// Clean up the source zip now that extraction succeeded.
	if err := os.Remove(zipPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		// Non-fatal: the instance is already usable.
		if a.ctx != nil {
			runtime.LogWarningf(a.ctx, "could not delete source zip: %v", err)
		}
	}

	a.emitInstall(modID, 1, 1, true, "Instance ready")
	return instanceDir, nil
}

// InstallZipMod extracts a downloaded zip archive into destFolder (or a relative
// extractTo subdirectory inside it), optionally stripping an archive extractSubdir
// prefix. When extractSubdir is empty, top-level Thunderstore metadata files are
// skipped so plugin zips do not overwrite each other's metadata. On success the
// source zip is deleted and a marker path inside targetDir is returned for
// installed-mod tracking and reconciliation.
func (a *App) InstallZipMod(modID, zipPath, destFolder, extractTo, extractSubdir string) (string, error) {
	targetDir, err := resolveExtractDir(destFolder, extractTo)
	if err != nil {
		return "", err
	}
	subdir, err := validateExtractSubdir(extractSubdir)
	if err != nil {
		return "", err
	}

	// Open and validate the zip BEFORE creating targetDir.
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		return "", fmt.Errorf("cannot open archive: %w", err)
	}
	zipClosed := false
	closeZip := func() {
		if !zipClosed {
			_ = r.Close()
			zipClosed = true
		}
	}
	defer closeZip()

	var fileCount int
	var singleFile string
	var firstDLL string
	topDirs := make(map[string]bool)
	var bepInExDir string

	opts := extractOptions{
		stripPrefix: subdir,
		onProgress: func(extracted, total int) {
			a.emitInstall(modID, extracted, total, false, "Extracting…")
		},
		onExtracted: func(relPath string, isDir bool) {
			clean := strings.Trim(strings.ReplaceAll(filepath.ToSlash(relPath), "\\", "/"), "/")
			for strings.HasPrefix(clean, "./") {
				clean = strings.TrimPrefix(clean, "./")
			}
			if clean == "" || clean == "." {
				return
			}
			var top string
			if idx := strings.Index(clean, "/"); idx > 0 {
				top = clean[:idx]
			} else if isDir {
				top = clean
			}
			if top != "" && top != "." {
				topDirs[top] = true
				if strings.EqualFold(top, "BepInEx") && bepInExDir == "" {
					bepInExDir = top
				}
			}
			if !isDir {
				fileCount++
				relOS := filepath.FromSlash(clean)
				if fileCount == 1 {
					singleFile = relOS
				}
				if firstDLL == "" && strings.HasSuffix(strings.ToLower(clean), ".dll") {
					firstDLL = relOS
				}
			}
		},
	}
	if subdir == "" {
		opts.skip = isThunderstoreMetadata
	}

	if err := extractZipReader(r, targetDir, opts); err != nil {
		return "", err
	}
	if fileCount == 0 {
		return "", fmt.Errorf("no files matched inside archive")
	}

	// Close the zip handle before removing it (required on Windows).
	closeZip()
	if err := os.Remove(zipPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		if a.ctx != nil {
			runtime.LogWarningf(a.ctx, "could not delete source zip: %v", err)
		}
	}

	markerPath := targetDir
	if fileCount == 1 {
		markerPath = filepath.Join(targetDir, singleFile)
	} else if bepInExDir != "" {
		markerPath = filepath.Join(targetDir, bepInExDir)
	} else if len(topDirs) == 1 {
		for dir := range topDirs {
			markerPath = filepath.Join(targetDir, dir)
		}
	} else if firstDLL != "" {
		markerPath = filepath.Join(targetDir, firstDLL)
	} else if singleFile != "" {
		markerPath = filepath.Join(targetDir, singleFile)
	}

	a.emitInstall(modID, 1, 1, true, "Installed")
	return markerPath, nil
}

// extractZipFile safely unpacks src into destDir using opts.
func extractZipFile(src, destDir string, opts extractOptions) error {
	r, err := zip.OpenReader(src)
	if err != nil {
		return fmt.Errorf("cannot open archive: %w", err)
	}
	defer r.Close()
	return extractZipReader(r, destDir, opts)
}

func extractZipReader(r *zip.ReadCloser, destDir string, opts extractOptions) error {
	maxEntry := opts.maxEntryBytes
	if maxEntry <= 0 {
		maxEntry = defaultMaxZipEntryBytes
	}
	maxTotal := opts.maxTotalBytes
	if maxTotal <= 0 {
		maxTotal = defaultMaxZipTotalBytes
	}

	// Resolve destDir to an absolute, cleaned path for the containment check.
	destAbs, err := filepath.Abs(destDir)
	if err != nil {
		return fmt.Errorf("cannot resolve destination: %w", err)
	}
	destPrefix := destAbs
	if !strings.HasSuffix(destPrefix, string(os.PathSeparator)) {
		destPrefix += string(os.PathSeparator)
	}

	stripPrefix := strings.Trim(strings.ReplaceAll(filepath.ToSlash(opts.stripPrefix), "\\", "/"), "/")

	var totalWritten int64
	total := len(r.File)
	lastEmit := time.Now()
	for i, f := range r.File {
		relName := strings.ReplaceAll(filepath.ToSlash(f.Name), "\\", "/")
		for strings.HasPrefix(relName, "./") {
			relName = strings.TrimPrefix(relName, "./")
		}
		if stripPrefix != "" {
			norm := strings.TrimLeft(relName, "/")
			if norm == stripPrefix || !strings.HasPrefix(norm, stripPrefix+"/") {
				continue
			}
			relName = strings.TrimLeft(strings.TrimPrefix(norm, stripPrefix+"/"), "/")
			if relName == "" {
				continue
			}
		}

		if opts.skip != nil && opts.skip(relName) {
			continue
		}

		if f.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("illegal symlink in archive: %q", f.Name)
		}

		// Zip-slip guard: the resolved target must stay inside destDir.
		target := filepath.Join(destAbs, filepath.FromSlash(relName))
		if target != destAbs && !strings.HasPrefix(target, destPrefix) {
			return fmt.Errorf("illegal path in archive: %q", f.Name)
		}

		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return fmt.Errorf("mkdir %q: %w", f.Name, err)
			}
			if opts.onExtracted != nil {
				opts.onExtracted(relName, true)
			}
			continue
		}
		if target == destAbs {
			return fmt.Errorf("illegal path in archive: %q", f.Name)
		}

		n, err := extractFile(f, target, maxEntry, maxTotal-totalWritten)
		if err != nil {
			return err
		}
		totalWritten += n
		if opts.onExtracted != nil {
			opts.onExtracted(relName, false)
		}

		if opts.onProgress != nil && time.Since(lastEmit) > 100*time.Millisecond {
			opts.onProgress(i+1, total)
			lastEmit = time.Now()
		}
	}
	return nil
}

// extractFile writes a single zip entry to target, enforcing explicit per-entry
// and remaining-archive byte caps without trusting f.UncompressedSize64.
func extractFile(f *zip.File, target string, maxEntry, remainingTotal int64) (int64, error) {
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return 0, fmt.Errorf("mkdir for %q: %w", f.Name, err)
	}

	rc, err := f.Open()
	if err != nil {
		return 0, fmt.Errorf("open %q in archive: %w", f.Name, err)
	}
	defer rc.Close()

	limit := maxEntry
	if remainingTotal < limit {
		limit = remainingTotal
	}
	if limit < 0 {
		limit = 0
	}

	out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, f.Mode()|0o200)
	if err != nil {
		return 0, fmt.Errorf("create %q: %w", target, err)
	}
	closed := false
	defer func() {
		if !closed {
			_ = out.Close()
		}
	}()

	// Copy at most limit+1 bytes so exceeding the cap returns an explicit error
	// instead of silently truncating the extracted file.
	n, copyErr := io.Copy(out, io.LimitReader(rc, limit+1))
	if copyErr != nil {
		_ = out.Close()
		closed = true
		_ = os.Remove(target)
		return 0, fmt.Errorf("extracting %q: %w", f.Name, copyErr)
	}
	if n > limit {
		_ = out.Close()
		closed = true
		_ = os.Remove(target)
		return 0, fmt.Errorf("archive entry %q exceeds maximum allowed size", f.Name)
	}
	closed = true
	if err := out.Close(); err != nil {
		return 0, fmt.Errorf("closing %q: %w", target, err)
	}
	return n, nil
}

// writeInstanceCfg writes a minimal PrismLauncher instance.cfg.
func writeInstanceCfg(instanceDir, name string) error {
	cfg := "InstanceType=OneSix\n" +
		"name=" + name + "\n" +
		"iconKey=default\n"
	return os.WriteFile(filepath.Join(instanceDir, "instance.cfg"), []byte(cfg), 0o644)
}

// mmcComponent is one entry in mmc-pack.json's component list.
type mmcComponent struct {
	UID            string `json:"uid"`
	Version        string `json:"version"`
	Important      bool   `json:"important,omitempty"`
	CachedName     string `json:"cachedName,omitempty"`
	DependencyOnly bool   `json:"dependencyOnly,omitempty"`
}

type mmcPack struct {
	Components    []mmcComponent `json:"components"`
	FormatVersion int            `json:"formatVersion"`
}

// writeMMCPack writes mmc-pack.json pinning Minecraft and the chosen mod loader.
// loader is "forge" (default when empty) or "fabric"; loaderVersion pins that
// loader. If loaderVersion is empty, only Minecraft is pinned (a vanilla
// instance). Unknown loader names return an error.
func writeMMCPack(instanceDir, mcVersion, loader, loaderVersion string) error {
	mcVersion = strings.TrimSpace(mcVersion)
	normalizedLoader, err := normalizeLoader(loader)
	if err != nil {
		return err
	}

	components := []mmcComponent{
		{
			UID:        "net.minecraft",
			Version:    mcVersion,
			Important:  true,
			CachedName: "Minecraft",
		},
	}

	loaderVersion = strings.TrimSpace(loaderVersion)
	if loaderVersion != "" {
		switch normalizedLoader {
		case "fabric":
			// Fabric needs the intermediary mappings (pinned to the MC version,
			// as a dependency) plus the Fabric loader itself.
			components = append(components,
				mmcComponent{
					UID:            "net.fabricmc.intermediary",
					Version:        mcVersion,
					CachedName:     "Intermediary Mappings",
					DependencyOnly: true,
				},
				mmcComponent{
					UID:        "net.fabricmc.fabric-loader",
					Version:    loaderVersion,
					CachedName: "Fabric Loader",
				},
			)
		case "forge":
			components = append(components, mmcComponent{
				UID:        "net.minecraftforge",
				Version:    loaderVersion,
				CachedName: "Forge",
			})
		}
	}

	pack := mmcPack{
		Components:    components,
		FormatVersion: 1,
	}
	data, err := json.MarshalIndent(pack, "", "    ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(instanceDir, "mmc-pack.json"), data, 0o644)
}

func (a *App) emitInstall(modID string, extracted, total int, done bool, msg string) {
	if a.ctx == nil {
		return
	}
	var percent float64
	if total > 0 {
		percent = float64(extracted) / float64(total) * 100
	}
	runtime.EventsEmit(a.ctx, "install:progress", InstallProgress{
		ModID:     modID,
		Extracted: extracted,
		Total:     total,
		Percent:   percent,
		Done:      done,
		Message:   msg,
	})
}
