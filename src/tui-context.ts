/**
 * 按键上下文:把 TUI 的可变状态与动作封装成 dispatchKey 需要的接口
 * 抽出的目的:让 tui.ts 只负责 I/O 与生命周期。
 */

import type { SortMode } from "./sort.ts";
import type { FilterKind } from "./tui-view.ts";
import type { ActionKind, ExtensionKeys, KeyContext } from "./tui-keys.ts";

export interface UiState {
	filter: FilterKind;
	/** 排序方式(s 键循环) */
	sort: SortMode;
	query: string;
	searchMode: boolean;
	cursor: number;
}

export interface ContextDeps {
	ui: UiState;
	/** 当前过滤后的行数 */
	rowCount(): number;
	move(delta: number): void;
	act(kind: ActionKind): void | Promise<void>;
	refresh(): void | Promise<void>;
	quit(): void;
	redraw(): void;
	extensions?: ExtensionKeys;
	/** s 键:循环切换排序(默认 → 字母 → 默认) */
	cycleSort(): void;
	/** G 键:归档/取消归档选中会话(仅 TUI 本地状态) */
	toggleArchive(): void | Promise<void>;
	pendingConfirm?(): string | undefined;
	requestDelete(): void;
	answerConfirm(accepted: boolean): void;
}

export function createContext(deps: ContextDeps): KeyContext {
	const { ui } = deps;
	return {
		isSearching: () => ui.searchMode,
		setSearching: (value) => {
			ui.searchMode = value;
		},
		appendQuery: (char) => {
			ui.query += char;
			ui.cursor = 0;
		},
		backspaceQuery: () => {
			ui.query = ui.query.slice(0, -1);
			ui.cursor = 0;
		},
		queryLength: () => ui.query.length,
		clearQuery: () => {
			ui.query = "";
			ui.cursor = 0;
		},
		move: deps.move,
		jumpTo: (position) => {
			ui.cursor = position === "top" ? 0 : Math.max(0, deps.rowCount() - 1);
			deps.redraw();
		},
		setFilter: (kind) => {
			ui.filter = kind;
			ui.cursor = 0;
		},
		cycleSort: deps.cycleSort,
		toggleArchive: deps.toggleArchive,
		act: deps.act,
		extensions: deps.extensions,
		pendingConfirm: deps.pendingConfirm,
		requestDelete: deps.requestDelete,
		answerConfirm: deps.answerConfirm,
		refresh: deps.refresh,
		quit: deps.quit,
		redraw: deps.redraw,
	};
}
