#!/usr/bin/env node
/**
 * ais — AI 会话总览与跳转 CLI
 *
 *   ais                  交互式选择器(运行中优先聚焦已有标签,否则按配置开新窗口)
 *   ais list [--json]    列表输出
 *   ais doctor           探测诊断(各工具会话数、活体进程、终端标签、心跳)
 *   ais focus <查询>     聚焦匹配到的运行中会话
 *   ais resume <查询>    按配置打开匹配到的会话(默认新窗口;AIS_OPEN_MODE=window|tab|attach)
 *   ais delete <查询>    删除会话(默认只预览;--yes 执行,移入回收站/内部回收目录可恢复)
 *   ais gc [--yes] [--dry-run]  清理过期心跳、回收站/备份/临时文件(默认只预览)
 *   ais restore <条目>   从内部回收站还原一个批次(目标已存在则拒绝)
 *
 * 启动速度:内部模块一律按命令动态 import(`--version` 只付 node 自身启动的代价);
 * TUI 路径不再预先真探测,首帧用缓存快照立刻画出来,细节由后台刷新补上。
 */

// node:sqlite 仍是实验特性,屏蔽这一条噪音警告(其它警告照常显示)。
// 必须先移除 Node 内置的 warning 监听,否则默认打印仍会输出。
process.removeAllListeners("warning");
process.on("warning", (warning) => {
	if (!/SQLite is an experimental feature/.test(String(warning.message ?? ""))) {
		console.warn(`(${warning.name}) ${warning.message}`);
	}
});

import type { SessionView } from "./model.ts";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, type Args } from "./args.ts";

/** 当前进程是否加载过 hub(加载过才需要在退出时 flush 扫描缓存) */
let loadedHub = false;

export function toJson(views: SessionView[]): string {
	return JSON.stringify(
		views.map((view) => ({
			tool: view.tool,
			id: view.id,
			name: view.name,
			topic: view.topic,
			cwd: view.cwd,
			state: view.state,
			status: view.status,
			attention: view.attention,
			pid: view.live?.pid ?? view.live?.heartbeat?.pid,
			tab: view.live?.tab ? { windowPid: view.live.tab.windowPid, index: view.live.tab.index, title: view.live.tab.title } : undefined,
			sessionFile: view.file,
			createdAt: view.createdAt.toISOString(),
			updatedAt: view.updatedAt.toISOString(),
			sizeBytes: view.sizeBytes,
		})),
		null,
		2,
	);
}

/** 版本号来自 package.json(单一真源) */
export function readVersion(): string {
	try {
		const here = dirname(fileURLToPath(import.meta.url));
		const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as { version?: string };
		return pkg.version ?? "0.0.0";
	} catch {
		return "0.0.0";
	}
}

/** 只在真正要看会话列表的命令里 import hub(它带着扫描/探测/缓存模块) */
async function loadForArgs(args: Args) {
	loadedHub = true;
	const { loadViews } = await import("./hub.ts");
	// --fast:接受 ≤60 秒的旧实况快照,不等真探测;--no-live 则完全不探测
	return loadViews({
		tools: args.tools,
		noLive: args.noLive,
		noCache: args.noCache,
		staleLive: args.fast,
		liveStaleMs: args.fast ? 60_000 : undefined,
	});
}

async function runTuiMain(args: Args): Promise<void> {
	// 先只加载 preflight-ttl(TTL 内的常规启动到此为止);真需要跑更新才加载 preflight-run
	const { fastSkip } = await import("./preflight-ttl.ts");
	const fast = fastSkip({ disabled: args.noUpdate });
	if (fast.kind === "skip") console.log(fast.line);
	else if (fast.kind === "run") {
		const pre = await import("./preflight-run.ts")
			.then((m) => m.startPreflight({ disabled: args.noUpdate }))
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
					tools: args.tools,
					liveTtlMs: options?.liveTtlMs,
					staleLive: options?.staleLive,
					staleSessions: options?.staleSessions,
					neverBlockLive: options?.neverBlockLive,
					neverBlockSessions: options?.neverBlockSessions,
				})
			).views;
		},
		filter: args.liveOnly ? "running" : "all",
	});
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	if (args.command === "version") {
		console.log(`ais ${readVersion()} (${process.platform}/${process.arch}, node ${process.version})`);
		return;
	}
	// TUI 路径直接进 runTuiMain:不要再先 await 一次真探测(那会等 PowerShell 0.7-3 秒)
	const isTui = args.command === "tui" || (!args.command && Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY));
	if (isTui) return runTuiMain(args);
	if (args.command === "gc" || args.command === "restore") return (await import("./cli-commands.ts"))[args.command === "gc" ? "runGc" : "runRestore"](args);
	const known = ["list", "doctor", "delete", "focus", "resume", "restore"];
	if (args.command && !known.includes(args.command)) {
		console.error(`未知命令: ${args.command}\n用法: ais [list|doctor|focus <查询>|resume <查询>|delete <查询>|gc [--yes]|restore <条目>] [--json] [--live] [--sort=alpha|created] [--tool=pi,claude,opencode]`);
		process.exitCode = 2;
		return;
	}
	const { views, live, heartbeatCount } = await loadForArgs(args);
	const commands = await import("./cli-commands.ts");
	if (args.command === "doctor") return commands.runDoctor(views, live, heartbeatCount);
	const list = commands.listForArgs(args, views);
	if (args.command === "delete") return commands.runDelete(args, list);
	if (args.command === "focus" || args.command === "resume") return commands.runFocusResume(args, list);
	return commands.runList(args, views, list, toJson);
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
