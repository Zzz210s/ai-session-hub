# ai-session-hub

[English](./README.md) | **简体中文**

主机级 **AI 会话总览与跳转**(TUI):一个键盘驱动的全屏看板,把本机上 pi / Claude Code / opencode 的**运行中会话**与**历史会话**汇总起来,分类标注,回车即**聚焦已有终端窗口**,或**在当前窗口开新标签**继续该会话。还把 **Zed** 与 **DeepSeek Harness** 两个 GUI 应用的会话一并列出(只读元数据;它们没有终端可接管)。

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
 A 新标签继续 | Ctrl+A 就地接管 | F 聚焦窗口 | C 复制 | D 删除 | G 归档 | S 排序 | R 刷新 | 1-5 筛选 | / 搜索 | Q 退出

键位提示里的单字母键**一律大写**(`A` `C` `D` `F` `J` `K` `Q` `R` `S`),按下时大小写都认(开 CapsLock 也行);只有搜索框里的输入保留原样大小写。
```

列表里**只保留工具名与会话名**(用 `/name` 命名过的会话名以**亮黄色**突出);目录、年龄、体积、进程号、终端标签、会话文件等全部放在右侧详情面板。


## 打开方式与"窗口和本窗口一致"

默认按 `A`(或 `ais resume`)在**当前窗口开一个新标签**,而不是把 CLI 托管在当前终端,也不另开窗口。`open.mode` 设成 `window` 时才会新开窗口,那时窗口参数尽量与本窗口对齐:

| 参数 | 来源 | 备注 |
|---|---|---|
| profile(配色/字体/字号) | 环境变量 `WT_PROFILE_ID` → Windows Terminal `settings.json` 里的名字 | 不在 WT 里跑时用 WT 默认 profile |
| 列数 / 行数 | ConPTY 报给 `CONOUT$` 的窗格大小 | 输出被重定向时 `[Console]::WindowWidth` 是 0,故走 `CONOUT$` |
| 窗口位置 / 最大化 | 沿父进程链找到的 WindowsTerminal 顶层窗口 | 找不到就交给 WT 自己决定 |
| 环境变量 | `wt` 带 commandline 时默认 `--inheritEnvironment` | 终端进程的环境,不是 shell 里临时 export 的 |

配置写在 `~/.ai-session-hub/config.json`(缺失或写坏都退回默认值):

```json
{
  "open": {
    "mode": "tab",           // tab 当前窗口新标签(默认) | window 新窗口 | attach 就地接管
    "profile": "inherit",    // inherit 跟当前窗口,或写 profile 名
    "geometry": "inherit",   // inherit 复制当前窗口尺寸位置 | none 交给 WT
    "size": null,            // 覆盖项 "120,30"
    "pos": null,             // 覆盖项 "100,80"
    "maximized": null,       // null 跟当前窗口 | true / false 强制
    "keepFocus": true        // 标签模式:开完把焦点切回 ais 这一页
  }
}
```

临时覆盖用环境变量:`AIS_OPEN_MODE`、`AIS_OPEN_PROFILE`、`AIS_OPEN_GEOMETRY`、`AIS_OPEN_SIZE`、`AIS_OPEN_POS`、`AIS_OPEN_MAXIMIZED`。

`mode` 与 WT 自带设置的关系:`wt` 的 `windowingBehavior` 只影响**不带 `-w`** 的调用;这里一律显式传 `-w new` 或 `-w 0`,所以不会被它改掉。

## 解决什么问题

同时开多个 AI CLI 时:哪个窗口在跑什么、哪个在等确认、三天前那个会话在哪——只能靠记忆。现有开源工具要么是**自己托管**会话的编排器(agent-deck / ccmanager / claude-squad / izll ASMGR),要么是 GUI(SessionHub),都假设会话由它们启动。本工具补的是这一层:**发现你自己手动开的会话 + 键盘一览 + 回车跳过去或就地继续**。

## 能力

| 能力 | 说明 |
|---|---|
| 会话发现 | pi:`~/.pi/agent/sessions/**/*.jsonl` · Claude:`~/.claude/projects/**/*.jsonl` · opencode:`~/.local/share/opencode/opencode.db` · Zed:`%LOCALAPPDATA%\Zed\threads\threads.db`(GUI,只读) · DeepSeek Harness:`$DSH_HOME/storages/session_projcache/sessions/`(GUI,只读) |
| 活性判定 | 心跳注册表(精确)> 终端标签标题匹配(定位标签)> 进程启动时间与会话创建时间接近(兜底) |
| 状态标注 | 解析 pi-tab-status 的标签字形:`◐`思考中 / `▸`执行工具 / `_`等待输入 / `?`疑似卡住 / `×`出错 / `·`空闲;需关注的会话标 `!` 并可用 `2` 单独筛选 |
| 聚焦窗口 | 经 UI Automation 选中对应的 Windows Terminal 标签并把窗口置前(实测可用) |
| 打开会话 | 默认在**当前窗口开一个新标签**(`wt -w 0`):ais 自己就在那个窗口里,按 `a` 时它就是最近使用的窗口,标签会加回同一窗口。想改成独立窗口把 `open.mode` 设成 `window`(会沿用当前 profile 与尺寸位置);想留在本终端用 `Ctrl+A` 就地接管。开新标签后焦点会**切回 ais 这一页**(打开前现探本页标签索引,用旧的缓存索引会切到隔壁标签) |
| 复制命令 | 一键把恢复命令放进剪贴板 |
| 实时刷新 | 3 秒轮询,内容变化才重绘(无闪烁) |
| 拓展 | 核心可被拓展增强(**同页分屏**由拓展 [tui-panes](https://github.com/Zzz210s/tui-panes) 提供);核心不引用任何具体拓展,缺失时功能不受影响 |
| 终端兼容 | 字形与分隔符全部 ASCII(宽度不确定字符会因字体按双宽渲染而错位);整屏顺序重绘(ConPTY 会重写逐行绝对定位);末列留白避免折行挂起 |

## 安装

**一键安装**(下载对应平台的产物,解压后运行安装器):

| 平台 | 下载 | 安装 |
|---|---|---|
| Windows | `ai-session-hub-<版本>-windows.zip` | 解压后 `powershell -ExecutionPolicy Bypass -File install.ps1` |
| Linux | `ai-session-hub-<版本>-linux.tar.gz` | 解压后 `./install.sh` |
| macOS | `ai-session-hub-<版本>-macos.tar.gz` | 解压后 `./install.sh` |

产物在 [Releases](https://github.com/Zzz210s/ai-session-hub/releases) 页;也可以在仓库里直接跑同一个安装器:

```bash
./install.sh                                  # Linux / macOS:装到 ~/.local/share/ai-session-hub,命令落到 ~/.local/bin/ais
./install.sh --yes --install-node             # 缺 Node 时顺带从 nodejs.org 装官方 Node 24
./install.sh --uninstall                      # 卸载(删程序目录 + 撤 PATH 条目)

