import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { printDoctor } from "../src/doctor.ts";
import { collectStorageStats, formatBytes } from "../src/storage-report.ts";

test("collectStorageStats:报告占用大小、条目数和可读写/可创建状态", async () => {
	const root = await mkdtemp(join(tmpdir(), "ais-storage-"));
	const dir = join(root, "data");
	await mkdir(dir);
	await writeFile(join(dir, "a.txt"), "12345");
	await writeFile(join(dir, "b.txt"), "678");
	const stats = await collectStorageStats([
		{ label: "数据目录", path: dir },
		{ label: "配置文件", path: join(dir, "a.txt") },
		{ label: "尚不存在", path: join(dir, "new", "deep", "file.txt") },
	]);
	const [dirStat, fileStat, missingStat] = stats;
	assert.equal(dirStat.exists, true);
	assert.equal(dirStat.kind, "directory");
	assert.equal(dirStat.bytes, 8);
	assert.equal(dirStat.entries, 2);
	assert.equal(dirStat.readable, true);
	assert.equal(dirStat.writable, true);
	assert.equal(fileStat.exists, true);
	assert.equal(fileStat.kind, "file");
	assert.equal(fileStat.bytes, 5);
	assert.equal(fileStat.entries, 1);
	assert.equal(missingStat.exists, false);
	assert.equal(missingStat.kind, "missing");
	assert.equal(missingStat.entries, 0);
	assert.equal(missingStat.creatable, false, "父目录还不存在时不可直接创建");
	assert.equal(formatBytes(512), "512 B");
	assert.equal(formatBytes(2048), "2.0 KB");
});

test("printDoctor:输出各数据路径、占用/条目数、权限状态", async () => {
	const originalHome = process.env.AIS_HOME;
	const root = await mkdtemp(join(tmpdir(), "ais-doctor-"));
	process.env.AIS_HOME = root;
	await mkdir(join(root, "cache"));
	await writeFile(join(root, "cache", "entry.json"), "{}");
	const logs = [];
	const originalLog = console.log;
	console.log = (...items) => logs.push(items.join(" "));
	try {
		await printDoctor({
			views: [],
			live: { processes: [], tabs: [], consoleWindows: [], apps: [] },
			heartbeatCount: 0,
		});
	} finally {
		console.log = originalLog;
		if (originalHome === undefined) delete process.env.AIS_HOME;
		else process.env.AIS_HOME = originalHome;
	}
	const text = logs.join("\n");
	assert.match(text, /数据路径\(占用 \/ 条目数 \/ 权限\)/);
	assert.match(text, /缓存/);
	assert.match(text, /2 B;1 项;可读写/);
	assert.match(text, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
