#!/usr/bin/env bash
# ai-session-hub 安装脚本(幂等)
#   1) 建心跳目录 ~/.ai-sessions/live (0700)
#   2) 安装 pi 心跳扩展 -> ~/.pi/agent/extensions/ (覆盖前留备份)
#   3) 可选安装 Claude Code 心跳钩子(--install-claude-hook,合并进 ~/.claude/settings.json)
#   4) 若存在 ~/bin,生成 ais 命令,原子写入 ais.path
#   卸载:
#     bash setup.sh --uninstall-claude-hook   # 仅移除 Claude 心跳钩子
#     bash setup.sh --uninstall               # 移除钩子与安装产物(保留会话数据/心跳目录)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_REAL="$(cd "$REPO_DIR" && pwd -P)"
LIVE_DIR="${AIS_LIVE_DIR:-$HOME/.ai-sessions/live}"
AGENT_DIR="${PI_AGENT_DIR:-$HOME/.pi/agent}"
CLAUDE_SETTINGS="${CLAUDE_SETTINGS:-$HOME/.claude/settings.json}"
HOOK_HELPER="$REPO_DIR/scripts/claude-hook.mjs"

# Git Bash / MSYS 下把 POSIX 路径转成原生路径再交给 node;路径含空格/引号/$ 时
# MSYS 不会自动做参数转换,必须在这里显式处理。
native_path() {
  case "$(uname -s 2>/dev/null || true)" in
    MINGW*|MSYS*|CYGWIN*)
      if command -v cygpath >/dev/null 2>&1; then
        cygpath -m "$1"
        return
      fi
      ;;
  esac
  printf '%s' "$1"
}
NODE_REPO_DIR="$(native_path "$REPO_DIR")"
HOOK_HELPER_NODE="$(native_path "$HOOK_HELPER")"

# POSIX 单引号转义:支持空格、单引号、$、& 等任意路径字符。
shell_quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}
HOOK_CMD="node $(shell_quote "$NODE_REPO_DIR/integrations/claude-heartbeat.mjs")"

MODE="install"
INSTALL_CLAUDE_HOOK=0
for arg in "$@"; do
  case "$arg" in
    --install-claude-hook) INSTALL_CLAUDE_HOOK=1 ;;
    --uninstall-claude-hook) MODE="uninstall-hook" ;;
    --uninstall) MODE="uninstall" ;;
    -h|--help)
      sed -n '2,9p' "$0"
      exit 0
      ;;
    *) printf '[ai-session-hub] 警告: 未知参数 %s\n' "$arg" >&2 ;;
  esac
done

log() { printf '[ai-session-hub] %s\n' "$*"; }
warn() { printf '[ai-session-hub] 警告: %s\n' "$*" >&2; }

remove_claude_hook() {
  if [ ! -f "$CLAUDE_SETTINGS" ]; then
    log "未找到 $CLAUDE_SETTINGS,无需移除 Claude 心跳钩子"
    return 0
  fi
  if [ ! -f "$HOOK_HELPER" ]; then
    warn "缺少 $HOOK_HELPER,跳过 Claude 心跳钩子清理"
    return 1
  fi
  node "$HOOK_HELPER_NODE" uninstall "$(native_path "$CLAUDE_SETTINGS")"
}

install_claude_hook() {
  if [ ! -f "$CLAUDE_SETTINGS" ]; then
    warn "未找到 $CLAUDE_SETTINGS,跳过"
    return 0
  fi
  if [ ! -f "$HOOK_HELPER" ]; then
    warn "缺少 $HOOK_HELPER,跳过 Claude 心跳钩子安装"
    return 1
  fi
  node "$HOOK_HELPER_NODE" install "$(native_path "$CLAUDE_SETTINGS")" "$HOOK_CMD"
}

write_atomic_file() {
  local target="$1" content="$2" dir tmp
  dir="$(dirname "$target")"
  tmp="$(mktemp "$dir/.$(basename "$target").XXXXXX")"
  if printf '%s\n' "$content" > "$tmp"; then
    chmod 600 "$tmp" 2>/dev/null || true
    if mv -f "$tmp" "$target"; then
      return 0
    fi
  fi
  rm -f "$tmp"
  return 1
}

