//go:build windows

package main

import "os/exec"

func openFolderPlatform(cleanPath string) error {
	return exec.Command("explorer.exe", cleanPath).Start()
}
