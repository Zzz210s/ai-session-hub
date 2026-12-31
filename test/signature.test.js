import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sessionSignature } from "../src/scan/signature.ts";

/** 所有来源指向不存在的路径,保证指纹只受本次临时目录里的内容影响(不读真实家目录) */
function hermetic(root, overrides = {}) {
	return {
		piSessions: join(root, "no-pi"),
		claudeProjects: join(root, "no-claude"),
		opencodeDb: join(root, "no-opencode.db"),
		...overrides,
	};
}

test("sessionSignature:pi 会话目录是 junction 时,里面新增会话也要让指纹变化", () => {
	const root = mkdtempSync(join(tmpdir(), "ais-signature-junction-"));
	try {
		const real = join(root, "real", "--C--proj--");
		mkdirSync(real, { recursive: true });
		const sessions = join(root, "sessions");
		mkdirSync(sessions);
		symlinkSync(real, join(sessions, "--C--proj--"), process.platform === "win32" ? "junction" : "dir");
		const before = sessionSignature(hermetic(root, { piSessions: sessions }));
		writeFileSync(join(real, "2026-11-20T10-00-00-000Z_aaaa.jsonl"), "{}\n");
		const after = sessionSignature(hermetic(root, { piSessions: sessions }));
		assert.notEqual(after, before, "junction 指向的目录里新增会话,指纹必须变");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("sessionSignature:存储路径缺失时不报错(记 missing)", () => {
	const root = mkdtempSync(join(tmpdir(), "ais-signature-missing-"));
	try {
		assert.match(sessionSignature(hermetic(root)), /missing/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
