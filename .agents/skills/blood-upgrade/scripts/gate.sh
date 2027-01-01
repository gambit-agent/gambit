#!/usr/bin/env bash
# gate.sh [PACKAGE...]: check, lint, build and all tests, on this system and on Linux in WSL, side by side.
# With packages (`gate.sh web tui`) only their tests. About two minutes. Logs: ~/.cache/gambit-blood/<version>/logs.
# Exit 0 only when everything passed everywhere.
. "$(dirname "$0")/lib.sh"
use "$(pin < workspace.blood)"
[ -x "$WORK/blood/bin/blood" ] || fail "run prepare.sh first"
if [ $# -gt 0 ]; then G1="$*"; G2=""; G3=""; else groups; fi
rm -f "$WORK"/logs/gate-*
db="$(native "$WORK/db")"; out="$(native "$WORK")/gambit$(is_windows && echo .exe)"
# run NAME COMMAND...: with a log of its own, since programs that share one on Windows overwrite each other.
run() { local name="$1" start=$SECONDS; shift; "$@" > "$WORK/logs/gate-$name.log" 2>&1; echo "$? $((SECONDS - start))" > "$WORK/logs/gate-$name.exit"; }

(run check blood --db "$db/main" check; run lint blood --db "$db/main" lint; run build blood --db "$db/main" build gambit.app.main -o "$out") &
i=0
for group in "$G1" "$G2" "$G3"; do
  i=$((i + 1)); [ -n "$group" ] || continue
  run "test-$i" blood --db "$db/test-$i" test $(targets "$group") &
done
if is_windows; then
  run linux wsl_run linux.sh "$(in_wsl "$PWD")" "$(in_wsl "$WORK")" "$(pin < workspace.blood)" "$G1" "$G2" "$G3" &
fi
wait

bad=0
for file in "$WORK"/logs/gate-*.exit; do
  name="$(basename "$file" .exit)"; read -r code took < "$file"
  echo "${name#gate-}: exit $code, ${took}s: $(tail -1 "${file%.exit}.log" | cut -c1-200)"
  if [ "$code" != 0 ]; then
    bad=1
    grep -v '^ok \|^listed\|unprepared$\|native$\|^query' "${file%.exit}.log" | cut -c1-400 | head -40
  fi
done
exit $bad