powershell -ExecutionPolicy Bypass -File install.ps1            # Windows:装到 %LOCALAPPDATA%\Programs\ai-session-hub
powershell -ExecutionPolicy Bypass -File install.ps1 -Yes -InstallNode
powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
```

安装器只做四件事:检查 Node(≥ 24)、复制程序、把命令目录加入**用户** PATH(不需要管理员)、跑一次 `ais doctor` 自检。它**不**拉任何仓库、不跑别人的 `setup.sh`、不动别人的配置;会话缓存(`~/.ai-session-hub`)与心跳注册表(`~/.ai-sessions`)在卸载时保留。

**手动安装**(从仓库直接跑):

```bash
git clone https://github.com/Zzz210s/ai-session-hub.git ~/ai-session-hub
bash ~/ai-session-hub/setup.sh        # 可选:安装 pi 心跳扩展(提升活性判定精度)+ 生成 ~/bin/ais
~/ai-session-hub/bin/ais              # 直接跑也行(仓库自带启动器,相对自身解析路径)
```

**零依赖**:核心与 TUI 只用 Node 内建能力(无 npm 依赖,不需要 `npm install`)。要求 **Node ≥ 24**(用到原生 TypeScript 执行与 `node:sqlite`)。

**平台差异**:

| | Windows | Linux | macOS |
|---|---|---|---|
| 实况探测 | PowerShell + UI Automation(进程 + Windows Terminal 标签) | `ps`(进程)+ 心跳注册表 | BSD `ps`(进程)+ 心跳注册表 |
| 聚焦窗口 | UI Automation 选中标签页 | `wmctrl` 或 `xdotool`(装一个即可) | `osascript` / System Events,失败时退回 `open -a` |
| 删除会话 | 系统回收站(资源管理器可还原) | freedesktop 回收站(`~/.local/share/Trash`) | `osascript` 送 Finder 废纸篓(失败退回内部回收目录) |
| 新窗口恢复 | Windows Terminal 新标签 | tmux 新窗口,或 `$TERMINAL` / `x-terminal-emulator` | `osascript` 开 Terminal.app 新窗口,或 tmux 新窗口 |

macOS 说明:窗口聚焦与废纸篓删除需要给终端授予**自动化**权限(System Events 还需**辅助功能**权限);没有权限时 `ais` 会直接说明,删除回退到 `~/.ai-session-hub/trash/`。终端标签页枚举是 Windows Terminal 专属,macOS 的实况探测只有进程与 GUI 应用、没有标签页。`install.sh` 在 macOS 上把 PATH 写进 `~/.zshrc`。

## 启动前自更新

`ais` 打开看板**之前**,先把所有 AI CLI 及其插件的更新命令跑一遍,再用更新后的环境启动会话 —— 免得会话跑在旧 CLI / 旧插件上。

| 顺序 | 命令 | 失败处理 |
|---|---|---|
| 1 | `pi update` | **严格**:失败会出现在摘要里 |
| 2 | `pi update --extensions` | **严格** |
| 3 | `claude update` · `claude plugin update` · `opencode upgrade` · `npm i -g @openai/codex@latest` · `npm i -g @google/gemini-cli@latest` | **尽力而为**:只给装了的排步骤,失败不拦住启动 |

- **GUI 应用只探测版本(Windows 与 macOS)**:Zed 与 DeepSeek Harness 是自带更新器的桌面应用,ais 只报告它们的版本、不代管升级(Windows 读卸载注册表,macOS 读各 `.app` 的 `Info.plist`,Linux 不报版本);若装了 `@deepseek-ai/dsh` 全局 CLI,才把它作为尽力而为的一步排进更新(摘要里说明跳过还是更新)
- **两层跳过,才不至于每次启动都等一遍**:
  1. **6 小时 TTL**:上次**全部步骤成功**的时间戳记在 `~/.ai-session-hub/preflight-state.json`;TTL 内整段跳过(只打印一行 `3.2 小时前检查过,跳过`),过期才继续往下走。任何一步失败都不写时间戳,下次启动立刻重试。`AIS_UPDATE_TTL=0` 关闭(每次都查),也接受 `30m` / `2h` / `1d` / 纯毫秒(默认 `6h`)
  2. **版本预检**(TTL 过期后):并行查一次 registry,把本地版本与上游 `latest` 比一遍(约 2-4 秒),**已是最新的工具直接跳过对应命令** —— `pi 本体` / `pi 扩展` / `Claude Code` 各自独立判定。实测全绿时整段自更新从 37-180s 降到 **约 5-7s**;`AIS_UPDATE_PRECHECK=0` 关闭。预检**失败即更新**:查不到、超时、解析失败一律按"未知"处理,照旧跑更新命令,所以检测失效最坏只是回到原来的耗时,不会漏更新
  3. **更新后复核,把"报成功但没生效"当失败**:`pi update --extensions` 跑完后,ais 会按同一批来源重读每个受管扩展的版本,与已查到的 registry 版本比一遍。pi 在这里有一条已知的静默路径 —— npm 解析到过期的注册表元数据,装上旧版本**却不报错**,pi 退出码仍是 `0`(本机实测:`npm:pi-subagents is still 0.88.0 (registry reports 0.89.1)`,退出码 `0`)。此时摘要会说明哪个包没升级,并且**不写 TTL**,下次启动立刻重试;连续 3 次仍没生效就认账(写 TTL)并提示用 `AIS_UPDATE_TTL=0` 强制重试,免得一个永远升不上去的包让每次启动都白等十几秒
- **预检覆盖 pi 加载扩展的每一个地方**:用户 `settings.json`、受管清单 `<agentDir>/npm/package.json`(实际装了什么,含 pi 已不再管的残留)以及**工程作用域**的 `<cwd>/.pi/agent/settings.json`。少看一处就会出现"某个包永远落后,而预检一直说已是最新"(现场:`@signalridge/pi-tab-status` 1.2.2 vs 1.3.2,只在受管清单里、不在 settings 里)。**只在受管清单里**的扩展会单独提示"pi 不会更新它",但**不算**作落后 —— `pi update --extensions` 只遍历 settings 里的 packages,算进去会让每次启动都白跑一遍完整更新
- **独立程序**:只动 CLI 与它们的插件 —— 不 `git pull` 别人的仓库,也不跑别人的 `setup.sh`(由 `test/standalone.test.js` 固化)
- **跳过**:`ais --no-update` 或 `AIS_NO_UPDATE=1 ais`
- **不阻断**:任何一步失败只写进摘要,会话照常启动,例如 `[ais] 启动前自更新: 3/4 步完成,失败: 更新 pi 扩展`
- **Windows 细节**:命令统一经 **Git Bash 绝对路径**执行(裸 `bash` 可能落到 WSL),`.cmd` 交给 `cmd.exe` 转发(`execFile` 不认 `.cmd` —— 这正是早前“更新 pi 扩展”一直失败的原因)
- **退出原因可见**:TUI 退出时打印 `已退出(q)`,区分按键退出与异常退出

## 按键

| 键 | 动作 |
|---|---|
| `↑` `↓` / `j` `k` / `ctrl+p` `ctrl+n` | 移动光标(选中行整行反显);`PageUp`/`PageDown` 翻页,`Home`/`End` 首尾 |
| `Enter` | 智能:运行中→聚焦窗口;历史→提示用 `A` 新标签继续或 `Ctrl+A` 就地接管(**不再分屏**) |
| `A` | 打开该会话:**当前窗口的新标签**(可配置成新窗口);GUI 行见「GUI 会话」 |
| `Ctrl+A` | 就地接管终端(attach):前台运行该会话,退出后回到看板(原 `Shift+A`,2026-11-19 改键) |
| `S` | 切换排序:运行日期(运行中优先 + 最近活跃)↔ 字母(按会话名,中文按拼音)↔ 创建顺序(最早开的在前);选择会记住 |
| `F` | 聚焦窗口(UIA 选中标签 + 置前) |
| `C` | 复制恢复命令 |
| `D` | 删除选中会话(需确认,见下) |
| `G` | 归档 / 取消归档选中会话(仅 TUI 本地,写入 `~/.ai-session-hub/config.json` 的 `ui.archived` / `ui.unarchived`,**不改真实会话文件**) |
| `1` `2` `3` `4` `5` | 筛选:运行中 / 需关注 / 全部 / 历史 / 归档(归档会话只在归档筛选中显示) |
| `p` | 由分屏拓展 [tui-panes](https://github.com/Zzz210s/tui-panes) 提供:在**分屏面板**中打开该会话(node-pty + 终端仿真);GUI 行只聚焦窗口并说明不能分屏 |
| `Tab` | 由分屏拓展提供:在列表与各面板之间切换焦点 |
| `x` / `Ctrl+W` | 由分屏拓展提供:关闭面板;`Ctrl+Q` 面板聚焦时回到列表 |
| `/` | 搜索(名称/主题/首条用户消息/目录/工具/会话 id,空格分隔多词) |
| `Esc` | 搜索态下:取消搜索并清空搜索词 |
| `Enter` | 搜索态下:完成搜索(保留筛选结果) |
| `Backspace` | 搜索态下删字;已经删空时再按一次直接退出搜索 |
| `R` | 手动刷新 |
| `Q` / `Esc` / `Ctrl+C` | 退出(退出时打印原因,如 `已退出(q)`) |

键位提示里单字母键**一律写成大写**(`A` `C` `D` `F` `J` `K` `Q` `R` `S`),实际按下时大小写都认(开 CapsLock 也能用);确认键同样接受 `y`/`Y`、`n`/`N`。搜索框内的输入保持原样大小写。

GUI 会话(Zed / DeepSeek Harness)有部分键位不同——见下文「GUI 会话」。

## 没装对应 CLI 时

会话数据可能在、可执行文件却不在了(换了机器、在 WSL 里用过 opencode、卸载了某个 CLI)。这时按 `A` **不会**开一个注定失败的标签:

```
没找到 opencode 可执行文件(会话数据还在 ~/.local/share/opencode):装好 opencode 后可继续;
装在别处可用 AIS_OPENCODE_BIN=<路径> 指过来;要用已有的会话数据也可按 C 复制命令到已装它的环境执行
```

ais 在打开前逐个候选路径核对可执行文件,找不到就只提示、不开窗口。查找顺序:

1. `AIS_<TOOL>_BIN`(显式覆盖,如 `AIS_OPENCODE_BIN`)
2. 该工具自己的正规位置(如 opencode 官方安装器的 `~/.opencode/bin`、bun、scoop、winget)
3. 包管理器目录**显式列出**(`%APPDATA%\npm`、`%LOCALAPPDATA%\pnpm\bin`)—— 不只靠 PATH:从快捷方式拉起的进程可能继承一份安装前的旧 PATH
4. PATH

Windows 上同一工具会同时存在 `.exe`、`.cmd`、`ps1` 和一个**无扩展名的 sh 脚本**,所以按 `.exe → .cmd → 裸名` 的顺序取,并且只认**文件**(同名目录不算)。

`C 复制命令`照旧可用(复制出来的命令贴到装了它的环境里能跑,提示会注明本机没找到),`Ctrl+A` 就地接管也会先拦一道。

## 排序

按 `S` 在三种排序间循环:

| 排序 | 排法 | 什么时候用 |
|---|---|---|
| **运行日期**(默认) | 运行中优先,其次最近活跃 | "我刚才在忙什么" |
| **字母** | 按会话名:拉丁在前、中文按拼音在后(与资源管理器同一口径),数字按大小排(`会话 2` 在 `会话 10` 前) | 知道名字,想快速定位 |
| **创建顺序** | 按创建时间,**最早开的在前** | "这段时间我按顺序都开了些什么" |

- 字母序大小写不敏感;同名不同工具时按工具、再按最近活跃,顺序稳定
- 创建顺序对同一时刻创建的会话(批量导入、同一秒开好几个)退回按名字排,顺序仍确定
- 表头只在非默认排序时写出当前排序(`排序 字母` / `排序 创建顺序`),否则用户不知道为什么顺序变了
- 选择写进 `~/.ai-session-hub/config.json` 的 `ui.sort`,下次启动仍是这个顺序
- 命令行同样可用:`ais list --sort=alpha` / `ais list --sort=created`

## 删除会话

选中会话按 `D`,再按 `y` 确认。三条安全规则:

1. **运行中的会话不能删**——文件正被写入;先按 `F` 聚焦窗口并退出该会话
2. **不做硬删除**:默认先送系统回收站(资源管理器/文件管理器可还原);系统回收站不可用或 DSH 多路径删除时退回内部回收目录 `~/.ai-session-hub/trash/`,并写批次清单 `~/.ai-session-hub/trash-manifests/`,可用 `ais restore` 整批还原
3. **同时清理残留心跳记录**,避免删掉的会话仍显示为"运行中"

按 `y` 的那一刻那一行**立刻消失**(不等 PowerShell、也不等重扫),删除在后台跑完:

- 成功 → 从列表与磁盘板面快照里都抹掉这条,并后台刷新;状态行报 `已删除「x」:N 项已放入系统回收站`
- 失败 → 那一行**放回来**并说明原因(绝不会出现"说删了其实还在")
- 多个路径(DSH 的会话目录 + 元数据)**一次 PowerShell 进程**处理完(原来是逐个起进程,每条多 750ms)
- 重扫不再挡在删除流程里:会话目录 mtime 变了,下一次 3 秒节拍刷新自然会重扫

命令行同样可用:

```bash
ais delete <查询>          # 只预览:打印文件与去向
ais delete <查询> --yes    # 真正删除(文件型会话移入回收目录/系统回收站)
ais restore <查询>         # 整批还原内部回收目录条目(批次 id / 条目名 / 原文件名)
```

内部回收目录与 Zed 备份默认保留 30 天、临时文件 1 天;保留策略可用 `config.json` 的 `retention` 段或 `AIS_RETENTION_*` 环境变量覆盖(`0` 表示永久),`ais gc --yes` 按策略清理。

两种会话不走回收站:

- **opencode** —— ais 调用它自己的命令 `opencode session delete <会话id>`(需要 opencode 可执行文件);这是官方删除,**不可还原**
- **Zed** —— ais 先用 `VACUUM INTO` 把 `threads.db` 做一致性快照备份到 `~/.ai-session-hub/backup/`,再在事务里删掉该线程那一行(它的子线程行一并删);Zed 正在运行时需重启后列表才会刷新,还原 = 把备份拷回去

## CLI(同一套核心)

```bash
ais list --live          # 只看运行中的会话
ais list --json          # 机器可读(含 sessionFile / tab / resumeCommand)
ais doctor               # 探测诊断:各工具会话数、活体进程、终端标签、心跳
ais focus  <查询>        # 聚焦运行中的会话
ais list --fast          # 快速模式:实况允许滞后 ≤60 秒,恒定 ~0.2 秒(严格路径可能等 1-16 秒探测)
ais gc [--yes]           # 清理失效心跳 + 过期回收/备份/临时文件(默认只预览;死进程超 24 小时或超 7 天)
ais restore <查询>       # 还原内部回收条目(批次 id / 条目名 / 原文件名)
ais --no-update          # 跳过启动前自更新(等价 AIS_NO_UPDATE=1)
```

## 隐私、路径与清理

- **数据路径**:默认数据根 `~/.ai-session-hub`(配置 `config.json`、预检状态 `preflight-state.json`、扩展清单 `extensions.json`、`trash/`、`trash-manifests/`、`backup/`、`cache/`),可用 `AIS_HOME` 整体迁移;缓存可用 `AIS_CACHE_DIR` 单独指定;心跳注册表默认 `~/.ai-sessions/live`,可用 `AIS_LIVE_DIR` 指定。
- **权限**:Unix 下 ais 创建/写入的私有目录收紧为 `0700`(数据根、心跳、缓存、回收、备份),敏感文件为 `0600`(配置、预检状态、扩展清单、回收清单、Zed 备份);`ais doctor` 会列出各路径占用并提示权限风险。Windows 权限由系统 ACL 管理。
- **剪贴板**:Windows 长文本优先经 stdin 交给 PowerShell `Set-Clipboard`,正常路径不把完整正文写入临时文件;仅失败回退时写 `0600` 临时文件,并在命令结束/退出时清理。
- **保留策略**:默认内部回收条目与 Zed 备份保留 30 天、残留临时文件 1 天(`0` 表示永久);可在 `config.json` 的 `retention` 段设置 `trashDays` / `backupDays` / `tempDays`,或用 `AIS_RETENTION_TRASH_DAYS` / `AIS_RETENTION_BACKUP_DAYS` / `AIS_RETENTION_TEMP_DAYS` 覆盖。`ais gc` 预览,`ais gc --yes` 清理过期项与失效心跳。
- **卸载清理**:`install.sh --uninstall` / `install.ps1 -Uninstall` 只删程序目录、命令入口与安装器写入的 PATH 条目(可选 `--uninstall-node` 删除脚本安装的 Node);`setup.sh --uninstall` 移除心跳集成与启动器。AI 会话原始数据、`~/.ai-session-hub`(配置/缓存/回收/备份)与 `~/.ai-sessions`(心跳)默认保留,不会自动删除;如需彻底清理请手动删除这些目录(以及 `~/.claude/settings.json` / `~/.pi/agent/extensions/` 中可能残留的心跳集成)。

## 按工具着色

每个工具用各自的颜色,取色来自该 CLI 自己的调色板,列表观感与工具本身一致:

| 工具 | 取色来源 | 256 色 |
|---|---|---|
| pi | `#8abeb7`(pi 内建主题 accent) | 109 |
| Claude Code | `#d97757`(Anthropic / Claude 橙) | 209 |
| opencode | `#fab283`(opencode TUI 主题 `primary`) | 216 |
| codex | `#10a37f`(OpenAI 绿) | 35 |
| zed | `#5f87ff`(Zed 蓝) | 69 |
| dsh | `#4d6bfe`(DeepSeek 蓝) | 63 |
| gemini | `#4285f4`(Google 蓝) | 33 |
| 其他未知工具 | 中性灰 | 250 |

