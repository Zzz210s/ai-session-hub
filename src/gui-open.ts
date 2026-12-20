/**
 * GUI 会话的"打开"动作:Zed / DeepSeek Harness 都没有会话级深链(既无 URL 路由也无 CLI 参数)。
 *
 * 能做的两件事分清楚,不假装"已经打开了那一条":
 *   - Zed:用 `zed.exe <cwd>` 把工作区开起来,再告诉你这条线程的标题去 Agent 面板里选;
 *   - DeepSeek Harness:桌面版是本地 web(--port 19387)但没有会话路由,只能把窗口切到前台。
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ActionResult } from "./actions.ts";
import { fullTitle } from "./format.ts";
import { focusApp as realFocusApp } from "./gui-actions.ts";
import { guiLabel, type SessionView, type Tool } from "./model.ts";

/** 找 zed 可执行文件:AIS_ZED_BIN → 各平台常规安装位 → PATH 里的 "zed"(spawn 失败会报原因) */
export function zedBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string {
	const override = (env.AIS_ZED_BIN ?? "").trim();
	if (override) return override;
	const candidates: string[] = [];
	if (platform === "win32") {
		const local = (env.LOCALAPPDATA ?? "").trim() || join(home, "AppData", "Local");
		candidates.push(join(local, "Programs", "Zed", "bin", "zed.exe"));
		const pf = (env.ProgramFiles ?? "").trim() || "C:/Program Files";
		candidates.push(join(pf, "Zed", "bin", "zed.exe"));
	} else if (platform === "darwin") {
		candidates.push("/Applications/Zed.app/Contents/MacOS/cli");
	} else {
		candidates.push("/usr/bin/zed", join(home, ".local", "bin", "zed"));
	}
	for (const candidate of candidates) if (existsSync(candidate)) return candidate;
	return "zed";
}

/** 启动器靠 spawn 成功/失败决定结果,不等 Zed 退出(detached + unref) */
function launchDetached(binary: string, args: string[], cwd: string): Promise<{ ok: boolean; detail?: string }> {
	return new Promise((resolve) => {
		try {
			const child = spawn(binary, args, { cwd, detached: true, stdio: "ignore" });
			child.once("error", (error) => resolve({ ok: false, detail: error.message }));
			child.once("spawn", () => {
				child.unref();
				resolve({ ok: true });
			});
		} catch (error) {
			resolve({ ok: false, detail: error instanceof Error ? error.message : String(error) });
		}
	});
}

export interface GuiOpenDeps {
	/** 定位 zed 可执行文件(测试注入) */
	zedBinary?: () => string;
	/** 用 Zed 打开工作区(测试注入) */
	openWorkspace?: (binary: string, cwd: string) => Promise<{ ok: boolean; detail?: string }>;
	/** 聚焦窗口(测试注入,默认 focusApp) */
	focus?: (tool: Tool) => Promise<ActionResult>;
}

/** 打开一条 GUI 会话:返回 ok 时只代表"能做的都做了",提示行会写清下一步去哪点 */
export async function openGuiSession(view: SessionView, deps: GuiOpenDeps = {}): Promise<ActionResult> {
	const label = guiLabel(view.tool);
	const focus = deps.focus ?? ((tool: Tool) => realFocusApp(tool));
	if (view.tool === "zed") {
		const cwd = (view.cwd ?? "").trim();
		if (!cwd || !existsSync(cwd)) {
			const fallback = await focus("zed");
			const suffix = fallback.ok ? "已聚焦 Zed 窗口(看不到这条线程:工作区已不在)" : fallback.detail;
			return { ok: false, detail: `这条 Zed 线程的工作区不存在: ${cwd || "(空)"};${suffix}` };
		}
		const binary = (deps.zedBinary ?? (() => zedBinary()))();
		const opened = await (deps.openWorkspace ?? ((bin, dir) => launchDetached(bin, [dir], dir)))(binary, cwd);
		if (!opened.ok) return { ok: false, detail: `打开 Zed 工作区失败: ${opened.detail ?? "未知原因"}` };
		return { ok: true, detail: `已用 Zed 打开工作区 ${cwd};在 Agent 面板里选这条线程「${fullTitle(view)}」` };
	}
	// DeepSeek Harness:没有会话级深链,聚焦窗口 + 把标题写出来让人自己点
	const focused = await focus(view.tool);
	if (!focused.ok) return { ok: false, detail: focused.detail };
	return { ok: true, detail: `已聚焦 ${label} 窗口(它没有会话级跳转);请在会话列表里选「${fullTitle(view)}」` };
}
