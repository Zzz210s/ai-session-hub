/**
 * opencode 会话删除:走官方 CLI `opencode session delete <id>`。
 * 直接改 SQLite 有损坏应用数据的风险,删除交给应用自己的命令。
 */

import { type CliResult, runCliCommand } from "./cli-run.ts";
import { cliAvailable, missingCliMessage, resolveCliCommand } from "./resume.ts";

export interface OpencodeDeleteDeps {
	/** 命令执行器(单测注入;默认真跑) */
	run?: (command: string, args: string[]) => Promise<CliResult>;
}

export async function deleteOpencodeSession(id: string, deps: OpencodeDeleteDeps = {}): Promise<CliResult> {
	const command = resolveCliCommand("opencode");
	if (!cliAvailable("opencode") || !command.includes("/")) return { ok: false, detail: missingCliMessage("opencode") };
	const run = deps.run ?? runCliCommand;
	const result = await run(command, ["session", "delete", id]);
	if (!result.ok) return { ok: false, detail: `opencode 删除会话失败: ${result.detail || "命令没有输出"} (命令: ${command})` };
	const firstLine = result.detail.split("\n").map((line) => line.trim()).find(Boolean);
	return { ok: true, detail: firstLine ? `opencode 已删除会话(命令: ${command}; ${firstLine})` : `opencode 已删除会话(命令: ${command})` };
}
