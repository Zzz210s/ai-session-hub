# ai-session-hub

**English** | [简体中文](./README.zh-CN.md)

A host-level **AI session overview** for your terminal (TUI only): one keyboard-driven board listing every **running** and **historical** session of pi / Claude Code / opencode / DeepSeek Harness on this machine, annotated and searchable — press Enter to jump to the terminal window that owns it, `A` to continue it in a new tab, `Ctrl+A` to hand the current terminal over (attach), and `G` to archive it locally in the TUI without touching real session files.

```
 AI 会话总览                          共 42 | 运行中 3 | 需关注 1 | 排序: 运行日期
 1 运行中 3  2 全部 42  3 归档 0        搜索: config|
 > pi      auth-refactor          auth-refactor
 * pi      docs-cleanup           pi | > tool
   pi      perf-tuning            工作目录  ~/work/api
 ? claude  bug-1234              更新时间  刚刚
 ! opencode build-failure        创建时间  2026/09/18 10:22
                                  会话体积  6.1 MB
                                  进程      pid 4242
                                  终端标签  窗口 12345 - 第 3 个
                                  会话文件  ~/.pi/agent/sessions/...jsonl
 A 新标签继续 | Ctrl+A 就地接管 | F 聚焦窗口 | C 复制 | D 删除 | G 归档 | S 排序 | R 刷新 | 1-3 筛选 | / 搜索 | Q 退出
```

The list keeps only **tool + session name** (names you set with `/name` are highlighted in bright yellow; archived sessions are dimmed and marked `[归档]`); everything else — directory, age, size, pid, terminal tab, session file — lives in the right-hand detail pane, where long working-directory and session-file paths wrap at the window edge so they are shown in full instead of being truncated.

## The problem

With several AI CLIs open at once, you cannot tell from the tab strip which window is doing what, which one is waiting for you, or where that session from three days ago lives. This tool discovers the sessions you already started, annotates them, and gives you one keypress to reach them. It only discovers sessions — it never starts them for you.

## Features

| Feature | Notes |
|---|---|
| Session discovery | pi: `~/.pi/agent/sessions/**/*.jsonl` · Claude: `~/.claude/projects/**/*.jsonl` · opencode: `~/.local/share/opencode/opencode.db` · DeepSeek Harness: `~/.dsh/sessions/**` and `~/.dsh/storages/session_projcache/sessions` |
| Liveness | heartbeat registry (exact) > terminal tab title match (locates the tab) > process start time vs session creation time (fallback) |
| Status annotation | parses the glyph written by pi-tab-status into `*` thinking / `>` running a tool / `\|` waiting / `?` possibly stalled / `x` error / `.` idle; sessions needing you are flagged `!` and counted in the header |
| Focus window | selects the matching Windows Terminal tab via UI Automation and brings the window forward (Windows); `wmctrl`/`xdotool` on Linux; `osascript` or `open -a` on macOS |
| Open session | opens a **new tab in the current window** (`wt -w 0`) by default; `open.mode` can be `window` (separate window inheriting the current profile, size and position) or `attach` (hand the current terminal over). After the new tab opens, focus is put **back on the ais tab** |
| Copy resume command | one key to put the exact command (for your shell) on the clipboard |
| Live refresh | 3-second poll; redraws only when the composed screen actually changes |
| Local archive | `G` toggles archive/unarchive in the TUI only; stored in `config.json` (`ui.archived` / `ui.unarchived`), never modifies real session files. Archived sessions are viewed under the `3 归档` filter |

The program is **a single interactive TUI** (`ais`): no GUI mode, and no other command-line subcommands — passing arguments is rejected.

## Install

**One-command install** (grab the artifact for your platform, unpack, run the installer):

| Platform | Download | Install |
|---|---|---|
| Windows | `ai-session-hub-<version>-windows.zip` | unpack, then `powershell -ExecutionPolicy Bypass -File install.ps1` |
| Linux | `ai-session-hub-<version>-linux.tar.gz` | unpack, then `./install.sh` |
| macOS | `ai-session-hub-<version>-macos.tar.gz` | unpack, then `./install.sh` |

