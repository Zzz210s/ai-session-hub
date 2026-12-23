/**
 * 删除会话:把会话从工具的历史里移除。
 *
 * 安全设计(这是破坏性操作):
 *   1. 只允许删除"未在运行"的会话 —— 运行中的会话文件正被写入,删除会损坏它
 *   2. 不做硬删除:文件型会话移入回收目录 ~/.ai-session-hub/trash/,可恢复
 *   3. 同时清理该会话残留的心跳记录,避免留下"幽灵运行中"状态
 *   4. opencode 的会话存于 SQLite(与其它会话共用同一 .db) → 走官方 CLI `opencode session delete`
 *   5. Zed 的线程也存于 SQLite:改前先备份 threads.db,事务删掉这一行(连同子线程)
 *   6. DSH 的会话目录与 session_projcache 元数据条目一起移走,避免应用留悬挂条目
 */

import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { SessionView } from "./model.ts";
import { liveDir, managedHeartbeatTool } from "./live/heartbeat.ts";
import { canRecycleToSystem } from "./recycle.ts";
import { title } from "./format.ts";
import { cleanHeartbeatsDetailed, heartbeatCleanupNote, recyclePlan, trashDir } from "./delete-exec.ts";
import { validateDeletePaths } from "./delete-paths.ts";
import { deleteOpencodeSession } from "./opencode-delete.ts";
import { deleteZedThread } from "./zed-delete.ts";

export { trashDir };

export interface DeletePlan {
	/** 是否可删除 */
	supported: boolean;
	/** 不可删除时的原因(直接展示给用户) */
	reason?: string;
	/** 会话文件路径(保留兼容;多文件会话见 paths) */
	path?: string;
	/** 需要一并移走的全部路径(DSH:会话目录 + 元数据条目) */
	paths?: string[];
	/** 需要一并清理的心跳记录文件 */
	heartbeatFiles?: string[];
	/** 删除方式:recycle = 系统回收站,trash = 内部回收目录,cli = 工具官方命令,db = 改 SQLite */
	mode?: "recycle" | "trash" | "db" | "cli";
}

export interface DeleteOptions {
	/** 内部回收目录(系统回收站不可用时的退路;默认 ~/.ai-session-hub/trash) */
	trashDir?: string;
	/** 心跳注册表目录(默认 ~/.ai-sessions/live;单测注入临时目录) */
	liveDirectory?: string;
	/** 送入系统回收站的方式(默认 Windows 回收站;单测注入假实现) */
	recycle?: (path: string) => Promise<RecycleResultLike>;
	/** 批量送入系统回收站(默认:一次进程处理全部路径;单测注入假实现) */
	recycleMany?: (paths: string[]) => Promise<Map<string, RecycleResultLike>>;
	/** 是否允许使用系统回收站(默认按平台判断) */
	allowSystemRecycle?: boolean;
	/** opencode 删除执行器(单测注入;默认走官方 CLI) */
	deleteOpencode?: (id: string) => Promise<{ ok: boolean; detail: string }>;
	/** Zed 线程删除执行器(单测注入;默认备份后改 SQLite) */
	deleteZedThread?: (dbPath: string, id: string) => Promise<{ ok: boolean; detail: string }>;
	/** 允许删除的源路径根(单测注入临时目录;不传按所属工具数据根校验) */
	allowedRoots?: string[];
	/** allowedRoots 的别名(兼容不同调用方/测试命名) */
	roots?: string[];
	/** 移动实现(单测注入以模拟部分失败/回滚;默认 movePath) */
	move?: (source: string, target: string) => Promise<void>;
}

interface RecycleResultLike {
	ok: boolean;
	detail?: string;
}

/** 组装多路径删除计划(DSH 与普通会话共用:模式判定 + 心跳收集) */
async function planForPaths(view: SessionView, paths: string[], options: DeleteOptions): Promise<DeletePlan> {
	return {
		supported: true,
		mode: (options.allowSystemRecycle ?? canRecycleToSystem()) ? "recycle" : "trash",
		paths,
		path: paths[0],
		heartbeatFiles: await heartbeatFilesFor(view, options.liveDirectory ?? liveDir()),
	};
}

