/**
 * 剪贴板写入(独立成文件:actions.ts 已接近 200 行上限,且这里只依赖 execFile)。
 * 保持返回文案与原先一致("已复制: …"),既有调用方与测试无需改动。
 *
 * Windows 不能把文本直接写进 clip.exe:它按当前控制台代码页(中文机器 CP936)解码
 * stdin,而这里写的是 UTF-8 字节,非 ASCII 一律乱码(会话标题、中文项目路径必中)。
 * 因此 Windows 改走 PowerShell:文本先 base64,脚本里由 .NET 按 UTF-8 解码再
 * Set-Clipboard,全程不经过代码页。Linux 的 wl-copy/xclip 本就按 UTF-8 处理,不变。
 */

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { ActionResult } from "./actions.ts";

/** 一条写入计划:命令、参数、要写进 stdin 的文本,以及缺命令时的退路 */
export interface ClipboardPlan {
	/** 系统剪贴板命令 */
	clip: string;
	args: string[];
	/** 写进子进程 stdin 的文本(Windows 把文本编进命令行参数,故为空串) */
	stdin: string;
	/** 原始文本(仅用于失败提示里的「可手动复制」) */
	text: string;
	/** 命令不存在(spawn ENOENT)时的退路:Windows 退回 clip.exe */
	fallback?: ClipboardPlan;
	/** 延迟创建回退(仅真正失败时才落临时文件,正常复制不创建) */
	fallbackFactory?: () => ClipboardPlan;
	/** 任意失败都尝试回退(默认只在 ENOENT 时;stdin 失败时用于临时文件兜底) */
	retryFallbackOnFailure?: boolean;
	/** 临时文件的 Node 侧清理(与脚本里的 Remove-Item 双保险;失败路径也由调用方 finally 触发) */
	cleanup?: () => void;
}

/** 可注入的副作用(测试用来构造写文件失败的路径) */
export interface ClipboardDeps {
	/** 超长文本落临时文件的写实现,默认 writeFileSync */
	writeTemp?: (path: string, text: string) => void;
}