Artifacts live on the [Releases](https://github.com/Zzz210s/ai-session-hub/releases) page; the very same installers are in the repo:

```bash
./install.sh                                  # Linux / macOS: installs to ~/.local/share/ai-session-hub, command at ~/.local/bin/ais
./install.sh --yes --install-node             # also fetch official Node 24 from nodejs.org when missing
./install.sh --uninstall                      # remove program dir + PATH entry

powershell -ExecutionPolicy Bypass -File install.ps1            # Windows: installs to %LOCALAPPDATA%\Programs\ai-session-hub
powershell -ExecutionPolicy Bypass -File install.ps1 -Yes -InstallNode
powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
```

The installer does exactly three things: check Node (>= 24), copy the program, add the command directory to the **user** PATH (no admin needed). It never clones repos, never runs someone else's `setup.sh`, never touches other config; the session cache (`~/.ai-session-hub`) and the heartbeat registry (`~/.ai-sessions`) survive uninstall.

**Manual install** (run straight from a clone):

```bash
git clone https://github.com/Zzz210s/ai-session-hub.git ~/ai-session-hub
bash ~/ai-session-hub/setup.sh        # optional: installs the pi heartbeat extension + creates ~/bin/ais (plus ais.cmd / ais.ps1)
~/ai-session-hub/bin/ais              # or just run the launcher shipped in the repo (resolves its own path)
```

`setup.sh` also accepts `--install-claude-hook` (install the Claude Code heartbeat hook), `--uninstall-claude-hook`, and `--uninstall` (removes launchers and hooks, keeps session data and the heartbeat dir).

Zero required dependencies: listing, filtering, focusing and attach need only **Node >= 24** — no `npm install` is required.

**Platform differences**:

| | Windows | Linux | macOS |
|---|---|---|---|
| Live probe | PowerShell + UI Automation (processes + Windows Terminal tabs) | `ps` (processes) + heartbeat registry | BSD `ps` (processes) + heartbeat registry |
| Focus a window | UI Automation selects the tab | `wmctrl` or `xdotool` (either one) | `osascript` / System Events, falling back to `open -a` |
| Deleting a session | Windows Recycle Bin (restorable in Explorer) | freedesktop trash (`~/.local/share/Trash`) | Finder Trash via `osascript` (falls back to the internal trash dir) |
| Resume in a new window | new Windows Terminal tab | tmux window, or `$TERMINAL` / `x-terminal-emulator` | Terminal.app new window via `osascript`, or a tmux window |

macOS notes: window focus and Trash deletion need the terminal to have **Automation** (and **Accessibility** for System Events) permission; without it `ais` reports the missing permission and delete falls back to `~/.ai-session-hub/trash/`. Terminal tab enumeration is Windows Terminal–specific, so on macOS the live probe has processes but no tabs. `install.sh` writes the PATH entry to `~/.zshrc` on macOS.

## Open mode: a tab in the current window by default

Pressing `A` opens a **new tab in the current window** by default instead of hosting the CLI in the current terminal. With `open.mode: "window"` it opens a separate window instead, made to look like the one you launched from:

| Property | Source | Notes |
|---|---|---|
| profile (scheme / font / size) | `WT_PROFILE_ID` env var → profile name in Windows Terminal `settings.json` | falls back to WT's default profile outside WT |
| columns / rows | pane size reported by ConPTY via `CONOUT$` | `[Console]::WindowWidth` returns 0 when stdout is redirected |
| position / maximized | the WindowsTerminal top-level window found by walking the parent process chain | left to WT when it cannot be found |
| environment | `wt` defaults to `--inheritEnvironment` when a command line is passed | that is the terminal's env, not variables exported inside the shell |

Configured in `~/.ai-session-hub/config.json` (missing or malformed file falls back to defaults):

```json
{
  "open": {
    "mode": "tab",           // tab (default) | window | attach
    "profile": "inherit",    // "inherit" or a profile name
    "geometry": "inherit",   // "inherit" copies size/position | "none" lets WT decide
    "size": null,            // override, e.g. "120,30"
    "pos": null,             // override, e.g. "100,80"
    "maximized": null,       // null follows the current window; true / false forces
    "keepFocus": true        // tab mode: put the focus back on the ais tab after opening
  }
}
```

Environment overrides: `AIS_OPEN_MODE`, `AIS_OPEN_PROFILE`, `AIS_OPEN_GEOMETRY`, `AIS_OPEN_SIZE`, `AIS_OPEN_POS`, `AIS_OPEN_MAXIMIZED`.

WT's own `windowingBehavior` setting only affects calls **without** `-w`; ais always passes `-w new` or `-w 0` explicitly, so that setting cannot override the mode. With `keepFocus: true` ais appends `; focus-tab -t <index>` to the same `wt new-tab` call so focus stays on the board.

## Keys

`1` `2` `3` switch filter tabs: **running / all / archived** (archived sessions are hidden elsewhere and shown only under the archived tab).

| Key | Action |
|---|---|
| `↑` `↓` / `j` `k` / `ctrl+p` `ctrl+n` | move the cursor (the selected row is highlighted full-width); `PageUp`/`PageDown` page, `Home`/`End` jump |
| `Enter` | smart: a running session → focus its window; a historical one → hint to use `A` for a new tab or `Ctrl+A` to attach; while searching: finish and keep the filter |
| `A` | open the session in a **new tab of the current window** (configurable) |
| `Ctrl+A` | hand the terminal over to the session (attach); exits back to the board when the session ends |
| `F` | focus the session's terminal window |
| `C` | copy the resume command (generated for your shell) |
| `D` | delete the selected session (asks for confirmation; see below) |
| `G` | archive / unarchive locally in the TUI (writes `ui.archived` / `ui.unarchived` in `~/.ai-session-hub/config.json`; **does not touch real session files**) |
| `S` | switch sorting: running/date ↔ alphabetical ↔ creation order; the choice is remembered |
| `R` | refresh now |
| `/` | search (name, topic, first user message, directory, tool, session id; space-separated terms) |
| `Esc` | while searching: cancel the search and clear the query; otherwise quit |
| `Backspace` | while searching: delete a character; press once more on an empty query to leave search |
| `Q` / `Ctrl+C` | quit (the reason is printed on exit, e.g. `已退出(q)`) |

Single-letter shortcuts are **always written in upper case** in the hints (`A` `C` `D` `F` `J` `K` `Q` `R` `S`); pressing either case works (CapsLock included). Confirmation accepts `y`/`Y` and `n`/`N`, and text typed into the search box keeps its case.

## When the CLI is not installed

Session data can outlive the binary: a machine move, a session created under WSL, a CLI that was uninstalled. Pressing `A` then does **not** open a doomed tab; ais checks candidate paths before opening and reports the reason:

1. `AIS_<TOOL>_BIN` (explicit override, e.g. `AIS_OPENCODE_BIN`)
2. the tool's own canonical locations (opencode's installer drops `~/.opencode/bin`; also bun, scoop, winget)
3. package-manager directories listed **explicitly** (`%APPDATA%\npm`, `%LOCALAPPDATA%\pnpm\bin`)
4. `PATH`

