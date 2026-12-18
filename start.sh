#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
root=$PWD
host=${HOST:-0.0.0.0}
port=${PORT:-8002}
python=${PYTHON:-python3}
session="inspire-study-$port"
export INSPIRE_STUDY_DATA_DIR="${INSPIRE_STUDY_DATA_DIR:-$root/data}"

case "${1:-}" in
  ''|--foreground) ;;
  *) echo "Usage: ./start.sh [--foreground]" >&2; exit 2 ;;
esac
if [[ ! $port =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  echo "Invalid PORT: $port" >&2; exit 2
fi
background=false
if [[ $# == 0 ]] && command -v tmux >/dev/null; then
  background=true
  if tmux has-session -t "=$session" 2>/dev/null; then
    echo "Session $session already exists. Inspect it with tmux attach -t $session"
    exit 0
  fi
fi
mkdir -p -- "$INSPIRE_STUDY_DATA_DIR"
if [[ ! -x .venv/bin/python ]]; then
  "$python" -c 'import sys; assert sys.version_info >= (3,10), "Python 3.10+ required"'
  "$python" -m venv .venv
fi
if ! cmp -s requirements.txt .venv/installed-requirements.txt || ! .venv/bin/python -c 'import fastapi, uvicorn' 2>/dev/null; then
  .venv/bin/python -m pip install --disable-pip-version-check -r requirements.txt
  cp requirements.txt .venv/installed-requirements.txt
fi
cmd=("$root/.venv/bin/python" -m uvicorn server:app --host "$host" --port "$port")
if ! $background; then
  exec "${cmd[@]}"
fi
log="$INSPIRE_STUDY_DATA_DIR/server-$port.log"
tmux new-session -d -s "$session" -c "$root" -e "INSPIRE_STUDY_DATA_DIR=$INSPIRE_STUDY_DATA_DIR" \
  bash -c 'log=$1; shift; exec "$@" >>"$log" 2>&1' _ "$log" "${cmd[@]}"
check=$host
[[ "$check" != 0.0.0.0 ]] || check=127.0.0.1
for ((i=0; i<60; i++)); do
  sleep 0.25
  tmux has-session -t "=$session" 2>/dev/null || break
  if .venv/bin/python -c 'import http.client,sys
c=http.client.HTTPConnection(sys.argv[1], int(sys.argv[2]), timeout=1)
c.request("GET", "/case-study.html")
sys.exit(c.getresponse().status != 200)' "$check" "$port" 2>/dev/null; then
    echo "Study: http://$check:$port/case-study.html"
    echo "tmux: $session   Log: $log"
    exit 0
  fi
done
echo "Startup could not be verified. Check $log" >&2
tail -n 12 "$log" >&2
exit 1