function defaultWriteTemp(path: string, text: string): void {
	writeFileSync(path, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
	if (process.platform !== "win32") chmodSync(path, 0o600);
}

/** Windows 命令行上限约 32767;base64 膨胀 4/3,超过此长度改用 UTF-8 临时文件 */
const MAX_INLINE_CHARS = 4000;

const PS = "powershell.exe";
const PS_ARGS = ["-NoProfile", "-NonInteractive", "-Command"];

/** System32 下的 Windows PowerShell;不在标准位置就交给 PATH 解析 */
function powershellPath(env: NodeJS.ProcessEnv): string {
	const root = env.SystemRoot ?? env.windir;
	if (!root) return PS;
	const full = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
	return existsSync(full) ? full : PS;
}

/** 退路:clip.exe 直接吃 stdin(非 ASCII 会按 CP936 解成乱码,只在 PowerShell 缺失时用) */
function clipExePlan(text: string): ClipboardPlan {
	return { clip: "clip.exe", args: [], stdin: text, text };
}

/** 临时文件兜底:超长文本写入 0600 临时文件,由 PowerShell 读回并删除;任何时候都由 Node cleanup */
function windowsTempPlan(text: string, env: NodeJS.ProcessEnv, deps: ClipboardDeps = {}): ClipboardPlan {
	const clip = powershellPath(env);
	const path = join(tmpdir(), `ais-clipboard-${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}.txt`);
	const cleanup = (): void => {
		try {
			unlinkSync(path);
		} catch {
			/* 已删或不可删,忽略 */
		}
	};
	try {
		(deps.writeTemp ?? defaultWriteTemp)(path, text);
		// 注入的写实现可能没带 mode;每次都收紧到 0600(Windows 忽略 chmod 失败)
		if (process.platform !== "win32") chmodSync(path, 0o600);
	} catch (error) {
		cleanup();
		throw error;
	}
	const literal = path.replace(/'/g, "''");
	const script =
		`$t=[IO.File]::ReadAllText('${literal}',[Text.Encoding]::UTF8);Set-Clipboard -Value $t;` +
		`Remove-Item -LiteralPath '${literal}' -Force -ErrorAction SilentlyContinue`;
	return { clip, args: [...PS_ARGS, script], stdin: "", text, fallback: clipExePlan(text), cleanup };
}

/** 常规 PowerShell 写剪贴板:短文本 base64 内联;长文本优先走 stdin,避免整段正文落盘 */
function windowsPlan(text: string, env: NodeJS.ProcessEnv, deps: ClipboardDeps = {}): ClipboardPlan {
	const clip = powershellPath(env);
	if (text.length <= MAX_INLINE_CHARS) {
		const b64 = Buffer.from(text, "utf8").toString("base64");
		// 空串会让 Set-Clipboard 抛 ArgumentNullException(值不能为 null),改用 $null 清空
		const script = `$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'));if($t.Length -eq 0){$t=$null};Set-Clipboard -Value $t`;
		return { clip, args: [...PS_ARGS, script], stdin: "", text, fallback: clipExePlan(text) };
	}
	const script =
		`$r=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.Encoding]::UTF8);` +
		`$t=$r.ReadToEnd();$r.Dispose();if($t.Length -eq 0){$t=$null};Set-Clipboard -Value $t`;
	const plan: ClipboardPlan = {
		clip,
		args: [...PS_ARGS, script],
		stdin: text,
		text,
		retryFallbackOnFailure: true,
	};
	let fallback: ClipboardPlan | undefined;
	// 延迟到 stdin 方案真的失败时再创建临时文件;正常路径不产生包含正文的临时文件
	Object.defineProperty(plan, "fallback", {
		enumerable: false,
		configurable: true,
		get() {
			fallback ??= windowsTempPlan(text, env, deps);
			return fallback;
		},
	});
	return plan;
}

/** 选命令并把文本编成该命令能无损接住的形态(可注入 env/platform 便于单测) */
export function clipboardPlan(
	text: string,
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
	deps: ClipboardDeps = {},
): ClipboardPlan {
	if (platform === "win32") return windowsPlan(text, env, deps);
	if (platform === "darwin") return { clip: "pbcopy", args: [], stdin: text, text };
	const clip = env.WAYLAND_DISPLAY ? "wl-copy" : env.DISPLAY ? "xclip" : "wl-copy";
	return { clip, args: clip === "xclip" ? ["-selection", "clipboard"] : [], stdin: text, text };
}

/**
 * 执行一条写入计划,等 execFile 回调落定后回结果。
 *
 * 只在 execFile 回调里 resolve:子进程启动失败(ENOENT)与正常结束都会走到回调,
 * 而 spawn 失败时 stdin 只 emit "close"(既无 error 也无 finish),若把 stdin 的
 * 完成也当门闩就会永久挂起。
 *
 * 子进程没有 stdin,或 stdin 提前关闭(子进程没读完输入 -> EPIPE),都不能报成功:
 * 那会出现"提示已复制、其实没复制"。stdin 的 error 只记录到 stdinError,用来覆盖
 * 回调那侧的成功文案;错误与否仍以回调为准。
 *
 * timeout 兜住"子进程既不读 stdin 也不退出"的死角:超时由 execFile 杀进程并回调。
 */
export function writeClipboard(plan: ClipboardPlan, timeoutMs = 5000): Promise<ActionResult> {
	return new Promise<ActionResult>((resolve) => {
		let settled = false;
		let stdinError: Error | null = null;
		const finish = (childError: unknown): void => {
			if (settled) return;
			settled = true;
			let message = "";
			if (stdinError) message = stdinError.message;
			else if (childError) message = childError instanceof Error ? childError.message : String(childError);
			message = message.split("\n")[0];
			resolve(
				message
					? { ok: false, detail: `复制失败(${plan.clip}):${message}\n可手动复制:${plan.text}` }
					: { ok: true, detail: `已复制: ${plan.text}` },
			);
		};
		const child = execFile(plan.clip, plan.args, { timeout: timeoutMs }, (error) => {
			finish(error ?? null);
		});
		if (!child.stdin) {
			finish(new Error("子进程没有 stdin,无法写入文本"));
			return;
		}
		child.stdin.on("error", (error) => {
			stdinError = error;
		});
		child.stdin.end(plan.stdin);
	});
}

/**
 * 执行计划;命令缺失(ENOENT)时按 fallback 重试,长文本 stdin 失败时也会尝试临时文件兜底。
 * 无论成功失败都在 finally 里删临时文件(Node 侧保证清理;延迟创建的回退也要清理)。
 * ENOENT 只认失败描述的首行:detail 末尾会附"可手动复制:<用户文本>",
 * 用户文本里恰好含 ENOENT 时不能误触发 clip.exe 回退。
 */
export async function runClipboardPlan(plan: ClipboardPlan): Promise<ActionResult> {
	const cleanups = new Set<() => void>();
	const register = (current: ClipboardPlan): void => {
		if (current.cleanup) cleanups.add(current.cleanup);
	};
	let primaryResult: ActionResult | undefined;
	try {
		let current: ClipboardPlan | undefined = plan;
		let depth = 0;
		while (current && depth < 4) {
			register(current);
			const result = await writeClipboard(current);
			const failureLine = result.detail.split("\n", 1)[0] ?? "";
			if (result.ok) {
				if (depth === 0) return result;
				if (current.clip === "clip.exe") {
					return { ok: true, detail: `已复制(经 clip.exe 回退,非 ASCII 可能乱码): ${plan.text}` };
				}
				return { ok: true, detail: `已复制(经 ${current.clip} 回退): ${plan.text}` };
			}
			if (depth === 0) primaryResult = result;
			if (current.retryFallbackOnFailure !== true && !failureLine.includes("ENOENT")) {
				return primaryResult ?? result;
			}
			let fallback: ClipboardPlan | undefined;
			try {
				fallback = current.fallback;
			} catch {
				/* 延迟回退构造失败(如临时文件不可写):按主路径失败返回 */
			}
			if (!fallback && current.fallbackFactory) {
				try {
					fallback = current.fallbackFactory();
				} catch {
					/* 同上 */
				}
			}
			if (!fallback) return primaryResult ?? result;
			register(fallback);
			current = fallback;
			depth++;
		}
		return (
			primaryResult ?? {
				ok: false,
				detail: `复制失败:未找到可用的剪贴板命令\n可手动复制:${plan.text}`,
			}
		);
	} finally {
		for (const cleanup of Array.from(cleanups).reverse()) {
			try {
				cleanup();
			} catch {
				/* 清理失败不影响复制结果 */
			}
		}
	}
}

/** copyToClipboard 的可选注入(测试用;默认走真实环境) */
export interface CopyOptions extends ClipboardDeps {
	env?: NodeJS.ProcessEnv;
	platform?: NodeJS.Platform;
}

/**
 * 把文本写进系统剪贴板(行为与文案不变;真正的编码与命令选择见 clipboardPlan)。
 * 任何同步异常(TEMP 不可写/磁盘满)都转成 {ok:false},不让异常逃到调用方。
 */
export async function copyToClipboard(text: string, options: CopyOptions = {}): Promise<ActionResult> {
	try {
		const plan = clipboardPlan(text, options.env ?? process.env, options.platform ?? process.platform, options);
		return await runClipboardPlan(plan);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, detail: `复制失败:${message}\n可手动复制:${text}` };
	}
}
