#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-3000}"

echo "启动成语诗词研习服务器 (端口: ${PORT})..."
node server.js &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

sleep 1
echo "本地访问: http://localhost:${PORT}"

if command -v cloudflared >/dev/null 2>&1; then
  echo "正在开启 Cloudflare 公网 HTTPS 隧道 (HTTP/2 稳定模式)..."
  cloudflared tunnel --protocol http2 --url "http://localhost:${PORT}"
else
  echo "未检测到 cloudflared，仅运行本地/局域网服务。"
  wait $SERVER_PID
fi