只给**工具名那一列**与详情面板里的工具徽标着色;状态字形仍用它自己的状态色(绿/黄/红/暗),选中行保持整行反显——行内不插 RESET,因此光标高亮不会被打断。

```bash
NO_COLOR=1 ais        # 或 AIS_COLOR=0 ais       —— 完全关掉着色
```

`ais doctor` 会打印当前配色。

被 `/name` 命名过的会话名用**亮黄色**(256 色 11)显示,便于与自动生成标题区分。

## Shell 适配(Git Bash / PowerShell)

工具本身是 Node 程序,可在任意终端里跑;需要"执行命令"的两处——**接管终端(attach)** 与 **分屏面板**——会用**你本机的 shell** 承载命令:

| 环境 | 选择 | 启动参数 |
|---|---|---|
| shell 探测顺序 | `AIS_SHELL` 指定 > Git Bash > PowerShell 7(`pwsh`) > Windows PowerShell 5.1 > cmd | 用 `ais doctor` 可看当前探测结果 |
| Git Bash | `bash.exe` | `-lc "<command>; exec bash"`(命令结束后保持可交互) |
| PowerShell | `powershell.exe` / `pwsh.exe` | `-NoLogo -NoProfile -NoExit -Command "<command>"` |
| cmd | `cmd.exe` | `/d /s /c "<command>"` |

