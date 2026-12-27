#!/bin/bash
# What a Runpod machine runs to delete itself (named in self_delete.json by farm/providers/runpod.py).
#   bash self_delete_runpod.sh check     FARM_WATCHDOG ok when the pod has what it needs
#   bash self_delete_runpod.sh delete    removes this pod with the pod's own identity
# The identity is what Runpod puts in the container's environment (RUNPOD_POD_ID and a key valid for this pod only) and the
# runpodctl the Runpod images carry. Nothing of the account's is on the pod. A ssh session does not see the container's
# environment, so it is read from process 1.
env1() { tr '\0' '\n' < /proc/1/environ | sed -n "s/^$1=//p" | head -1; }
ID=$(env1 RUNPOD_POD_ID); K=$(env1 RUNPOD_API_KEY); [ -n "$K" ] && export RUNPOD_API_KEY="$K"
case "${1:-}" in
check)
  # the pod key may only act on this pod: `runpodctl get pod` answers Unauthorized, so only its presence is checked here
  # (that `remove pod` works with it was proved on a real pod on 9 Dec 2026)
  if command -v runpodctl >/dev/null && [ -n "$ID" ] && [ -n "$K" ]; then echo "FARM_WATCHDOG ok"; else echo "FARM_WATCHDOG missing"; fi ;;
delete)
  runpodctl remove pod "$ID" || runpodctl pod delete "$ID" || runpodctl stop pod "$ID" ;;
*) exit 1 ;;
esac
