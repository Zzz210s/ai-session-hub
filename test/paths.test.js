import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	aisHome,
	backupDir,
	cacheDir,
	configPath,
	extensionsConfigPath,
	liveDir,
	preflightStatePath,
	trashDir,
} from "../src/paths.ts";

test("路径解析:默认布局保持不变", () => {
	const home = join(tmpdir(), "fake-home");
	assert.equal(aisHome({}, home), join(home, ".ai-session-hub"));
	assert.equal(cacheDir({}, home), join(home, ".ai-session-hub", "cache"));
	assert.equal(liveDir({}, home), join(home, ".ai-sessions", "live"));
	assert.equal(trashDir({}, home), join(home, ".ai-session-hub", "trash"));
	assert.equal(backupDir({}, home), join(home, ".ai-session-hub", "backup"));
	assert.equal(configPath(home, {}), join(home, ".ai-session-hub", "config.json"));
	assert.equal(preflightStatePath({}, home), join(home, ".ai-session-hub", "preflight-state.json"));
	assert.equal(extensionsConfigPath({}, home), join(home, ".ai-session-hub", "extensions.json"));
	// 不传 home 时使用系统家目录
	assert.equal(aisHome({}), join(homedir(), ".ai-session-hub"));
});

test("路径解析:AIS_HOME / AIS_CACHE_DIR / AIS_LIVE_DIR 可覆盖且忽略空白", () => {
	const home = join(tmpdir(), "fake-home");
	const root = join(tmpdir(), "custom-hub");
	const cache = join(tmpdir(), "custom-cache");
	const live = join(tmpdir(), "custom-live");
	const env = { AIS_HOME: ` ${root} `, AIS_CACHE_DIR: ` ${cache} `, AIS_LIVE_DIR: ` ${live} ` };
	assert.equal(aisHome(env, home), root);
	assert.equal(trashDir(env, home), join(root, "trash"));
	assert.equal(backupDir(env, home), join(root, "backup"));
	assert.equal(configPath(home, env), join(root, "config.json"));
	assert.equal(preflightStatePath(env, home), join(root, "preflight-state.json"));
	assert.equal(extensionsConfigPath(env, home), join(root, "extensions.json"));
	assert.equal(cacheDir(env, home), cache);
	assert.equal(liveDir(env, home), live);
	assert.equal(aisHome({ AIS_HOME: "   " }, home), join(home, ".ai-session-hub"), "空白值回落默认");
});
