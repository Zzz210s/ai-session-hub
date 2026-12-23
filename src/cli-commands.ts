/**
 * cli.ts 各子命令的执行体。
 *
 * 单独成模块的原因:让 cli.ts 只做"解析 + 分发",守住 200 行上限;
 * 也方便按命令动态 import(只有 list/doctor/delete/… 才加载这一份)。
 */

import type { Args } from "./args.ts";
import type { SessionView } from "./model.ts";
import { sortRows } from "./sort.ts";
import { title } from "./format.ts";

const hay = (view: SessionView): string => `${title(view)} ${view.firstMessage ?? ""} ${view.cwd} ${view.tool} ${view.id}`;

/** 列表视图:--live 过滤 + --sort 排序(默认是运行中优先 + 最近活跃) */
export function listForArgs(args: Args, views: SessionView[]): SessionView[] {
	let list = views;
	if (args.liveOnly) list = list.filter((view) => view.state === "running");
	if (args.sort) list = sortRows(list, args.sort);
	return list;
}

export async function runGc(args: Args): Promise<void> {
	const { sweepHeartbeats } = await import("./live/heartbeat.ts");
	const { runRetention } = await import("./retention.ts");
	const { formatBytes } = await import("./storage-report.ts");
	const dryRun = args.dryRun || !args.yes;
	const result = await sweepHeartbeats({ dryRun });
	let needsConfirm = false;
	if (result.stale.length === 0) {
		console.log(`心跳注册表干净:共 ${result.total} 个文件,没有可清理的`);
	} else {
		const staleList = result.stale.length > 9 ? `${result.stale.slice(0, 9).join(", ")} …` : result.stale.join(", ");
		if (dryRun) {
			console.log(`可清理 ${result.stale.length} / ${result.total} 个心跳文件(失效记录:进程已死且超 24 小时,或超 7 天):`);
			console.log(`  ${staleList}`);
			needsConfirm = true;
		} else {
			console.log(`OK 已清理 ${result.removed} / ${result.total} 个心跳文件:${staleList}`);
		}
	}

	const retention = await runRetention({ dryRun });
	const p = retention.policy;
	const policyText = `回收站 ${p.trashDays} 天 / 备份 ${p.backupDays} 天 / 临时文件 ${p.tempDays} 天(0=永久保留)`;
	if (retention.items.length === 0) {
		console.log(`回收站与备份没有过期项(${policyText})`);
	} else if (dryRun) {
		const bytes = retention.items.reduce((sum, item) => sum + item.bytes, 0);
		const kinds: Record<string, string> = { trash: "回收条目", manifest: "回收清单", backup: "旧备份", temp: "临时文件" };
		console.log(`可清理过期项 ${retention.items.length} 项(合计 ${formatBytes(bytes)};${policyText}):`);
		for (const item of retention.items.slice(0, 20)) console.log(`  [${kinds[item.kind] ?? item.kind}] ${item.path}`);
		if (retention.items.length > 20) console.log(`  … 另有 ${retention.items.length - 20} 项`);
		needsConfirm = true;
	} else {
		console.log(`OK 已清理过期项 ${retention.removed} 项(释放 ${formatBytes(retention.freedBytes)};${policyText})`);
		for (const error of retention.errors) console.error(`FAIL ${error}`);
	}
	if (dryRun && needsConfirm) console.log(args.dryRun ? "当前为 --dry-run 预览,未删除任何文件;去掉 --dry-run 并加 --yes 后重新执行" : "确认后请加 --yes 重新执行");
}

/** ais restore <批次 id / 条目名 / 原文件名>:整批还原内部回收目录条目 */
export async function runRestore(args: Args): Promise<void> {
	if (!args.query.trim()) {
		console.error("用法: ais restore <批次id|条目名|原文件名>");
		process.exitCode = 1;
		return;
	}
	const { restoreTrashEntry } = await import("./trash.ts");
	const result = await restoreTrashEntry(args.query);
	console.log(`${result.ok ? "OK" : "FAIL"} ${result.detail}`);
	process.exitCode = result.ok ? 0 : 1;
}

export async function runDoctor(views: SessionView[], live: unknown, heartbeatCount: number): Promise<void> {
	const { printDoctor } = await import("./doctor.ts");
	await printDoctor({ views, live: live as Parameters<typeof printDoctor>[0]["live"], heartbeatCount });
}

export async function runDelete(args: Args, list: SessionView[]): Promise<void> {
	const { rankByQuery } = await import("./fuzzy.ts");
	const target = args.query ? rankByQuery(list, args.query, hay, 500)[0] : undefined;
	if (!target) {
		console.error("用法: ais delete <查询> [--yes]  —— 默认只预览,加 --yes 才真正删除(移入回收目录)");
		process.exitCode = 1;
		return;
	}
	const { planDelete, deleteSession, trashDir } = await import("./delete.ts");
	const plan = await planDelete(target);
	if (!plan.supported) {
		console.error(`FAIL ${title(target)}: ${plan.reason}`);
		process.exitCode = 1;
		return;
	}
	if (!args.yes) {
		console.log(`将删除「${title(target)}」(${target.tool})`);
		if (plan.mode === "cli") {
			console.log(`  方式: 调用 ${target.tool} 官方命令移除该会话(不可还原)`);
		} else if (plan.mode === "db") {
			const { zedBackupDir } = await import("./zed-delete.ts");
			console.log(`  方式: 从 Zed 线程库删掉这一行(先备份 threads.db 到 ${zedBackupDir()};Zed 运行中需重启后列表才刷新)`);
		} else {
			for (const item of plan.paths ?? (plan.path ? [plan.path] : [])) console.log(`  文件: ${item}`);
			console.log(`  去向: ${trashDir()}(可恢复)`);
		}
		console.log("确认后请加 --yes 重新执行");
		return;
	}
	const result = await deleteSession(target);
	console.log(`${result.ok ? "OK" : "FAIL"} ${title(target)}: ${result.detail}`);
	process.exitCode = result.ok ? 0 : 1;
}

export async function runFocusResume(args: Args, list: SessionView[]): Promise<void> {
	let candidates = list;
	if (args.query) {
		const { rankByQuery } = await import("./fuzzy.ts");
		candidates = rankByQuery(list, args.query, hay, 500);
	}
	const target = candidates[0];
	if (!target) {
		console.error("未找到匹配的会话");
		process.exitCode = 1;
		return;
	}
	const result =
		args.command === "focus"
			? await (await import("./actions.ts")).focusSession(target)
			: await (await import("./open-window.ts")).openSession(target);
	console.log(`${result.ok ? "OK" : "FAIL"} ${title(target)}: ${result.detail}`);
	process.exitCode = result.ok ? 0 : 1;
}

export async function runList(args: Args, views: SessionView[], list: SessionView[], json: (views: SessionView[]) => string): Promise<void> {
	if (args.json) {
		console.log(json(list.slice(0, args.limit)));
		return;
	}
	const { formatRow, summarize } = await import("./format.ts");
	const summary = summarize(views);
	console.log(`AI 会话 ${summary.total} 个(运行中 ${summary.running}) — 显示 ${Math.min(list.length, args.limit)} 条${args.fast ? "(快速模式:实况可能滞后 ≤60 秒)" : ""}`);
	for (const view of list.slice(0, args.limit)) console.log(formatRow(view));
}
