/**
 * 运行期路径的唯一解析入口。
 *
 * 默认布局保持向后兼容:
 *   ~/.ai-session-hub/{config.json,preflight-state.json,extensions.json,trash,backup,cache}
 *   ~/.ai-sessions/live                      (心跳注册表)
 *
 * 需要迁移/隔离时可用环境变量覆盖数据根、缓存与心跳目录,避免各模块各自拼路径。
 */

import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export const AIS_HOME_DIRNAME = ".ai-session-hub";
export const LIVE_RELATIVE_DIR = join(".ai-sessions", "live");

function nonEmpty(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
}

/** 数据根: AIS_HOME > ~/.ai-session-hub */
export function aisHome(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return nonEmpty(env.AIS_HOME) ?? join(home, AIS_HOME_DIRNAME);
}

/** 缓存目录: AIS_CACHE_DIR > <AIS_HOME>/cache */
export function cacheDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return nonEmpty(env.AIS_CACHE_DIR) ?? join(aisHome(env, home), "cache");
}

/** 心跳注册表: AIS_LIVE_DIR > ~/.ai-sessions/live */
export function liveDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return nonEmpty(env.AIS_LIVE_DIR) ?? join(home, LIVE_RELATIVE_DIR);
}

export function trashDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return join(aisHome(env, home), "trash");
}

/** 回收清单目录:与给定回收目录同级,名为 `<回收目录名>-manifests` */
export function trashManifestDirFor(trashDir: string): string {
	const absolute = resolve(trashDir);
	return join(dirname(absolute), `${basename(absolute)}-manifests`);
}

export function trashManifestDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return trashManifestDirFor(trashDir(env, home));
}

export function backupDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return join(aisHome(env, home), "backup");
}

export function configPath(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string {
	return join(aisHome(env, home), "config.json");
}

export function preflightStatePath(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return join(aisHome(env, home), "preflight-state.json");
}

export function extensionsConfigPath(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	return join(aisHome(env, home), "extensions.json");
}
