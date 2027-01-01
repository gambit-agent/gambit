#!/usr/bin/env bash
# linux.sh CHECKOUT VERSION GROUP...: the tests on Linux, on a copy of the checkout. Called by gate.sh in WSL.
# The copy, stores and logs are in ~/.cache/gambit-blood/VERSION of WSL, whose own disk is much faster.
. "$(dirname "$0")/lib.sh"
checkout="$1" version="$2"; shift 2
export base="$HOME/.cache/gambit-blood/$version"
export BLOOD_TOOLCHAIN=local PATH="$HOME/.blood/toolchains/v$version:$PATH"
blood --version | grep -qF "blood $version " || fail "Linux was not tested: Blood $version is not installed in WSL (blood toolchain install $version)"
rm -rf "$base/src"; mkdir -p "$base/src"
cd "$checkout"; tar cf - --exclude=.git --exclude=./out . | tar xf - -C "$base/src"; cd "$base/src"

tests() {
  local i=0 group name list
  for group in "$@"; do
    i=$((i + 1)); [ -n "$group" ] || continue
    list=""; for name in $group; do list="$list gambit.$name"; done
    (blood --db "$base/db-$i" test $list > "$base/test-$i.log" 2>&1; echo $? > "$base/test-$i.exit") &
  done
  wait
}
export -f tests
rm -f "$base"/test-*.exit
if command -v clang > /dev/null; then
  tests "$@"
else
  # No clang installed: one that was only unpacked is shown to Blood at its usual place.
  export K="$HOME/.cache/gambit-perf/clang/usr"
  [ -d "$K" ] || fail "Linux was not tested: install clang in WSL (sudo apt install clang)"
  unshare -rm bash -c '
    set -e; m=$base/mount; mkdir -p $m/old $m/new
    mount --rbind /usr/lib $m/old; mount -t tmpfs t $m/new
    for e in $m/old/*; do case "$e" in */llvm-18) ;; *) ln -s "$e" $m/new/ ;; esac; done
    mkdir $m/new/llvm-18; mount --bind $K/lib/llvm-18 $m/new/llvm-18; mount --rbind $m/new /usr/lib
    export PATH=/usr/lib/llvm-18/bin:$PATH LD_LIBRARY_PATH=/usr/lib/llvm-18/lib:$K/lib/x86_64-linux-gnu
    set +e; tests "$@"' tests "$@"
fi
bad=0; total=""
for file in "$base"/test-*.exit; do
  [ -f "$file" ] || fail "no test ran"
  [ "$(cat "$file")" = 0 ] || { bad=1; grep -v '^ok \|^listed\|unprepared$\|native$\|^query' "${file%.exit}.log" | head -40; }
  total="$total | $(tail -1 "${file%.exit}.log")"
done
echo "${total# | }"
exit $bad
