/**
 * 共享目录遍历:所有平台/Symlink/junction 都跟随,避免会话整批漏扫
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectFiles, entryKindSync } from "../src/scan/entries.ts";

function linkType() {
	return process.platform === "win32" ? "junction" : "dir";
}

test("collectFiles:会话目录是 junction/symlink 时仍递归扫到 jsonl", async () => {
	const root = mkdtempSync(join(tmpdir(), "ais-entries-link-"));
	try {
		const real = join(root, "real", "project");
		mkdirSync(real, { recursive: true });
		writeFileSync(join(real, "session.jsonl"), "{}\n");
		const sessions = join(root, "sessions");
		mkdirSync(sessions);
		symlinkSync(real, join(sessions, "project"), linkType());
		const files = await collectFiles(sessions, ".jsonl", 2);
		assert.deepEqual(
			files.map((f) => f.replaceAll("\\", "/").split("/").slice(-2).join("/")),
			["project/session.jsonl"],
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("collectFiles:文件型 symlink 也跟随,过滤扩展名与最大深度", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "ais-entries-file-"));
	try {
		const real = join(root, "real.jsonl");
		writeFileSync(real, "{}\n");
		writeFileSync(join(root, "skip.txt"), "x");
		mkdirSync(join(root, "a", "b", "c"), { recursive: true });
		writeFileSync(join(root, "a", "b", "c", "deep.jsonl"), "{}\n");
		try {
			symlinkSync(real, join(root, "linked.jsonl"), "file");
		} catch (error) {
			if (error?.code === "EPERM") return t.skip("Windows 非管理员不能建文件 symlink");
			throw error;
		}
		const files = await collectFiles(root, ".jsonl", 1);
		assert.deepEqual(
			files.map((f) => f.split(/[\\/]/).pop()).sort(),
			["linked.jsonl", "real.jsonl"],
		);
		const deeper = await collectFiles(root, ".jsonl", 3);
		assert.equal(deeper.some((f) => f.endsWith("deep.jsonl")), true, "maxDepth 3 会展开到第 3 层目录里的文件");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("collectFiles:坏链接跳过,不抛错", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "ais-entries-broken-"));
	try {
		try {
			symlinkSync(join(root, "missing"), join(root, "dangling.jsonl"), "file");
		} catch (error) {
			if (error?.code === "EPERM") return t.skip("Windows 非管理员不能建文件 symlink");
			throw error;
		}
		writeFileSync(join(root, "ok.jsonl"), "{}\n");
		const files = await collectFiles(root, ".jsonl", 1);
		assert.deepEqual(files.map((f) => f.split(/[\\/]/).pop()), ["ok.jsonl"]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("entryKindSync:跟随 symlink 判出 dir 与 file", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "ais-entries-sync-"));
	try {
		mkdirSync(join(root, "real"));
		writeFileSync(join(root, "real.jsonl"), "{}\n");
		symlinkSync(join(root, "real"), join(root, "dir-link"), linkType());
		const { readdirSync } = await import("node:fs");
		const entries = new Map(readdirSync(root, { withFileTypes: true }).map((e) => [e.name, e]));
		assert.equal(entryKindSync(root, entries.get("dir-link")), "dir");
		if (process.platform !== "win32") {
			symlinkSync(join(root, "real.jsonl"), join(root, "file-link"), "file");
			const withFile = new Map(readdirSync(root, { withFileTypes: true }).map((e) => [e.name, e]));
			assert.equal(entryKindSync(root, withFile.get("file-link")), "file");
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