On Windows a single tool ships as `.exe`, `.cmd`, `.ps1` **and** an extensionless sh script, so the order is `.exe → .cmd → bare name`, and only **files** count. `C` still copies the command (the message notes the CLI is missing locally), and `Ctrl+A` attach is guarded the same way.

## Sorting

`S` cycles through three orders:

| Order | How it sorts | When to use it |
|---|---|---|
| **running/date** (default) | running first, then most recently active | "what was I working on" |
| **alphabetical** | by session name: Latin first, then Chinese by pinyin (same convention as Windows Explorer); numbers sort numerically | you know the name |
| **creation order** | by creation time, **oldest first** | "what did I start, in order" |

Alphabetical is case-insensitive; ties across tools break by tool, then most recently active. Creation order falls back to name for sessions created in the same instant. The header **always** shows the current sort using one format — `排序: 运行日期` / `排序: 字母` / `排序: 创建顺序` — and the status message after pressing `S` reuses the same text; the choice is saved to `config.json` (`ui.sort`).

## Deleting sessions

Select a session, press `D`, then `y` to confirm. Safety rules:

1. **Running sessions cannot be deleted** — focus the window with `F` and quit that session first
2. **No hard delete**: file-based sessions go to the system trash (restorable in Explorer/file manager); if the system trash is unavailable, they fall back to the internal trash dir `~/.ai-session-hub/trash/` (with a batch manifest in `~/.ai-session-hub/trash-manifests/`)
3. **Stale heartbeat records are cleaned up** so a deleted session doesn't linger as "running"

The row vanishes **immediately** on `y` (without waiting for PowerShell or a rescan) and deletion finishes in the background: on success the session is scrubbed from the list and the on-disk board snapshot and refreshed; on failure the row is put back with a reason.

**opencode** sessions don't use the trash: ais calls their own command `opencode session delete <session-id>` (requires the opencode executable). That is the official delete and is **not restorable**.

