/**
 * 路径占用统计:TUI 删除前计算待删文件大小复用。
 * 只读;不穷举目录条目数,递归累计文件字节数(目录本身不计体积;符号链接只算链接本身)。
 */

import { lstat, readdir } from "node:fs/promises";

export interface StorageUsage {
	bytes: number;
	entries: number;
}

/** 递归累计文件字节数(目录本身不计体积;符号链接只算链接本身) */
export async function pathUsage(target: string): Promise<StorageUsage> {
	try {
		const info = await lstat(target);
		if (!info.isDirectory()) return { bytes: info.size, entries: 1 };
		let bytes = 0;
		let entries = 0;
		const children = await readdir(target);
		entries = children.length;
		for (const name of children) {
			const child = await pathUsage(`${target}/${name}`);
			bytes += child.bytes;
		}
		return { bytes, entries };
	} catch {
		return { bytes: 0, entries: 0 };
	}
}
