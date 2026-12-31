#!/usr/bin/env node
/**
 * ais — AI 会话总览与跳转 TUI
 *
 * 直接启动交互式唯一入口:
 *   ais
 *
 * 不再提供 list/doctor/delete/gc/restore 等命令行子命令或开关。
 * 启动速度:内部模块按需动态 import,首帧用缓存快照立刻画出来,细节由后台刷新补上。
 */

// node:sqlite 仍是实验特性,屏蔽这一条噪音警告(其它警告照常显示)。
// 必须先移除 Node 内置的 warning 监听,否则默认打印仍会输出。
process.removeAllListeners("warning");
process.on("warning", (warning) => {
	if (!/SQLite is an experimental feature/.test(String(warning.message ?? ""))) {
		console.warn(`(${warning.name}) ${warning.message}`);
	}
});

import process from "node:process";

/** 只在真正要看会话列表里 import hub(它带着扫描/探测/缓存模块) */
let loadedHub = false;

async function runTuiMain(): Promise<void> {
	// 先只加载 preflight-ttl(TTL 内的常规启动到此为止);真需要跑更新才加载 preflight-run
	const { fastSkip } = await import("./preflight-ttl.ts");
	const fast = fastSkip();
	if (fast.kind === "skip") console.log(fast.line);
	else if (fast.kind === "run") {
		const pre = await import("./preflight-run.ts")
			.then((m) => m.startPreflight())
			.catch(() => undefined);
		if (pre) console.log(pre);
	}
	const { runTui } = await import("./tui.ts");
	await runTui({
		load: async (options) => {
			loadedHub = true;
			const { loadViews } = await import("./hub.ts");
			return (
				await loadViews({
					liveTtlMs: options?.liveTtlMs,
					staleLive: options?.staleLive,
					staleSessions: options?.staleSessions,
					neverBlockLive: options?.neverBlockLive,
					neverBlockSessions: options?.neverBlockSessions,
				})
			).views;
		},
	});
}

async function main(): Promise<void> {
	const extra = process.argv.slice(2);
	if (extra.length > 0) {
		console.error("ais 仅提供交互式 TUI,不再支持命令行子命令或参数;直接运行 ais 即可。");
		process.exitCode = 2;
		return;
	}
	if (!process.stdin.isTTY || !process.stdout.isTTY) {
		console.error("ais 需要交互式终端(TTY)才能运行 TUI。");
		process.exitCode = 1;
		return;
	}
	// TUI 路径直接进 runTuiMain:不要预先真探测(那会等 PowerShell 0.7-3 秒)
	await runTuiMain();
}

main()
	.catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	})
	// 扫描缓存落盘:命令结束后统一 flush(exit 钩子里的异步写不可靠)
	.finally(async () => {
		if (!loadedHub) return;
		const { flushScanCache } = await import("./scan/cache.ts");
		flushScanCache();
	});
