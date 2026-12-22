//go:build !windows

package main

import (
	"os/exec"
	"runtime"
)

func openFolderPlatform(cleanPath string) error {
	if runtime.GOOS == "darwin" {
		return exec.Command("open", cleanPath).Start()
	}
	return exec.Command("xdg-open", cleanPath).Start()
}
