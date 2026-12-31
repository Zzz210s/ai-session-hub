/**
 * TUI 动作层:选中行、光标移动、把终端交给会话(attach)、智能/聚焦/复制。
 * 单独成模块的原因:这些动作只依赖注入的几件事(行/光标/屏幕),可以在无终端环境下单测;
 * runTui 里只剩编排与渲染。
 */

import type { SessionView } from "./model.ts";
import type { ActionResult } from "./actions.ts";
import { copyResumeCommand, focusSession } from "./actions.ts";
import type { TuiScreen } from "./tui-screen.ts";
import type { ActionKind } from "./tui-keys.ts";
import { runAttach } from "./tui-attach.ts";
import { openSession } from "./open-window.ts";

export interface TuiActionDeps {
	/** 当前筛选与搜索之后的可见行 */
	rows: () => SessionView[];
	/** 当前光标位置(可能大于 rows 长度,读取时会夹紧) */
	cursorIndex: () => number;
	setCursorIndex: (index: number) => void;
	screen: TuiScreen;
	reload: () => Promise<void>;
	/** 提示行文案 */
	notify: (text: string) => void;
	redraw: () => void;
	/** 打开会话(测试注入,默认真实现 openSession) */
	openSession?: (view: SessionView) => Promise<ActionResult>;
}

export interface TuiActions {
	selected: () => SessionView | undefined;
	move: (delta: number) => void;
	attach: (view: SessionView) => Promise<void>;
	attachInPlace: (view: SessionView) => Promise<void>;
	act: (kind: ActionKind) => Promise<void>;
}

export function createTuiActions(deps: TuiActionDeps): TuiActions {
	const selected = (): SessionView | undefined => {
		const rows = deps.rows();
		return rows[Math.min(deps.cursorIndex(), Math.max(0, rows.length - 1))];
	};

	const move = (delta: number): void => {
		const rows = deps.rows();
		const current = Math.min(deps.cursorIndex(), Math.max(0, rows.length - 1));
		deps.setCursorIndex(Math.max(0, Math.min(rows.length - 1, current + delta)));
		deps.redraw();
	};

	// 默认"打开"= 开新窗口(可配置成新标签);就地接管保留给 A 键
	// 任何异常都必须落到提示行:action 是 `void ctx.act(...)` 调用的,抛出去就是
	// unhandled rejection —— Node 24 会直接终止进程,表现就是"看板闪一下就没了"
	const attach = async (view: SessionView): Promise<void> => {
		try {
			const result = await (deps.openSession ?? openSession)(view);
			deps.notify(result.detail);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			deps.notify(`打开失败: ${message}(按 C 复制命令可手动执行)`);
		}
	};
	const attachInPlace = (view: SessionView): Promise<void> =>
		runAttach(deps.screen, view, { reload: deps.reload, notify: deps.notify, redraw: deps.redraw });

	const act = async (kind: ActionKind): Promise<void> => {
		const view = selected();
		if (!view) return;
		try {
			await run(kind, view);
		} catch (error) {
			deps.notify(`操作失败: ${error instanceof Error ? error.message : String(error)}`);
		}
		deps.redraw();
	};

	const run = async (kind: ActionKind, view: SessionView): Promise<void> => {
		if (kind === "attach") {
			// 正在运行的会话:再开一个进程去 resume 同一份会话文件,pi/claude 会报占用/写坏历史,
			// 所以这里只切窗口;真要另开一份用 c 复制命令手动来
			if (view.state === "running" && view.live?.tab) {
				deps.notify(`该会话正在运行,已切到它的窗口(另开一份请按 C 复制命令): ${(await focusSession(view)).detail}`);
				return;
			}
			return attach(view);
		}
		if (kind === "attach-inplace") return attachInPlace(view);
		if (kind === "copy") {
			deps.notify((await copyResumeCommand(view)).detail);
		} else if (kind === "focus") {
			deps.notify((await focusSession(view)).detail);
		} else if (view.state === "running" && view.live?.tab) {
			deps.notify((await focusSession(view)).detail);
		} else {
			// 历史会话:Enter 只提示未运行,由用户选择 A / Ctrl+A
			deps.notify("该会话未运行:按 A 在新标签继续(Ctrl+A 就地接管)");
		}
	};

	return { selected, move, attach, attachInPlace, act };
}