**DeepSeek Harness** has no session-level deep link: pressing `Enter`/`A` focuses the running desktop window, or launches the app if it is not running, and points you to the session title in its list. Deleting moves the session directory together with its `session_projcache` metadata.

There are no command-line delete/restore commands; deleting and archiving happen inside the TUI.

## Startup self-update

Before `ais` opens the board it runs the update commands for the AI CLIs and their plugins, then starts sessions on the refreshed environment — so a session never runs on a stale CLI or plugin set.

| Order | Command | Failure handling |
|---|---|---|
| 1 | update pi itself (by install method: `pnpm`/`npm` global install of `@earendil-works/pi-coding-agent@latest`, otherwise `pi update`), then verify `pi --version` | **strict**: a failure is reported in the summary |
| 2 | `pi update --extensions` | **strict** |
| 3 | `claude update` · `claude plugin update` · `opencode upgrade` · `npm i -g` update when codex/gemini is installed | **best effort**: a step is only planned for an installed CLI, and a failure never blocks startup |

- **Two layers of skipping, so a launch never waits through the whole sequence**:
  1. **A 6-hour TTL**: the timestamp of the last fully successful run is kept in `~/.ai-session-hub/preflight-state.json`; while it is younger than the TTL the whole sequence is skipped with one line. A failed step never writes the timestamp, so the next launch retries immediately. Use `AIS_UPDATE_TTL=0` to disable it, or `30m` / `2h` / `1d` / plain milliseconds (default `6h`)
  2. **A version pre-check** (once the TTL has expired): one parallel registry lookup compares each local version against upstream `latest` (2-4 s) and **skips the update command for anything already current** — pi itself / pi extensions / Claude Code are decided independently. `AIS_UPDATE_PRECHECK=0` disables it. The pre-check **fails open**: anything unreadable, timed out or unparsable counts as "unknown" and its update still runs
  3. **Post-update verification, so "reported success but nothing changed" is not mistaken for success**: after `pi update --extensions` runs, ais re-reads every managed extension and compares it against the registry version it already fetched. If a package is still behind, the summary says which one and **the TTL is not written**, so the next launch retries; after 3 consecutive failures it accepts the state (writes the TTL) and tells you to force a retry with `AIS_UPDATE_TTL=0`
- **The pre-check looks at every place pi loads extensions from**: the user `settings.json`, the managed manifest `<agentDir>/npm/package.json`, and **project-scope** `<cwd>/.pi/agent/settings.json`. Extensions that exist **only** in the managed manifest are reported as "won't be updated by pi" instead of being counted as outdated
- **Standalone**: it only touches the CLIs and their plugins — it never `git pull`s another repo or runs someone else's `setup.sh` (pinned by `test/standalone.test.js`)
- **Skip it**: `AIS_NO_UPDATE=1 ais`
- **Never blocks**: a failing step only shows up in the summary
- **Windows specifics**: every command goes through the **absolute Git Bash** path, and `.cmd` targets are forwarded via `cmd.exe`
- **Visible exit reason**: the TUI prints e.g. `已退出(q)` on exit, telling a keypress apart from an abnormal exit

## Privacy, paths and cleanup

- **Data paths**: default data root `~/.ai-session-hub` (config `config.json`, preflight state `preflight-state.json`, `trash/`, `trash-manifests/`, `cache/`), movable with `AIS_HOME`; cache override `AIS_CACHE_DIR`; heartbeat registry defaults to `~/.ai-sessions/live` (`AIS_LIVE_DIR`).
- **Permissions**: on Unix, private dirs created/written by ais are tightened to `0700` (data root, heartbeats, cache, trash) and sensitive files to `0600` (config, preflight state, trash manifests); Windows uses ACLs.
- **Clipboard**: on Windows, long text goes to PowerShell `Set-Clipboard` via stdin, so the full text normally never touches a temp file; only on fallback is a `0600` temp file written and cleaned up on exit.
- **Uninstall**: `install.sh --uninstall` / `install.ps1 -Uninstall` removes only the program dir, command entry and the PATH entry the installer added (optional `--uninstall-node` removes the script-installed Node); `setup.sh --uninstall` removes heartbeat integration and launchers. AI session data, `~/.ai-session-hub` (config/cache/trash) and `~/.ai-sessions` (heartbeats) are kept by default; delete those dirs manually (and any leftover heartbeat integration in `~/.claude/settings.json` / `~/.pi/agent/extensions/`) for a full cleanup.

## Tool colours

Each tool uses its own palette colour:

