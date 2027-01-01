/**
 * TUI 主体区渲染:列表行 + 右侧会话详情
 * 从 tui-view.ts 拆出以保持单文件 <200 行。
 */

import type { SessionView } from "./model.ts";
import { formatAge, fullTitle, title } from "./format.ts";
import { clampLine, displayWidth, fit, padVisible, sanitizeForDisplay, wrapText } from "./text.ts";
import { namedNameColor, toolColor } from "./theme.ts";
import type { TuiState } from "./tui-view.ts";

const RESET = "\u001b[0m";
const BOLD = "\u001b[1m";
const DIM = "\u001b[2m";
const REVERSE = "\u001b[7m";
const FG_GREEN = "\u001b[38;5;114m";
const FG_YELLOW = "\u001b[38;5;179m";
const FG_RED = "\u001b[38;5;203m";

function statusGlyph(view: SessionView): string {
	if (view.attention) return "!";
	if (view.state !== "running") return " ";
	// 全 ASCII:宽度不确定字符(◐ ▸ · × 等)在部分终端按双宽渲染会导致整列错位
	const map: Record<string, string> = { working: "*", tool: ">", waiting: "|", stalled: "?", error: "x", idle: "." };
	return map[view.status ?? "running"] ?? ">";
}

function statusColor(view: SessionView): string {
	if (view.attention) return FG_YELLOW;
	if (view.state !== "running") return DIM;
	if (view.status === "error") return FG_RED;
	if (view.status === "waiting" || view.status === "stalled") return FG_YELLOW;
	return FG_GREEN;
}

export function rowLine(view: SessionView, selected: boolean, leftWidth: number, state: TuiState): string {
	const glyph = statusGlyph(view);
	const tool = view.tool.padEnd(9); // 最长工具名(opencode)后留一个空格
	const name = sanitizeForDisplay(title(view));
	// 归档只做标记 + 灰显,不隐藏;排在名字之后,窄栏下先被舍弃
	const marks = `${view.pinned ? " [置顶]" : ""}${view.dshArchived ? " [应用归档]" : ""}${view.archived ? " [归档]" : ""}`;
	// 名字优先:完整形态放不下时先丢归档标记,始终保住会话名
	const prefix = `${glyph} ${tool}`;
	const avail = leftWidth - 1;
	const full = `${prefix}${name}${marks}`;
	const body = fit(displayWidth(full) <= avail ? full : `${prefix}${name}`, avail);
	if (selected) {
		// 选中行整行反显;行内不能插 RESET,否则反显被打断(表现为"看不到光标")
		return `${REVERSE} ${body}${RESET}`;
	}
	// 工具名按各家 CLI 的品牌色着色(pi 青绿 / claude 橙 / opencode 暖橙 …)
	const colorOn = state.color !== false;
	const toolTint = toolColor(view.tool, colorOn);
	let tinted = toolTint ? body.replace(tool.trimEnd(), `${toolTint}${tool.trimEnd()}${RESET}${DIM}`) : body;
	// 归档会话名灰显;未归档且被用户命名过的会话名用亮黄色突出
	const nameTint = view.archived ? (colorOn ? DIM : "") : view.named ? namedNameColor(colorOn) : "";
	if (nameTint && name) tinted = tinted.replace(name, `${nameTint}${name}${RESET}${DIM}`);
	return ` ${tinted.replace(glyph, `${statusColor(view)}${glyph}${RESET}${DIM}`)}${RESET}`;
}

export function detailLines(view: SessionView | undefined, rightWidth: number, state: TuiState): string[] {
	if (!view) return [`${DIM}  从左侧选择一个会话${RESET}`];
	const fields: [string, string][] = [
		["工作目录", view.cwd || "-"],
		["更新时间", formatAge(view.updatedAt, state.now)],
		["创建时间", view.createdAt.toLocaleString()],
		["会话体积", view.sizeBytes ? `${(view.sizeBytes / 1024 / 1024).toFixed(1)} MB` : "-"],
		["进程", view.live?.pid ?? view.live?.heartbeat?.pid ? `pid ${view.live?.pid ?? view.live?.heartbeat?.pid}` : "-"],
		["终端标签", view.live?.tab ? `窗口 ${view.live.tab.windowPid} - 第 ${view.live.tab.index + 1} 个` : "-"],
		[view.tool === "dsh" ? "会话目录" : "会话文件", view.file || "-"],
	];
	if (view.messageCount !== undefined) fields.push(["消息数", String(view.messageCount)]);
	if (view.metaFile) fields.push(["元数据", view.metaFile]);
	// 会话名完整显示(按宽度折行,不截断)
	const nameLines = wrapText(sanitizeForDisplay(fullTitle(view)), Math.max(4, rightWidth - 3));
	const lines = nameLines.map((text) => ` ${BOLD}${fit(text, rightWidth - 2)}${RESET}`);
	const badgeParts = [
		view.tool,
		view.state === "running" ? `> ${view.status ?? "运行中"}` : "历史",
		view.appRunning ? "应用运行中" : "",
		view.attention ? "需关注" : "",
		view.pinned ? "置顶" : "",
		view.dshArchived ? "应用归档" : "",
	].filter(Boolean);
	const tint = toolColor(view.tool, state.color !== false);
	const badges = badgeParts.join(" | ");
	// 第一个徽标是工具名:单独着色,其余保持暗淡
	const tintedBadges = tint ? badges.replace(view.tool, `${tint}${view.tool}${RESET}${DIM}`) : badges;
	lines.push(` ${DIM}${fit(tintedBadges, rightWidth - 2)}${RESET}`, "");
	// 字段值(尤其是路径)按右栏宽度折行,不截断;续行缩进到字段值起始列
	const valueWidth = Math.max(4, rightWidth - 12);
	const valueIndent = ` ${" ".repeat(10)}`;
	for (const [label, value] of fields) {
		const chunks = wrapText(sanitizeForDisplay(value), valueWidth);
		lines.push(` ${DIM}${fit(label, 10)}${RESET}${fit(chunks[0] ?? "", valueWidth)}`);
		for (const chunk of chunks.slice(1)) {
			lines.push(`${valueIndent}${fit(chunk, valueWidth)}`);
		}
	}
	return lines;
}

/** 右侧只显示选中会话详情 */
function rightLines(state: TuiState, rightWidth: number, bodyHeight: number): string[] {
	const lines = detailLines(state.rows[state.cursor], rightWidth, state);
	while (lines.length < bodyHeight) lines.push("");
	return lines.slice(0, bodyHeight);
}

/** 渲染主体区(列表 + 右侧详情);右侧直接算一次,避免按可见行数重复生成整页详情 */
export function renderBody(state: TuiState, leftWidth: number, rightWidth: number, bodyHeight: number): string[] {
	const total = state.rows.length;
	let start = Math.max(0, Math.min(state.cursor - Math.floor(bodyHeight / 2), total - bodyHeight));
	if (start < 0) start = 0;
	const right = rightLines(state, rightWidth, bodyHeight);
	const lines = new Array<string>(bodyHeight);
	const blankLeft = " ".repeat(leftWidth);
	for (let index = 0; index < bodyHeight; index++) {
		const rowIndex = start + index;
		const view = state.rows[rowIndex];
		const left = view ? rowLine(view, rowIndex === state.cursor, leftWidth, state) : blankLeft;
		lines[index] = `${padVisible(left, leftWidth)} ${clampLine(padVisible(right[index] ?? "", rightWidth), rightWidth)}`;
	}
	return lines;
}
