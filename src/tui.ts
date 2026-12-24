/**
 * 交互式 TUI:核心=会话总览,同页分屏等能力由拓展提供(src/extensions.ts)。
 * 渲染 tui-view.ts/tui-layout.ts · 屏幕 tui-screen.ts · 按键 keys/tui-keys/tui-context
 */

import type { SessionView } from "./model.ts";
import { clearRefreshCache } from "./cache.ts";
import { resetScanCache } from "./scan/cache.ts";
import { resumeCommand } from "./actions.ts";
import { createInputPump } from "./tui-input.ts";
import { createContext } from "./tui-context.ts";
import { createTuiScreen } from "./tui-screen.ts";
import { createDeleteFlow, dropRow } from "./tui-delete.ts";
import { createTombstones } from "./tui-tombstones.ts";
import { createTuiActions } from "./tui-actions.ts";
import { supportsColor } from "./theme.ts";
import { loadExtensions, type ExtensionContext, type HubExtension, visibleExtensionHints } from "./extensions.ts";
import { createExtensionContext } from "./tui-extension-ctx.ts";
import { buildTuiState, renderScreen, stripAnsi, type FilterKind, type TuiState } from "./tui-view.ts";
import { warmCurrentTab } from "./live/current-tab.ts";
import { readArchivePrefs, readSortMode, writeArchivePrefs } from "./prefs.ts";
import { createExtensionKeys, createRefreshAction, createArchiveToggle, createSortToggle } from "./tui-wiring.ts";
import { applyArchiveState, archivePrefsFromState, createArchiveState, isEffectivelyArchived, toggleArchiveState, type ArchiveState } from "./tui-archive.ts";
import { fullTitle } from "./format.ts";

const REFRESH_MS = 3000;
const TUI_LIVE_TTL_MS = 15000; // 探测/扫描都比刷新间隔慢:允许"先渲染旧的、后台刷新" 
const TUI_LOAD = { staleLive: true, staleSessions: true, neverBlockLive: true, neverBlockSessions: true, liveTtlMs: TUI_LIVE_TTL_MS } as const;
const REDRAW_THROTTLE_MS = 80;

export interface TuiOptions {
	load: (options?: { liveTtlMs?: number; staleLive?: boolean; staleSessions?: boolean; neverBlockLive?: boolean; neverBlockSessions?: boolean }) => Promise<SessionView[]>;
	filter?: FilterKind;
	/** 要加载的拓展(默认:环境变量/配置文件/内置默认列表) */
	extensions?: string[];
}