| Tool | Colour source | 256 colour |
|---|---|---|
| pi | `#8abeb7` (pi built-in theme accent) | 109 |
| Claude Code | `#d97757` (Anthropic / Claude orange) | 209 |
| opencode | `#fab283` (opencode TUI theme `primary`) | 216 |
| other / unknown | neutral grey | 250 |

Only the **tool column** and the badge in the detail pane are coloured; status glyphs keep their own colours, and the selected row stays reverse-video. Names set with `/name` are shown in bright yellow (256 colour 11).

```bash
NO_COLOR=1 ais        # or AIS_COLOR=0 ais — disable colour entirely
```

## Shell adaptation (Git Bash / PowerShell)

The tool is a Node program and runs in any terminal; the one place that executes commands — **attaching a session** — uses **your local shell**:

| Shell | Selection | Arguments |
|---|---|---|
| probe order | `AIS_SHELL` > Git Bash > PowerShell 7 (`pwsh`) > Windows PowerShell 5.1 > cmd | |
| Git Bash | `bash.exe` | `-lc "<command>; exec bash"` |
| PowerShell | `powershell.exe` / `pwsh.exe` | `-NoLogo -NoProfile -NoExit -Command "<command>"` |
| cmd | `cmd.exe` | `/d /s /c "<command>"` |

Resume commands are generated for the actual shell: `C` copy, `Ctrl+A` attach and `A` new tab/window all share the same rules. On Windows, candidate executables are resolved as `.exe → .cmd → bare name`.

**Using it from PowerShell**: `setup.sh` installs three launchers into `~/bin` — `ais` (bash), `ais.cmd` (cmd), `ais.ps1` (PowerShell):

```powershell
& $HOME\bin\ais.ps1            # open the TUI
```

