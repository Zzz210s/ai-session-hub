# ai-session-hub

[English](./README.md) | **简体中文**

主机级 **AI 会话总览与跳转**（仅 TUI）：一个键盘驱动的全屏看板，把本机上 pi / Claude Code / opencode / DeepSeek Harness 的**运行中会话**与**历史会话**汇总起来，分类标注，回车即**聚焦已有终端窗口**，按 `A` 在**当前窗口开新标签**继续该会话（或按 `Ctrl+A` 就地接管），按 `G` 可在 TUI 内**本地归档**（不碰真实文件）。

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

列表里**只保留工具名与会话名**（用 `/name` 命名过的会话名以**亮黄色**突出，已归档的灰显并带 `[归档]`）；目录、年龄、体积、进程号、终端标签、会话文件等全部放在右侧详情面板，长工作目录/会话文件路径会按窗口边缘自动折行并完整显示（不截断）。

## 解决什么问题

同时开多个 AI CLI 时：哪个窗口在跑什么、哪个在等确认、三天前那个会话在哪——只能靠记忆。现有开源工具要么是**自己托管**会话的编排器，要么是别的用途的面板，都假设会话由它们启动。本工具补的是这一层：**发现你自己手动开的会话 + 键盘一览 + 回车跳过去或就地继续**。它只负责发现，从不替你启动会话。

## 能力

| 能力 | 说明 |
|---|---|
| 会话发现 | pi：`~/.pi/agent/sessions/**/*.jsonl` · Claude：`~/.claude/projects/**/*.jsonl` · opencode：`~/.local/share/opencode/opencode.db` · DeepSeek Harness：`~/.dsh/sessions/**` 与 `~/.dsh/storages/session_projcache/sessions` |
| 活性判定 | 心跳注册表（精确）> 终端标签标题匹配（定位标签）> 进程启动时间与会话创建时间接近（兜底） |
| 状态标注 | 解析 pi-tab-status 的标签字形：`*`思考中 / `>`执行工具 / `\|`等待输入 / `?`疑似卡住 / `x`出错 / `.`空闲；需关注的会话标 `!` 并在表头统计数量 |
| 聚焦窗口 | 经 UI Automation 选中对应的 Windows Terminal 标签并把窗口置前（Windows）；Linux 用 `wmctrl`/`xdotool`；macOS 用 `osascript` 或 `open -a` |
| 打开会话 | 默认在**当前窗口开一个新标签**（`wt -w 0`）；`open.mode` 可设 `window`（新窗口，沿用当前 profile 与尺寸位置）或 `attach`（就地接管）；新标签打开后焦点会**切回 ais 这一页** |
| 复制命令 | 一键把恢复命令放进剪贴板（按当前 shell 生成） |
| 实时刷新 | 3 秒轮询，内容变化才重绘（无闪烁） |
| 本地归档 | 按 `G` 在 TUI 内归档/取消归档当前会话，只写 `config.json` 的 `ui.archived` / `ui.unarchived`，**不修改任何真实会话文件**；归档会话在 `3 归档` 筛选里查看 |
| 终端兼容 | 字形与分隔符全部 ASCII；整屏顺序重绘（ConPTY 会重写逐行绝对定位）；末列留白避免折行挂起 |

程序**只提供一个交互式 TUI**（`ais`）：没有图形界面，也没有其他命令行子命令；传参数会被拒绝退出。

## 安装

**一键安装**（下载对应平台的产物，解压后运行安装器）：

| 平台 | 下载 | 安装 |
|---|---|---|
| Windows | `ai-session-hub-<版本>-windows.zip` | 解压后 `powershell -ExecutionPolicy Bypass -File install.ps1` |
| Linux | `ai-session-hub-<版本>-linux.tar.gz` | 解压后 `./install.sh` |
| macOS | `ai-session-hub-<版本>-macos.tar.gz` | 解压后 `./install.sh` |