if [ "$MODE" = "uninstall-hook" ]; then
  log "移除 Claude Code 心跳钩子..."
  remove_claude_hook
  log "完成。"
  exit 0
fi

if [ "$MODE" = "uninstall" ]; then
  log "卸载 ai-session-hub 安装产物..."
  remove_claude_hook || warn "Claude 钩子清理失败,请检查 $CLAUDE_SETTINGS"

  EXT_TARGET="$AGENT_DIR/extensions/pi-heartbeat.ts"
  if [ -e "$EXT_TARGET" ]; then
    rm -f "$EXT_TARGET"
    log "已移除 pi 心跳扩展: $EXT_TARGET"
  else
    log "未发现 pi 心跳扩展: $EXT_TARGET"
  fi

  removed_shim=0
  for f in ais ais.cmd ais.ps1 ais.path; do
    if [ -e "$HOME/bin/$f" ] || [ -L "$HOME/bin/$f" ]; then
      rm -f "$HOME/bin/$f"
      removed_shim=1
    fi
  done
  if [ "$removed_shim" = "1" ]; then
    log "已移除 $HOME/bin 下的 ais 启动器与 ais.path"
  else
    log "未发现 $HOME/bin 下的 ais 启动器"
  fi
  log "完成。会话缓存(~/.ai-session-hub)与心跳目录(~/.ai-sessions)已保留,如需清理请手动删除。"
  exit 0
fi

mkdir -p "$LIVE_DIR"
chmod 700 "$LIVE_DIR" 2>/dev/null || warn "无法将 $LIVE_DIR 权限设为 0700"
log "心跳目录就绪: $LIVE_DIR"

# --- 1. pi 心跳扩展 ---
EXT_DIR="$AGENT_DIR/extensions"
EXT_SOURCE="$REPO_DIR/integrations/pi-heartbeat.ts"
EXT_TARGET="$EXT_DIR/pi-heartbeat.ts"
if [ -d "$EXT_DIR" ]; then
  if [ -f "$EXT_TARGET" ] && cmp -s "$EXT_SOURCE" "$EXT_TARGET"; then
    log "pi 心跳扩展已是最新: $EXT_TARGET"
  else
    if [ -f "$EXT_TARGET" ]; then
      cp -f "$EXT_TARGET" "$EXT_TARGET.bak"
      log "已备份旧 pi 心跳扩展 -> $EXT_TARGET.bak"
    fi
    cp -f "$EXT_SOURCE" "$EXT_TARGET"
    log "pi 心跳扩展已安装: $EXT_TARGET(重启 pi 或 /reload 后生效)"
  fi
else
  warn "未找到 $EXT_DIR,跳过 pi 心跳扩展"
fi

# --- 2. Claude Code 心跳钩子 ---
if [ "$INSTALL_CLAUDE_HOOK" = "1" ]; then
  install_claude_hook
else
  log "Claude Code 心跳钩子(可选):bash setup.sh --install-claude-hook"
  log "  将执行的命令: $HOOK_CMD"
fi

# --- 3. ais 命令 ---
if [ -d "$HOME/bin" ]; then
  # 启动器按 [ais.path → ~/ai-session-hub → 自身上级目录] 解析仓库位置。
  cp -f "$REPO_DIR/bin/ais"     "$HOME/bin/ais"
  cp -f "$REPO_DIR/bin/ais.cmd" "$HOME/bin/ais.cmd"
  cp -f "$REPO_DIR/bin/ais.ps1" "$HOME/bin/ais.ps1"   # 带 BOM,cp 逐字节保留
  chmod +x "$HOME/bin/ais"
  write_atomic_file "$HOME/bin/ais.path" "$REPO_REAL"
  log "已安装命令: $HOME/bin/ais(bash)· ais.cmd / ais.ps1(cmd/PowerShell);仓库位置记在 $HOME/bin/ais.path"
else
  log "用法: node $REPO_DIR/src/cli.ts [list|doctor|focus <查询>];TUI 直接运行 ais"
fi

log "完成。先跑 'node $REPO_DIR/src/cli.ts doctor' 看探测结果。"
log "卸载: bash setup.sh --uninstall  (仅移除 Claude 钩子: bash setup.sh --uninstall-claude-hook)"