/** 找出该会话残留的心跳记录(按 sessionId 匹配) */
async function heartbeatFilesFor(view: SessionView, dir = liveDir()): Promise<string[]> {
	if (!existsSync(dir)) return [];
	const found: string[] = [];
	let names: string[] = [];
	try {
		names = await readdir(dir);
	} catch {
		return [];
	}
	for (const name of names) {
		// 只认当前工具命名空间下的受管心跳;未知 JSON 即使碰巧带同 sessionId 也不误删
		if (managedHeartbeatTool(name) !== view.tool) continue;
		try {
			const raw = JSON.parse(await readFile(join(dir, name), "utf8")) as { sessionId?: string; tool?: string };
			// 同时精确匹配会话 id 与工具(新协议字段与旧格式 tool 字段一致)
			if (raw.sessionId === view.id && raw.tool === view.tool) found.push(join(dir, name));
		} catch {
			/* 跳过损坏的记录 */
		}
	}
	return found;
}

/**
 * 规划删除(纯判定,不触碰文件系统之外的副作用)。
 * 展示原因、路径,并交给用户确认后才执行。
 */
export async function planDelete(view: SessionView, options: DeleteOptions = {}): Promise<DeletePlan> {
	if (view.state === "running") {
		return { supported: false, reason: "会话正在运行:请先聚焦该窗口(f)并退出会话,再删除" };
	}
	if (view.tool === "opencode") {
		// 删除交给应用自己的官方命令:直接改 SQLite 有损坏库的风险
		return { supported: true, mode: "cli", heartbeatFiles: await heartbeatFilesFor(view, options.liveDirectory ?? liveDir()) };
	}
	if (view.tool === "zed") {
		// 只删这一行(连带子线程),不整库进回收站 —— 且改库前先备份
		if (!view.file || !existsSync(view.file)) return { supported: false, reason: `Zed 线程库不存在: ${view.file || "(空)"}` };
		const checked = validateDeletePaths("zed", [view.file], options);
		if (!checked.ok) return { supported: false, reason: checked.reason };
		return { supported: true, mode: "db", path: view.file, heartbeatFiles: await heartbeatFilesFor(view, options.liveDirectory ?? liveDir()) };
	}
	if (view.tool === "dsh") {
		// 会话目录与 session_projcache 元数据要一起移走,否则应用里会留悬挂条目(设计 §3.4)
		const paths = [view.file, view.metaFile].filter((item): item is string => Boolean(item) && existsSync(item));
		if (paths.length === 0) return { supported: false, reason: "会话目录与元数据都不存在,无需删除" };
		// 先校验全部路径,避免先移走目录后才发现元数据在允许根之外
		const checked = validateDeletePaths("dsh", paths, options);
		if (!checked.ok) return { supported: false, reason: checked.reason };
		return planForPaths(view, paths, options);
	}
	if (!view.file || !existsSync(view.file)) {
		return { supported: false, reason: `会话文件不存在: ${view.file || "(空)"}` };
	}
	const checked = validateDeletePaths(view.tool, [view.file], options);
	if (!checked.ok) return { supported: false, reason: checked.reason };
	return planForPaths(view, [view.file], options);
}

export interface DeleteResult {
	ok: boolean;
	detail: string;
}

/** 执行删除:按计划的类型分派(cli / 改库 / 移文件),成功后清理心跳 */
export async function deleteSession(view: SessionView, options: DeleteOptions = {}): Promise<DeleteResult> {
	const plan = await planDelete(view, options);
	if (!plan.supported) return { ok: false, detail: plan.reason ?? "不可删除" };
	if (plan.mode === "cli" || plan.mode === "db") {
		const result =
			plan.mode === "cli"
				? await (options.deleteOpencode ?? deleteOpencodeSession)(view.id)
				: await (options.deleteZedThread ?? deleteZedThread)(plan.path ?? view.file ?? "", view.id);
		if (!result.ok) return { ok: false, detail: result.detail || "删除失败" };
		const cleanup = await cleanHeartbeatsDetailed(plan.heartbeatFiles ?? []);
		const note = heartbeatCleanupNote(cleanup);
		return { ok: true, detail: `已删除「${title(view)}」:${result.detail}${note}` };
	}
	const paths = plan.paths ?? (plan.path ? [plan.path] : []);
	// 兜底:计划理应有路径,空计划说明规划逻辑有 bug,不能当成成功
	if (paths.length === 0) return { ok: false, detail: "删除计划里没有可移动的路径" };
	return recyclePlan(view, plan, paths, options);
}
