#!/usr/bin/env bash
# bench.sh KIT OUT: speed and memory of OUT/main-linux and OUT/new-linux. Called by compare.sh in WSL.
set -eu
dir="$HOME/.cache/gambit-blood/bench"; rm -rf "$dir"; mkdir -p "$dir"
cp "$2/main-linux" "$dir/main"; cp "$2/new-linux" "$dir/new"; chmod +x "$dir/main" "$dir/new"
cp "$1/bench.py" "$1/measure.py" "$1/model.py" "$dir/"; cd "$dir"
round() { python3 -B bench.py "$dir/$1" "$2"; }
round main main-1; cp runs/main-1.json base.json
round new new-1; round new new-2; round main main-2
