/**
 * macOS 实况探测:ps(BSD 语法) + /proc 不可用时的兼容解析。
 *
 * 与 Linux 的差别:
 *   - BSD ps 没有 etimes,用 etime([[dd-]hh:]mm:ss) / -axo pid=,ppid=,etime=,tty=,command=
 *   - 没有 /proc,进程信息统一从 ps 取
 *   - 终端标签页不枚举(聚焦按窗口标题走 System Events)
 * 解析函数独立导出,便于在任意平台单测。
 */

import type { LiveProcess } from "../model.ts";
import { classifyProcess } from "./classify.ts";
import { run } from "./exec.ts";
import type { LiveSnapshot } from "./windows.ts";

export interface MacPsRow {
	pid: number;
	ppid: number;
	elapsedSeconds: number;
	tty: string;
	args: string;
}

/** BSD etime:`ss` / `mm:ss` / `hh:mm:ss` / `dd-hh:mm:ss` -> 秒(坏数据记 0) */
export function parseBsdElapsed(raw: string): number {
	const text = raw.trim();
	if (!text) return 0;
	const dash = text.indexOf("-");
	const dayPart = dash >= 0 ? text.slice(0, dash) : "";
	const rest = dash >= 0 ? text.slice(dash + 1) : text;
	if (dash >= 0 && !/^\d+$/.test(dayPart)) return 0;
	if (!/^\d+(?::\d+){0,2}$/.test(rest)) return 0;
	const parts = rest.split(":").map(Number);
	if (parts.some((n) => !Number.isInteger(n) || n < 0)) return 0;
	const days = dash >= 0 ? Number(dayPart) : 0;
	if (parts.length === 1) return days * 86400 + parts[0];
	if (parts.length === 2) return days * 86400 + parts[0] * 60 + parts[1];
	return days * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
}

/** 解析 `ps -axo pid=,ppid=,etime=,tty=,command=`(依序取前 4 列,其余为完整命令行) */
export function parseBsdPsOutput(text: string): MacPsRow[] {
	const rows: MacPsRow[] = [];
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const match = /^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(trimmed);
		if (!match) continue;
		rows.push({
			pid: Number(match[1]),
			ppid: Number(match[2]),
			elapsedSeconds: parseBsdElapsed(match[3] ?? ""),
			tty: match[4] ?? "??",
			args: match[5] ?? "",
		});
	}
	return rows;
}

/** ps 行 → 会话进程(判定逻辑与 Windows/Linux 共用 classifyProcess) */
export function classifyBsdPsRows(rows: MacPsRow[], now = Date.now()): LiveProcess[] {
	const processes: LiveProcess[] = [];
	for (const row of rows) {
		const kind = classifyProcess(row.args);
		if (!kind) continue;
		processes.push({
			pid: row.pid,
			tool: kind.tool,
			startedAt: new Date(now - row.elapsedSeconds * 1000),
			args: row.args.slice(0, 400),
			internal: kind.internal,
		});
	}
	return processes;
}

export async function probeLiveMac(): Promise<LiveSnapshot> {
	const ps = await run("ps", ["-axo", "pid=,ppid=,etime=,tty=,command="]);
	if (!ps.ok) {
		return { processes: [], tabs: [], consoleWindows: [], error: ps.error ?? "ps 执行失败" };
	}
	try {
		return {
			processes: classifyBsdPsRows(parseBsdPsOutput(ps.out)),
			tabs: [],
			consoleWindows: [],
		};
	} catch (error) {
		return { processes: [], tabs: [], consoleWindows: [], error: error instanceof Error ? error.message : String(error) };
	}
}