**Two ways to focus an existing window**:
- **Windows Terminal** (the common case): enumerate tab titles and select the matching tab
- **Classic console window** (conhost / standalone PowerShell window): use `AttachConsole(pid) + GetConsoleWindow()` to find and foreground that console window (excluding ConPTY's `PseudoConsoleWindow` placeholder)

## Local archive (TUI only)

Press `G` to archive or unarchive the selected session. Archiving only writes `ui.archived` / `ui.unarchived` in `~/.ai-session-hub/config.json` — it **never touches** real session files. Archived sessions appear only under the `3 归档` filter, dimmed with an `[归档]` mark; press `G` there to unarchive.

## Architecture

```
src/
├── main.ts             entry (interactive TUI only; rejects arguments)
├── tui.ts              interactive loop: keys, 3-second refresh, attach (suspend/resume terminal)
├── tui-view.ts         pure rendering: state → screen lines (CJK width, viewport, colours)
├── tui-layout.ts       main area: list rows + detail pane
├── tui-screen.ts       screen lifecycle: alternate screen, ordered redraw, suspend/resume, timer
├── tui-keys.ts         key dispatch · tui-context.ts state→context · keys.ts raw input parser
├── tui-archive.ts      local archive overlay (view only, never touches real files)
├── prefs.ts            ui section of ~/.ai-session-hub/config.json (sort / local archive)
├── model.ts            data model
├── fuzzy.ts            fuzzy matching and ranking (pure)
├── format.ts           list and status formatting (pure)
├── text.ts             display width/pad/truncate/ANSI helpers (pure)
├── scan/               session collection: pi / claude / opencode / dsh / io
├── live/               liveness: windows · linux · macos · heartbeat · correlate (pure)
├── tui-attach.ts       full-screen attach flow (hand over → run in foreground → take back)
├── open-window.ts      open in new window / new tab, profile and geometry inheritance
├── open-config.ts      open section of config.json + env overrides
├── console-geometry.ts probe current console rows/cols/position/profile
├── resume.ts           resume command and AI CLI path resolution
├── delete*.ts / trash.ts / recycle*.ts   delete planning, system trash / internal trash
├── preflight*.ts       startup self-update (TTL, version pre-check, verification)
└── actions.ts          focus / copy command / attach
integrations/           pi heartbeat extension · Claude Code heartbeat hook
scripts/                windows.ps1 (processes and tabs) · focus.ps1 (select tab + foreground) · recycle.ps1
```

**Liveness priority**: heartbeat (exact sessionId) → terminal tab title (locates the tab, supports focus) → start-time correlation (±90 s fallback).

## Verification

| Check | Notes |
|---|---|
| Session discovery | covers four storage formats: pi / Claude / opencode / DeepSeek Harness |
| Liveness | running sessions match terminal tab index and status glyph (measured under Windows Terminal) |
| Focus window | selects the tab via UI Automation and brings the window forward |
| TUI rendering | verified at several sizes in a real terminal; no wrapping glitches |
| Unit tests | `npm test` all green (parsing / merging / formatting / fuzzy matching / rendering / keys / suspend / delete / self-update) |

On the Windows dev machine (Node 24): `npm test` runs 442 tests — 430 pass, 12 skipped on this platform.

## Coverage and boundaries

- **Covered**: pi (name/topic/status/focus/attach), Claude Code (summary/topic/attach), opencode (list/official CLI delete/attach), DeepSeek Harness (titles/workspaces/pin-archive/app-window focus & launch/delete with metadata)
- **Not provided**: a GUI mode, any command-line subcommands besides the TUI, split panes/extensions, Zed session collection
- **Not covered**: Gemini/Antigravity, cross-machine
- **Limits**: without heartbeats, tab matching depends on the session name; does not use `psutil.open_files()` to attribute processes; does not read Claude's `~/.claude/ide/*.lock`

## Roadmap

1. Session notes/tags; quota panel; hook-driven sub-second refresh

## Development

```bash
npm test                             # unit tests
```

## Contributing

A spare-time, deliberately narrow single-maintainer project: **it only finds sessions you already have open, never launches them, and offers no extra entry points.** Within that line there is plenty to do:

| Want to | Where to start |
| --- | --- |
| Add a session source | one file per source under `src/scan/` (`pi.ts` / `claude.ts` / `opencode.ts` / `dsh.ts`) |
| Add a platform | `src/live/` has `windows.ts` / `linux.ts` / `macos.ts`; wire into `platformProbe()`, focus, clipboard, trash, and add tests |
| Improve the TUI | rendering, keys, local archive and scan caching live in `src/tui*.ts`, `src/prefs.ts`, `src/scan/cache.ts` |
| Report a bug | include platform, terminal and Node version |

Open an issue before touching core.

## License

MIT

## Performance

Results are cached in `~/.ai-session-hub/cache/` and invalidated by file fingerprints, so repeat launches are cheap:

| Operation | Cold | Warm |
|---|---|---|
| TUI first frame (process start → first frame, snapshot first) | **~0.18 s** | **~0.18 s** |

Main optimisations:

1. **Server-side filtering when probing Windows Terminal tabs by window class** (`TrueCondition` full enumeration ~15 s → ~1.3 s).
2. **Server-side filtering for `Get-CimInstance Win32_Process`** (by process name).
3. **Tiered caches**: live probe cached 8 s (`AIS_LIVE_TTL_MS`, TUI uses 15 s); per-file parse cached by size+mtime (`AIS_SCAN_TTL_MS`, default 24 h); session list uses a structural fingerprint + max 20 s and rescans in a **worker thread** without blocking the UI; the whole board is persisted with a 6-hour window.
4. **Render stale, refresh in background**: if the cache is expired but under 10 minutes old (`AIS_LIVE_STALE_MS`), the old snapshot is rendered immediately while the probe/rescan runs in the background.
5. **Thin entry and lazy loading**: `src/main.ts` does not statically import the whole module graph; `preflight-*` and `tui.ts` load dynamically on demand, and within TTL only a state file is read.
6. **Zero-subshell launcher**: `bin/ais` uses pure bash builtins, no external `dirname`.
7. **PowerShell engine**: PowerShell 7 (`pwsh`) is preferred when available, with one shared resolver; `AIS_PWSH=0` forces 5.1, `AIS_PWSH=<path>` picks an engine, failure falls back automatically.
8. **Self-update progress**: every step prints start and result (with duration and failure reason); independent tool groups run in parallel.

Common switches:

```bash
AIS_CACHE=0 ais            # disable caches entirely
AIS_LIVE_TTL_MS=3000       # live probe TTL (0 = probe every time)
AIS_UPDATE_PRECHECK=0      # disable the version pre-check
AIS_UPDATE_TTL=0           # disable the 6-hour skip
AIS_NO_UPDATE=1            # skip the startup self-update entirely
AIS_LIVE_STALE_MS=60000    # how old a probe snapshot may be for instant render
AIS_PWSH=0                 # force Windows PowerShell 5.1
AIS_SCAN_TTL_MS=0          # disable per-file scan cache
rm -rf ~/.ai-session-hub/cache   # clear
```
