#!/usr/bin/env bash

set -euo pipefail

# Builds Gambit from this checkout and installs it. For released programs, use ./install.

cd "$(dirname "$0")"

if ! command -v blood >/dev/null 2>&1; then
  echo "Error: Blood 0.0.29 is required. Install it from https://github.com/anomalyco/blood, then run setup.sh again." >&2
  exit 1
fi

mkdir -p out
blood build gambit.app.main --release -o out/gambit
./out/gambit install "$@"