恢复命令按实际使用的 shell 生成:`C` 复制命令、`Ctrl+A` 就地接管、`A` 新标签/窗口与扩展拿到的 `command` 共用同一份规则。PowerShell 下可执行文件用调用运算符 `&` 调用(如 `& 'C:/…/pi.cmd' --session 'C:\…'`),Git Bash 下是 `'C:/…/pi' --session '…'`;Windows 上候选可执行文件按 `.exe → .cmd → 裸名` 取——无扩展名的 sh 脚本 PowerShell 不能直接执行。

覆盖方式(临时或永久):

```bash
export AIS_SHELL="C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
```

**在 PowerShell 里使用**:`setup.sh` 会安装三种启动器到 `~/bin`——`ais`(bash)、`ais.cmd`(cmd)、`ais.ps1`(PowerShell):

```powershell
& $HOME\bin\ais.ps1            # 打开 TUI
& $HOME\bin\ais.ps1 list --live
```

**聚焦已有窗口的两种情形**:
- **Windows Terminal**(主流):枚举标签页标题并选中对应标签(状态字形 + 会话名来自本工具生态)
- **传统控制台窗口**(conhost / 独立 PowerShell 窗口):用 `AttachConsole(pid) + GetConsoleWindow()` 定位该会话所在的窗口并置前(自动排除 ConPTY 的 `PseudoConsoleWindow` 占位句柄)

