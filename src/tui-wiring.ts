/**
 * TUI 的动作装配:把"拓展按键适配 / 强制刷新 / 排序切换"这三块从 tui.ts 里搬出来。
 *
 * 搬的理由不是行数洁癖:tui.ts 只管 I/O 与生命周期(进屏、泵输入、定时重绘、退出),
 * 而这三块都是"按键 → 状态改动 + 提示 + 重绘"的纯装配,能单独测、也不会碰终端。
 */

import type { ActionResult } from "./actions.ts";
import type { HubExtension } from "./extensions.ts";
import { focusApp as realFocusApp } from "./gui-actions.ts";
import { guiLabel, type SessionView, type Tool } from "./model.ts";
import type { SortMode } from "./sort.ts";
import { nextSortMode, SORT_LABELS } from "./sort.ts";
import { writeSortMode } from "./prefs.ts";
import { title } from "./format.ts";
import { visibleExtensionHints } from "./extensions.ts";
import type { ExtensionKeys, KeyName } from "./tui-keys.ts";

/** 核心在把按键交给拓展之前要先拦的情形(GUI 行上的分屏键) */
export interface ExtensionKeyOptions {
	selected?: () => SessionView | undefined;
	isSearching?: () => boolean;
	notify?: (text: string) => void;
	redraw?: () => void;
	focusGui?: (tool: Tool) => Promise<ActionResult>;
}

/** 把拓展适配成 dispatchKey 需要的 ExtensionKeys(拓展优先处理按键) */
export function createExtensionKeys(extensions: HubExtension[], extCtx: unknown, options: ExtensionKeyOptions = {}): ExtensionKeys {
	return {
		handle: async (key: KeyName) => {
			const view = options.selected?.();
			// 分屏键(p)对 GUI 行没有终端可附着:不交给拓展(它只会开出一个注定失败的面板),
			// 改为等价聚焦窗口 + 说明为什么 —— GUI 的 Enter/A 已覆盖"打开它"
			if (view?.kind === "gui" && !options.isSearching?.() && typeof key === "object" && key.char.toLowerCase() === "p") {
				const tool = view.tool;
				const result = await (options.focusGui ?? ((t: Tool) => realFocusApp(t)))(tool);
				options.notify?.(result.ok ? `已聚焦 ${guiLabel(tool)} 窗口(GUI 会话不能分屏:没有终端可附着)` : result.detail);
				options.redraw?.();
				return true;
			}
			for (const extension of extensions) if (await extension.handleKey?.(key, extCtx as never)) return true;
			return false;
		},
		hints: () => extensions.flatMap((extension) => visibleExtensionHints(extension)),
	};
}

/** `r` 键:清缓存 + 重扫 + 重绘(清缓存失败不阻塞刷新) */
export function createRefreshAction(deps: {
	clear(): Promise<void>;
	reload(): Promise<void>;
	notify(message: string): void;
	redraw(): void;
}): () => Promise<void> {
	return async () => {
		deps.notify("强制刷新中(清缓存)…");
		try {
			await deps.clear();
		} catch {
			/* 清缓存失败不阻塞刷新 */
		}
		await deps.reload();
		deps.redraw();
	};
}

/**
 * `s` 键:循环切换排序(默认 → 字母 → 默认)。
 *
 * 切换后**光标回到顶部**:顺序变了还停在原来那一条上,会让人以为自己看错了列表。
 * 选择会写进 `~/.ai-session-hub/config.json` 的 `ui.sort`,下次启动仍是这个顺序。
 */
export function createSortToggle(deps: {
	get(): SortMode;
	set(mode: SortMode): void;
	resetCursor(): void;
	notify(message: string): void;
	redraw(): void;
	persist?(mode: SortMode): void;
}): () => void {
	return () => {
		const mode = nextSortMode(deps.get());
		deps.set(mode);
		deps.resetCursor();
		(deps.persist ?? writeSortMode)(mode);
		deps.notify(`排序:${SORT_LABELS[mode]}`);
		deps.redraw();
	};
}

/**
 * `G` 键:归档/取消归档当前选中会话(只改 TUI 本地状态,不碰真实会话文件)。
 * 切走后行可能从当前筛选消失,所以切换后要夹紧光标并重绘。
 */
export function createArchiveToggle(deps: {
	selected(): SessionView | undefined;
	/** 执行切换,返回切换后的实际归档状态 */
	toggle(view: SessionView): boolean;
	persist(): void;
	clampCursor(): void;
	notify(message: string): void;
	redraw(): void;
}): () => void {
	return () => {
		const view = deps.selected();
		if (!view) return;
		const archived = deps.toggle(view);
		deps.persist();
		deps.clampCursor();
		const name = title(view);
		deps.notify(archived ? `已归档「${name}」(仅 TUI 隐藏,按 5 查看)` : `已取消归档「${name}」`);
		deps.redraw();
	};
}
