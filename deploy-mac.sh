#!/bin/sh
set -eu
cd "$(dirname "$0")"
dir="$HOME/Library/Application Support/Workshop"
plist="$HOME/Library/LaunchAgents/com.workshop.usage.plist"
mkdir -p "$dir" "$HOME/Library/LaunchAgents" "$HOME/Workshop Usage"
chmod 700 "$dir"
source=build/Workshop/workshop.cjs
if [ -f ./workshop.cjs ]; then source=./workshop.cjs; fi
cp "$source" "$dir/workshop.cjs.new"
mv "$dir/workshop.cjs.new" "$dir/workshop.cjs"
python3 - "$plist" "$dir" "$(command -v node)" <<'PY'
import os,plistlib,sys
plist,root,node=sys.argv[1:]
with open(plist,'wb') as f:
 plistlib.dump(dict(Label="com.workshop.usage",ProgramArguments=[node,root+"/workshop.cjs","--auto","--controller","--no-open"],EnvironmentVariables={"PATH":os.path.dirname(node)+":/usr/bin:/bin:/usr/sbin:/sbin"},StartInterval=300,RunAtLoad=True,ProcessType="Background",StandardErrorPath=root+"/refresh.log",WorkingDirectory=root),f)
PY
plutil -lint "$plist"
cat > "$HOME/Desktop/Workshop Usage.command" <<'LAUNCH'
#!/bin/sh
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
exec node "$HOME/Library/Application Support/Workshop/workshop.cjs" --controller --auto "$@"
LAUNCH
cat > "$HOME/Desktop/Workshop Limits.command" <<'LAUNCH'
#!/bin/sh
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
peerfile="$HOME/Library/Application Support/Workshop/ssh-peer.txt"
peer=""
if [ -f "$peerfile" ]; then peer=$(cat "$peerfile"); fi
printf '\nChoose a computer to configure.\n  1  This Mac\n'
if [ -n "$peer" ]; then printf '  2  SSH computer (%s)\n' "$peer"; fi
printf '  3  Network computers and pairing management\n> '
read -r selection
case "$selection" in
  1) exec node "$HOME/Library/Application Support/Workshop/workshop.cjs" --limits ;;
  2) if [ -n "$peer" ]; then exec ssh -t -o BatchMode=yes -o ConnectTimeout=6 -- "$peer" 'node "$HOME\Workshop\workshop.cjs" --limits'; fi ;;
  3) exec node "$HOME/Library/Application Support/Workshop/workshop.cjs" --devices ;;
esac
LAUNCH
chmod 700 "$HOME/Desktop/Workshop Usage.command" "$HOME/Desktop/Workshop Limits.command"
install -m 700 "Workshop Report Folder.command" "$HOME/Desktop/Workshop Report Folder.command"
install -m 700 "Workshop Pair.command" "$HOME/Desktop/Workshop Pair.command"
domain="gui/$(id -u)"
if launchctl print "$domain/com.workshop.usage" >/dev/null 2>&1; then launchctl bootout "$domain/com.workshop.usage"; fi
# launchd may still be releasing the previous job after bootout.
for retry in 1 2 3 4 5; do
  if launchctl bootstrap "$domain" "$plist" 2>/dev/null; then break; fi
  if [ "$retry" = 5 ]; then echo "Could not load $plist"; exit 1; fi
  sleep 1
done
