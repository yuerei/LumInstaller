//go:build windows

package main

import (
	"context"
	"fmt"
	"os"
	"strconv"
)

// swapAndRelaunch replaces oldExe with newExe and relaunches, after the current
// process exits. A running .exe can't overwrite itself on Windows, so we spawn
// a detached PowerShell script (passing paths and PID via environment
// variables) that waits for this PID to exit, copies the new binary into place,
// launches it, and deletes itself.
func swapAndRelaunch(oldExe, newExe string) error {
	f, err := os.CreateTemp("", "LumInstaller-update-*.ps1")
	if err != nil {
		return fmt.Errorf("creating update script: %w", err)
	}
	scriptPath := f.Name()
	if _, err := f.WriteString(buildSwapScript()); err != nil {
		_ = f.Close()
		_ = os.Remove(scriptPath)
		return fmt.Errorf("writing update script: %w", err)
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(scriptPath)
		return fmt.Errorf("closing update script: %w", err)
	}

	// Launch the updater detached and hidden so it survives our exit.
	cmd := hiddenCommand(context.Background(), "powershell",
		"-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath)
	cmd.Env = append(os.Environ(),
		"LUM_OLD_EXE="+oldExe,
		"LUM_NEW_EXE="+newExe,
		"LUM_PID="+strconv.Itoa(os.Getpid()),
	)
	if err := cmd.Start(); err != nil {
		_ = os.Remove(scriptPath)
		return err
	}
	return nil
}
