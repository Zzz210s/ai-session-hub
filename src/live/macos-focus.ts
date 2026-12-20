/**
 * macOS 窗口聚焦与新开终端:优先 osascript + System Events,失败时退回 open -a。
 *
 * 拿不到辅助功能/自动化权限时给出明确提示,不假装成功。
 */

import { spawn } from "node:child_process";
import { run } from "./exec.ts";

type FocusResult = { ok: boolean; detail: string };

function permissionHint(text: string): string | undefined {
	if (/not authori[sz]ed|assistive|辅助功能|-1743|-25211/i.test(text)) {
		return "macOS 需要为终端开启「辅助功能」/「自动化」权限后才能聚焦窗口";
	}
	return undefined;
}

/** 聚焦指定应用进程(pid 来自 GUI 探测的 hwnd 槽);没有 pid 时按标题找窗口 */
export async function focusWindowMac(title: string, handle?: string): Promise<FocusResult> {
	const pid = (handle ?? "").trim();
	if (/^\d+$/.test(pid)) {
		const activated = await run("osascript", [
			"-e",
			`tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`,
		]);
		if (activated.ok) return { ok: true, detail: `已聚焦窗口(pid ${pid})` };
		if (activated.error) {
			const hint = permissionHint(activated.error);
			if (hint) return { ok: false, detail: hint };
		}
	}

	const needle = title.trim();
	if (!needle) return { ok: false, detail: "没有可匹配的窗口标题(会话名/心跳缺失)" };
	const script = [
		"on run argv",
		"\tset needle to item 1 of argv",
		'\ttell application "System Events"',
		"\t\trepeat with p in (every process whose background only is false)",
		"\t\t\ttry",
		"\t\t\t\trepeat with w in windows of p",
		"\t\t\t\t\tif (name of w as text) contains needle then",
		"\t\t\t\t\t\tset frontmost of p to true",
		'\t\t\t\t\t\ttry',
		'\t\t\t\t\t\t\tperform action "AXRaise" of w',
		"\t\t\t\t\t\tend try",
		'\t\t\t\t\t\treturn "OK"',
		"\t\t\t\t\tend if",
		"\t\t\t\tend repeat",
		"\t\t\ton error",
		"\t\t\tend try",
		"\t\tend repeat",
		"\tend tell",
		'\treturn "NOT_FOUND"',
		"end run",
	].join("\n");
	const found = await run("osascript", ["-e", script, needle], 8000);
	if (found.ok && found.out.trim() === "OK") return { ok: true, detail: `已聚焦窗口:${needle}` };
	if (!found.ok && found.error) {
		const hint = permissionHint(found.error);
		if (hint) return { ok: false, detail: hint };
	}
	// 兜底:按应用名激活(标题就是应用名时有效;不需要辅助功能权限)
	const opened = await run("open", ["-a", needle], 5000);
	if (opened.ok) return { ok: true, detail: `已激活应用:${needle}` };
	return { ok: false, detail: `macOS 没找到标题含「${needle}」的窗口或同名应用` };
}

/** 在 Terminal.app 新窗口执行命令;有 tmux 时优先复用 tmux 新窗口 */
export async function openInNewTerminalMac(command: string, cwd: string): Promise<FocusResult> {
	if (process.env.TMUX) {
		try {
			const child = spawn("tmux", ["new-window", "-c", cwd, command], { detached: true, stdio: "ignore" });
			child.unref();
			return { ok: true, detail: "已在 tmux 新窗口打开" };
		} catch (error) {
			return { ok: false, detail: `tmux 启动失败:${error instanceof Error ? error.message : String(error)}` };
		}
	}
	const script = [
		"on run argv",
		"\tset cmd to item 1 of argv",
		'\ttell application "Terminal"',
		"\t\tactivate",
		"\t\tdo script cmd in (make new window)",
		"\tend tell",
		"end run",
	].join("\n");
	const result = await run("osascript", ["-e", script, command], 8000);
	if (result.ok) return { ok: true, detail: "已在 Terminal 新窗口打开" };
	const hint = permissionHint(result.error ?? result.out);
	return {
		ok: false,
		detail: hint ?? `Terminal 启动失败:${(result.error ?? "osascript 无响应").trim()}(可按 C 复制命令手贴)`,
	};
}
