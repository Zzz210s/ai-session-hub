#!/usr/bin/env bash
#
# install.sh 的 Node 下载/解压步骤(Linux / macOS 共用,由 install.sh source)
# 依赖调用方已设置:NODE_DIR、NODE_OS、step、fail、ok,以及 arch 探测。

install_node() {
  local arch base file
  case "$(uname -m)" in
    x86_64|amd64) arch="x64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) fail "不支持的架构:$(uname -m)"; return 1 ;;
  esac
  command -v curl >/dev/null 2>&1 || { fail "需要 curl 才能下载 Node"; return 1; }
  command -v tar >/dev/null 2>&1 || { fail "需要 tar 才能解压 Node"; return 1; }
  base="https://nodejs.org/dist/latest-v24.x"
  # 用 .tar.gz(不需要 xz,发行版最小安装里常见没有 xz)
  file="$(curl -fsSL "$base/" 2>/dev/null | grep -o "node-v24\.[0-9.]*-$NODE_OS-$arch\.tar\.gz" | head -1)"
  if [ -z "$file" ]; then fail "没能从 nodejs.org 找到 v24 的 $NODE_OS-$arch 包(检查网络)"; return 1; fi
  step "下载 $file -> $NODE_DIR"
  mkdir -p "$NODE_DIR" || { fail "创建 $NODE_DIR 失败"; return 1; }
  if ! curl -fsSL "$base/$file" -o "/tmp/$file"; then fail "下载 $file 失败"; return 1; fi
  if ! tar -xzf "/tmp/$file" -C "$NODE_DIR" --strip-components=1; then fail "解压 $file 失败"; rm -f "/tmp/$file"; return 1; fi
  rm -f "/tmp/$file"
  if [ ! -x "$NODE_DIR/bin/node" ]; then fail "解压后没找到可执行的 $NODE_DIR/bin/node"; return 1; fi
  export PATH="$NODE_DIR/bin:$PATH"
  node_bin="$NODE_DIR/bin/node"
  major="$("$node_bin" -v | sed 's/^v\([0-9]*\).*/\1/')"
  ok "Node 已装到 $NODE_DIR/bin/node($("$node_bin" -v))"
}
