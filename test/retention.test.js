import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseArgs } from "../src/args.ts";
import { DEFAULT_RETENTION, readRetentionPolicy, runRetention } from "../src/retention.ts";
import { recordTrashBatch, trashManifestDir } from "../src/trash.ts";

const OLD = new Date("2020-01-01T00:00:00Z");
const NOW = new Date("2026-12-23T12:00:00Z");

async function writeOld(path, content, old) {
	await writeFile(path, content);
	if (old) await utimes(path, OLD, OLD);
	return path;
}

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "ais-retention-"));
	const dirs = {
		root,
		trashDir: join(root, "trash"),
		manifestDir: join(root, "trash-manifests"),
		backupDir: join(root, "backup"),
		cacheDir: join(root, "cache"),
		homeDir: join(root, "home"),
		configPath: join(root, "config.json"),
	};
	for (const dir of Object.values(dirs)) if (dir !== dirs.configPath && dir !== root) await mkdir(dir, { recursive: true });
	return dirs;
}

async function payload(path) {
	await writeFile(path, "payload");
	return path;
}

test("runRetention:清理过期的回收批次/清单、旧备份和临时文件,保留当前条目", async () => {
	const dirs = await fixture();
	try {
		const oldTrash = await payload(join(dirs.trashDir, "2020__pi__old.jsonl"));
		const oldBatch = await recordTrashBatch({
			trashDir: dirs.trashDir,
			manifestDir: dirs.manifestDir,
			tool: "pi",
			sessionId: "old",
			entries: [{ name: "2020__pi__old.jsonl", originalPath: "/orig/old.jsonl", sizeBytes: 7, location: "trash" }],
			now: OLD,
		});
		const currentTrash = await payload(join(dirs.trashDir, "2026__pi__current.jsonl"));
		await utimes(currentTrash, OLD, OLD); // 当前条目内容 mtime 很旧也不能误删
		const currentBatch = await recordTrashBatch({
			trashDir: dirs.trashDir,
			manifestDir: dirs.manifestDir,
			tool: "pi",
			sessionId: "current",
			entries: [{ name: "2026__pi__current.jsonl", originalPath: "/orig/current.jsonl", sizeBytes: 7, location: "trash" }],
			now: NOW,
		});
		const oldOrphan = await writeOld(join(dirs.trashDir, "orphan.jsonl"), "orphan", true);
		const newOrphan = await writeOld(join(dirs.trashDir, "fresh-orphan.jsonl"), "fresh", false);
		const oldBackup = await writeOld(join(dirs.backupDir, "zed-threads-old.db"), "old-db", true);
		const newBackup = await writeOld(join(dirs.backupDir, "zed-threads-new.db"), "new-db", false);
		const oldCacheTmp = await writeOld(join(dirs.cacheDir, "junk.tmp"), "junk", true);
		const freshCacheTmp = await writeOld(join(dirs.cacheDir, "partial.tmp"), "partial", false);
		const oldHomeTmp = await writeOld(join(dirs.homeDir, "stale.tmp"), "stale", true);

		const options = {
			...dirs,
			now: NOW,
			policy: { trashDays: 30, backupDays: 30, tempDays: 1 },
		};
		const preview = await runRetention({ ...options, dryRun: true });
		const planned = preview.items.map((item) => item.path);
		for (const path of [oldTrash, oldBackup, oldCacheTmp, oldHomeTmp]) assert.ok(planned.includes(path), `应计划清理 ${path}`);
		assert.ok(planned.includes(join(dirs.manifestDir, `${oldBatch.id}.json`)));
		for (const path of [currentTrash, newOrphan, newBackup, freshCacheTmp, join(dirs.manifestDir, `${currentBatch.id}.json`)]) {
			assert.equal(planned.includes(path), false, `不应计划清理 ${path}`);
		}
		assert.equal(existsSync(oldTrash), true, "dry-run 不删文件");
		assert.equal(preview.removed, 0);
		assert.equal(preview.freedBytes, 0);

		const done = await runRetention({ ...options, dryRun: false });
		assert.equal(done.errors.length, 0);
		for (const path of [oldTrash, oldBackup, oldCacheTmp, oldHomeTmp, oldOrphan, oldBatch, currentBatch]) {
			if (typeof path === "string") assert.equal(existsSync(path), false, `应删除 ${path}`);
		}
		for (const path of [currentTrash, newOrphan, newBackup, freshCacheTmp, join(dirs.manifestDir, `${currentBatch.id}.json`)]) {
			assert.equal(existsSync(path), true, `应保留 ${path}`);
		}
		assert.equal(existsSync(join(dirs.manifestDir, `${oldBatch.id}.json`)), false);
		assert.ok(done.removed > 0);
		assert.ok(done.freedBytes > 0);
	} finally {
		// 临时目录留给系统清理策略不依赖用例
	}
});

test("readRetentionPolicy:默认 30/30/1 天,config.json retention 可覆盖,0=永久", async () => {
	const dir = await mkdtemp(join(tmpdir(), "ais-retention-cfg-"));
	const path = join(dir, "config.json");
	assert.deepEqual(readRetentionPolicy(path), DEFAULT_RETENTION);
	assert.equal(DEFAULT_RETENTION.trashDays, 30);
	assert.equal(DEFAULT_RETENTION.backupDays, 30);
	assert.equal(DEFAULT_RETENTION.tempDays, 1);
	await writeFile(path, JSON.stringify({ retention: { trashDays: 5, backupDays: 7, tempDays: 2 } }));
	assert.deepEqual(readRetentionPolicy(path), { trashDays: 5, backupDays: 7, tempDays: 2 });
	await writeFile(path, JSON.stringify({ retention: { trash: { days: 9 }, backup: { days: 8 }, temp: { days: 3 } } }));
	assert.deepEqual(readRetentionPolicy(path), { trashDays: 9, backupDays: 8, tempDays: 3 });
	const cfg = await readFile(path, "utf8");
	assert.match(cfg, /retention/);
});

test("runRetention:策略为 0 时永久保留,不清理旧文件", async () => {
	const dirs = await fixture();
	const oldTrash = await writeOld(join(dirs.trashDir, "old.jsonl"), "old", true);
	const oldBackup = await writeOld(join(dirs.backupDir, "old.db"), "old", true);
	const oldTmp = await writeOld(join(dirs.cacheDir, "old.tmp"), "old", true);
	const result = await runRetention({
		...dirs,
		now: NOW,
		policy: { trashDays: 0, backupDays: 0, tempDays: 0 },
	});
	assert.equal(result.items.length, 0);
	assert.equal(result.removed, 0);
	for (const path of [oldTrash, oldBackup, oldTmp]) assert.equal(existsSync(path), true);
});

test("parseArgs:识别 --dry-run 开关", () => {
	const args = parseArgs(["gc", "--yes", "--dry-run"]);
	assert.equal(args.command, "gc");
	assert.equal(args.yes, true);
	assert.equal(args.dryRun, true);
	assert.equal(parseArgs(["gc"]).dryRun, false);
});