export async function runTui(options: TuiOptions): Promise<void> {
	if (!process.stdin.isTTY || !process.stdout.isTTY) {
		throw new Error("需要交互式终端;非 TTY 下请用 `ais list`");
	}

	const stdin = process.stdin;
	const stdout = process.stdout;
	const optionsLoader = options.load;
	// 排序偏好从 config.json 的 ui.sort 读(s 键改了就写回,下次仍是这个顺序)
	const ui = { filter: options.filter ?? "all", sort: readSortMode(), query: "", searchMode: false, cursor: 0 };
	// TUI 本地归档偏好(同样在 config.json,只影响 ais 看板的显示,不碰真实会话文件)
	let archiveState: ArchiveState = createArchiveState(readArchivePrefs());
	let allRows: SessionView[] = [];
	/** 正在删/已删掉的会话:防止异步重扫把"已删除"的那行又摆回来(见 tui-tombstones.ts) */
	const tombstones = createTombstones();
	let message = "";
	let drawTimer: ReturnType<typeof setTimeout> | null = null;
	let done: (why: string) => void = () => {};
	/** 已加载的拓展(加载失败只提示,不影响核心) */
	const loaded = await loadExtensions(options.extensions);
	const extensions: HubExtension[] = loaded.filter((entry) => !entry.error).map((entry) => entry.extension);
	const failures = loaded.filter((entry) => entry.error);

	const computeState = (): TuiState =>
		buildTuiState({
			allRows: applyArchiveState(tombstones.filter(allRows), archiveState),
			filter: ui.filter,
			sort: ui.sort,
			query: ui.query,
			searchMode: ui.searchMode,
			cursor: ui.cursor,
			width: stdout.columns ?? 120,
			height: stdout.rows ?? 30,
			message,
			confirm: deleteFlow.pending(),
			color: supportsColor(process.env, Boolean(stdout.isTTY)),
			customBody: extensions.map((extension) => extension.bodyView?.(extCtx)).find((value) => value && value.length),
			customHints: extensions.flatMap((extension) => visibleExtensionHints(extension)),
		});

	const draw = (force = false): void => {
		const state = computeState();
		const lines = renderScreen(state);
		screen.draw(lines, `${state.width}x${state.height}|${lines.map(stripAnsi).join("\n")}`, force);
	};

	const scheduleDraw = (): void => {
		if (drawTimer || screen.suspended) return;
		drawTimer = setTimeout(() => {
			drawTimer = null;
			draw(true);
		}, REDRAW_THROTTLE_MS);
	};

	const screen = createTuiScreen({
		stdin,
		stdout,
		onData: (chunk) => input.feed(chunk),
		onResize: () => {
			for (const extension of extensions) extension.onResize?.(extCtx);
			draw(true);
		},
	});

	warmCurrentTab(); // 预热本页标签索引(开完会话要靠它把焦点切回来)

	const reload = async (options?: { staleLive?: boolean; staleSessions?: boolean; neverBlockLive?: boolean; neverBlockSessions?: boolean; liveTtlMs?: number }): Promise<void> => {
		try {
			allRows = await optionsLoader(options);
			tombstones.prune(allRows);
		} catch (error) {
			message = `刷新失败: ${error instanceof Error ? error.message : String(error)}`;
		}
	};

	const actions = createTuiActions({
		rows: () => computeState().rows,
		cursorIndex: () => ui.cursor,
		setCursorIndex: (index) => {
			ui.cursor = index;
		},
		screen,
		reload,
		notify: (text) => {
			message = text;
		},
		redraw: () => draw(true),
	});

	const extCtx: ExtensionContext = createExtensionContext({
		selected: actions.selected,
		size: () => ({ width: stdout.columns ?? 120, height: stdout.rows ?? 30 }),
		notify: (text) => (message = text),
		redraw: () => draw(true),
		schedule: () => scheduleDraw(),
	});

	const deleteFlow = createDeleteFlow({
		rows: () => allRows,
		selected: actions.selected,
		notify: (text) => (message = text),
		redraw: () => draw(true),
		hide: (key) => tombstones.add(key),
		unhide: (key) => tombstones.remove(key),
		forget: (key) => {
			tombstones.remove(key);
			allRows = dropRow(allRows, key);
		},
		reload,
	});

	const context = createContext({
		ui,
		rowCount: () => computeState().rows.length,
		move: actions.move,
		cycleSort: createSortToggle({
			get: () => ui.sort,
			set: (mode) => (ui.sort = mode),
			resetCursor: () => (ui.cursor = 0),
			notify: (text) => (message = text),
			redraw: () => draw(true),
		}),
		act: actions.act,
		toggleArchive: createArchiveToggle({
			selected: actions.selected,
			toggle: (view) => {
				archiveState = toggleArchiveState(archiveState, view);
				return isEffectivelyArchived(view, archiveState);
			},
			persist: () => writeArchivePrefs(archivePrefsFromState(archiveState)),
			clampCursor: () => {
				const count = computeState().rows.length;
				if (ui.cursor >= count) ui.cursor = Math.max(0, count - 1);
			},
			notify: (text) => (message = text),
			redraw: () => draw(true),
		}),
		pendingConfirm: () => deleteFlow.pending(),
		requestDelete: () => deleteFlow.request(),
		answerConfirm: (accepted) => deleteFlow.answer(accepted),
		extensions: createExtensionKeys(extensions, extCtx, { selected: actions.selected, isSearching: () => ui.searchMode, notify: (text) => (message = text), redraw: () => draw(true) }),
		refresh: createRefreshAction({
			clear: async () => {
				// 进程内缓存也要作废,否则磁盘清了内存仍按旧指纹命中
				resetScanCache();
				await clearRefreshCache();
			},
			reload,
			notify: (text) => (message = text),
			redraw: () => draw(true),
		}),
		quit: (why) => done(why),
		redraw: () => draw(true),
	});

	const input = createInputPump({
		ctx: context,
		// 拓展优先处理原始输入(分屏聚焦时按键直达会话)
		extensionHandled: (text) => extensions.some((extension) => extension.handleRawInput?.(text, extCtx) === true),
	});

	screen.enter();
	// 先画一帧(立即有界面),再用上次快照渲染 —— 实测 PowerShell 探测 1.2-16 秒、
	// 会话扫描 0.3-1.2 秒,首帧不该为它们空等;真实数据由后台刷新在 1-2 秒后补上
	message = "正在加载(后台刷新中)…";
	draw(true);
	await reload(TUI_LOAD);
	if (failures.length) message = `拓展加载失败: ${failures.map((entry) => `${entry.name}(${entry.error})`).join("; ")}`;
	else if (message === "正在加载(后台刷新中)…") message = "";
	draw(true);
	screen.startTicker(() => {
		void reload(TUI_LOAD).then(() => draw());
	}, REFRESH_MS);

	await new Promise<void>((resolve) => {
		done = (why: string): void => {
			input.dispose();
			if (drawTimer) clearTimeout(drawTimer);
			for (const extension of extensions) extension.dispose?.();
			screen.leave(message || `已退出(${why})`);
			resolve();
		};
	});
}
