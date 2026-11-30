#!/usr/bin/env bash
# Dedicated disposable host; root-only. No credentials, claims or inference.
# Must run in the broker's private mount namespace; network policy is applied
# in the current network namespace. On failure discard the disposable host.
set -euo pipefail
test "$#" -eq 8 || { echo 'usage: --prepare-dedicated-host APP_UID REPO TOOLS VENV INPUT NODE PYTHON' >&2; exit 2; }
test "$1" = --prepare-dedicated-host
test "$(id -u)" -eq 0
uid="$2"; shift 2
[[ "$uid" =~ ^[1-9][0-9]*$ ]]
getent passwd "$uid" >/dev/null
paths=()
for p in "$@"; do
  [[ "$p" = /* && "$p" != / ]]
  p="$(realpath -e "$p")"
  [[ "$p" != / && "$p" != /usr && "$p" != /etc && "$p" != /var && "$p" != /tmp ]]
  for q in "${paths[@]}"; do [[ "$p" != "$q" && "$p" != "$q/"* && "$q" != "$p/"* ]]; done
  paths+=("$p")
done
repo="${paths[0]}"; node="${paths[4]}"
test -f "$repo/app.js"
test -x "$node"
test "$(readlink /proc/self/ns/mnt)" != "$(readlink /proc/1/ns/mnt)"
for cmd in ip iptables ip6tables mount findmnt sysctl; do command -v "$cmd" >/dev/null; done
for p in "${paths[@]}"; do
  if findmnt -n -M "$p" >/dev/null; then echo "HOST_EXISTING_EXACT_MOUNT: $p" >&2; exit 1; fi
  if findmnt -rn -o TARGET | grep -F "$p/" >/dev/null; then echo "HOST_EXISTING_DESCENDANT_MOUNT: $p" >&2; exit 1; fi
done
for p in "${paths[@]}"; do
  mount --bind "$p" "$p"
  mount -o remount,bind,ro,nosuid,nodev "$p"
done
ip link set lo up
ip addr add 198.18.0.1/32 dev lo
sysctl -qw net.ipv4.ip_unprivileged_port_start=0
iptables -I INPUT 1 ! -i lo -p tcp -m multiport --dports 80,8080,8081,8793 -j REJECT
ip6tables -I INPUT 1 ! -i lo -p tcp -m multiport --dports 80,8080,8081,8793 -j REJECT
iptables -I OUTPUT 1 -m owner --uid-owner "$uid" ! -d 127.0.0.0/8 -j REJECT
ip6tables -I OUTPUT 1 -m owner --uid-owner "$uid" ! -d ::1/128 -j REJECT
iptables -I OUTPUT 1 -m owner --uid-owner "$uid" -p udp -j REJECT
ip6tables -I OUTPUT 1 -m owner --uid-owner "$uid" -p udp -j REJECT
hosts="$(mktemp)"; cat /etc/hosts > "$hosts"
printf '\n127.0.0.1 merlin-provider.internal\n' >> "$hosts"
chmod 644 "$hosts"; mount --bind "$hosts" /etc/hosts
mount -o remount,bind,ro /etc/hosts
# Keep the root-owned source inode until the disposable host/namespace is discarded.
# Bubblewrap must bind /etc/hosts again in the nested worker namespace.
# Unlinking the mounted source breaks that bind on the reference runner.
"$node" "$repo/research/buffalo-lab/c1-parity/commercial-host-mounts.mjs" "${paths[@]}"
printf 'BUFFALO_DEDICATED_HOST_BOUNDARY_PREPARED uid=%s authorization=false\n' "$uid"
