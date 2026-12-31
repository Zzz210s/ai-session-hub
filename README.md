# ai-session-hub

**English** | [简体中文](./README.zh-CN.md)

A host-level **AI session overview** for your terminal (TUI): one keyboard-driven board listing every **running** and **historical** session of pi / Claude Code / opencode on this machine, annotated and searchable — press Enter to jump to the terminal window that owns it or hand the terminal over to it; press A to open it in a new tab, and p (split-pane extension) to open it in a **split pane**. It also lists sessions from the **Zed** and **DeepSeek Harness** GUI apps (metadata only — neither has a terminal to hand over to).

```
 AI 会话总览                          共 42 | 运行中 3 | 需关注 1
 1 运行中 3  2 需关注 1  3 全部 42  4 历史 39  5 归档 0        搜索: config|
 > pi      auth-refactor          auth-refactor
 * pi      docs-cleanup           pi | > tool
   pi      perf-tuning            工作目录  ~/work/api
 ? claude  bug-1234              更新时间  刚刚
 ! opencode build-failure        创建时间  2026/09/18 10:22
                                  会话体积  6.1 MB
                                  进程      pid 4242
                                  终端标签  窗口 12345 - 第 3 个
                                  会话文件  ~/.pi/agent/sessions/...jsonl
 A open in a new tab | F focus window | C copy | D delete | G archive | S sort | R refresh | 1-5 filter | / search | Q quit
```

The list keeps only **tool + session name** (names you set with `/name` are highlighted in bright yellow); everything else — directory, age, size, pid, terminal tab, session file — lives in the right-hand detail pane.


## Open mode: a tab in the current window by default

Pressing `a` (or running `ais resume`) opens a **new tab in the current window** by default instead of hosting the CLI in the current terminal. With `open.mode: "window"` it opens a separate window instead, made to look like the one you launched from:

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

