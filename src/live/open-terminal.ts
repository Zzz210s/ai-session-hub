/**
 * 按平台分发"在新终端窗口打开":Linux 用 $TERMINAL / tmux,macOS 用 Terminal.app / tmux。
 */

import { openInNewTerminal as openInNewTerminalLinux } from "./linux-focus.ts";
import { openInNewTerminalMac } from "./macos-focus.ts";

export async function openInNewTerminal(command: string, cwd: string): Promise<{ ok: boolean; detail: string }> {
	if (process.platform === "darwin") return openInNewTerminalMac(command, cwd);
	return openInNewTerminalLinux(command, cwd);
}
