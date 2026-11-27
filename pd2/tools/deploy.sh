#!/usr/bin/env bash
# Deploy auf akamaru-server: Quellen spiegeln, Image bauen, Container neu starten,
# nginx neu laden (sonst hält nginx die alte Container-IP), Gesundheitscheck.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=akamaru@192.168.2.190
DIR=/opt/web/apps/potato
ssh "$HOST" "mkdir -p $DIR"
rsync -a --delete --exclude /node_modules --exclude /dev --exclude /tools --exclude '/.env*' ./ "$HOST:$DIR/"
ssh "$HOST" "cd /opt/web && docker compose build potato && docker compose up -d --no-deps potato && sleep 3 && docker exec web-nginx nginx -t && docker exec web-nginx nginx -s reload && docker exec web-nginx curl -s -o /dev/null -w 'vHost: %{http_code}\n' -H 'Host: potato.xn--einhornknig-yfb.de' http://localhost:8080/healthz && docker exec web-potato wget -qO- http://127.0.0.1:3000/healthz && echo && echo FERTIG"
