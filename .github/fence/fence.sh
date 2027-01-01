#!/usr/bin/env bash
# Runs commands as a user of its own, who has no internet, no sudo, no Docker and no secrets. For Claude in CI,
# which reads what others have written and runs commands.
#
#   fence.sh up             makes the user, gives it the checkout, and starts the proxy. TOKEN is for the proxy
#   fence.sh run COMMAND    runs a command as that user, in the checkout
#   fence.sh down           takes the checkout back
#
# .git and .github stay ours: whoever can write Git's settings, or this file, can run commands as whoever uses them next.
set -euo pipefail
name=fenced port=18877 home=/home/fenced
here="$(cd "$(dirname "$0")" && pwd)"

case "$1" in
  up)
    sudo useradd --create-home --shell /bin/bash "$name"
    # Nothing but this computer, neither for IPv4 nor for IPv6. Names are not looked up either: that could carry text out.
    for tables in iptables ip6tables; do
      sudo "$tables" -I OUTPUT -m owner --uid-owner "$name" -j REJECT
      sudo "$tables" -I OUTPUT -o lo -m owner --uid-owner "$name" -j ACCEPT
    done
    for port_of_names in udp tcp; do
      sudo iptables -I OUTPUT -p "$port_of_names" --dport 53 -m owner --uid-owner "$name" -j REJECT
    done
    # The services of the system that look up names, or do other things, for whoever asks.
    for socket in /run/systemd/resolve/io.systemd.Resolve* /run/dbus/system_bus_socket; do
      [ ! -S "$socket" ] || sudo setfacl -m "u:$name:---" "$socket"
    done
    # Every new folder in /home gets an access list on GitHub's machines, and Blood takes no cache that has one.
    sudo setfacl -R -b -k "$home"
    # What was installed or downloaded before, such as Blood and its packages.
    for folder in .blood .cache .bun .local; do
      [ ! -d "$HOME/$folder" ] || sudo tar -C "$HOME" -cf - "$folder" | sudo -u "$name" tar -C "$home" -xpf -
    done
    sudo mkdir -p /work && sudo chown "$name" /work
    sudo chmod o+x "$HOME" "$(dirname "$GITHUB_WORKSPACE")" "$(dirname "$(dirname "$GITHUB_WORKSPACE")")"
    chmod -R o+rX "$GITHUB_WORKSPACE"
    find "$GITHUB_WORKSPACE" -maxdepth 1 -mindepth 1 ! -name .git ! -name .github -exec sudo chown -R "$name" {} +
    sudo chgrp "$name" "$GITHUB_WORKSPACE"
    sudo chmod g+rwx,+t "$GITHUB_WORKSPACE"
    sudo -u "$name" -H git config --global --add safe.directory '*'
    if sudo -u "$name" -H curl -s --max-time 5 -o /dev/null https://api.github.com; then echo "The fence has a hole." >&2; exit 1; fi
    if sudo -u "$name" -H getent hosts example.com > /dev/null || sudo -u "$name" -H resolvectl query example.com > /dev/null 2>&1; then
      echo "The fence has a hole: names." >&2; exit 1
    fi
    if sudo -u "$name" -H sudo -n true 2> /dev/null; then echo "The fence has a hole: sudo." >&2; exit 1; fi
    TOKEN="$TOKEN" nohup python3 "$here/proxy.py" "$port" > "$RUNNER_TEMP/proxy.log" 2>&1 &
    sleep 1
    ;;
  run)
    shift
    # A clean environment: nothing of the workflow comes along but this.
    exec sudo -u "$name" -H env -i HOME="$home" USER="$name" LANG=C.UTF-8 TERM=dumb CI=true \
      PATH="$home/.blood/bin:$home/.bun/bin:$PATH" \
      ANTHROPIC_BASE_URL="http://127.0.0.1:$port" ANTHROPIC_AUTH_TOKEN=none CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
      bash -c 'cd "$1" && shift && exec "$@"' fence "$GITHUB_WORKSPACE" "$@"
    ;;
  down)
    sudo pkill -KILL -u "$name" || true
    pkill -f "$here/proxy.py" || true
    sudo find "$GITHUB_WORKSPACE" -maxdepth 1 -mindepth 1 ! -name .git ! -name .github -exec chown -R "$(id -u):$(id -g)" {} +
    ;;
  *) echo "up, run or down" >&2; exit 1 ;;
esac
