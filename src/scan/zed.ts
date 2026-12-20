/**
 * Zed agent 线程采集:只读 %LOCALAPPDATA%\Zed\threads\threads.db(SQLite)。
 * 表 threads 的列:id/summary/updated_at/created_at/folder_paths/parent_id/data(zstd BLOB)。
 * data 是整条线程的压缩 JSON,解出首条用户消息与消息条数(见 gui-content.ts);解不开就退回标题。
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SessionRecord } from "../model.ts";
import { zedThreadContent } from "./gui-content.ts";
import { fileMeta, toSnippet } from "./io.ts";

export function zedThreadsDbPath(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
	home: string = homedir(),
): string {
	if (platform === "win32") {
		const local = env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local");
		return join(local, "Zed", "threads", "threads.db");
	}
	if (platform === "darwin") {
		return join(home, "Library", "Application Support", "Zed", "threads", "threads.db");
	}
	const dataHome = env.XDG_DATA_HOME?.trim() || join(home, ".local", "share");
	return join(dataHome, "zed", "threads", "threads.db");
}

/** Zed 的时间戳形如 2026-09-03T12:57:57.162282600+00:00(9 位小数);JS 只认 3 位 */
export function parseZedTime(value: unknown): Date | undefined {
	if (typeof value !== "string" || value.length === 0) return undefined;
	const fixed = value.replace(/\.(\d{3})\d*/, ".$1");
	const parsed = Date.parse(fixed);
	return Number.isFinite(parsed) ? new Date(parsed) : undefined;
}

/** folder_paths 可能是单个路径字符串,也可能是 JSON 数组(多根工作区) */
export function firstFolder(value: unknown): string {
	if (typeof value !== "string" || value.length === 0) return "";
	const text = value.trim();
	if (text.startsWith("[")) {
		try {
			const list = JSON.parse(text) as unknown;
			if (Array.isArray(list) && typeof list[0] === "string") return list[0];
		} catch {
			// 解析失败:按设计留空
		}
		// JSON 数组但首元素非字符串 / 空数组 / 解析失败,都返回空串
		return "";
	}
	return text;
}

interface ZedRow {
	id: string;
	summary: string | null;
	updated_at: string | null;
	created_at: string | null;
	folder_paths: string | null;
	parent_id: string | null;
	size: number | null;
	data: Uint8Array | null;
}

export async function scanZedSessions(dbPath: string = zedThreadsDbPath()): Promise<SessionRecord[]> {
	if (!existsSync(dbPath)) return [];
	try {
		// 时间解析失败时用文件 mtime 兜底(设计 §4);循环外取一次,避免每行重复 stat
		const meta = await fileMeta(dbPath).catch(() => null);
		const { DatabaseSync } = await import("node:sqlite");
		const db = new DatabaseSync(dbPath, { readOnly: true });
		try {
			const rows = db
				.prepare(
					"SELECT id, summary, updated_at, created_at, folder_paths, parent_id, length(data) AS size, data FROM threads ORDER BY updated_at DESC",
				)
				.all() as unknown as ZedRow[];
			// 只列顶层线程:Zed 面板本身也只列顶层,parent_id 非空的子线程(agent 派生的子会话)
			// 在面板里是嵌套在父线程内部显示的。本机实测某父线程派生过 19 个子线程,
			// 全部平铺出来会把面板淹没成 22 条,与用户在 Zed 里看到的 3 条对不上。
			const topLevel = rows.filter((row) => !row.parent_id);
			return topLevel.map((row) => {
				const title = (row.summary ?? "").trim();
				const content = zedThreadContent(row.data);
				const body = content.firstMessage;
				const created = parseZedTime(row.created_at);
				const updated = parseZedTime(row.updated_at);
				return {
					tool: "zed" as const,
					id: row.id,
					file: dbPath,
					cwd: firstFolder(row.folder_paths),
					name: title || undefined,
					// 与 opencode 一致:Zed 的 summary 是自动生成标题,不算“用户命名”
					named: false,
					topic: title || toSnippet(body),
					// 正文解不开(坏 blob / 老库)时退回摘要,与之前行为一致
					firstMessage: body || title,
					messageCount: content.messageCount || undefined,
					createdAt: created ?? updated ?? meta?.mtime ?? new Date(0),
					updatedAt: updated ?? created ?? meta?.mtime ?? new Date(0),
					parentId: row.parent_id ?? undefined,
					sizeBytes: row.size ?? undefined,
				};
			});
		} finally {
			db.close();
		}
	} catch {
		return [];
	}
}
