/**
 * 数据路径占用/权限探测:供 `ais doctor` 报告、保留策略/回收清单统计体积复用。
 * 只读;不跟随目录符号链接(避免环),权限探测失败视为不可访问。
 */

import { constants } from "node:fs";
import { access, lstat, readdir } from "node:fs/promises";
import { dirname } from "node:path";
import {
	aisHome,
	backupDir,
	cacheDir,
	configPath,
	extensionsConfigPath,
	liveDir,
	preflightStatePath,
	trashDir,
	trashManifestDir,
} from "./paths.ts";

export interface StoragePathSpec {
	label: string;
	path: string;
}

export interface StorageStat extends StoragePathSpec {
	exists: boolean;
	kind: "missing" | "file" | "directory" | "other";
	bytes: number;
	/** 目录:直接子项数;文件:1;不存在:0 */
	entries: number;
	readable: boolean;
	writable: boolean;
	/** 不存在时父目录是否可写(能创建) */
	creatable: boolean;
}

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

async function canAccess(target: string, mode: number): Promise<boolean> {
	try {
		await access(target, mode);
		return true;
	} catch {
		return false;
	}
}

async function inspectPath(spec: StoragePathSpec): Promise<StorageStat> {
	let info: Awaited<ReturnType<typeof lstat>> | undefined;
	try {
		info = await lstat(spec.path);
	} catch {
		info = undefined;
	}
	if (!info) {
		return {
			...spec,
			exists: false,
			kind: "missing",
			bytes: 0,
			entries: 0,
			readable: false,
			writable: false,
			creatable: await canAccess(dirname(spec.path), constants.W_OK),
		};
	}
	const isDir = info.isDirectory();
	const usage = isDir ? await pathUsage(spec.path) : { bytes: info.size, entries: 1 };
	return {
		...spec,
		exists: true,
		kind: isDir ? "directory" : info.isFile() ? "file" : "other",
		bytes: usage.bytes,
		entries: isDir ? usage.entries : 1,
		readable: await canAccess(spec.path, constants.R_OK),
		writable: await canAccess(spec.path, constants.W_OK),
		creatable: false,
	};
}

/** 默认需要诊断的路径集合 */
export function defaultStoragePaths(): StoragePathSpec[] {
	return [
		{ label: "数据根", path: aisHome() },
		{ label: "主配置", path: configPath() },
		{ label: "预检状态", path: preflightStatePath() },
		{ label: "扩展配置", path: extensionsConfigPath() },
		{ label: "心跳目录", path: liveDir() },
		{ label: "缓存", path: cacheDir() },
		{ label: "内部回收", path: trashDir() },
		{ label: "回收清单", path: trashManifestDir() },
		{ label: "Zed 备份", path: backupDir() },
	];
}

export async function collectStorageStats(specs: StoragePathSpec[] = defaultStoragePaths()): Promise<StorageStat[]> {
	return Promise.all(specs.map(inspectPath));
}

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
	if (bytes < 1024) return `${bytes} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}
