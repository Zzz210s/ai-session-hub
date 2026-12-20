/**
 * 跑一条 CLI 命令并拿文本结果(带超时、不抛)。
 *
 * Windows 上工具多半是 `.cmd` 包装器:`execFile` 直跑会 `spawn EINVAL`(实测),
 * 所以统一经 **Git Bash 绝对路径**执行(`preflight-env` 已解决"裸 bash 落到 WSL"的坑)。
 */

import { execFile } from "node:child_process";
import { resolvePreflightShell } from "./preflight-env.ts";

export interface CliResult {
	ok: boolean;
	detail: string;
}

const MAX_OUTPUT = 4 * 1024 * 1024;

/** POSIX shell 单引号转义(供 Windows 上经 Git Bash 执行 `.cmd` 用) */
export function shellQuote(value: string): string {
	return `'${value.replace(/'/g, "'\\''")}'`;
}

export function runCliCommand(command: string, args: string[], timeoutMs = 30_000): Promise<CliResult> {
	return new Promise((resolve) => {
		const done = (error: Error | null, stdout: unknown, stderr: unknown) => {
			const out = `${String(stdout ?? "")}${String(stderr ?? "")}`.trim();
			if (error) resolve({ ok: false, detail: out || error.message });
			else resolve({ ok: true, detail: out });
		};
		try {
			if (process.platform === "win32") {
				const shell = resolvePreflightShell();
				if (!shell) {
					resolve({ ok: false, detail: "没找到 Git Bash(Windows 上 .cmd 需要它来执行)" });
					return;
				}
				const line = [command, ...args].map(shellQuote).join(" ");
				execFile(shell, ["-lc", line], { timeout: timeoutMs, windowsHide: true, maxBuffer: MAX_OUTPUT }, done);
				return;
			}
			execFile(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: MAX_OUTPUT }, done);
		} catch (error) {
			resolve({ ok: false, detail: String(error) });
		}
	});
}