## 拓展(核心与拓展的边界)

**本仓库是核心**:负责会话发现、活性判定、标注、聚焦/接管/复制命令,以及 TUI 骨架。**同页分屏等能力由拓展提供**——核心不引用任何具体拓展。

内置默认加载 `tui-panes`(装了就用,没装则核心功能完全不受影响)。拓展清单可用环境变量 `AIS_EXTENSIONS=a,b` 或 `~/.ai-session-hub/extensions.json` 覆盖。**只想跑核心(不要分屏)**就把清单显式置空:

```json
{ "extensions": [] }
```

(或 `AIS_EXTENSIONS=none`)。显式的空清单表示"不要任何拓展",不会被当成"用默认清单"。

拓展是一个普通模块(通常是仓库/包),导出 `createHubExtension()`,返回:

| 钩子 | 作用 |
|---|---|
| `name` | 拓展名(必填) |
| `hints?: string[]` | 底部提示里展示自己的键位(如 `P 分屏打开`;旧拓展的 `Enter 分屏…` 提示会显示为 `P 分屏…`) |
| `bodyView?(ctx): string[] \| undefined` | 接管主体区渲染(返回已组合好的行);不接管则显示核心的详情视图 |
| `handleKey?(key, ctx): boolean` | 自己的按键(返回 true 表示已消费) |
| `handleRawInput?(text, ctx): boolean` | 原始输入(面板聚焦时按键直达会话) |
| `onResize?(ctx)` / `dispose?()` | 尺寸变化 / 退出清理 |

`ctx` 提供:`selected(): { id, title, tool, cwd, command, state }`(**含恢复命令**,拓展无需了解核心细节)、`metrics()`(它接管视图时可用尺寸)、`notify/redraw/schedule`。

**Enter 分屏入口已彻底移除**:核心不再调用 `openSelected`,Enter 由核心优先处理、永不下发给拓展的 `handleKey`。分屏仍由 `p` 键触发。

