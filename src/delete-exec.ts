/**
 * 删除执行:把一条计划的路径全部送进系统回收站(退路:内部回收目录),并清理心跳。
 * 从 delete.ts 拆出 —— 那边只管"规划 + 按类型分派",同一文件守住 200 行上限。
 */

import { existsSync } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import type { DeleteOptions, DeletePlan } from "./delete.ts";
import { title } from "./format.ts";
import type { SessionView } from "./model.ts";
import { describeMoveError, movePath } from "./move-path.ts";
import { trashDir as resolveTrashDir } from "./paths.ts";
import { canRecycleToSystem, recycleManyToSystem, recycleToSystem, type RecycleResult } from "./recycle.ts";
import { pathUsage } from "./storage-report.ts";
import { recordTrashBatch, type TrashEntry } from "./trash.ts";

export function trashDir(): string {
	return resolveTrashDir();
}

/** 清掉心跳注册表里该会话残留的记录;返回清掉几条(删不掉不算错) */
export async function cleanHeartbeats(files: string[]): Promise<number> {
	let cleaned = 0;
	for (const file of files) {
		try {
			await unlink(file);
			cleaned++;
		} catch {
			/* 忽略 */
		}
	}
	return cleaned;
}

/**
 * 把计划里的路径全部移走:优先送系统回收站(Windows:资源管理器;Linux:freedesktop 回收站),
 * 系统回收站不可用/失败就退回内部回收目录(同样可恢复)。**只有全部路径都移走才算成功**
 * —— 部分成功会让应用留悬挂条目(DSH 的会话目录与元数据条目必须一起走,设计 §3.4)。
 */
export async function recyclePlan(
	view: SessionView,
	plan: DeletePlan,
	paths: string[],
	options: DeleteOptions,
): Promise<{ ok: boolean; detail: string }> {
	// 批量:一次 PowerShell 启动处理所有路径(删一条 DSH 会话要移走两条路径,逐个起进程就是两倍耗时)
	const useSystem = options.allowSystemRecycle ?? canRecycleToSystem();
	const recycle = options.recycle ?? recycleToSystem;
	const recycleMany =
		options.recycleMany ??
		(options.recycle
			? async (list: string[]) => new Map(await Promise.all(list.map(async (item) => [item, await recycle(item)] as const)))
			: recycleManyToSystem);
	const dir = options.trashDir ?? trashDir();
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const sizes = await Promise.all(paths.map(async (path) => (await pathUsage(path)).bytes));
	// 回收站自己抛错(含同步抛错)不该把删除判死:下面会逐条退回内部回收目录
	const reports = useSystem
		? await Promise.resolve()
				.then(() => recycleMany(paths))
				.catch(() => new Map<string, RecycleResult>())
		: new Map<string, RecycleResult>();
	let recycled = 0;
	let moved = 0;
	const failed: { name: string; reason: string }[] = [];
	const entries: TrashEntry[] = [];
	let fallbackNote = "";
	for (const [index, source] of paths.entries()) {
		const name = basename(source);
		if (useSystem) {
			const result = reports.get(source) ?? { ok: false, detail: "回收站没有回话" };
			if (result.ok) {
				recycled++;
				entries.push({ name, originalPath: source, sizeBytes: sizes[index] ?? 0, location: "system" });
				continue;
			}
			fallbackNote = `(系统回收站不可用:${result.detail ?? "未知原因"})`;
		}
		// 退路:移入内部回收目录(同样可恢复);mkdir 也放进 try,失败不能变成 unhandled rejection
		try {
			await mkdir(dir, { recursive: true, mode: 0o700 });
			let target = join(dir, `${stamp}__${view.tool}__${name}`);
			let n = 2;
			while (existsSync(target)) target = join(dir, `${stamp}__${view.tool}__${name}-${n++}`);
			await movePath(source, target);
			entries.push({ name: basename(target), originalPath: source, sizeBytes: sizes[index] ?? 0, location: "trash" });
			moved++;
		} catch (error) {
			failed.push({ name, reason: describeMoveError(error) });
		}
	}

	const done = recycled + moved;
	let manifestNote = "";
	if (entries.length > 0) {
		try {
			const batch = await recordTrashBatch({ trashDir: dir, tool: view.tool, sessionId: view.id, entries });
			if (batch) manifestNote = `;清单 ${batch.id}`;
		} catch (error) {
			manifestNote = `;回收清单写入失败(文件仍在回收站,可手工恢复):${error instanceof Error ? error.message : String(error)}`;
		}
	}
	const parts: string[] = [];
	if (recycled > 0) {
		parts.push(`${recycled} 项已放入${process.platform === "win32" ? "系统回收站(可在资源管理器还原)" : "回收站(可在文件管理器还原)"}`);
	}
	if (moved > 0) parts.push(`${moved} 项已移入回收目录 ${dir}${fallbackNote}`);
	if (failed.length > 0) parts.push(`${failed.length} 项失败(${failed.map((item) => `${item.name}: ${item.reason}`).join("; ")})`);

	if (done < paths.length) {
		// moved>0 时 fallbackNote 已随"已移入回收目录"展示;这里只在未展示时补上
		const note = fallbackNote && moved === 0 ? ` ${fallbackNote}` : "";
		return {
			ok: false,
			detail: `已删除「${title(view)}」失败:成功 ${done} 项 / 失败 ${failed.length} 项${parts.length > 0 ? `(${parts.join(";")})` : ""}${note}${manifestNote}`,
		};
	}

	const cleaned = await cleanHeartbeats(plan.heartbeatFiles ?? []);
	const heartbeatNote = cleaned > 0 ? `,并清理 ${cleaned} 条心跳记录` : "";
	return { ok: true, detail: `已删除「${title(view)}」:${parts.join(";")}${heartbeatNote}${manifestNote}` };
}
