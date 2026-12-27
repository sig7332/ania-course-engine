#!/bin/bash
# What a Vast.ai machine runs to destroy itself (named in self_delete.json by farm/providers/vast.py).
#   bash self_delete_vast.sh check      FARM_WATCHDOG ok when the instance can see itself with its own key
#   bash self_delete_vast.sh delete     destroys this instance
#   bash self_delete_vast.sh stop       last resort: stop the container (it then bills only its disk)
# It uses the instance's own identity, which Vast puts in every container (CONTAINER_ID and CONTAINER_API_KEY, a key issued for
# this one instance). Nothing of the account's is on the machine. The key is only sent in a request header to console.vast.ai and
# is never printed or logged.
env1() { { [ -r "${VAST_ENV_FILE:-/proc/1/environ}" ] && tr '\0' '\n' < "${VAST_ENV_FILE:-/proc/1/environ}"; cat /etc/environment 2>/dev/null; } | sed -n "s/^$1=//p" | tr -d '"' | head -1; }
ID=$(env1 CONTAINER_ID); K=$(env1 CONTAINER_API_KEY)
API=${VAST_API:-https://console.vast.ai/api/v0/instances}
call() { curl -s -o /dev/null -w '%{http_code}' -m 30 -X "$1" -H "Authorization: Bearer $K" -H 'Content-Type: application/json' ${2:+-d "$2"} "$API/$ID/$3"; }
case "${1:-}" in
check)
  if [ -z "$ID" ] || [ -z "$K" ] || ! command -v curl >/dev/null; then echo "FARM_WATCHDOG missing"; exit 0; fi
  code=$(call GET '' '?owner=me')
  if [ "$code" = 200 ]; then echo "FARM_WATCHDOG ok"; else echo "FARM_WATCHDOG missing (own instance answered $code)"; fi ;;
delete) code=$(call DELETE '{}' ''); echo "destroy answered $code"; [ "$code" = 200 ] ;;
stop) rm -rf /farm; kill -TERM 1; sleep 30; kill -KILL 1 ;;
*) exit 1 ;;
esac
