import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { deleteOpencodeSession } from "../src/opencode-delete.ts";

/** 临时设置 AIS_OPENCODE_BIN,跑完还原(不污染其它用例) */
async function withBin(bin, fn) {
	const prev = process.env.AIS_OPENCODE_BIN;
	process.env.AIS_OPENCODE_BIN = bin;
	try {
		return await fn();
	} finally {
		if (prev === undefined) delete process.env.AIS_OPENCODE_BIN;
		else process.env.AIS_OPENCODE_BIN = prev;
	}
}

test("deleteOpencodeSession:调用 opencode session delete <id>", async () => {
	assert.ok(existsSync(process.execPath), "用 node 自身当已安装的可执行文件");
	const calls = [];
	const result = await withBin(process.execPath, () =>
		deleteOpencodeSession("ses_abc", {
			run: async (command, args) => {
				calls.push([command, args]);
				return { ok: true, detail: "deleted session ses_abc\n" };
			},
		}),
	);
	assert.deepEqual(calls, [[process.execPath.replace(/\\/g, "/"), ["session", "delete", "ses_abc"]]]);
	assert.equal(result.ok, true);
	assert.match(result.detail, /opencode 已删除会话/);
	assert.match(result.detail, /deleted session ses_abc/);
	assert.ok(result.detail.includes(process.execPath.replace(/\\/g, "/")), "detail 应包含实际调用的命令路径");
});

test("deleteOpencodeSession:命令失败时原样报错", async () => {
	const result = await withBin(process.execPath, () =>
		deleteOpencodeSession("ses_abc", { run: async () => ({ ok: false, detail: "no such session" }) }),
	);
	assert.equal(result.ok, false);
	assert.match(result.detail, /opencode 删除会话失败: no such session/);
});

test("deleteOpencodeSession:没装 opencode 时给出可操作的提示且不执行命令", async () => {
	let ran = false;
	const result = await withBin("C:/nope/opencode-not-installed", () =>
		deleteOpencodeSession("ses_abc", {
			run: async () => {
				ran = true;
				return { ok: true, detail: "" };
			},
		}),
	);
	assert.equal(ran, false);
	assert.equal(result.ok, false);
	assert.match(result.detail, /没找到 opencode 可执行文件/);
});

test("deleteOpencodeSession:成功但没有输出时也有可读结果", async () => {
	const result = await withBin(process.execPath, () => deleteOpencodeSession("ses_abc", { run: async () => ({ ok: true, detail: "" }) }));
	assert.equal(result.ok, true);
	assert.match(result.detail, /opencode 已删除会话/);
	assert.ok(result.detail.includes(process.execPath.replace(/\\/g, "/")), "成功但无输出时也要体现命令路径");
});
