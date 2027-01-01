/**
 * GUI 会话的"打开"动作:DeepSeek Harness 桌面版没有会话级深链(只有 `dsh://open`
 * 用来聚焦主窗口),所以打开 = 聚焦已有窗口;没在运行就启动应用,再提示用户
 * 在应用内的会话列表里按标题选中这条会话。
 */

import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ActionResult } from "./actions.ts";
import { fullTitle } from "./format.ts";
import { focusApp as realFocusApp } from "./gui-actions.ts";
import { guiLabel, type SessionView, type Tool } from "./model.ts";
import { resolvePowerShellEngine } from "./powershell.ts";

/** 在 Windows 开始菜单快捷方式里找 DeepSeek Harness.exe 的目标路径 */
function startMenuTarget(env: NodeJS.ProcessEnv): string | undefined {
	if (process.platform !== "win32") return undefined;
	const script = [
		"$sh = New-Object -ComObject WScript.Shell",
		"$dirs = @(\"$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\", \"$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\")",
		"foreach ($dir in $dirs) {",
		"  if (-not (Test-Path $dir)) { continue }",
		"  Get-ChildItem -Path $dir -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {",
		"    try {",
		"      $t = $sh.CreateShortcut($_.FullName).TargetPath",
		"      if ($t -and (Split-Path $t -Leaf) -match 'DeepSeek.*Harness.*\\.exe$') { Write-Output $t }",
		"    } catch {}",
		"  }",
		"}",
	].join("\n");
	try {
		const exe = resolvePowerShellEngine();
		const out = execFileSync(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
			encoding: "utf8",
			timeout: 5000,
			windowsHide: true,
			env: env as NodeJS.ProcessEnv,
		});
		const first = out.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0);
		return first;
	} catch {
		return undefined;
	}
}

/** 找 DeepSeek Harness 可执行文件:AIS_DSH_BIN → 常规安装位 → Windows 开始菜单快捷方式 */
export function dshBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string | undefined {
	const override = (env.AIS_DSH_BIN ?? "").trim();
	if (override) return override;
	const candidates: string[] = [];
	if (platform === "win32") {
		const local = (env.LOCALAPPDATA ?? "").trim() || join(home, "AppData", "Local");
		const pf = (env.ProgramFiles ?? "").trim() || "C:/Program Files";
		candidates.push(join(local, "Programs", "DeepSeek Harness", "DeepSeek Harness.exe"));
		candidates.push(join(local, "DeepSeek Harness", "DeepSeek Harness.exe"));
		candidates.push(join(pf, "DeepSeek Harness", "DeepSeek Harness.exe"));
	} else if (platform === "darwin") {
		candidates.push("/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness");
	} else {
		candidates.push("/usr/bin/deepseek-harness", join(home, ".local", "bin", "deepseek-harness"));
	}
	for (const candidate of candidates) if (existsSync(candidate)) return candidate;
	const shortcut = platform === "win32" ? startMenuTarget(env) : undefined;
	return shortcut && existsSync(shortcut) ? shortcut : undefined;
}

/** 启动器靠 spawn 成功/失败决定结果,不等应用退出(detached + unref) */
function launchDetached(binary: string, args: string[]): Promise<{ ok: boolean; detail?: string }> {
	return new Promise((resolve) => {
		try {
			const child = spawn(binary, args, { detached: true, stdio: "ignore", windowsHide: false });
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
	/** 定位 DeepSeek Harness 可执行文件(测试注入) */
	binary?: () => string | undefined;
	/** 启动应用(测试注入) */
	launch?: (binary: string) => Promise<{ ok: boolean; detail?: string }>;
	/** 聚焦窗口(测试注入,默认 focusApp) */
	focus?: (tool: Tool) => Promise<ActionResult>;
}

/** 打开一条 GUI 会话:已运行则聚焦;未运行则启动,并提示按标题在应用内选中 */
export async function openGuiSession(view: SessionView, deps: GuiOpenDeps = {}): Promise<ActionResult> {
	const label = guiLabel(view.tool);
	const focus = deps.focus ?? ((tool: Tool) => realFocusApp(tool));
	const focused = await focus(view.tool);
	if (focused.ok) {
		return { ok: true, detail: `${focused.detail}(它没有会话级跳转);请在会话列表里选「${fullTitle(view)}」` };
	}
	const binary = (deps.binary ?? (() => dshBinary()))();
	if (!binary) {
		return {
			ok: false,
			detail: `${focused.detail};没找到 ${label} 可执行文件(可设 AIS_DSH_BIN 指向它):请在应用内的会话列表里按标题「${fullTitle(view)}」查找`,
		};
	}
	const launched = await (deps.launch ?? ((bin) => launchDetached(bin, [])))(binary);
	if (!launched.ok) {
		return { ok: false, detail: `启动 ${label} 失败: ${launched.detail ?? "未知原因"};请在应用内的会话列表里按标题「${fullTitle(view)}」查找` };
	}
	return { ok: true, detail: `已启动 ${label};请在会话列表里选「${fullTitle(view)}」` };
}
