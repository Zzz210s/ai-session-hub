/**
 * 删除执行:把一条计划的路径全部送进系统回收站(退路:内部回收目录),并清理心跳。
 * 从 delete.ts 拆出 —— 那边只管"规划 + 按类型分派",同一文件守住 200 行上限。
 */

import { existsSync } from "node:fs";
import { mkdtemp, cp, rmdir, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { DeleteOptions, DeletePlan } from "./delete.ts";
import { ensurePrivateDir, ensurePrivateTreeSync } from "./fs-atomic.ts";
import { title } from "./format.ts";
import type { SessionView } from "./model.ts";
import { describeMoveError, movePath } from "./move-path.ts";
import { trashDir as resolveTrashDir } from "./paths.ts";
import { canRecycleToSystem, recycleManyToSystem, recycleToSystem, type RecycleResult } from "./recycle.ts";
import { pathUsage } from "./storage-report.ts";
import { recordTrashBatch, type TrashEntry } from "./trash.ts";
import { validateDeletePaths } from "./delete-paths.ts";

export function trashDir(): string {
	return resolveTrashDir();
}

export interface HeartbeatCleanupFailure {
	name: string;
	reason: string;
}

export interface HeartbeatCleanupResult {
	cleaned: number;
	failed: HeartbeatCleanupFailure[];
}

/** 清掉心跳注册表里该会话残留的记录;返回明细(清理失败不抛错、不影响主删除) */
export async function cleanHeartbeatsDetailed(files: string[]): Promise<HeartbeatCleanupResult> {
	let cleaned = 0;
	const failed: HeartbeatCleanupFailure[] = [];
	for (const file of files) {
		try {
			await unlink(file);
			cleaned++;
		} catch (error) {
			const code = (error as NodeJS.ErrnoException | undefined)?.code;
			// 并发情况下已经被别人删掉:不算失败
			if (code === "ENOENT") continue;
			failed.push({
				name: basename(file),
				reason: error instanceof Error ? error.message : String(error),
			});
		}
	}
	return { cleaned, failed };
}

/** 保留旧的计数 API(兼容外部调用方);需要失败提示时用 cleanHeartbeatsDetailed */
export async function cleanHeartbeats(files: string[]): Promise<number> {
	return (await cleanHeartbeatsDetailed(files)).cleaned;
}

/** 生成删除结果尾部的心跳清理提示(失败只记录提示,不改变主删除成功与否) */
export function heartbeatCleanupNote(result: HeartbeatCleanupResult): string {
	const parts: string[] = [];
	if (result.cleaned > 0) parts.push(`清理 ${result.cleaned} 条心跳记录`);
	if (result.failed.length > 0) {
		const failed = result.failed.map((item) => `${item.name}: ${item.reason}`).join("; ");
		parts.push(`心跳清理失败 ${result.failed.length} 条(${failed})`);
	}
	if (parts.length === 0) return "";
	if (result.cleaned > 0 && result.failed.length === 0) return `,并${parts[0]}`;
	return `;${parts.join(";")}`;
}

/**
 * 把计划里的路径全部移走:优先送系统回收站(Windows:资源管理器;Linux:freedesktop 回收站),
 * 系统回收站不可用/失败就退回内部回收目录(同样可恢复)。**只有全部路径都移走才算成功**
 * —— 部分成功会让应用留悬挂条目(DSH 的会话目录与元数据条目必须一起走,设计 §3.4)。
 *
 * 多路径(DSH)统一走内部回收目录:系统回收站没有跨平台回滚 API,一旦部分成功就无法
 * 保证"会话目录与元数据全有或全无";内部移动可以逐项回滚。
 */
export async function recyclePlan(
	view: SessionView,
	plan: DeletePlan,
	paths: string[],
	options: DeleteOptions,
): Promise<{ ok: boolean; detail: string }> {
	// 执行前再次校验(防止 plan 之后路径被替换成符号链接/越界路径)
	const checked = validateDeletePaths(view.tool, paths, options);
	if (!checked.ok) return { ok: false, detail: checked.reason ?? "拒绝删除:路径校验失败" };

	const dir = options.trashDir ?? trashDir();
	const dirExistedBefore = existsSync(dir);
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const sizes = await Promise.all(paths.map(async (path) => (await pathUsage(path)).bytes));
	const move = options.move ?? movePath;
	let recycled = 0;
	let moved = 0;
	let rolledBack = 0;
	let fallbackNote = "";
	const failed: { name: string; reason: string }[] = [];
	const rollbackFailures: { name: string; reason: string }[] = [];
	const entries: TrashEntry[] = [];

	// 显式注入的系统回收站实现(单测/自定义后端)若用于多路径:保留批量调用语义;
	// 生产默认多路径仍走内部回收目录,以便部分失败时能够真正回滚。
	const injectedSystem = options.recycle !== undefined || options.recycleMany !== undefined;
	const explicitMultiSystem = paths.length > 1 && (options.allowSystemRecycle ?? canRecycleToSystem()) && injectedSystem;
	if (explicitMultiSystem) {
		// 显式注入的系统后端没有通用还原 API:先留一份临时快照,部分失败时把已被移走的条目放回,
		// 避免"目录删了元数据还在";结束后无论成败都清理快照,不留临时状态。
		const backupRoot = await mkdtemp(join(tmpdir(), "ais-recycle-guard-"));
		const backups = new Map<string, string>();
		try {
			for (const [index, source] of paths.entries()) {
				const backup = join(backupRoot, `${index}-${basename(source)}`);
				try {
					await cp(source, backup, { recursive: true, preserveTimestamps: true });
					ensurePrivateTreeSync(backup);
					backups.set(source, backup);
				} catch {
					/* 快照失败不阻止原有删除流程 */
				}
			}
			const recycle = options.recycle ?? recycleToSystem;
			const recycleMany =
				options.recycleMany ??
				(async (list: string[]) => new Map(await Promise.all(list.map(async (item) => [item, await recycle(item)] as const))));
			const reports = await Promise.resolve()
				.then(() => recycleMany(paths))
				.catch(() => new Map<string, RecycleResult>());
			for (const [index, source] of paths.entries()) {
				const result = reports.get(source) ?? { ok: false, detail: "回收站没有回话" };
				if (result.ok) {
					recycled++;
					entries.push({ name: basename(source), originalPath: source, sizeBytes: sizes[index] ?? 0, location: "system" });
				} else {
					failed.push({ name: basename(source), reason: result.detail ?? "系统回收站失败" });
				}
			}
			const writeManifest = async (list: TrashEntry[]): Promise<string> => {
				if (list.length === 0) return "";
				try {
					const batch = await recordTrashBatch({ trashDir: dir, tool: view.tool, sessionId: view.id, entries: list });
					return batch ? `;清单 ${batch.id}` : "";
				} catch (error) {
					return `;回收清单写入失败(文件仍在回收站,可手工恢复):${error instanceof Error ? error.message : String(error)}`;
				}
			};
			if (recycled === paths.length) {
				const manifestNote = await writeManifest(entries);
				const cleanup = await cleanHeartbeatsDetailed(plan.heartbeatFiles ?? []);
				const heartbeatNote = heartbeatCleanupNote(cleanup);
				return {
					ok: true,
					detail: `已删除「${title(view)}」:${recycled} 项已放入${process.platform === "win32" ? "系统回收站(可在资源管理器还原)" : "回收站(可在文件管理器还原)"}${heartbeatNote}${manifestNote}`,
				};
			}

			// 部分失败:把已被后端移走的成功条目从快照还原(如果原路径还在就不覆盖)
			let restored = 0;
			const restoreFailures: { name: string; reason: string }[] = [];
			for (const entry of entries) {
				const backup = backups.get(entry.originalPath);
				if (!backup || existsSync(entry.originalPath) || !existsSync(backup)) continue;
				try {
					await movePath(backup, entry.originalPath);
					restored++;
				} catch (error) {
					restoreFailures.push({ name: basename(entry.originalPath), reason: describeMoveError(error) });
				}
			}
			// 已还原的条目不应继续出现在回收清单里
			const remainingEntries = entries.filter((entry) => {
				const backup = backups.get(entry.originalPath);
				return !backup || existsSync(backup);
			});
			if (remainingEntries.length !== entries.length) entries.splice(0, entries.length, ...remainingEntries);
			const manifestNote = await writeManifest(entries);
			const parts = [
				`${recycled} 项已放入${process.platform === "win32" ? "系统回收站(可在资源管理器还原)" : "回收站(可在文件管理器还原)"}`,
				`${failed.length} 项失败(${failed.map((item) => `${item.name}: ${item.reason}`).join("; ")})`,
			];
			if (restored > 0) parts.push(`已回滚 ${restored} 项,文件仍在原位置`);
			if (restoreFailures.length > 0) parts.push(`回滚失败 ${restoreFailures.length} 项(${restoreFailures.map((item) => `${item.name}: ${item.reason}`).join("; ")})`);
			return {
				ok: false,
				detail: `已删除「${title(view)}」失败:成功 ${recycled} 项 / 失败 ${failed.length} 项(${parts.join("; ")})${manifestNote}`,
			};
		} finally {
			await rm(backupRoot, { recursive: true, force: true }).catch(() => undefined);
		}
	}

	// 单路径优先系统回收站;多路径必须原子,系统回收站不可回滚,统一走内部回收目录
	const useSystem = paths.length === 1 && (options.allowSystemRecycle ?? canRecycleToSystem());
	if (useSystem) {
		const source = paths[0];
		const recycle = options.recycle ?? recycleToSystem;
		const recycleMany =
			options.recycleMany ??
			(options.recycle
				? async (list: string[]) => new Map(await Promise.all(list.map(async (item) => [item, await recycle(item)] as const)))
				: recycleManyToSystem);
		// 回收站自己抛错(含同步抛错)不该把删除判死:下面会退回内部回收目录
		const reports = await Promise.resolve()
			.then(() => recycleMany([source]))
			.catch(() => new Map<string, RecycleResult>());
		const result = reports.get(source) ?? { ok: false, detail: "回收站没有回话" };
		if (result.ok) {
			recycled = 1;
			entries.push({ name: basename(source), originalPath: source, sizeBytes: sizes[0] ?? 0, location: "system" });
		} else {
			fallbackNote = `(系统回收站不可用:${result.detail ?? "未知原因"})`;
		}
	}

	// 内部移动:先尽量把全部路径移入回收目录;任何一项失败就把已移入的按逆序回滚
	if (entries.length < paths.length) {
		for (const [index, source] of paths.entries()) {
			const name = basename(source);
			try {
				await ensurePrivateDir(dir);
				let target = join(dir, `${stamp}__${view.tool}__${name}`);
				let n = 2;
				while (existsSync(target)) target = join(dir, `${stamp}__${view.tool}__${name}-${n++}`);
				await move(source, target);
				ensurePrivateTreeSync(target);
				moved++;
				entries.push({ name: basename(target), originalPath: source, sizeBytes: sizes[index] ?? 0, location: "trash" });
			} catch (error) {
				failed.push({ name, reason: describeMoveError(error) });

				// 回滚所有已经移入内部回收目录的条目(逆序,先还原最后移走的)
				for (let i = entries.length - 1; i >= 0; i--) {
					const entry = entries[i];
					if (entry.location !== "trash") continue;
					const target = join(dir, entry.name);
					try {
						if (!existsSync(entry.originalPath) && existsSync(target)) {
							await move(target, entry.originalPath);
							entries.splice(i, 1);
							moved--;
							rolledBack++;
						} else {
							throw new Error(
								existsSync(entry.originalPath)
									? "原路径已重新出现,拒绝覆盖"
									: "回收目录里的临时条目不存在,无法回滚",
							);
						}
					} catch (rollbackError) {
						rollbackFailures.push({
							name: basename(entry.originalPath),
							reason: describeMoveError(rollbackError),
						});
					}
				}
				break;
			}
		}
	}

	// 全部回滚(或首个移动就失败)且回收目录是新建的:清理空目录,不留下临时状态
	if (entries.length === 0 && rollbackFailures.length === 0 && !dirExistedBefore) {
		await rmdir(dir).catch(() => undefined);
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
	if (rolledBack > 0) parts.push(`已回滚 ${rolledBack} 项,文件仍在原位置`);
	if (rollbackFailures.length > 0) {
		parts.push(`回滚失败 ${rollbackFailures.length} 项(${rollbackFailures.map((item) => `${item.name}: ${item.reason}`).join("; ")})`);
	}
	if (failed.length > 0) parts.push(`${failed.length} 项失败(${failed.map((item) => `${item.name}: ${item.reason}`).join("; ")})`);

	if (done < paths.length) {
		// moved>0 时 fallbackNote 已随"已移入回收目录"展示;这里只在未展示时补上
		const note = fallbackNote && moved === 0 ? ` ${fallbackNote}` : "";
		return {
			ok: false,
			detail: `已删除「${title(view)}」失败:成功 ${done} 项 / 失败 ${failed.length} 项${parts.length > 0 ? `(${parts.join(";")})` : ""}${note}${manifestNote}`,
		};
	}

	const cleanup = await cleanHeartbeatsDetailed(plan.heartbeatFiles ?? []);
	const heartbeatNote = heartbeatCleanupNote(cleanup);
	return { ok: true, detail: `已删除「${title(view)}」:${parts.join(";")}${heartbeatNote}${manifestNote}` };
}