`keepFocus` (tab mode only): `wt new-tab` always activates the new tab, and Windows Terminal has no `--no-focus` yet ([microsoft/terminal#17460](https://github.com/microsoft/terminal/issues/17460)). ais therefore appends `; focus-tab -t <index>` to the same `wt` call, so the new session runs in the background tab and you stay on the board. Set `"keepFocus": false` to land in the new tab instead.

WT's own `windowingBehavior` setting only affects calls **without** `-w`; ais always passes `-w new` or `-w 0` explicitly, so that setting cannot override the mode.

## The problem

With several AI CLIs open at once, you cannot tell from the tab strip which window is doing what, which one is waiting for you, or where that session from three days ago lives. Existing tools are either *session launchers* (they spawn and own the agents, so they know everything) or *session viewers* for one vendor. Nothing answers: **"what is running on my machine right now, and how do I get back to it?"**

This tool fills that gap: it discovers sessions you already started, annotates them, and gives you one keypress to reach them.

## Features

| Feature | Notes |
|---|---|
| Session discovery | pi: `~/.pi/agent/sessions/**/*.jsonl` · Claude: `~/.claude/projects/**/*.jsonl` · opencode: `~/.local/share/opencode/opencode.db` · Zed: `%LOCALAPPDATA%\Zed\threads\threads.db` (GUI, read-only) · DeepSeek Harness: `$DSH_HOME/storages/session_projcache/sessions/` (GUI, read-only) |
| Liveness | heartbeat registry (exact) > terminal tab title match (locates the tab) > process start time vs session creation time (fallback) |
| Status annotation | parses the glyph written by pi-tab-status into `*` thinking / `>` running a tool / `\|` waiting / `?` possibly stalled / `x` error / `.` idle; sessions needing you are flagged `!` and can be filtered with `2` |
| Focus window | selects the matching Windows Terminal tab via UI Automation and brings the window forward |
| Split panes (**provided by an extension**) | several sessions running side by side in the same page: each pane is a real PTY whose output is emulated and composed into this program (engine: the [tui-panes](https://github.com/Zzz210s/tui-panes) extension) |
| Open session | opens a **new tab in the current window** (`wt -w 0`) — ais runs in that window, so it is the most recently used one. Set `open.mode: "window"` for a separate window (which then inherits the current profile, size and position). `Ctrl+A` still hands the current terminal over (attach). After the new tab opens, focus is put **back on the ais tab** — the tab index is probed fresh right before opening, because a cached index lands on the neighbouring tab once tabs have been added or closed |
| Copy resume command | one key to put the exact command on your clipboard |
| Live refresh | 3-second poll; redraws only when the composed screen actually changes |
| Extensions | the core can be extended (split panes come from the [tui-panes](https://github.com/Zzz210s/tui-panes) extension); the core references no concrete extension and works fine without any |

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

The installer does exactly four things: check Node (>= 24), copy the program, add the command directory to the **user** PATH (no admin needed), run `ais doctor` once. It never clones repos, never runs someone else's `setup.sh`, never touches other config; the session cache (`~/.ai-session-hub`) and the heartbeat registry (`~/.ai-sessions`) survive uninstall.

**Manual install** (run straight from a clone):

```bash
git clone https://github.com/Zzz210s/ai-session-hub.git ~/ai-session-hub
bash ~/ai-session-hub/setup.sh        # optional: installs the pi heartbeat extension + creates ~/bin/ais
~/ai-session-hub/bin/ais              # or just run the launcher shipped in the repo (resolves its own path)
```

Zero required dependencies for the core: listing, filtering, focusing and attach need only **Node >= 24**. The **split-pane** feature needs the optional `tui-panes` package:
```bash
npm install          # installs tui-panes (optionalDependency)
```

**Platform differences**:

| | Windows | Linux | macOS |
|---|---|---|---|
| Live probe | PowerShell + UI Automation (processes + Windows Terminal tabs) | `ps` (processes) + heartbeat registry | BSD `ps` (processes) + heartbeat registry |
| Focus a window | UI Automation selects the tab | `wmctrl` or `xdotool` (either one) | `osascript` / System Events, falling back to `open -a` |
| Deleting a session | Windows Recycle Bin (restorable in Explorer) | freedesktop trash (`~/.local/share/Trash`) | Finder Trash via `osascript` (falls back to the internal trash dir) |
| Resume in a new window | new Windows Terminal tab | tmux window, or `$TERMINAL` / `x-terminal-emulator` | Terminal.app new window via `osascript`, or a tmux window |

macOS notes: window focus and Trash deletion need the terminal to have **Automation** (and **Accessibility** for System Events) permission; without it `ais` reports the missing permission and delete falls back to `~/.ai-session-hub/trash/`. Terminal tab enumeration is Windows Terminal–specific, so on macOS the live probe has processes and GUI apps but no tabs. `install.sh` writes the PATH entry to `~/.zshrc` on macOS.

## Startup self-update

Before `ais` opens the board it runs the update commands for every AI CLI and its plugins, then starts sessions on the refreshed environment — so a session never runs on a stale CLI or plugin set.

| Order | Command | Failure handling |
|---|---|---|
| 1 | `pi update` | **strict**: a failure is reported in the summary |
| 2 | `pi update --extensions` | **strict** |
| 3 | `claude update` · `claude plugin update` · `opencode upgrade` · `npm i -g @openai/codex@latest` · `npm i -g @google/gemini-cli@latest` | **best effort**: a step is only planned for an installed CLI, and a failure never blocks startup |

- **GUI apps are version-probed only, on Windows and macOS**: Zed and DeepSeek Harness ship their own updaters, so ais reports their versions but never upgrades them — on Windows from the uninstall registry, on macOS from each `.app`'s `Info.plist` (on Linux no version is reported); a global `@deepseek-ai/dsh` CLI is added as a best-effort step only when installed (the summary says whether it was skipped or updated)
- **Two layers of skipping, so a launch never waits through the whole sequence**:
  1. **A 6-hour TTL**: the timestamp of the last fully successful run is kept in `~/.ai-session-hub/preflight-state.json`; while it is younger than the TTL the whole sequence is skipped with one line (`3.2 小时前检查过,跳过`). A failed step never writes the timestamp, so the next launch retries immediately. Use `AIS_UPDATE_TTL=0` to disable it, or `30m` / `2h` / `1d` / plain milliseconds (default `6h`)
  2. **A version pre-check** (once the TTL has expired): one parallel registry lookup compares each local version against upstream `latest` (2-4 s) and **skips the update command for anything already current** — `pi itself` / `pi extensions` / `Claude Code` are decided independently. Measured: a fully up-to-date pass drops from 37-180 s to **about 5-7 s**; `AIS_UPDATE_PRECHECK=0` disables it. The pre-check **fails open**: anything unreadable, timed out or unparsable counts as "unknown" and its update still runs, so a broken check costs the old timing at worst — it never silently skips an update
  3. **Post-update verification, so "reported success but nothing changed" is not mistaken for success**: after `pi update --extensions` runs, ais re-reads every managed extension and compares it against the registry version it already fetched. pi has a known silent path here — npm resolves stale registry metadata, installs the old version **without an error** and pi still exits `0` (measured on this machine: `npm:pi-subagents is still 0.88.0 (registry reports 0.89.1)` with exit code `0`). The summary then says which package stayed behind and **the TTL is not written**, so the next launch retries; after 3 consecutive failures it accepts the state (writes the TTL) and tells you to force a retry with `AIS_UPDATE_TTL=0`, so one permanently stuck package cannot cost 10+ seconds on every launch
- **The pre-check looks at every place pi loads extensions from**: the user `settings.json`, the managed manifest `<agentDir>/npm/package.json` (everything actually installed, including leftovers pi no longer touches) and **project-scope** `<cwd>/.pi/agent/settings.json`. Missing one of them is how a package can stay outdated forever while the check happily reports "up to date" (real case: `@signalridge/pi-tab-status` 1.2.2 vs 1.3.2 sat in the managed manifest but not in settings). Extensions that exist **only** in the managed manifest are reported as "won't be updated by pi" instead of being counted as outdated — `pi update --extensions` only walks settings packages, so counting them would make every launch pay for a full update forever
- **Standalone**: it only touches the CLIs and their plugins — it never `git pull`s another repo or runs someone else's `setup.sh` (pinned by `test/standalone.test.js`)
- **Skip it**: `ais --no-update` or `AIS_NO_UPDATE=1 ais`
- **Never blocks**: a failing step only shows up in the summary, e.g. `[ais] 启动前自更新: 3/4 步完成,失败: 更新 pi 扩展`
- **Windows specifics**: every command goes through the **absolute Git Bash** path (a bare `bash` can land in WSL), and `.cmd` targets are forwarded via `cmd.exe` (`execFile` cannot run `.cmd` — the reason “更新 pi 扩展” kept failing earlier)
- **Visible exit reason**: the TUI prints e.g. `已退出(q)` on exit, telling a keypress apart from an abnormal exit

## Keys

| Key | Action |
|---|---|
| `↑` `↓` / `j` `k` / `ctrl+p` `ctrl+n` | move the cursor (the selected row is highlighted full-width); `PageUp`/`PageDown` page, `Home`/`End` jump |
| `Enter` | smart: a running session → focus its window; a historical one → hint to use `A` for a new tab or `Ctrl+A` to attach (**no longer opens a split pane**) |
| `A` | open the session in a **new tab of the current window** (configurable); for GUI rows see "GUI sessions" |
| `Ctrl+A` | hand the terminal over to the session (attach); exits back to the board when the session ends |
| `S` | switch sorting: running/date (running first, then most recently active) ↔ alphabetical by session name (Chinese by pinyin) ↔ creation order (oldest first); the choice is remembered |
| `p` | provided by the split-pane extension [tui-panes](https://github.com/Zzz210s/tui-panes): open the selected session in a split pane; for GUI rows it just focuses the window and says split panes do not apply |
| `Tab` | provided by the extension: cycle focus between list and panes |
| `x` / `Ctrl+W` | provided by the extension: close a pane; `Ctrl+Q` returns focus from a pane to the list |
| `F` | focus the session's terminal window |
| `C` | copy the resume command |
| `D` | delete the selected session (asks for confirmation; see below) |
| `G` | archive / unarchive the selected session locally in the TUI (writes `ui.archived` / `ui.unarchived` in `~/.ai-session-hub/config.json`; **does not touch real session files**) |
| `1` `2` `3` `4` `5` | filter: running / needs attention / all / historical / archived (archived sessions appear only under the archived filter) |
| `/` | search (name, topic, first user message, directory, tool, session id; space-separated terms) |
| `Esc` | while searching: cancel the search and clear the query |
| `Enter` | while searching: finish and keep the filter |
| `Backspace` | while searching: delete a character; press once more on an empty query to leave search |
| `R` | refresh now |
| `Q` / `Esc` / `Ctrl+C` | quit (the reason is printed on exit, e.g. `已退出(q)`) |

Single-letter shortcuts are **always written in upper case** in the hints (`A` `C` `D` `F` `J` `K` `Q` `R` `S`); pressing either case works (CapsLock included). Confirmation accepts `y`/`Y` and `n`/`N`, and text typed into the search box keeps its case.

GUI sessions (Zed / DeepSeek Harness) have some keys that differ — see [GUI sessions](#gui-sessions-zed--deepseek-harness) below.

## When the CLI is not installed

Session data can outlive the binary: a machine move, a session created under WSL, a CLI that was uninstalled. Pressing `A` then does **not** open a doomed tab:

```
没找到 opencode 可执行文件(会话数据还在 ~/.local/share/opencode):装好 opencode 后可继续;
装在别处可用 AIS_OPENCODE_BIN=<路径> 指过来;要用已有的会话数据也可按 C 复制命令到已装它的环境执行
```

Before opening, ais resolves the executable in this order, and reports the reason instead of opening a window when nothing is found:

1. `AIS_<TOOL>_BIN` (explicit override, e.g. `AIS_OPENCODE_BIN`)
2. the tool's own canonical locations (opencode's installer drops `~/.opencode/bin`; also bun, scoop, winget)
3. package-manager directories listed **explicitly** (`%APPDATA%\npm`, `%LOCALAPPDATA%\pnpm\bin`) — `PATH` alone is not enough, because a process started from a shortcut can inherit a `PATH` snapshot taken before the CLI was installed
4. `PATH`

On Windows a single tool ships as `.exe`, `.cmd`, `.ps1` **and** an extensionless sh script, so the order is `.exe → .cmd → bare name`, and only **files** count (a directory with the same name does not).

`C` still copies the command (the message notes the CLI is missing locally), and `Ctrl+A` attach is guarded the same way.

## Sorting

`S` cycles through three orders:

| Order | How it sorts | When to use it |
|---|---|---|
| **running/date** (default) | running first, then most recently active | "what was I working on" |
| **alphabetical** | by session name: Latin first, then Chinese by pinyin (same convention as Windows Explorer); numbers sort numerically (`会话 2` before `会话 10`) | you know the name |
| **creation order** | by creation time, **oldest first** | "what did I start, in order" |

- alphabetical order is case-insensitive; equal names fall back to tool, then recency, so the order is stable
- creation order ties (batch imports, several sessions started in the same second) fall back to name
- the header shows the active order only when it is not the default (`排序 字母` / `排序 创建顺序`) — otherwise the change would look like a bug
- the choice is stored in `~/.ai-session-hub/config.json` under `ui.sort` and survives restarts
- the CLI takes the same option: `ais list --sort=alpha` / `ais list --sort=created`

## Deleting a session

Press `D` on a session and confirm with `y`. Three safety rules apply:

1. **Running sessions cannot be deleted** — the file is being written to; focus the window (`f`) and exit the session first.
2. **Nothing is hard-deleted**: by default the session goes to the system recycle bin (restorable from Explorer/file manager); when the system bin is unavailable or for multi-path DSH deletions, ais falls back to the internal trash `~/.ai-session-hub/trash/` with a batch manifest in `~/.ai-session-hub/trash-manifests/`, restorable in one batch with `ais restore`.
3. **Stale heartbeat entries are cleaned up** at the same time, so a deleted session does not linger as "running".

The row disappears **the moment you press `y`** — it does not wait for PowerShell or for a rescan:

- success → the row is dropped from the list *and* from the on-disk board snapshot, a background refresh follows, and the status line reports `已删除「x」:N 项已放入系统回收站`
- failure → the row comes **back** with the reason (never "says deleted but still there")
- multiple paths (DSH: session directory + metadata) go through **one** PowerShell process (it used to be one per path, ~750 ms each)
- the rescan is no longer part of the delete path: the sessions directory mtime changed, so the next 3-second tick rescans in the background

From the CLI:

```bash
ais delete <query>          # preview only: prints the file and destination
ais delete <query> --yes    # actually delete (file-backed sessions go to the trash/system recycle bin)
ais restore <query>         # restore an internal-trash batch (batch id / entry name / original filename)
```

Internal trash entries and Zed backups are kept for 30 days by default, stale temp files for 1 day; override the policy via the `retention` object in `config.json` or `AIS_RETENTION_*` env vars (`0` keeps forever), and `ais gc --yes` applies it.

Two kinds of sessions do not go through the trash:

- **opencode** — ais calls its own command `opencode session delete <session-id>` (requires the opencode executable); this is the official delete and **cannot be undone**
- **Zed** — ais first takes a consistent snapshot of `threads.db` into `~/.ai-session-hub/backup/` using `VACUUM INTO`, then deletes that thread's row inside a transaction (its child-thread rows go with it); if Zed is running, restart it to see the refreshed list; restoring means copying the backup back

## CLI

The same core is available without the TUI:

```bash
ais list --live          # only running sessions
ais list --json          # machine-readable (sessionFile / tab / resumeCommand)
ais doctor               # discovery diagnostics: per-tool counts, live processes, terminal tabs, heartbeats
ais focus  <query>       # focus a running session's window
ais list --fast          # fast mode: live data may lag <=60s, steady ~0.2s (the strict path can wait 1-16s for a probe)
ais gc [--yes]           # clean stale heartbeats + expired trash/backups/temp files (preview by default; dead pid over 24h or anything over 7 days)
ais restore <query>      # restore an internal-trash batch (batch id / entry name / original filename)
ais --no-update          # skip the startup self-update (same as AIS_NO_UPDATE=1)
```

## Privacy, paths, and cleanup

- **Paths**: the default data root is `~/.ai-session-hub` (`config.json`, `preflight-state.json`, `extensions.json`, `trash/`, `trash-manifests/`, `backup/`, `cache/`); relocate it with `AIS_HOME`, override the cache alone with `AIS_CACHE_DIR`, and override the heartbeat registry (default `~/.ai-sessions/live`) with `AIS_LIVE_DIR`.
- **Permissions**: on Unix, private directories created or written by ais are tightened to `0700` (data root, heartbeat, cache, trash, backups) and sensitive files to `0600` (config, preflight state, extension list, trash manifests, Zed backups); `ais doctor` reports each path's usage and flags permission risk. Windows permissions are managed by ACLs.
- **Clipboard**: on Windows long text goes to PowerShell `Set-Clipboard` via stdin, so the normal path does not spill the full text to a temp file; only a failed attempt falls back to a `0600` temp file, cleaned up when the command ends or exits.
- **Retention**: internal trash entries and Zed backups default to 30 days, stale temp files to 1 day (`0` keeps them forever). Override via the `retention` object in `config.json` (`trashDays`, `backupDays`, `tempDays`) or `AIS_RETENTION_TRASH_DAYS`, `AIS_RETENTION_BACKUP_DAYS`, `AIS_RETENTION_TEMP_DAYS`. `ais gc` previews; `ais gc --yes` removes expired items and dead heartbeats.
- **Uninstall cleanup**: `install.sh --uninstall` / `install.ps1 -Uninstall` removes only the installed program, command entry, and PATH entries written by the installer (plus Node installed by the script when `--uninstall-node` is passed); `setup.sh --uninstall` removes installed heartbeat integration and launchers. Original AI CLI session data, `~/.ai-session-hub` (config/cache/trash/backups), and `~/.ai-sessions` (heartbeats) are kept by default and never auto-deleted; delete them manually for a full cleanup (along with any leftover heartbeat integration in `~/.claude/settings.json` / `~/.pi/agent/extensions/`).

## Per-tool colors

Each tool gets its own color, taken from that CLI's own palette so the list looks at home next to the tools themselves:

| Tool | Source color | 256-color |
|---|---|---|
| pi | `#8abeb7` (pi's built-in theme accent) | 109 |
| Claude Code | `#d97757` (Anthropic / Claude orange) | 209 |
| opencode | `#fab283` (opencode TUI theme `primary`) | 216 |
| codex | `#10a37f` (OpenAI green) | 35 |
| zed | `#5f87ff` (Zed blue) | 69 |
| dsh | `#4d6bfe` (DeepSeek blue) | 63 |
| gemini | `#4285f4` (Google blue) | 33 |
| anything else | neutral gray | 250 |

Only the tool column (and the tool badge in the detail pane) is tinted; the status glyph keeps its own state color (green / yellow / red / dim), and the selected row stays a plain inverse highlight so the cursor is never broken up by embedded resets.

```bash
NO_COLOR=1 ais        # or: AIS_COLOR=0 ais      — disable all coloring
```

`ais doctor` prints the palette in use.

Named sessions (set with `/name`) render their name in **bright yellow** (256-color 11), so sessions you care about stand out from auto-generated titles.

## Shell support (Git Bash / PowerShell)

The tool itself is a Node program and runs anywhere; the two places that *execute commands* — **attach** and **split panes** — carry them with **your machine's shell**:

| | |
|---|---|
| Detection order | `AIS_SHELL` override → Git Bash → PowerShell 7 (`pwsh`) → Windows PowerShell 5.1 → cmd. `ais doctor` prints what was detected |
| Git Bash | `bash.exe -lc "<command>; exec bash"` (stays interactive afterwards) |
| PowerShell | `powershell.exe` / `pwsh.exe` `-NoLogo -NoProfile -NoExit -Command "<command>"` |
| cmd | `cmd.exe /d /s /c "<command>"` |

Resume commands follow the shell actually in use: `C` (copy command), `Ctrl+A` (in-place attach), `A` (new tab/window) and the `command` handed to extensions share the same rule. Under PowerShell the executable is invoked with the call operator `&` (e.g. `& 'C:/…/pi.cmd' --session 'C:\…'`), while Git Bash uses `'C:/…/pi' --session '…'`. On Windows, candidates are chosen in `.exe → .cmd → bare name` order — the extensionless sh script cannot be executed by PowerShell directly.

Override it, temporarily or permanently:

```bash
export AIS_SHELL="C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
```

**Using it from PowerShell**: `setup.sh` installs three launchers into `~/bin` — `ais` (bash), `ais.cmd` (cmd), `ais.ps1` (PowerShell):

```powershell
& $HOME\bin\ais.ps1            # open the TUI
& $HOME\bin\ais.ps1 list --live
```

**Focusing an existing window** — two cases:
- **Windows Terminal** (the common one): its tabs are enumerated and the matching tab is selected (tab titles carry the status glyph + session name written by this tool's ecosystem)
- **Legacy console windows** (conhost / a standalone PowerShell window): located via `AttachConsole(pid) + GetConsoleWindow()` and brought to front (ConPTY `PseudoConsoleWindow` placeholders are filtered out)

## Extensions (core vs. extension)

**This repository is the core**: session discovery, liveness, annotation, focus/attach/copy, and the TUI shell. **Same-page split panes are provided by an extension** — the core references no concrete extension.

`tui-panes` is loaded by default (used if installed; the core is unaffected when it is missing). Override the list with `AIS_EXTENSIONS=a,b`, or `~/.ai-session-hub/extensions.json`. To run the **core alone** (no split panes), make the list explicitly empty:

```json
{ "extensions": [] }
```

(or `AIS_EXTENSIONS=none`). An explicitly empty list means "no extensions", not "use the defaults".

An extension is a plain module (usually a package/repo) exporting `createHubExtension()`:

| Hook | Purpose |
|---|---|
| `name` | extension name (required) |
| `hints?: string[]` | key hints shown while its view is active (e.g. `P 分屏打开`; legacy `Enter 分屏…` hints are displayed as `P 分屏…`) |
| `bodyView?(ctx): string[] \| undefined` | take over the body area (return composed lines); `undefined` keeps the core detail view |
| `handleKey?(key, ctx): boolean` | its own keys (return `true` when consumed) |
| `handleRawInput?(text, ctx): boolean` | raw input (so keys reach a focused pane) |
| `onResize?(ctx)` / `dispose?()` | resize / cleanup |

`ctx` provides `selected(): { id, title, tool, cwd, command, state }` (including the **resume command**, so extensions need no knowledge of core internals), `metrics()`, and `notify/redraw/schedule`.

**The Enter split-pane entry point is gone**: the core no longer calls `openSelected`, and Enter is handled by the core before dispatch so it is never passed to an extension's `handleKey`. Split panes remain on `p`.

Available extensions: [tui-panes](https://github.com/Zzz210s/tui-panes) (same-page split panes).

**Extension-free installs stay extension-free**: with no extension loaded, no extension wording appears anywhere in the UI — the footer lists only the core keys, and pressing `Enter` on a historical session just says the session is not running (use `A` to open it in a new tab, `Ctrl+A` to attach). Extension hints (e.g. `P 分屏打开`) show up only once an extension is actually loaded.

## Architecture

```
src/
├── cli.ts            entry: TUI / list / doctor / focus
├── tui.ts            interactive loop: keys, refresh, panes, attach
├── tui-view.ts       pure rendering: state → screen lines (header, filter bar, footer)
├── tui-layout.ts     body composition: list rows + detail pane or split panes
├── tui-screen.ts     screen lifecycle: alternate screen, sequential redraw, suspend/resume, ticker
├── tui-keys.ts       key dispatch (context interface)
├── tui-context.ts    mutable UI state → key context
├── keys.ts           raw input → key names (CSI/SS3, chunk-safe)
├── tui-archive.ts    local TUI archive overlay (view-only, never touches real files)
├── prefs.ts          ui section of ~/.ai-session-hub/config.json (sort / local archive)
├── text.ts           display width, padding, clamping, ANSI handling
├── model.ts          data model
├── fuzzy.ts          fuzzy match & ranking (pure)
├── format.ts         list/status formatting (pure)
├── scan/             session stores: pi.ts / claude.ts / opencode.ts / zed.ts / dsh.ts / io.ts (head+tail read, streamed marker scan)
├── live/             liveness: windows.ts (processes + WT tabs via PowerShell/UIA) · heartbeat.ts · correlate.ts (pure)
├── panes.ts          adapter to the optional tui-panes engine
├── tui-attach.ts     full-terminal hand-over flow
├── open-window.ts    open modes: new window / new tab, profile + geometry inheritance
├── open-config.ts    `open` section of ~/.ai-session-hub/config.json + env overrides
├── console-geometry.ts  probe the current console (cols/rows/pos/profile)
├── resume.ts         resume command + CLI path resolution
└── actions.ts        focus / copy / attach
integrations/         pi heartbeat extension · Claude Code heartbeat hook
scripts/              windows.ps1 (enumerate processes & WT tabs) · focus.ps1 (select tab + bring window forward)
```

Liveness priority: heartbeat (exact session id) → tab title (locates the tab, enables focusing) → start-time correlation (±90 s fallback).

## Development notes (learned the hard way)

Working on both this repo and the [tui-panes](https://github.com/Zzz210s/tui-panes) extension? Link the local checkout so edits to the extension take effect immediately (nothing is written to `package.json` or the lock file):

```bash
npm run dev:link -- ../tui-panes     # path to your local tui-panes checkout
npm test
```

1. **ConPTY rewrites absolute cursor positioning.** Writing per-line `cursorTo(row, col)` makes ConPTY re-emit the stream as text flow, garbling the screen. Redraw sequentially: `\x1b[H` + lines joined with `\r\n` + `\x1b[J`.
2. **Leave the last column empty** and never fill the terminal width exactly ("pending wrap" breaks subsequent positioning).
3. **Use ASCII in your own chrome.** Ambiguous-width glyphs (`◐ ▸ · × …`) are rendered double-width by some terminals/fonts, shifting every column; data is sanitized before display.
4. **Suspend everything before handing the terminal to a child process** (timers, `stdin`/`resize` listeners, raw mode), otherwise the TUI and the session fight over the screen.
5. **Throttle redraws** (~80 ms) — a busy pane can emit thousands of writes per second.

## Verification (development machine)

| Check | Result |
|---|---|
| Session discovery | dozens of sessions across all five store formats (pi JSONL, Claude JSONL, opencode SQLite, Zed SQLite, DSH metadata) |
| Liveness | every running session matched to its terminal tab index and status glyph |
| Focus window | selects the tab and brings the window forward (verified repeatedly) |
| Split panes | pane renders the session's real output and accepts input |
| TUI rendering | verified with a real terminal emulator at 80/100/120/226 columns — no wrapping or drift |
| Unit tests | `node --test test/*.test.js` — all green (parsing, correlation, formatting, fuzzy match, rendering, keys, screen suspend) |
| Startup | full scan ≈ 1 second |

## GUI sessions (Zed / DeepSeek Harness)

Zed and DeepSeek Harness are desktop apps whose sessions never live in a terminal, yet their metadata is discovered and listed alongside the CLI sessions:

| App | Session store | What ais reads |
|---|---|---|
| Zed | `%LOCALAPPDATA%\Zed\threads\threads.db` (Linux: `~/.local/share/zed/threads/threads.db`) | thread metadata from SQLite: title, created/updated times, project (`folder_paths`), plus the **first user message** and **message count** decoded from the zstd BLOB body (falls back to the title when it cannot be decoded). Only **top-level threads** are listed — agent-spawned child threads (`parent_id` set) are nested inside their parent in Zed's own panel and are not listed separately |
| DeepSeek Harness | metadata under `$DSH_HOME` (default `~/.dsh`) in `storages/session_projcache/sessions/`, plus bodies at `sessions/<project-slug>/<id>/session.v4.jsonl.zstd` | metadata: title, timestamps, project, size; the frame-by-frame zstd body yields the **first user message** and **message count** (first 8 MB only; injected events such as `runtime-context` / `skill-catalog` are skipped, only `source.kind=user` counts) |

**Keys** (a GUI session has no terminal, so they differ from a CLI session):

| Key | Action |
|---|---|
| `Enter` / `A` | open the session: a Zed row runs `zed <workspace folder>` to open its workspace (then pick the thread in Zed's Agent panel); a DeepSeek Harness row focuses the window |
| `F` | focus the app window (there is no terminal to hand over) |
| `C` | copy the session info — where to look it up in the app, **not** a resume command |
| `D` | delete — works for both Zed and DeepSeek Harness: Zed backs up `threads.db` first and then deletes the thread row (child threads included; restorable); DeepSeek Harness moves the session directory and its metadata entry to the trash |
| `G` | archive / unarchive the selected session locally in the TUI (real files are untouched); press `5` to view archived sessions |
| `p` | provided by the split-pane extension: same as `F` (focuses the window and explains split panes do not apply to GUI sessions) |

**Limits**:

- ais **can** bring the app window to the foreground (focus), and for Zed `zed <cwd>` opens the thread's workspace — but ais **cannot** land on one specific session inside the app (no deep link / CLI argument; pick it by title in Zed's Agent panel); DeepSeek Harness can only be focused. Neither has a terminal to hand over to
- **Zed threads are deletable**: ais backs up `threads.db` to `~/.ai-session-hub/backup/`, then deletes the thread row inside a transaction (its child-thread rows go with it); restart Zed if it is running to refresh the list
- **DeepSeek Harness sessions can be deleted by ais** (ais side only): ais moves the session directory and its `session_projcache` metadata entry to the trash together — one path pair, not a database row — so they can be restored by moving them back
- **Native archived / pinned markers**: DeepSeek Harness archived sessions are hidden by default in the TUI (view them with `5 归档`), while pinned ones carry `[置顶]`; `ais list` does not read these two fields (no tag). Any session from any tool can be archived/unarchived locally with `G` — only `ui.archived` / `ui.unarchived` in `config.json` are written, never the real session files of any CLI or desktop app

## Scope & limits

- **Covered**: pi (name/topic/status/focus/attach/panes), Claude Code (summary/topic/attach/panes), opencode (list/official CLI delete/attach/panes), Zed (title/first message/message count/open workspace/delete after backup), DeepSeek Harness (title/first message/message count/focus/delete)
- **Not covered**: Gemini/Antigravity, cross-machine
- **Limits**: neither GUI app lets ais land on a specific session (see above); without heartbeats, tab matching relies on the session name; `psutil.open_files()` is avoided (unreliable on Windows); Claude's `~/.claude/ide/*.lock` is never read (it contains authToken)

## Roadmap

1. Gemini/Antigravity (`brain/<id>/`) collector
2. Session notes/tags; usage panel; hook-driven instant refresh
3. Panes: draggable ratios, scrollback inside a pane (engine: [tui-panes](https://github.com/Zzz210s/tui-panes))

## Contributing

This is a solo, spare-time project with a deliberately narrow scope: **it discovers sessions you already started — it never launches them.** Inside that line there is room to help, and none of these entry points is large:

| What | Where to start |
| --- | --- |
| Add a session source | One file per source under `src/scan/` (`pi.ts`, `claude.ts`, `opencode.ts`, `dsh.ts`). Copy an existing one — the real work is finding where your CLI writes its sessions and what the fields mean. |
| Add a platform | `src/live/` already has `windows.ts`, `linux.ts`, `linux-focus.ts`, `macos.ts`, `macos-focus.ts`; wire a new one through `platformProbe()`, the focus/open dispatch, clipboard, recycle and its own tests. |
| Add an extension | The core references no concrete extension (see `src/extensions.ts`); split panes arrive that way. You can add a feature without touching the core. |
| Report a bug | Include `ais doctor` output and your platform — it saves a round trip. |
| Ask for something | Anything, as long as it does not cross the "never a launcher" line. |

Open an issue before a PR that touches the core. Not gatekeeping — I would rather talk the boundary through than have you build something that has to be turned down. I am the only maintainer and replies can be slow, but every one gets read.

## License

MIT

## Performance

Everything is cached on disk under `~/.ai-session-hub/cache/`, keyed by file fingerprints, so repeat runs are cheap:

| Operation | Cold | Warm |
|---|---|---|
| `ais list` (71 sessions, live probe) | ~4.6 s | **~0.25 s** |
| TUI first frame (process start → first frame, stale-while-revalidate) | **~0.18 s** | **~0.18 s** |
| `ais list` strict path (waits for a real probe) | 1.2-16 s | same (PowerShell variance) |
| `ais list --fast` (live snapshot <=60 s old) | ~0.2 s | ~0.2 s |

What made it slow, and what was fixed:

1. **UIA enumerated every top-level window** (`TrueCondition`) while probing Windows Terminal tabs — each child property read is a cross-process call, so the probe took ~15 s. It now filters by window class server-side: **~1.3 s**.
2. **`Get-CimInstance Win32_Process` without a server-side filter** transferred ~350 rows; it now filters by process name.
3. **Nothing was cached** — the TUI re-ran the whole probe every 3 s. Now: live probe cached for 8 s (`AIS_LIVE_TTL_MS`; the TUI uses 15 s), and per-file parse results cached by size+mtime (`AIS_SCAN_TTL_MS`, default 24 h).
4. **The TUI waited for the first load before painting** — it now paints immediately and **renders the previous snapshot while refreshing in the background** (see below).

### Stale-while-revalidate

The PowerShell probe measures **1.2-2.3 s** (6-16 s cold) and the session scan 0.3-1.2 s on this machine. Blocking the first frame on either is exactly the "meaningless blank stretch after startup".

Both TUI loads (first frame and the 3-second refresh) therefore pass `staleLive` + `staleSessions`:

- cache is fresh → use it, zero cost
- cache is expired but younger than 10 minutes (`AIS_LIVE_STALE_MS`) → **render it right away**, re-probe/re-scan in the background; the next refresh (≤3 s later) is current
- cache is too old or missing → fetch synchronously

The CLI (`ais list` / `ais doctor`) passes neither flag: it always probes and scans for real.

### Cache tiers and hit rate (measured)

The board refreshes every 3 seconds while the two expensive jobs are the session scan (0.3-2 s) and the PowerShell probe (1.2-2 s). Caching is therefore split by **how fast the data actually changes**:

| Data | Churn | Strategy | Measured |
|---|---|---|---|
| Session list (scan result) | low (only on create/delete/new content) | structural fingerprint (session dir mtimes) + **20 s** ceiling; no rescan when unchanged, rescans run in a **worker thread** | 1 rescan per 20 refreshes |
| Whole board (last session list) | low | persisted cache with a **6-hour** window: opening ais after hours still renders it as the first frame while a rescan runs in the background (replaced within ~3 s) | the first frame is never empty (the old 10-minute window meant it always was) |
| Heartbeats + probe snapshot (running/working/waiting) | high | read fresh every time (~25 ms); the probe keeps its own 15 s snapshot cache | board state never lags |
| Per-session-file parse | active sessions keep growing | cached by size+mtime, **incremental**: only the bytes appended since last read | cold 10-24 s -> **~2 s**, warm 0.2 s |

The earlier implementation cached the whole view under a fixed 5 s TTL: measured **55% hit rate** at a 3 s refresh — a pointless background rescan every 5 s even when nothing changed. Now:

```
views cache hit rate   55% -> 95% (19 of 20 refreshes served from cache)
single load            30-70 ms (cold first frame under 0.3 s)
session scan           cold 1-2 s, warm 0.2 s
```

### Process startup (lazy, per-command loading)

What every `ais` invocation pays before any command runs was cut in a separate pass (measured on this machine):

- **Per-command loading**: `src/cli.ts` no longer statically imports the whole module graph — a command's modules are imported dynamically only once that command is selected. `ais --version` drops from 182-245 ms to **84-95 ms**
- **The TUI path no longer waits for a live probe**: `cli.ts` used to `loadViews` unconditionally before dispatching, which (without `--fast`) meant a real PowerShell probe (0.7-2.6 s, 6-16 s cold). The TUI now loads with its own `staleLive` + `neverBlockLive` flags; process start → first frame is **~0.18 s**
- **Cheap TTL check**: reading the last-successful-update timestamp uses `preflight-ttl.ts`'s `fastSkip` (one state file); within the TTL the rest of the preflight modules are never loaded, and `preflight-run.ts` is imported dynamically only when the TTL has expired
- **Zero-subshell launcher**: `bin/ais` uses only bash builtins (no `$()` or external `dirname`; a fork in Git Bash costs about 20-50 ms), saving another ~50 ms on `ais --version`

### Rescans never block the UI (worker thread)

The session-list rescan runs in its own thread (`src/scan/worker.ts`): the first read of a 206 MB session file took over ten seconds here and a fully cold scan can run for minutes — on the main thread the UI would simply freeze. The main thread now only consumes results.

```
main-thread worst pause   minutes -> 120 ms (measured while a worker was scanning)
first frame               35-128 ms (renders from cache, does not wait for the scan)
very first run (no cache) 43 ms (empty board) -> all 35 sessions appear 8 s later
cache write-back          0.3 s (warm) / 7-10 s (active sessions appending)
```

- One scan at a time; a worker that errors, exits early, or hangs past 10 minutes is dropped (the old cache stays), and the next refresh retries
- The worker flushes its parse results, so the next scan still hits the fingerprint cache (third run: 0.3 s)
- Because blocking is gone, the rescan ceiling dropped from 60 s to **20 s** — a rename only changes file content, never the directory mtime, so rescanning is the only way the board can follow it

Session-name lookup: session files are append-only, so **with a cache only the appended bytes are read** (the normal path, a few ms); without one it walks backwards from the end in chunks, **with no window cap**, until the last `session_info` is found (206 MB scanned in 175 ms here).

> One trap worth recording: an earlier version capped that backward walk at "the last 8 MB" and fell back to the first 256 KB of the file. A name far from the end was missed, the head fallback returned the **first** name, and the visible symptom was **ais showing the old name after a rename**. Windowed lookup was simply wrong; it is uncapped again.

### Heartbeat registry GC

A crashed or killed session does not remove its heartbeat file (a clean exit does), so the registry can accumulate hundreds or thousands of entries in a few weeks — and every read stats+reads all of them. Cleanup rules: broken or unparseable records, a dead pid older than 24h, or anything older than 7 days (regardless of pid — **pid reuse** is real on this machine, so age alone cannot be trusted).

- **Automatic**: the pi / claude heartbeat integrations sweep on session start (`integrations/pi-heartbeat.ts`, `integrations/claude-heartbeat.mjs`)
- **Manual**: `ais gc` (preview) / `ais gc --yes`; `ais doctor` reports "N valid / M files in the directory"
- Measured here: 459 -> 34 files took the registry read from **143 ms to 22 ms**

### PowerShell engine

**PowerShell 7 (pwsh) is now the default when it is installed.** All three scripts (`windows.ps1` / `focus.ps1` / `recycle.ps1`) were verified under pwsh, and the engine is resolved in exactly one place (`src/powershell.ts`).

Measured 2026-11-21 (interleaved samples):

| Engine | `windows.ps1` | bare start (`Write-Output hi`) |
|---|---|---|
| `powershell.exe` (5.1) | 7087 / 12208 ms | 4820 / 10053 / 5218 ms |
| `pwsh` 7 | 1869-6205 ms | 3281 / 548 / 511 ms |

Almost all of it is the fixed cost of antivirus scanning every `powershell.exe` launch. The 2026-11-19 measurement that favoured 5.1 (1431 vs 1254 ms) was taken when a bare 5.1 launch took 1.2 s — with a small fixed cost the comparison is mostly noise. After switching: live probe **18.9 s → 2.0 s**, current-tab probe **6.3-12.7 s → 1.0 s**.

Knobs: `AIS_PWSH=0` forces 5.1 (troubleshooting), `AIS_PWSH=<path>` picks any engine, and a broken pwsh falls back to 5.1 automatically instead of failing every probe.

### Startup self-update progress

Every step prints a start line and a result line (with elapsed time; failures carry the reason), so updates are no longer a silent wait.
**Steps of different tools run in parallel** (two steps of the same tool stay ordered; npm global installs share one group): 4 steps went from 11.7 s serial to ~11 s here, with the pi group as the long pole — the win is bigger when claude / npm are the slow ones:

```
[ais] 执行 4 项更新…
[ais] 更新 pi 本体…
[ais] 更新 pi 本体 完成(3.2s)
[ais] 更新 pi 扩展 失败(4.1s): 需要先 ...
[ais] 启动前自更新: 3/4 步完成,失败: 更新 pi 扩展
```

Cache controls:

```bash
ais list --no-cache        # bypass both caches once
AIS_CACHE=0 ais            # disable caching entirely
AIS_LIVE_TTL_MS=3000       # live probe TTL (0 = always probe)
AIS_UPDATE_PRECHECK=0      # disable the version pre-check (always run every update)
AIS_LIVE_STALE_MS=60000    # how old a cached live snapshot may be for the first TUI frame
AIS_SCAN_TTL_MS=0          # disable the per-file scan cache
rm -rf ~/.ai-session-hub/cache   # clear
```
