/**
 * 会话存储的"结构指纹":用于判断**要不要重新扫描**。
 *
 * 判据只有"有没有新会话/会话消失"这一层:统计存储目录的 mtime(新增/删除文件会改目录 mtime)。
 * 不 stat 每个会话文件(那是扫描本身的开销,500 个文件约 200-300ms),也不看 opencode 数据库的 mtime
 * (它是共用库,写得频繁,会让指纹永远在变)。
 *
 * 于是:平时每 3 秒的刷新只需 ~10-25ms 就能确认"列表没变",不必重扫;真出现新会话时立刻重扫。
 */

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { claudeProjectsRoot } from "./claude.ts";
import { opencodeDbPath } from "./opencode.ts";
import { piSessionsRoot } from "./pi.ts";

/** 指纹的来源路径(测试可只覆盖其中几项,指向临时目录) */
export interface SignatureSources {
	piSessions: string;
	claudeProjects: string;
	opencodeDb: string;
}

function defaultSources(): SignatureSources {
	return {
		piSessions: piSessionsRoot(),
		claudeProjects: claudeProjectsRoot(),
		opencodeDb: opencodeDbPath(),
	};
}

/** 目录指纹:统计子目录名与 mtime(新增/删除会话会改目录 mtime) */
function dirSignature(root: string): string {
	try {
		// junction/符号链接在 dirent 里不是 isDirectory():统一 stat 跟随后再判类型,
		// 否则迁到 G 盘的 pi 会话目录(全是 junction)不会进指纹
		const parts: string[] = [];
		for (const entry of readdirSync(root, { withFileTypes: true })) {
			const full = join(root, entry.name);
			let info: ReturnType<typeof statSync>;
			try {
				info = statSync(full);
			} catch {
				parts.push(`${entry.name}:?`);
				continue;
			}
			if (info.isDirectory()) parts.push(`${entry.name}:${info.mtimeMs}`);
		}
		parts.sort();
		return `${parts.length}[${parts.join(",")}]`;
	} catch {
		return "missing";
	}
}

function existsSignature(file: string): string {
	try {
		statSync(file);
		return "present";
	} catch {
		return "missing";
	}
}

/** 各工具会话存储的结构指纹(便宜:只 readdir + 目录/库文件 stat) */
export function sessionSignature(override: Partial<SignatureSources> = {}): string {
	const sources = { ...defaultSources(), ...override };
	return [
		dirSignature(sources.piSessions),
		dirSignature(sources.claudeProjects),
		existsSignature(sources.opencodeDb),
	].join(";");
}
