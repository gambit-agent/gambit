#!/usr/bin/env bash
# compare.sh: this checkout, built as it is released, against Gambit before the upgrade.
# What its features write, against the last published program. Its size, speed and memory, against origin/main built
# on this computer: the Clang of GitHub makes other programs. Free: a scripted model answers. About four minutes: the
# figures need two rounds each to tell a change from noise. Run it when gate.sh is done, with nothing else running.
# Needs Windows with WSL and the kit, which is not in this repository: GAMBIT_KIT, or ~/.cache/gambit-tasks/kit.
. "$(dirname "$0")/lib.sh"
use "$(pin < workspace.blood)"
kit="${GAMBIT_KIT:-$HOME/.cache/gambit-tasks/kit}"
is_windows && [ -f "$kit/accept/all.sh" ] && [ -f "$kit/perf/bench.py" ] || fail "not compared: the kit is not on this computer"
[ -d "$WORK/blood" ] || fail "run prepare.sh first"
out="$WORK/compare"; db="$(native "$WORK/db")"; mkdir -p "$out/old" out

old_version="$(gh release view -R $GAMBIT_REPO --json tagName --jq .tagName)" || fail "could not read Gambit's releases"
(
  cd "$out/old" && curl -fsSL --retry 5 -o SHA256SUMS "https://github.com/$GAMBIT_REPO/releases/download/$old_version/SHA256SUMS" || exit 1
  file=gambit-windows-x64.exe
  grep -E " \*?$file\$" SHA256SUMS > "$file.sum" || exit 1
  sha256sum -c --status "$file.sum" 2> /dev/null && exit 0
  curl -fsSL --retry 5 --retry-all-errors --speed-limit 50000 --speed-time 15 -o "$file" "https://github.com/$GAMBIT_REPO/releases/download/$old_version/$file"
  sha256sum -c --status "$file.sum"
) > "$WORK/logs/compare-old.log" 2>&1 &
old=$!
(
  tune="$(native "$PWD")/out/tune-clang.exe"
  blood --db "$db/tune" build gambit.tune.main --release -o "$tune" &&
    BLOOD_CC="$tune" blood --db "$db/release" build gambit.app.main --release --target windows-x64 -o "$(native "$out")/new.exe"
) > "$WORK/logs/compare-windows.log" 2>&1 &
windows=$!
rm -rf "$out/main"; mkdir "$out/main"; git archive origin/main | tar x -C "$out/main"
tuned() { env -u BLOOD_TOOLCHAIN MSYS_NO_PATHCONV=1 wsl.exe -- bash "$(in_wsl "$kit/perf/tuned.sh")" "$(in_wsl "$1")" "$(in_wsl "$out")/$2"; }
tuned "$PWD" new-linux > "$WORK/logs/compare-linux.log" 2>&1 &
linux=$!
tuned "$out/main" main-linux > "$WORK/logs/compare-main.log" 2>&1 &
main=$!
wait $old || fail "could not download Gambit $old_version"
wait $windows || { tail -20 "$WORK/logs/compare-windows.log"; fail "the release build for Windows failed"; }
wait $linux || { tail -20 "$WORK/logs/compare-linux.log"; fail "the release build for Linux failed"; }
wait $main || { tail -20 "$WORK/logs/compare-main.log"; fail "the build of main failed"; }
echo "== features"
features() { bash "$kit/accept/all.sh" "$(native "$out")/$1" "$out/features-$2" > "$WORK/logs/compare-features-$2.log" 2>&1; }
features old/gambit-windows-x64.exe old &
features new.exe new &
features old/gambit-windows-x64.exe again &
wait
for run in old new again; do
  [ "$(ls "$out/features-$run" | wc -l)" -ge 40 ] || fail "not all features ran: see $WORK/logs/compare-features-$run.log"
done
echo "-- $old_version against itself: what differs by chance"
bash "$kit/accept/cmp.sh" "$out/features-old" "$out/features-again"
echo "-- $old_version against this checkout: read what is not above with diff"
bash "$kit/accept/cmp.sh" "$out/features-old" "$out/features-new"
echo "in $(native "$out")/features-old and features-new"

echo "== size and speed: main, new, new, main. Each against the first round of main"
wsl_run bench.sh "$(in_wsl "$kit/perf")" "$(in_wsl "$out")"
