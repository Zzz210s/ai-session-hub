/**
 * TUI 本地归档状态:只在 ais 看板里记录“隐藏/取消隐藏”,不修改任何工具的真实会话文件。
 *
 * 语义(按 `tool:id` 记录):
 *   - archived   本地归档
 *   - unarchived 本地取消归档(优先于 archived,兼容旧配置)
 */

import type { SessionRecord, SessionView } from "./model.ts";

export interface ArchivePrefs {
	archived: string[];
	unarchived: string[];
}

export interface ArchiveState {
	archived: ReadonlySet<string>;
	unarchived: ReadonlySet<string>;
}

export const EMPTY_ARCHIVE_PREFS: ArchivePrefs = { archived: [], unarchived: [] };

export function archiveKey(view: Pick<SessionRecord, "tool" | "id">): string {
	return `${view.tool}:${view.id}`;
}

export function createArchiveState(prefs: ArchivePrefs = EMPTY_ARCHIVE_PREFS): ArchiveState {
	return {
		archived: new Set(prefs.archived),
		unarchived: new Set(prefs.unarchived),
	};
}

/** 把当前状态整理成可写盘的偏好(排序保证多次写盘结果稳定) */
export function archivePrefsFromState(state: ArchiveState): ArchivePrefs {
	return {
		archived: [...state.archived].sort(),
		unarchived: [...state.unarchived].sort(),
	};
}

/** 当前是否应视为归档:本地取消归档优先于本地归档 */
export function isEffectivelyArchived(view: Pick<SessionRecord, "tool" | "id">, state: ArchiveState): boolean {
	const key = archiveKey(view);
	if (state.unarchived.has(key)) return false;
	return state.archived.has(key);
}

/** 生成显示用行:只改视图对象的 archived 字段,不碰磁盘、不改入参数组 */
export function applyArchiveState<T extends SessionView>(rows: readonly T[], state: ArchiveState): T[] {
	return rows.map((row) => {
		const archived = isEffectivelyArchived(row, state);
		if (Boolean(row.archived) === archived) return row;
		return { ...row, archived };
	});
}

/** 翻转一条会话的归档状态:归档→取消归档;未归档→归档 */
export function toggleArchiveState(state: ArchiveState, view: Pick<SessionRecord, "tool" | "id">): ArchiveState {
	const key = archiveKey(view);
	const archived = new Set(state.archived);
	const unarchived = new Set(state.unarchived);
	if (isEffectivelyArchived(view, state)) {
		archived.delete(key);
		unarchived.add(key);
	} else {
		unarchived.delete(key);
		archived.add(key);
	}
	return { archived, unarchived };
}
