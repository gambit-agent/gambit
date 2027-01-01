#!/usr/bin/env bash
# rewrite.sh OLD NEW WORK: updates the packages of WORK/before.tar and runs `blood rewrite` on it.
# Leaves WORK/package.lock and WORK/rewrite.patch.
# Only Linux and macOS can do it. Called by prepare.sh.
set -euo pipefail
old="$1" new="$2" work="$3"
blood="$work/blood/blood"
# In WSL that is the one for Windows.
if ! [ -x "$blood" ] || [ -n "${WSL_DISTRO_NAME:-}" ]; then
  installer="$HOME/.blood/bin/blood"
  [ -x "$installer" ] || { echo "Blood is not installed here: see .agents/skills/blood" >&2; exit 1; }
  [ -d "$HOME/.blood/toolchains/v$new" ] || "$installer" toolchain install "$new"
  blood="$HOME/.blood/toolchains/v$new/blood"
fi
export BLOOD_TOOLCHAIN=local
"$blood" --version
dir="$(mktemp -d)"; trap 'rm -rf "$dir"' EXIT
mkdir "$dir/src"; tar xf "$work/before.tar" -C "$dir/src"; cd "$dir/src"
git init -q .; git config user.name x; git config user.email x@x; git config core.autocrlf false
git add -A; git commit -qm before
"$blood" pkg update | tail -2
cp package.lock "$work/package.lock"
git commit -qam lock || true
"$blood" --db "$dir/db" rewrite --to "$new" --from "$old" --apply
# The version is set by prepare.sh.
git diff --binary -- . ':!workspace.blood' ':!package.lock' > "$work/rewrite.patch"
git diff --stat
