/**
 * macOS 实况探测:ps(BSD 语法) + /proc 不可用时的兼容解析。
 *
 * 与 Linux 的差别:
 *   - BSD ps 没有 etimes,用 etime([[dd-]hh:]mm:ss) / -axo pid=,ppid=,etime=,tty=,command=
 *   - 没有 /proc,| 进程名从 ps -axo pid=,comm= 取(GUI 应用为 .app 包内可执行文件)
 *   - 终端标签页不枚举(聚焦按窗口标题走 System Events)
 * 解析函数独立导出,便于在任意平台单测。
 */

import type { LiveApp, LiveProcess, LiveSnapshot, Tool } from "../model.ts";
import { classifyProcess } from "./classify.ts";
import { run } from "./exec.ts";
import { toolFromProcessName } from "./gui.ts";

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

function displayTitle(comm: string, tool: Tool): string {
	const bundle = /(?:^|\/)([^/]+)\.app\//i.exec(comm);
	if (bundle?.[1]) return bundle[1];
	if (tool === "zed") return "Zed";
	if (tool === "dsh") return "DeepSeek Harness";
	return comm.split("/").pop() || comm;
}

/** `ps -axo pid=,comm=` → 运行中的 Zed / DeepSeek Harness 应用(同一应用只留主进程第一条) */
export function parseMacGuiProcesses(text: string): LiveApp[] {
	const apps: LiveApp[] = [];
	const seen = new Set<Tool>();
	for (const line of text.split(/\r?\n/)) {
		const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
		if (!match) continue;
		const pid = Number(match[1]);
		const comm = match[2] ?? "";
		const base = comm.split("/").pop() ?? comm;
		const tool = toolFromProcessName(base);
		if (!tool || seen.has(tool)) continue;
		seen.add(tool);
		// macOS 没有 HWND;句柄槽放 pid 字符串,聚焦时用它精确定位应用进程
		apps.push({ tool, pid, hwnd: String(pid), title: displayTitle(comm, tool) });
	}
	return apps;
}

export async function listGuiAppsMac(): Promise<LiveApp[]> {
	const listed = await run("ps", ["-axo", "pid=,comm="]);
	if (!listed.ok) return [];
	return parseMacGuiProcesses(listed.out);
}

export async function probeLiveMac(): Promise<LiveSnapshot> {
	const [apps, ps] = await Promise.all([listGuiAppsMac(), run("ps", ["-axo", "pid=,ppid=,etime=,tty=,command="])]);
	if (!ps.ok) {
		return { processes: [], tabs: [], consoleWindows: [], apps, error: ps.error ?? "ps 执行失败" };
	}
	try {
		return {
			processes: classifyBsdPsRows(parseBsdPsOutput(ps.out)),
			tabs: [],
			consoleWindows: [],
			apps,
		};
	} catch (error) {
		return { processes: [], tabs: [], consoleWindows: [], apps, error: error instanceof Error ? error.message : String(error) };
	}
}
