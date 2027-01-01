# Shared by the scripts here. They run from the root of a Gambit checkout, in Bash (Git Bash on Windows).
# Downloads, stores and logs of one upgrade are in ~/.cache/gambit-blood/<version>, outside the checkout.
set -u
BLOOD_REPO=anomalyco/blood
GAMBIT_REPO=gambit-agent/Gambit
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

fail() { echo "$*" >&2; exit 2; }
is_windows() { case "$(uname -s)" in MINGW*|MSYS*) true ;; *) false ;; esac; }
# A path as programs on Windows read it, and as WSL does.
native() { if is_windows; then cygpath -m "$1"; else echo "$1"; fi; }
in_wsl() { cygpath -u "$1" | sed 's#^/\([a-z]\)/#/mnt/\1/#'; }
# Runs a script of this folder in WSL.
wsl_run() { local script; script="$(in_wsl "$HERE/$1")"; shift; env -u BLOOD_TOOLCHAIN MSYS_NO_PATHCONV=1 wsl.exe -- bash "$script" "$@"; }
pin() { sed -n 's/^ *toolchain: "\([^"]*\)".*/\1/p'; }

# use VERSION: Blood of that version first in PATH, whatever is installed.
use() {
  WORK="$HOME/.cache/gambit-blood/$1"
  export BLOOD_TOOLCHAIN=local PATH="$WORK/blood/bin:$WORK/blood:$PATH"
  # A store belongs to one checkout.
  STORES="$WORK/stores/$(pwd | cksum | cut -d ' ' -f 1)"
  mkdir -p "$WORK/logs" "$STORES"
}

is_version() { [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; }

# The packages with tests, in three groups that take about as long as each other.
groups() {
  G1="tui cli web update usage markdown review"; G2="agent hooks teams prompt config"; G3=""
  local dir name
  for dir in blood/*/; do
    name="$(basename "$dir")"
    case " $G1 $G2 " in *" $name "*) continue ;; esac
    ls "$dir"*_tests.blood > /dev/null 2>&1 && G3="$G3 $name"
  done
}
targets() { local name; for name in $*; do printf 'gambit.%s ' "$name"; done; }
