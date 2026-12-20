/**
 * 移动文件/目录;跨文件系统(EXDEV,如 Linux 的 /tmp 与 $HOME 分属不同挂载)时
 * 退化为「复制到目标 → 删除源」,保证回收站/内部回收目录在跨盘时仍可用。
 */

import { cpSync, renameSync, rmSync } from "node:fs";
import { cp, rename, rm } from "node:fs/promises";

function isCrossDevice(error: unknown): boolean {
	return (error as NodeJS.ErrnoException | undefined)?.code === "EXDEV";
}

/** 异步移动路径:同盘 rename,跨盘 copy + rm;复制失败不留下半截目标 */
export async function movePath(source: string, target: string): Promise<void> {
	try {
		await rename(source, target);
	} catch (error) {
		if (!isCrossDevice(error)) throw error;
		await cp(source, target, { recursive: true, force: false, preserveTimestamps: true });
		try {
			await rm(source, { recursive: true, force: true });
		} catch (removeError) {
			await rm(target, { recursive: true, force: true }).catch(() => {});
			throw removeError;
		}
	}
}

/** 同步版本:回收站实现是同步 API(file move + trashinfo 写入需连续完成) */
/** 把移动失败原因说清楚(跨盘 rename 会返回裸 EXDEV) */
export function describeMoveError(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	const code = (error as NodeJS.ErrnoException | undefined)?.code;
	if (code === "EXDEV" || /EXDEV/.test(message)) return `跨盘移动失败(回收目录与源文件不在同一磁盘):${message}`;
	return message;
}

export function movePathSync(source: string, target: string): void {
	try {
		renameSync(source, target);
	} catch (error) {
		if (!isCrossDevice(error)) throw error;
		cpSync(source, target, { recursive: true, force: false, preserveTimestamps: true });
		try {
			rmSync(source, { recursive: true, force: true });
		} catch (removeError) {
			rmSync(target, { recursive: true, force: true });
			throw removeError;
		}
	}
}
