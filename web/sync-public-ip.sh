#!/usr/bin/env bash
# Mantém o LiveKit anunciando o IPv4 público de agora.
#
# O IP deste host é da operadora e muda (ex.: roteador reiniciado). Com o IP
# velho no --node-ip, quem não tem IPv6 entra na sala, não troca mídia nenhuma e
# cai em ~15 s ("could not establish pc connection"); quem tem IPv6 nem percebe.
#
# Roda no cron, uma vez por minuto:
#   * * * * * /bin/bash /srv/myscreen/web/sync-public-ip.sh >> $HOME/myscreen-public-ip.log 2>&1
# Só mostrar o que faria, sem mudar nada:  bash sync-public-ip.sh --check
#
# Trocar o IP recria o container do LiveKit, o que derruba as chamadas: com
# gente em sala, espera ela esvaziar.
set -euo pipefail

DIR="${MYSCREEN_WEB_DIR:-/srv/myscreen/web}"
CONTAINER="${MYSCREEN_LIVEKIT:-myscreen-livekit-1}"
CHECK="${1:-}"
cd "$DIR"

log() { echo "$(date '+%F %T') $*"; }

if [ "$CHECK" != "--check" ]; then
  exec 9>"/tmp/myscreen-public-ip.lock"
  flock -n 9 || exit 0
fi

ask() { curl -4 -fsS -m 8 "$1" 2>/dev/null | tr -d '[:space:]' || true; }
a="$(ask https://api.ipify.org)"
b="$(ask https://checkip.amazonaws.com)"
# Duas fontes iguais, ou nada: uma resposta errada tiraria todo mundo do ar.
if [ -z "$a" ] || [ "$a" != "$b" ] || ! [[ "$a" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  [ "$CHECK" = "--check" ] && log "sem resposta confiável do IP público ('$a' / '$b')"
  exit 0
fi

now="$(docker inspect "$CONTAINER" --format '{{join .Config.Cmd " "}}' | sed -n 's/.*--node-ip[ =]\([0-9.]*\).*/\1/p')"
if [ "$now" = "$a" ]; then
  [ "$CHECK" = "--check" ] && log "ok: o LiveKit já anuncia $a"
  exit 0
fi

# Sem conseguir contar, trata como ocupado.
people="$(curl -fsS -m 5 http://127.0.0.1:9090/metrics | awk '/^livekit_participant_total/ {n+=$2; ok=1} END {print ok ? n : "?"}' || echo '?')"
log "IP público $a, LiveKit anuncia ${now:-nenhum}, pessoas em sala: $people"
[ "$CHECK" = "--check" ] && exit 0
[ "$people" = "0" ] || exit 0

if grep -q '^LIVEKIT_NODE_IP=' .env; then
  sed -i "s/^LIVEKIT_NODE_IP=.*/LIVEKIT_NODE_IP=$a/" .env
else
  printf '\nLIVEKIT_NODE_IP=%s\n' "$a" >> .env
fi
# `-p`: a pasta se chama `web`, e sem isto o compose criaria um segundo LiveKit.
docker compose -p "${MYSCREEN_PROJECT:-myscreen}" -f docker-compose.prod.yml up -d --no-deps livekit
log "LiveKit recriado com $a"
