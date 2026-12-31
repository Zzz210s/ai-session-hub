/**
 * 当前进程所在的 Windows Terminal 标签页是哪一个。
 *
 * 为什么要知道:`wt new-tab` 一定会把焦点切到新标签(WT 还没有 `--no-focus`,
 * microsoft/terminal#17460 仍开着),而用户希望 ais 开完会话后**留在 ais 这一页**。
 * 唯一的办法是开完立刻 `focus-tab -t <本页索引>`。
 *
 * 探测要跑一次 PowerShell + UIA(实测约 2 秒),所以在进程内缓存:
 * 新标签是插在当前页之后的,本页索引不会因为开新标签而变化。
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePowerShellEngine } from "./windows.ts";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "..", "..", "scripts", "current-tab.ps1");

export interface CurrentTab {
	windowPid: number;
	index: number;
	title: string;
}

/** 缓存:同一进程里只探一次(除非探测失败或调用方要求刷新) */
let cached: CurrentTab | null | undefined;
let inflight: Promise<CurrentTab | null> | null = null;

export function resetCurrentTab(): void {
	cached = undefined;
	inflight = null;
}

/**
 * 合并一次探测结果:刷新失败/超时(返回 null)绝不能把已经拿到的有效索引抹掉。
 * 之前 cached = result 会把启动预热得到的正确索引清成 null,导致第一次按 A 就失去
 * 切回 ais 标签的索引(用户看到:打开会话后直接跳到新标签)。
 */
export function mergeProbeResult(previous: CurrentTab | null | undefined, result: CurrentTab | null): CurrentTab | null {
	if (result) return result;
	return previous === undefined ? null : previous;
}

export function probeCurrentTabUncached(options: { timeoutMs?: number } = {}): Promise<CurrentTab | null> {
	if (process.platform !== "win32" || !existsSync(SCRIPT)) return Promise.resolve(null);
	return new Promise((resolve) => {
		execFile(
			resolvePowerShellEngine(),
			["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT],
			{ windowsHide: true, timeout: options.timeoutMs ?? 20_000 },
			(error, stdout) => {
				const text = (stdout ?? "").trim();
				if (error || !text || text === "null") return resolve(null);
				try {
					const raw = JSON.parse(text) as { windowPid?: number; index?: number; title?: string };
					if (typeof raw.index !== "number" || Number.isNaN(raw.index)) return resolve(null);
					resolve({ windowPid: Number(raw.windowPid ?? 0), index: raw.index, title: String(raw.title ?? "") });
				} catch {
					resolve(null);
				}
			},
		);
	});
}

/**
 * 取当前标签(带缓存);探测失败不会抹掉已经拿到的有效索引。
 *
 * `timeoutMs` 对调用方的等待时间同样生效(包括复用正在进行的探测时):
 * 开会话前那一次**必须限时** —— 等下要拿它算"开完切回哪一页",探得慢就干脆不等
 * (退回缓存),否则用户按 a 后要干等。2026-11-21 实测该脚本一次约 1 秒(pwsh),
 * 本机实测约 1.5 秒;慢的时候(杀软/负载)能到 6-13 秒。
 */
export function currentTab(options: { refresh?: boolean; timeoutMs?: number } = {}): Promise<CurrentTab | null> {
	if (process.platform !== "win32") return Promise.resolve(null);
	if (!options.refresh && cached !== undefined) return Promise.resolve(cached);
	if (!inflight) {
		inflight = probeCurrentTabUncached({ timeoutMs: options.timeoutMs }).then((result) => {
			cached = mergeProbeResult(cached, result);
			inflight = null;
			return result;
		});
		return inflight;
	}
	if (options.timeoutMs === undefined) return inflight;
	const joined = inflight;
	return new Promise((resolve) => {
		let settled = false;
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			resolve(null);
		}, options.timeoutMs);
		joined.then((result) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		});
	});
}

/** 同步读缓存(不触发探测):TUI 启动时预热过就能立刻拿到 */
export function currentTabCached(): CurrentTab | null {
	return cached ?? null;
}

/** 启动时预热,让第一次打开会话不用等这两秒 */
export function warmCurrentTab(): void {
	if (process.platform !== "win32") return;
	void currentTab();
}
