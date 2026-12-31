/**
 * Linux 实况探测(与 windows.ps1 同构,输出同一个 LiveSnapshot)。
 *
 * 与 Windows 的差别:
 *   - 进程来自 `ps -eo pid=,ppid=,etimes=,tty=,args=`(etimes 比 lstart 好解析,且不受语言影响)
 *   - 没有 Windows Terminal,没有 UI Automation:标签页这一层不存在(Linux 下会话的
 *     工作/等待状态来自心跳注册表 ~/.ai-sessions/live,那是跨平台的)
 *   - 聚焦窗口走 wmctrl / xdotool(有就用,没有就给明确提示)
 *
 * 纯解析部分(parsePsOutput)独立导出,便于在任意平台上单测。
 */

import type { LiveProcess } from "../model.ts";
import type { LiveSnapshot } from "./windows.ts";
import { classifyProcess } from "./classify.ts";
import { run } from "./exec.ts";

export interface PsRow {
	pid: number;
	ppid: number;
	/** 已运行秒数 */
	elapsedSeconds: number;
	/** 控制终端(如 pts/3),无终端为 "?" */
	tty: string;
	args: string;
}

/** 解析 `ps -eo pid=,ppid=,etimes=,tty=,args=`(依序取前 4 个字段,其余整段是命令行) */
export function parsePsOutput(text: string): PsRow[] {
	const rows: PsRow[] = [];
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(trimmed);
		if (!match) continue;
		rows.push({
			pid: Number(match[1]),
			ppid: Number(match[2]),
			elapsedSeconds: Number(match[3]),
			tty: match[4] ?? "?",
			args: match[5] ?? "",
		});
	}
	return rows;
}

/** ps 快照 → 会话进程(与 Windows 侧共用 classifyProcess 的判定) */
export function classifyPsRows(rows: PsRow[], now = Date.now()): LiveProcess[] {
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


export async function probeLiveLinux(): Promise<LiveSnapshot> {
	const result = await run("ps", ["-eo", "pid=,ppid=,etimes=,tty=,args="]);
	if (!result.ok) {
		return { processes: [], tabs: [], consoleWindows: [], error: result.error ?? "ps 执行失败" };
	}
	try {
		return { processes: classifyPsRows(parsePsOutput(result.out)), tabs: [], consoleWindows: [] };
	} catch (error) {
		return { processes: [], tabs: [], consoleWindows: [], error: error instanceof Error ? error.message : String(error) };
	}
}