现有拓展:[tui-panes](https://github.com/Zzz210s/tui-panes)(同页分屏)。

**没装拓展就完全不出现拓展相关字样**:未加载任何拓展时,界面里不会出现"拓展/分屏/面板"等字样,底部只列核心键位;此时对历史会话按 Enter 只会提示"该会话未运行:按 A 在新标签继续(Ctrl+A 就地接管)"。拓展自己的键位提示(如 `P 分屏打开`)只在真正加载了拓展后才显示。

## 架构

```
src/
├── cli.ts              命令入口(TUI / list / doctor / focus)
├── tui.ts              交互循环:按键、3 秒刷新、拓展加载、attach(挂起/恢复终端)
├── tui-view.ts         纯渲染:状态 → 屏幕行(CJK 宽度、视口、配色)
├── tui-layout.ts       主体区:列表行 + 详情或(拓展接管的)自定义内容
├── tui-screen.ts       屏幕生命周期:备用屏 · 顺序重绘 · 挂起/恢复 · 刷新计时器
├── tui-keys.ts         按键分发 · tui-context.ts 状态→上下文 · keys.ts 原始输入解析
├── tui-archive.ts      TUI 本地归档状态叠加(只改视图,不改真实文件)
├── prefs.ts            ~/.ai-session-hub/config.json 的 ui 段(排序 / 本地归档)
├── extensions.ts       拓展接口与加载器(默认加载 tui-panes)
├── tui-extension-ctx.ts 传给拓展的上下文(会话信息含恢复命令 + 尺寸 + 提示)
├── model.ts            数据模型
├── fuzzy.ts            模糊匹配与排序(纯)
├── format.ts           列表与状态格式化(纯)
├── text.ts             显示宽度/补齐/截断/ANSI 处理(纯)
├── scan/               会话采集:pi / claude / opencode / zed / dsh / io(头尾读 + 流式标记扫描)
├── live/               活体:windows(进程 + WT 标签,经 PowerShell/UIA)· heartbeat · correlate(纯)
├── tui-attach.ts       整屏接管流程(交出终端 → 前台运行 → 收回)
├── open-window.ts      打开方式:新窗口 / 新标签、profile 与几何继承
├── open-config.ts      ~/.ai-session-hub/config.json 的 open 段 + 环境变量覆盖
├── console-geometry.ts 探测当前控制台的列行/位置/profile
├── resume.ts           恢复命令与 CLI 路径解析
└── actions.ts          聚焦 / 复制命令 / 就地接管
integrations/           pi 心跳扩展 · Claude Code 心跳钩子
scripts/                windows.ps1(枚举进程与标签)· focus.ps1(选中标签 + 置前)
```

**活性优先级**:心跳(sessionId 精确)→ 标签标题(可定位标签,支持聚焦)→ 启动时间相关性(±90 秒兜底)。

## 验证(开发机实测)

| 检查项 | 结果 |
|---|---|
| 会话发现 | 数十个会话,覆盖 pi / Claude / opencode / Zed / DeepSeek Harness 五种存储格式 |
| 活性判定 | 运行中的会话全部匹配到终端标签序号与状态字形 |
| 聚焦窗口 | 经 UI Automation 选中标签并置前,多次实测成功 |
| 分屏面板(**由拓展提供**) | 同页并排运行多个会话,每格是真实 PTY,输出经终端仿真渲染;见拓展 [tui-panes](https://github.com/Zzz210s/tui-panes) |
| TUI 渲染 | 用真实终端模拟器逐尺寸核对(80/100/120/226 列),无折行错位 |
| 单测 | `node --test test/*.test.js` 全部通过(采集解析 / 合并 / 格式化 / 模糊匹配 / 渲染 / 按键 / 屏幕挂起) |
| 启动耗时 | 全量扫描约 1 秒 |

## GUI 会话(Zed / DeepSeek Harness)

Zed 与 DeepSeek Harness 是桌面应用,会话不在终端里,但它们的元数据能被发现并和 CLI 会话一起列出:

| 应用 | 会话存储 | ais 读到什么 |
|---|---|---|
| Zed | `%LOCALAPPDATA%\Zed\threads\threads.db`(Linux:`~/.local/share/zed/threads/threads.db`) | SQLite 里的线程元数据:标题、创建/更新时间、所属项目(`folder_paths`)+ 正文 zstd BLOB 解出的**首条用户消息**与**消息条数**(解不开就退回标题)。只列**顶层线程** —— agent 派生的子线程(`parent_id` 非空)在 Zed 自己的面板里是嵌套在父线程内部的,不单独列出 |
| DeepSeek Harness | `$DSH_HOME`(默认 `~/.dsh`)下 `storages/session_projcache/sessions/` 的元数据 + `sessions/<项目slug>/<id>/session.v4.jsonl.zstd` 的正文 | 元数据:标题、时间、项目、体积;正文逐帧 zstd 解出**首条用户消息**与**消息条数**(只读前 8MB;`runtime-context`/`skill-catalog` 等注入跳过,只认 `source.kind=user`) |

**按键**(GUI 会话没有终端,与 CLI 会话不同):

| 键 | 动作 |
|---|---|
| `Enter` / `A` | 打开会话:Zed 行用 `zed <工作区目录>` 打开其工作区(在 Zed 的 Agent 面板里选这条线程);DeepSeek Harness 行聚焦窗口 |
| `F` | 聚焦应用窗口(没有终端可接管) |
| `C` | 复制会话信息(在应用里的查找线索,**不是**恢复命令) |
| `D` | 删除 —— Zed 与 DeepSeek Harness 都可用:Zed 先备份 `threads.db` 再删该线程行(含子线程,可还原);DeepSeek Harness 把会话目录与元数据条目一并移入回收站 |
| `G` | 归档 / 取消归档当前会话(仅 TUI 本地状态,不碰真实文件);`5` 筛选可查看归档会话 |
| `p` | 由分屏拓展提供:等价 `F`(聚焦窗口并说明 GUI 会话不能分屏) |

**限制**:

- ais **能**把应用窗口切到前台(聚焦),Zed 还能用 `zed <cwd>` 打开线程所属工作区 —— 但**不能**在应用内定位到那一条线程(没有 deep link / 命令行参数,要在 Zed 的 Agent 面板里按标题找);DeepSeek Harness 只能聚焦。桌面应用也没有「接管终端」
- **Zed 的线程可删**:ais 先把 `threads.db` 备份到 `~/.ai-session-hub/backup/`,再在事务里删掉该线程那一行(其子线程行一并删);Zed 运行中需重启后列表才刷新
- **DeepSeek Harness 的会话可由 ais 删除**(仅 ais 侧机制):ais 把会话目录与 `session_projcache` 里的元数据条目一并移入回收站 —— 移的是两个路径,不是数据库行 —— 可移回原处还原
- **原生归档/置顶标记**:DeepSeek Harness 的归档会话默认按归档隐藏(按 `5 归档` 查看),置顶显示 `[置顶]`;`ais list` 不读这两个字段(不带标记)。任何工具的会话都可以按 `G` 做 TUI 本地归档/取消归档 —— 只写 `config.json` 的 `ui.archived` / `ui.unarchived`,不修改桌面应用或 CLI 的真实会话文件

## 覆盖与边界

- **已覆盖**:pi(名称/主题/状态/精确聚焦/attach/分屏)、Claude Code(摘要/话题/attach/分屏)、opencode(列表/官方 CLI 删除/attach/分屏)、Zed(标题/首条消息/消息数/打开工作区/备份后删线程)、DeepSeek Harness(标题/首条消息/消息数/聚焦/删除)
- **未覆盖**:Gemini/Antigravity、跨机器
- **限制**:两个 GUI 应用都无法在应用内定位到指定会话(见上节);无心跳时标签匹配依赖会话名;不用 `psutil.open_files()` 判定归属(Windows 上不可靠);不读取 Claude 的 `~/.claude/ide/*.lock`(含 authToken)

## 路线图

1. Gemini/Antigravity(`brain/<id>/`)采集
2. 会话备注/标签;额度面板;hook 驱动的秒级刷新
3. 分屏:可拖拽调整面板比例、面板内滚动回看(引擎见 [tui-panes](https://github.com/Zzz210s/tui-panes))

## 开发

同时改本仓库与 [tui-panes](https://github.com/Zzz210s/tui-panes) 时,把本地检出的拓展链进来,改完立刻生效(不写 `package.json` 与 lock 文件):

```bash
npm run dev:link -- ../tui-panes     # 指向你本地的 tui-panes 目录(改它的源码后需先 npm run build)
npm test                             # 核心逻辑单测
```

## 参与贡献

这是一个业余时间维护、边界刻意收窄的单人项目:**只管发现你已经开着的会话,从不替你启动它们。** 在这条线以内有活儿可干,入口都不大:

| 想做什么 | 从哪儿下手 |
| --- | --- |
| 加一个会话来源 | `src/scan/` 下每个来源一个文件(`pi.ts` / `claude.ts` / `opencode.ts` / `dsh.ts`),照现有的改;真正花时间的是搞清你的 CLI 把会话写在哪、字段是什么意思 |
| 补一个平台 | `src/live/` 下已有 `windows.ts` / `linux.ts` / `linux-focus.ts` / `macos.ts` / `macos-focus.ts`;新平台要接到 `platformProbe()`、聚焦/新窗口分发、剪贴板、回收站,并配自己的测试 |
| 加一个拓展 | 核心不引用任何具体拓展(见 `src/extensions.ts`),分屏就是这么来的;可以在不动核心的前提下加功能 |
| 报 bug | 带上 `ais doctor` 的输出和你用的平台,能省一轮来回 |
| 提个想法 | 只要不越过"不做启动器"这条线,什么都可以聊 |

要动核心的 PR 请先开 Issue。不是拦人 —— 与其你做完再被拒,不如先把边界聊清楚。维护者只有我一个人,回复可能慢,但每条都会看。

## License

MIT

## 性能

结果都缓存在 `~/.ai-session-hub/cache/`,按文件指纹失效,因此重复运行很便宜:

| 操作 | 冷启动 | 热启动 |
|---|---|---|
| `ais list`(71 个会话 + 活体探测) | ~4.6 s | **~0.25 s** |
| TUI 首帧(进程启动 → 首帧,先用上次快照) | **~0.18 s** | **~0.18 s** |
| `ais list` 严格路径(等真探测) | 1.2-16 s | 同左(波动来自 PowerShell) |
| `ais list --fast`(实况 ≤60 秒旧) | ~0.2 s | ~0.2 s |

慢在哪、改了什么:

1. **探测 Windows Terminal 标签时用 `TrueCondition` 枚举了所有顶层窗口** —— 每个子元素的属性读取都是跨进程调用,探测因此要 ~15 s。改为按窗口类做服务端过滤:**~1.3 s**。
2. **`Get-CimInstance Win32_Process` 没做服务端过滤**,一次传 ~350 行;改为按进程名过滤。
3. **完全没有缓存** —— TUI 每 3 秒重跑一次完整探测。现在:活体探测缓存 8 秒(`AIS_LIVE_TTL_MS`,TUI 用 15 秒),单文件解析结果按 size+mtime 缓存(`AIS_SCAN_TTL_MS`,默认 24 小时)。
4. **TUI 要先加载完才画第一帧** —— 现在立即出界面,并且**先用上次快照渲染、后台刷新**(见下)。

### 先渲染旧的、后台刷新(stale-while-revalidate)

PowerShell 探测在本机实测 **1.2-2.3 秒**、冷启动 6-16 秒;会话扫描 0.3-1.2 秒。界面为它们空等,就是"启动之后一段没意义的空白"。

TUI 的加载(首帧与每 3 秒的刷新)因此都带 `staleLive` + `staleSessions`:

- 缓存新鲜 → 直接用,零成本
- 缓存过期但在 10 分钟内(`AIS_LIVE_STALE_MS`) → **立刻拿它渲染**,同时在后台重新探测/扫描;下一次刷新(≤3 秒后)就是新的
- 缓存太旧或不存在 → 才同步取

CLI(`ais list` / `ais doctor`)不带这两个开关:**每次都真探真扫**,不会拿旧数据糊弄你。

### 缓存分层与命中率(实测)

板面每 3 秒刷一次,而"重活"有两件:会话扫描(0.3-2 秒)与 PowerShell 探测(1.2-2 秒)。缓存按**数据变化的快慢**分两层:

| 数据 | 变化频率 | 策略 | 实测 |
|---|---|---|---|
| 会话列表(扫描结果) | 低(只有出现/消失/新增内容时才变) | 结构指纹(会话目录 mtime)+ 最长 **20 秒**;不变就不重扫,重扫跑在 **worker 线程** | 每 20 次刷新仅 1 次重扫 |
| 板面整体(上次会话列表) | 低 | 落盘缓存,窗口 **6 小时**:隔几小时再开也拿它做首帧,同时后台重扫(≤3 秒后被新数据替换) | 首帧不再空白(改前窗口 10 分钟,等于首帧永远空着等扫描) |
| 心跳 + 探测快照(运行中/工作/等待) | 高 | 每次现读(~25ms),探测另有 15 秒快照缓存 | 板面状态不滞后 |
| 单个会话文件的解析 | 活跃会话在增长 | 按 size+mtime 缓存;**增量**:只看上次之后新增的字节 | 冷 10-24 秒 → **~2 秒**,热 0.2 秒 |

早先的实现把整份视图按固定 TTL(5 秒)缓存,实测每 3 秒刷一次时**命中率只有 55%** —— 面板没变也每 5 秒空扫一次。现在:

```
视图缓存命中率   55% → 95%(20 次刷新里 19 次纯命中)
单次加载         30-70ms(首帧冷启动 0.3 秒内)
会话扫描         冷(缓存过期/首次)1-2 秒,热 0.2 秒
```

### 进程启动(按命令懒加载)

每次敲 `ais` 都要付的进程启动成本也单独砍了一轮(本机实测):

- **按命令加载**:`src/cli.ts` 不再静态 import 整个模块图,分发到哪个命令才动态加载它需要的模块。`ais --version` 从 182-245 ms 降到 **84-95 ms**
- **TUI 路径不再等一次真探测**:此前 `cli.ts` 在分发前无条件 `loadViews`,不带 `--fast` 就等于真起 PowerShell 探测(0.7-2.6 秒、冷 6-16 秒);现在 TUI 直接用自带的 `staleLive` + `neverBlockLive` 加载,进程启动到首帧 **~0.18 秒**
- **TTL 判定轻量化**:读「上次自更新成功时间戳」改用 `preflight-ttl.ts` 的 `fastSkip`(只读一个状态文件);TTL 内不加载 preflight 其余模块,过期才动态 import `preflight-run.ts`
- **启动器零子 shell**:`bin/ais` 改用纯 bash 内建(去掉 `$()` 与外部 `dirname`;Git Bash 每次 fork 约 20-50 ms,`ais --version` 因此再省 ~50 ms)

### 重扫不阻塞界面(worker 线程)

会话列表的重扫跑在**独立线程**里(`src/scan/worker.ts`):本机实测冷读一个 206MB 会话文件的首次读要十几秒,整次冷扫描可达数分钟 —— 跑在主线程里界面会直接僵住。现在主线程只拿结果、不干重活。

```
主线程最大停顿   分钟级 → 120ms(实测,期间 worker 正在扫)
首帧加载         35-128ms(用缓存渲染,不等扫描)
首次运行(无缓存) 43ms(先给空板)→ 8 秒后板面自动补齐 35 个会话
后台写回缓存     0.3s(热)/ 7-10s(有活跃会话在写)
```

- 同一时刻只跑一个扫描;worker 报错/提前退出/卡死超过 10 分钟 → 丢弃这次(保留旧缓存),下次刷新再试
- worker 里扫完会把解析结果落盘,所以下次扫描仍能命中指纹缓存(实测第三次 0.3 秒)
- 因为不再阻塞,重扫间隔从 60 秒压到 **20 秒** —— 改名只改文件内容、不改目录 mtime,重扫是板面跟上改名的唯一机制

会话名的查找:会话文件是追加写的,所以**有缓存时只看新增字节**(常态,几毫秒);没有缓存时才从文件尾往前块读,**不设窗口上限**直到找到最后一条 `session_info`(实测 206MB 全扫 175ms)。

> 这里踩过一次坑:早先为了快,把逆向查找限制在"尾部 8MB",再退回文件头 256KB —— 于是"离末尾很远"的名字会被漏掉,退回头部只能拿到**第一条**,表现就是**会话改名后 ais 一直显示旧名字**。窗口化查找是错的,已改回不设上限。

### 心跳注册表 GC

崩溃/被杀的会话不会自己删心跳文件(正常退出会删),几周就能积到几百上千个,而每次读注册表都要 stat+read 全部文件。清理规则:记录损坏或时间戳不可解析、进程已死且超 24 小时、超 7 天(不论 pid —— 本机实测存在 **pid 复用**,不能只看 pid)。

- **自动**:pi / claude 的心跳集成在会话启动时各扫一遍(`integrations/pi-heartbeat.ts`、`integrations/claude-heartbeat.mjs`)
- **手动**:`ais gc`(预览) / `ais gc --yes`(清理);`ais doctor` 会显示"N 条有效 / 目录共 M 个文件"
- 本机实测:459 → 34 个文件后,读注册表 **143 ms → 22 ms**

### PowerShell 引擎

**有 PowerShell 7(pwsh)就默认用它**。三份脚本(`windows.ps1` / `focus.ps1` / `recycle.ps1`)都在 pwsh 下验证过,一处解析、三处共用(`src/powershell.ts`)。

2026-11-21 实测(交替采样):

| 引擎 | `windows.ps1` | 裸启动(`Write-Output hi`) |
|---|---|---|
| `powershell.exe`(5.1) | 7087 / 12208 ms | 4820 / 10053 / 5218 ms |
| `pwsh` 7 | 1869-6205 ms | 3281 / 548 / 511 ms |

差别几乎全在"每起一次 `powershell.exe` 被杀软扫一遍"这个固定开销上。2026-11-19 那次测得"pwsh 更慢"(1431 vs 1254ms),那是 5.1 启动只要 1.2 秒的时期 —— 固定开销小的时候比出来的是噪音。engines 切换后夜里实测:活体探测 **18.9 秒 → 2.0 秒**,本页标签探测 **6.3-12.7 秒 → 1.0 秒**。

开关:`AIS_PWSH=0` 强制用 5.1(排障);`AIS_PWSH=<路径>` 指定任意引擎;pwsh 坏掉自动回退 5.1,不会让探测一直失败。

### 启动前自更新的进度

每一步都打印开始与结果(含耗时,失败带原因),更新期间不再是无输出的干等。
**不同工具的步骤并行跑**(同一个工具的两步仍保持先后顺序,npm 全局安装也都归一组),实测 4 步从串行 11.7 秒降到 ~11 秒(pi 组仍是长边);
当慢的是 claude / npm 那几组时收益更大:

```
[ais] 执行 4 项更新…
[ais] 更新 pi 本体…
[ais] 更新 pi 本体 完成(3.2s)
[ais] 更新 pi 扩展 失败(4.1s): 需要先 ...
[ais] 启动前自更新: 3/4 步完成,失败: 更新 pi 扩展
```

缓存开关:

```bash
ais list --no-cache        # 本次绕过缓存
AIS_CACHE=0 ais            # 完全关闭缓存
AIS_LIVE_TTL_MS=3000       # 活体探测有效期(0 = 每次都探)
AIS_UPDATE_PRECHECK=0      # 关闭版本预检(每次都跑全部更新命令)
AIS_LIVE_STALE_MS=60000    # 允许先用多久以内的旧探测快照渲染(仅 TUI)
AIS_PWSH=C:/path/pwsh.exe  # 换 PowerShell 引擎(默认 powershell.exe;0=强制自带)
AIS_SCAN_TTL_MS=0          # 关闭单文件扫描缓存
rm -rf ~/.ai-session-hub/cache   # 清空
```
