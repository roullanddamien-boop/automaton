#!/usr/bin/env bash
# vm-bootstrap.sh — prépare une VM Ubuntu jetable pour tester le fork automaton.
# Usage   : bash scripts/vm-bootstrap.sh
# Ce script n'installe que Node, pnpm, git ; il clone le fork, construit et lance
# les tests. Il ne lance PAS l'agent, ne crée pas de portefeuille et ne demande
# aucune phrase secrète ni clé. À lancer sur une VM que vous pouvez détruire.
set -euo pipefail

REPO_URL="${AUTOMATON_REPO_URL:-https://github.com/roullanddamien-boop/automaton.git}"
TARGET="${AUTOMATON_TARGET:-$HOME/automaton}"
NODE_MAJOR="${NODE_MAJOR:-22}"
LOG="$HOME/automaton-test.log"

say() { printf '\n== %s\n' "$*"; }

say "1/6 Système"
if [ -r /etc/os-release ]; then . /etc/os-release; echo "  ${PRETTY_NAME:-inconnu}"; fi
echo "  $(nproc 2>/dev/null || echo '?') vCPU, $(awk '/MemTotal/ {printf "%.1f Go", $2/1048576}' /proc/meminfo 2>/dev/null || echo '?') RAM"
if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi

say "2/6 Node.js $NODE_MAJOR et outils de base"
need_apt=""
command -v git >/dev/null 2>&1 || need_apt="$need_apt git"
command -v curl >/dev/null 2>&1 || need_apt="$need_apt curl ca-certificates"
command -v python3 >/dev/null 2>&1 || need_apt="$need_apt python3"
command -v make >/dev/null 2>&1 || need_apt="$need_apt build-essential"
if [ -n "$need_apt" ]; then $SUDO apt-get update -y; $SUDO apt-get install -y $need_apt; fi
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -lt 20 ]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | $SUDO -E bash -
  $SUDO apt-get install -y nodejs
fi
node --version

say "3/6 pnpm 10.28.1 (celui du dépôt)"
$SUDO corepack enable
$SUDO corepack prepare pnpm@10.28.1 --activate
pnpm --version

say "4/6 Récupération du fork"
if [ -d "$TARGET/.git" ]; then git -C "$TARGET" pull --ff-only; else git clone "$REPO_URL" "$TARGET"; fi
cd "$TARGET"
git log -1 --format='  %h %s'

say "5/6 Installation des dépendances"
pnpm install

say "6/6 Contrôle de types, construction et tests (journal : $LOG)"
set +e
( pnpm run typecheck && pnpm run build && pnpm test ) 2>&1 | tee "$LOG"
status=${PIPESTATUS[0]}
set -e
if [ "$status" -eq 0 ]; then
  echo "  OK — tous les contrôles sont passés. Journal : $LOG"
else
  echo "  ÉCHEC (code $status) — le journal $LOG est à transmettre pour analyse."
fi
exit "$status"
