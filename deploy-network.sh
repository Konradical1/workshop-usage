#!/bin/sh
set -eu
cd "$(dirname "$0")"
dir="$HOME/Library/Application Support/Workshop"
plist="$HOME/Library/LaunchAgents/com.workshop.receiver.plist"
domain="gui/$(id -u)"
if [ ! -f "$dir/workshop.cjs" ]; then echo "Run deploy-mac.sh first."; exit 1; fi
host=$(tailscale status --json | python3 -c 'import json,sys; t=json.load(sys.stdin); assert t["BackendState"]=="Running"; print(t["Self"]["DNSName"].rstrip("."))')
tailscale serve status --json | python3 -c '
import json,sys
c=json.load(sys.stdin)
host=sys.argv[1]+":10000"
if any("10000" in f.get("TCP",{}) for f in c.get("Foreground",{}).values()) or c.get("AllowFunnel",{}).get(host): sys.exit("Port 10000 already in use or public")
if "10000" in c.get("TCP",{}) and c.get("Web",{}).get(host,{}).get("Handlers",{}).get("/",{}).get("Proxy")!="http://127.0.0.1:41783": sys.exit("Port 10000 already used by another service")
' "$host"
python3 - "$plist" "$dir" "$(command -v node)" <<'PY'
import plistlib,sys
plist,root,node=sys.argv[1:]
with open(plist,'wb') as f:
 plistlib.dump(dict(Label="com.workshop.receiver",ProgramArguments=[node,root+"/workshop.cjs","--hub"],EnvironmentVariables={"PATH":"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"},RunAtLoad=True,KeepAlive=True,WorkingDirectory=root,StandardErrorPath=root+"/receiver.log"),f)
PY
plutil -lint "$plist"
if launchctl print "$domain/com.workshop.receiver" >/dev/null 2>&1; then launchctl bootout "$domain/com.workshop.receiver"; fi
# launchd may still be releasing the previous job after bootout.
for retry in 1 2 3 4 5; do
  if launchctl bootstrap "$domain" "$plist" 2>/dev/null; then break; fi
  if [ "$retry" = 5 ]; then echo "Could not load $plist"; exit 1; fi
  sleep 1
done
for retry in 1 2 3 4 5; do
  if curl --max-time 2 -so /dev/null http://127.0.0.1:41783/; then break; fi
  sleep 1
done
launchctl print "$domain/com.workshop.receiver" | grep 'state = running'
tailscale serve --bg --https=10000 http://127.0.0.1:41783
printf 'https://%s:10000\n' "$host" >"$dir/receiver.txt"
