//go:build !windows

package main

import (
	"context"
	"os/exec"
)

// hiddenCommand on non-Windows platforms is a plain exec.CommandContext;
// there is no console window to hide.
func hiddenCommand(ctx context.Context, name string, args ...string) *exec.Cmd {
	if ctx == nil {
		ctx = context.Background()
	}
	return exec.CommandContext(ctx, name, args...)
}
