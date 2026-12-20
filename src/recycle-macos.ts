/**
 * macOS 回收站:交给 Finder 执行 delete(POSIX file),与手动移到废纸篓同一条路径,
 * 支持 Finder 的"放回原处";失败(无自动化权限/文件不可删)返回 ok:false,由调用方退回内部回收目录。
 */

import { execFile } from "node:child_process";
import type { RecycleResult } from "./recycle.ts";

const SCRIPT = [
	"on run argv",
	'\ttell application "Finder"',
	"\t\trepeat with p in argv",
	"\t\t\tdelete (POSIX file (contents of p))",
	"\t\tend repeat",
	"\tend tell",
	'\treturn "OK"',
	"end run",
].join("\n");

export function recycleManyToSystemMac(paths: string[]): Promise<Map<string, RecycleResult>> {
	const out = new Map<string, RecycleResult>();
	if (paths.length === 0) return Promise.resolve(out);
	return new Promise((resolve) => {
		execFile("/usr/bin/osascript", ["-e", SCRIPT, ...paths], { timeout: 30_000 }, (error, stdout, stderr) => {
			const ok = !error && stdout.trim() === "OK";
			const rawDetail = stderr.trim() || error?.message || "Finder 没有回话";
			const detail = /not authori[sz]ed|automation|-1743/i.test(rawDetail)
				? "macOS 需要为终端开启「自动化」权限才能把文件移到废纸篓"
				: rawDetail;
			for (const path of paths) out.set(path, ok ? { ok: true } : { ok: false, detail });
			resolve(out);
		});
	});
}
