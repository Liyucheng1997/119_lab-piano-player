#!/usr/bin/env bash
# 在自己电脑上运行:bash deploy/push.sh —— 先跑测试,再打包发到服务器
set -Eeuo pipefail
cd "$(dirname "$0")/.."
HOST=${1:-liyucheng-server}
node --no-warnings --test > /dev/null || { echo '测试没通过,没有部署' >&2; exit 1; }
echo "$(git rev-parse --short HEAD 2>/dev/null || echo nogit)$(git diff --quiet HEAD 2>/dev/null || echo '+local')-$(date +%Y%m%d%H%M)" > .deploy-rev
trap 'rm -f .deploy-rev' EXIT
tar -czf - .deploy-rev server.js server public package.json | ssh -o BatchMode=yes "$HOST" deploy-piano