产物在 [Releases](https://github.com/Zzz210s/ai-session-hub/releases) 页；也可以在仓库里直接跑同一个安装器：

```bash
./install.sh                                  # Linux / macOS：装到 ~/.local/share/ai-session-hub，命令落到 ~/.local/bin/ais
./install.sh --yes --install-node             # 缺 Node 时顺带从 nodejs.org 装官方 Node 24
./install.sh --uninstall                      # 卸载（删程序目录 + 撤 PATH 条目）

powershell -ExecutionPolicy Bypass -File install.ps1            # Windows：装到 %LOCALAPPDATA%\Programs\ai-session-hub
powershell -ExecutionPolicy Bypass -File install.ps1 -Yes -InstallNode
powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
```

安装器只做三件事：检查 Node（≥ 24）、复制程序、把命令目录加入**用户** PATH（不需要管理员）。它**不**拉任何仓库、不跑别人的 `setup.sh`、不动别人的配置；会话缓存（`~/.ai-session-hub`）与心跳注册表（`~/.ai-sessions`）在卸载时保留。

**手动安装**（从仓库直接跑）：

```bash
git clone https://github.com/Zzz210s/ai-session-hub.git ~/ai-session-hub
bash ~/ai-session-hub/setup.sh        # 可选：安装 pi 心跳扩展（提升活性判定精度）+ 生成 ~/bin/ais（含 ais.cmd / ais.ps1）
~/ai-session-hub/bin/ais              # 直接跑也行（仓库自带启动器，相对自身解析路径）
```

`setup.sh` 还支持 `--install-claude-hook`（安装 Claude Code 心跳钩子）、`--uninstall-claude-hook` 与 `--uninstall`（移除启动器与钩子，保留会话数据与心跳目录）。

**零依赖**：核心与 TUI 只用 Node 内建能力（无 npm 依赖，不需要 `npm install`）。要求 **Node ≥ 24**（用到原生 TypeScript 执行与 `node:sqlite`）。

**平台差异**：

| | Windows | Linux | macOS |
|---|---|---|---|
| 实况探测 | PowerShell + UI Automation（进程 + Windows Terminal 标签） | `ps`（进程）+ 心跳注册表 | BSD `ps`（进程）+ 心跳注册表 |
| 聚焦窗口 | UI Automation 选中标签页 | `wmctrl` 或 `xdotool`（装一个即可） | `osascript` / System Events，失败时退回 `open -a` |
| 删除会话 | 系统回收站（资源管理器可还原） | freedesktop 回收站（`~/.local/share/Trash`） | `osascript` 送 Finder 废纸篓（失败退回内部回收目录） |
| 新窗口恢复 | Windows Terminal 新标签 | tmux 新窗口，或 `$TERMINAL` / `x-terminal-emulator` | `osascript` 开 Terminal.app 新窗口，或 tmux 新窗口 |

macOS 说明：窗口聚焦与废纸篓删除需要给终端授予**自动化**权限（System Events 还需**辅助功能**权限）；没有权限时 `ais` 会直接说明，删除回退到 `~/.ai-session-hub/trash/`。终端标签页枚举是 Windows Terminal 专属，macOS 的实况探测只有进程、没有标签页。`install.sh` 在 macOS 上把 PATH 写进 `~/.zshrc`。

## 打开方式与“窗口和本窗口一致”

默认按 `A` 在**当前窗口开一个新标签**，而不是把 CLI 托管在当前终端，也不另开窗口。`open.mode` 设成 `window` 时才会新开窗口，那时窗口参数尽量与本窗口对齐：

| 参数 | 来源 | 备注 |
|---|---|---|
| profile（配色/字体/字号） | 环境变量 `WT_PROFILE_ID` → Windows Terminal `settings.json` 里的名字 | 不在 WT 里跑时用 WT 默认 profile |
| 列数 / 行数 | ConPTY 报给 `CONOUT$` 的窗格大小 | 输出被重定向时 `[Console]::WindowWidth` 是 0，故走 `CONOUT$` |
| 窗口位置 / 最大化 | 沿父进程链找到的 WindowsTerminal 顶层窗口 | 找不到就交给 WT 自己决定 |
| 环境变量 | `wt` 带 commandline 时默认 `--inheritEnvironment` | 终端进程的环境，不是 shell 里临时 export 的 |

配置写在 `~/.ai-session-hub/config.json`（缺失或写坏都退回默认值）：

```json
{
  "open": {
    "mode": "tab",           // tab 当前窗口新标签（默认） | window 新窗口 | attach 就地接管
    "profile": "inherit",    // inherit 跟当前窗口，或写 profile 名
    "geometry": "inherit",   // inherit 复制当前窗口尺寸位置 | none 交给 WT
    "size": null,            // 覆盖项 "120,30"
    "pos": null,             // 覆盖项 "100,80"
    "maximized": null,       // null 跟当前窗口 | true / false 强制
    "keepFocus": true        // 标签模式：开完把焦点切回 ais 这一页
  }
}
```

临时覆盖用环境变量：`AIS_OPEN_MODE`、`AIS_OPEN_PROFILE`、`AIS_OPEN_GEOMETRY`、`AIS_OPEN_SIZE`、`AIS_OPEN_POS`、`AIS_OPEN_MAXIMIZED`。

`mode` 与 WT 自带设置的关系：`wt` 的 `windowingBehavior` 只影响**不带 `-w`** 的调用；这里一律显式传 `-w new` 或 `-w 0`，所以不会被它改掉。`keepFocus` 为 true 时，ais 在 `wt new-tab` 同一调用里追加 `; focus-tab -t <索引>`，把焦点切回看板。

## 按键

`1` `2` `3` 是筛选页签：**运行中 / 全部 / 归档**（归档会话默认隐藏，只在归档页签显示）。

| 键 | 动作 |
|---|---|
| `↑` `↓` / `j` `k` / `ctrl+p` `ctrl+n` | 移动光标（选中行整行反显）；`PageUp`/`PageDown` 翻页，`Home`/`End` 首尾 |
| `Enter` | 智能：运行中→聚焦窗口；历史→提示用 `A` 新标签继续或 `Ctrl+A` 就地接管；搜索态下完成搜索并保留筛选 |
| `A` | 打开该会话：**当前窗口的新标签**（可配置成新窗口/就地接管） |
| `Ctrl+A` | 就地接管终端（attach）：前台运行该会话，退出后回到看板 |
| `F` | 聚焦窗口（UIA 选中标签 + 置前） |
| `C` | 复制恢复命令（按当前 shell 生成） |
| `D` | 删除选中会话（需确认，见下） |
| `G` | 归档 / 取消归档选中会话（仅 TUI 本地，写入 `~/.ai-session-hub/config.json` 的 `ui.archived` / `ui.unarchived`，**不改真实会话文件**） |
| `S` | 切换排序：运行日期 ↔ 字母 ↔ 创建顺序；选择会记住 |
| `R` | 手动刷新 |
| `/` | 搜索（名称/主题/首条用户消息/目录/工具/会话 id，空格分隔多词） |
| `Esc` | 搜索态下：取消搜索并清空搜索词；否则退出 |
| `Backspace` | 搜索态下删字；已经删空时再按一次直接退出搜索 |
| `Q` / `Ctrl+C` | 退出（退出时打印原因，如 `已退出(q)`） |

键位提示里单字母键**一律写成大写**（`A` `C` `D` `F` `J` `K` `Q` `R` `S`），实际按下时大小写都认（开 CapsLock 也能用）；确认键同样接受 `y`/`Y`、`n`/`N`。搜索框内的输入保持原样大小写。

## 没装对应 AI CLI 时

会话数据可能在、可执行文件却不在了（换了机器、在 WSL 里用过 opencode、卸载了某个 CLI）。这时按 `A` **不会**开一个注定失败的标签，而是提示原因。ais 在打开前逐个候选路径核对可执行文件，查找顺序：

1. `AIS_<TOOL>_BIN`（显式覆盖，如 `AIS_OPENCODE_BIN`）
2. 该工具自己的正规位置（如 opencode 官方安装器的 `~/.opencode/bin`、bun、scoop、winget）
3. 包管理器目录**显式列出**（`%APPDATA%\npm`、`%LOCALAPPDATA%\pnpm\bin`）
4. `PATH`

Windows 上同一工具会同时存在 `.exe`、`.cmd`、`ps1` 和一个**无扩展名的 sh 脚本**，所以按 `.exe → .cmd → 裸名` 的顺序取，并且只认**文件**（同名目录不算）。`C 复制命令`照旧可用（提示会注明本机没找到），`Ctrl+A` 就地接管也会先拦一道。

## 排序

按 `S` 在三种排序间循环：

| 排序 | 排法 | 什么时候用 |
|---|---|---|
| **运行日期**（默认） | 运行中优先，其次最近活跃 | “我刚才在忙什么” |
| **字母** | 按会话名：拉丁在前、中文按拼音在后（与资源管理器同一口径），数字按大小排 | 知道名字，想快速定位 |
| **创建顺序** | 按创建时间，**最早开的在前** | “这段时间我按顺序都开了些什么” |

字母序大小写不敏感；同名不同工具时按工具、再按最近活跃，顺序稳定。创建顺序对同一时刻创建的会话退回按名字排。表头**始终**显示当前排序，格式统一为 `排序: 运行日期` / `排序: 字母` / `排序: 创建顺序`，按 `S` 切换后的状态提示复用同一文案；选择写进 `config.json` 的 `ui.sort`。

## 删除会话

选中会话按 `D`，再按 `y` 确认。安全规则：

1. **运行中的会话不能删**——先按 `F` 聚焦窗口并退出该会话
2. **不做硬删除**：文件型会话送入系统回收站（资源管理器/文件管理器可还原）；系统回收站不可用或非文件型会话时，退回内部回收目录 `~/.ai-session-hub/trash/`（并写批次清单 `~/.ai-session-hub/trash-manifests/`）
3. **同时清理残留心跳记录**，避免删掉的会话仍显示为“运行中”

按 `y` 的那一刻那一行**立刻消失**（不等 PowerShell、也不等重扫），删除在后台跑完：成功则从列表与磁盘板面快照里都抹掉并后台刷新；失败则那一行**放回来**并说明原因。重扫不再挡在删除流程里。

**opencode** 会话不走回收站：ais 调用它自己的命令 `opencode session delete <会话id>`（需要 opencode 可执行文件），这是官方删除，**不可还原**。

**DeepSeek Harness** 会话没有会话级跳转入口：按 `Enter`/`A` 会聚焦已运行的桌面窗口，若应用没运行则启动它，并提示在应用的会话列表里按标题选中；删除会把会话目录连同 `session_projcache` 元数据一起移走。

没有命令行删除/还原命令，删除与归档都在 TUI 内完成；内部回收目录的批次清单仅作记录。

## 启动前自更新

`ais` 打开看板**之前**，会先把 AI CLI 及其插件的更新命令跑一遍，再用更新后的环境启动会话——免得会话跑在旧 CLI / 旧插件上。

| 顺序 | 命令 | 失败处理 |
|---|---|---|
| 1 | 更新 pi 本体（按安装方式走 `pnpm`/`npm` 直接装 `@earendil-works/pi-coding-agent@latest`，否则 `pi update`），随后 `pi --version` 校验 | **严格**：失败会出现在摘要里 |
| 2 | `pi update --extensions` | **严格** |
| 3 | `claude update` · `claude plugin update` · `opencode upgrade` · 装了 codex/gemini 时 `npm i -g` 更新 | **尽力而为**：只给装了的排步骤，失败不拦住启动 |

- **两层跳过，才不至于每次启动都等一遍**：
  1. **6 小时 TTL**：上次**全部步骤成功**的时间戳记在 `~/.ai-session-hub/preflight-state.json`；TTL 内整段跳过（打印一行如 `3.2 小时前检查过,跳过`），过期才继续。任何一步失败都不写时间戳，下次启动立刻重试。`AIS_UPDATE_TTL=0` 关闭（每次都查），也接受 `30m` / `2h` / `1d` / 纯毫秒（默认 `6h`）
  2. **版本预检**（TTL 过期后）：并行查一次 registry，把本地版本与上游 `latest` 比一遍（约 2-4 秒），**已是最新的工具直接跳过对应命令**——pi 本体 / pi 扩展 / Claude Code 各自独立判定。`AIS_UPDATE_PRECHECK=0` 关闭。预检**失败即更新**：查不到、超时、解析失败一律按“未知”处理，照旧跑更新命令
  3. **更新后复核，把“报成功但没生效”当失败**：`pi update --extensions` 跑完后会按同一批来源重读每个受管扩展的版本，与已查到的 registry 版本比一遍；仍落后则摘要说明哪个包没升级，并且**不写 TTL**，下次启动立刻重试；连续 3 次仍没生效就认账（写 TTL）并提示用 `AIS_UPDATE_TTL=0` 强制重试
- **预检覆盖 pi 加载扩展的每一个地方**：用户 `settings.json`、受管清单 `<agentDir>/npm/package.json`、工程作用域 `<cwd>/.pi/agent/settings.json`。**只在受管清单里**的扩展会单独提示“pi 不会更新它”，但**不算**作落后——`pi update --extensions` 只遍历 settings 里的 packages
- **独立程序**：只动 CLI 与它们的插件——不 `git pull` 别人的仓库，也不跑别人的 `setup.sh`（由 `test/standalone.test.js` 固化）
- **跳过**：`AIS_NO_UPDATE=1 ais`
- **不阻断**：任何一步失败只写进摘要，会话照常启动
- **Windows 细节**：命令统一经 **Git Bash 绝对路径**执行，`.cmd` 交给 `cmd.exe` 转发
- **退出原因可见**：TUI 退出时打印 `已退出(q)`，区分按键退出与异常退出

## 隐私、路径与清理

- **数据路径**：默认数据根 `~/.ai-session-hub`（配置 `config.json`、预检状态 `preflight-state.json`、`trash/`、`trash-manifests/`、`cache/`），可用 `AIS_HOME` 整体迁移；缓存可用 `AIS_CACHE_DIR` 单独指定；心跳注册表默认 `~/.ai-sessions/live`，可用 `AIS_LIVE_DIR` 指定。
- **权限**：Unix 下 ais 创建/写入的私有目录收紧为 `0700`（数据根、心跳、缓存、回收），敏感文件为 `0600`（配置、预检状态、回收清单）；Windows 权限由系统 ACL 管理。
- **剪贴板**：Windows 长文本优先经 stdin 交给 PowerShell `Set-Clipboard`，正常路径不把完整正文写入临时文件；仅失败回退时写 `0600` 临时文件，并在命令结束/退出时清理。
- **卸载清理**：`install.sh --uninstall` / `install.ps1 -Uninstall` 只删程序目录、命令入口与安装器写入的 PATH 条目（可选 `--uninstall-node` 删除脚本安装的 Node）；`setup.sh --uninstall` 移除心跳集成与启动器。AI 会话原始数据、`~/.ai-session-hub`（配置/缓存/回收）与 `~/.ai-sessions`（心跳）默认保留；如需彻底清理请手动删除这些目录（以及 `~/.claude/settings.json` / `~/.pi/agent/extensions/` 中可能残留的心跳集成）。

## 按工具着色

每个工具用各自的颜色，取色来自该 CLI 自己的调色板：

| 工具 | 取色来源 | 256 色 |
|---|---|---|
| pi | `#8abeb7`（pi 内建主题 accent） | 109 |
| Claude Code | `#d97757`（Anthropic / Claude 橙） | 209 |
| opencode | `#fab283`（opencode TUI 主题 `primary`） | 216 |
| 其他未知工具 | 中性灰 | 250 |

只给**工具名那一列**与详情面板里的工具徽标着色；状态字形仍用它自己的状态色（绿/黄/红/暗），选中行保持整行反显——行内不插 RESET，因此光标高亮不会被打断。被 `/name` 命名过的会话名用**亮黄色**（256 色 11）显示。

```bash
NO_COLOR=1 ais        # 或 AIS_COLOR=0 ais —— 完全关掉着色
```

## Shell 适配（Git Bash / PowerShell）

工具本身是 Node 程序，可在任意终端里跑；唯一需要“执行命令”的地方——**接管终端（attach）**——会用**你本机的 shell** 承载命令：

| 环境 | 选择 | 启动参数 |
|---|---|---|
| shell 探测顺序 | `AIS_SHELL` 指定 > Git Bash > PowerShell 7（`pwsh`） > Windows PowerShell 5.1 > cmd | |
| Git Bash | `bash.exe` | `-lc "<command>; exec bash"`（命令结束后保持可交互） |
| PowerShell | `powershell.exe` / `pwsh.exe` | `-NoLogo -NoProfile -NoExit -Command "<command>"` |
| cmd | `cmd.exe` | `/d /s /c "<command>"` |

恢复命令按实际使用的 shell 生成：`C` 复制命令、`Ctrl+A` 就地接管、`A` 新标签/窗口共用同一份规则。PowerShell 下可执行文件用调用运算符 `&` 调用，Git Bash 下是 `'C:/…/pi' --session '…'`；Windows 上候选可执行文件按 `.exe → .cmd → 裸名` 取。

**在 PowerShell 里使用**：`setup.sh` 会安装三种启动器到 `~/bin`——`ais`（bash）、`ais.cmd`（cmd）、`ais.ps1`（PowerShell）：

```powershell
& $HOME\bin\ais.ps1            # 打开 TUI
```

**聚焦已有窗口的两种情形**：
- **Windows Terminal**（主流）：枚举标签页标题并选中对应标签
- **传统控制台窗口**（conhost / 独立 PowerShell 窗口）：用 `AttachConsole(pid) + GetConsoleWindow()` 定位该会话所在的窗口并置前（自动排除 ConPTY 的 `PseudoConsoleWindow` 占位句柄）

## 本地归档（仅 TUI）

按 `G` 归档或取消归档选中会话。归档只写 `~/.ai-session-hub/config.json` 的 `ui.archived` / `ui.unarchived`——**绝不触碰** CLI 的真实会话文件。归档会话只在筛选 `3 归档` 中显示，并在列表里灰显、带 `[归档]`；在该筛选里再按 `G` 取消归档。

## 架构

```
src/
├── main.ts             入口（仅交互式 TUI；有参数则报错退出）
├── tui.ts              交互循环：按键、3 秒刷新、attach（挂起/恢复终端）
├── tui-view.ts         纯渲染：状态 → 屏幕行（CJK 宽度、视口、配色）
├── tui-layout.ts       主体区：列表行 + 详情
├── tui-screen.ts       屏幕生命周期：备用屏 · 顺序重绘 · 挂起/恢复 · 刷新计时器
├── tui-keys.ts         按键分发 · tui-context.ts 状态→上下文 · keys.ts 原始输入解析
├── tui-archive.ts      TUI 本地归档状态叠加（只改视图，不改真实文件）
├── prefs.ts            ~/.ai-session-hub/config.json 的 ui 段（排序 / 本地归档）
├── model.ts            数据模型
├── fuzzy.ts            模糊匹配与排序（纯）
├── format.ts           列表与状态格式化（纯）
├── text.ts             显示宽度/补齐/截断/ANSI 处理（纯）
├── scan/               会话采集：pi / claude / opencode / dsh / io（头尾读 + 流式标记扫描）
├── live/               活体：windows（进程 + WT 标签，经 PowerShell/UIA）· linux · macos · heartbeat · correlate（纯）
├── tui-attach.ts       整屏接管流程（交出终端 → 前台运行 → 收回）
├── open-window.ts      打开方式：新窗口 / 新标签、profile 与几何继承
├── open-config.ts      ~/.ai-session-hub/config.json 的 open 段 + 环境变量覆盖
├── console-geometry.ts 探测当前控制台的列行/位置/profile
├── resume.ts           恢复命令与 AI CLI 路径解析
├── delete*.ts / trash.ts / recycle*.ts   删除计划与系统回收站/内部回收
├── preflight*.ts      启动前自更新（TTL、版本预检、复核）
└── actions.ts          聚焦 / 复制命令 / 就地接管
integrations/           pi 心跳扩展 · Claude Code 心跳钩子
scripts/                windows.ps1（枚举进程与标签）· focus.ps1（选中标签 + 置前）· recycle.ps1
```

**活性优先级**：心跳（sessionId 精确）→ 标签标题（可定位标签，支持聚焦）→ 启动时间相关性（±90 秒兜底）。

## 验证

| 检查项 | 说明 |
|---|---|
| 会话发现 | 覆盖 pi / Claude / opencode / DeepSeek Harness 四种存储格式 |
| 活性判定 | 运行中的会话匹配终端标签序号与状态字形（Windows Terminal 下实测） |
| 聚焦窗口 | 经 UI Automation 选中标签并置前 |
| TUI 渲染 | 用真实终端模拟器逐尺寸核对，无折行错位 |
| 单测 | `npm test` 全部通过（采集解析 / 合并 / 格式化 / 模糊匹配 / 渲染 / 按键 / 屏幕挂起 / 删除 / 自更新等） |

Windows 本机实测（Node 24）：`npm test` 442 项，430 通过、12 项平台相关跳过。

## 覆盖与边界

- **已覆盖**：pi（名称/主题/状态/精确聚焦/attach）、Claude Code（摘要/话题/attach）、opencode（列表/官方 CLI 删除/attach）、DeepSeek Harness（标题/工作区/置顶归档/应用窗口聚焦与启动/连同元数据删除）
- **不提供**：图形界面、除 TUI 外的命令行子命令、分屏/扩展面板、Zed 会话采集
- **未覆盖**：Gemini/Antigravity、跨机器
- **限制**：无心跳时标签匹配依赖会话名；不用 `psutil.open_files()` 判定归属（Windows 上不可靠）；不读取 Claude 的 `~/.claude/ide/*.lock`（含 authToken）

## 路线图

1. 会话备注/标签；额度面板；hook 驱动的秒级刷新

## 开发

```bash
npm test                             # 单测
```

## 参与贡献

这是一个业余时间维护、边界刻意收窄的单人项目：**只管发现你已经开着的会话（DeepSeek Harness 桌面版没开时会替你启动），不提供额外入口。** 在这条线以内有活儿可干：

| 想做什么 | 从哪儿下手 |
| --- | --- |
| 加一个会话来源 | `src/scan/` 下每个来源一个文件（`pi.ts` / `claude.ts` / `opencode.ts` / `dsh.ts`），照现有的改 |
| 补一个平台 | `src/live/` 下已有 `windows.ts` / `linux.ts` / `macos.ts`；新平台要接到 `platformProbe()`、聚焦、剪贴板、回收站，并配自己的测试 |
| 改进 TUI | 渲染、按键、本地归档与扫描缓存效率的代码在 `src/tui*.ts`、`src/prefs.ts`、`src/scan/cache.ts` |
| 报 bug | 带上你用的平台、终端与 Node 版本，能省一轮来回 |

要动核心的 PR 请先开 Issue。

## License

MIT

## 性能

结果都缓存在 `~/.ai-session-hub/cache/`，按文件指纹失效，因此重复启动 TUI 很便宜：

| 操作 | 冷启动 | 热启动 |
|---|---|---|
| TUI 首帧（进程启动 → 首帧，先用上次快照） | **~0.18 s** | **~0.18 s** |

主要优化：

1. **探测 Windows Terminal 标签时按窗口类做服务端过滤**（`TrueCondition` 全量枚举要 ~15 s → ~1.3 s）。
2. **`Get-CimInstance Win32_Process` 做服务端过滤**（按进程名）。
3. **缓存分层**：活体探测缓存 8 秒（`AIS_LIVE_TTL_MS`，TUI 用 15 秒）；单文件解析按 size+mtime 缓存（`AIS_SCAN_TTL_MS`，默认 24 小时）；会话列表使用结构指纹 + 最长 20 秒，重扫在 **worker 线程**里，不阻塞界面；整体板面落盘缓存窗口 6 小时。
4. **先渲染旧的、后台刷新**：缓存过期但在 10 分钟内（`AIS_LIVE_STALE_MS`）立刻拿旧快照渲染，同时后台重探/重扫；缓存太旧或不存在才同步取。
5. **薄入口与懒加载**：`src/main.ts` 不静态 import 整个模块图，`preflight-*` 与 `tui.ts` 按需动态加载；TTL 内只读状态文件。
6. **启动器零子 shell**：`bin/ais` 用纯 bash 内建，不 fork 外部 `dirname`。
7. **PowerShell 引擎**：有 PowerShell 7（`pwsh`）就默认用它；三份脚本共用一处解析。`AIS_PWSH=0` 强制 5.1，`AIS_PWSH=<路径>` 指定引擎，失败自动回退。
8. **启动前自更新进度**：每一步打印开始与结果（含耗时、失败原因），不同工具步骤并行。

常用开关：

```bash
AIS_CACHE=0 ais            # 完全关闭缓存
AIS_LIVE_TTL_MS=3000       # 活体探测有效期（0 = 每次都探）
AIS_UPDATE_PRECHECK=0      # 关闭版本预检（每次都跑全部更新命令）
AIS_UPDATE_TTL=0           # 关闭 6 小时跳过
AIS_NO_UPDATE=1            # 完全跳过启动前自更新
AIS_LIVE_STALE_MS=60000    # 允许先用多久以内的旧探测快照渲染
AIS_PWSH=0                 # 强制 Windows PowerShell 5.1
AIS_SCAN_TTL_MS=0          # 关闭单文件扫描缓存
rm -rf ~/.ai-session-hub/cache   # 清空
```
