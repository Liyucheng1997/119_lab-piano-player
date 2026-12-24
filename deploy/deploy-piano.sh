#!/usr/bin/env bash
# 安装到服务器 /usr/local/bin/deploy-piano;stdin 为打包好的程序(tar.gz)。由 deploy/push.sh 调用。
set -Eeuo pipefail
APP=/opt/apps/piano
PORT=4108
exec 9>/home/ubuntu/.piano-deploy.lock
if ! flock -n 9; then echo 'Another piano deployment is already running' >&2; exit 1; fi

STAGE=$(mktemp -d /home/ubuntu/.piano-stage.XXXXXX)
trap 'rm -rf "$STAGE"' EXIT
tar -xz -C "$STAGE"
[ -f "$STAGE/server.js" ] && [ -f "$STAGE/public/index.html" ] || { echo 'bad bundle' >&2; exit 1; }

install -d -m 700 "$APP" "$APP/data" "$APP/backups"
[ -f "$APP/.env" ] || printf 'HOST=127.0.0.1\nPORT=%s\nPUBLIC_URL=https://piano.liyucheng.me\nDATA_DIR=%s/data\n' "$PORT" "$APP" > "$APP/.env"

# 1. 升级前先备份数据库
if [ -f "$APP/data/piano.db" ]; then (cd "$APP" && DATA_DIR="$APP/data" node --no-warnings server/admin.js backup); fi

# 2. 替换程序文件,保留 data/、backups/、.env;旧程序留一份,起不来就换回去
rm -rf "$APP/.previous"; mkdir "$APP/.previous"
for f in server.js server public package.json .deploy-rev; do
  if [ -e "$APP/$f" ]; then mv "$APP/$f" "$APP/.previous/"; fi
  if [ -e "$STAGE/$f" ]; then cp -a "$STAGE/$f" "$APP/$f"; fi
done

healthy() { for _ in {1..15}; do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/api/health" 2>/dev/null && return 0; sleep 1; done; return 1; }
sudo -n systemctl restart app-piano.service
if healthy; then echo "deployed $(cat "$APP/.deploy-rev" 2>/dev/null || echo '?')"; exit 0; fi

echo 'piano health check failed' >&2
systemctl status app-piano.service --no-pager -l >&2 || true
if [ -e "$APP/.previous/server.js" ]; then
  for f in server.js server public package.json .deploy-rev; do rm -rf "${APP:?}/$f"; [ -e "$APP/.previous/$f" ] && mv "$APP/.previous/$f" "$APP/$f"; done
  sudo -n systemctl restart app-piano.service
  healthy && echo 'rolled back to the previous version' >&2
fi
exit 1
