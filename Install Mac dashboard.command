#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:$HOME/.t3/bin:/opt/homebrew/bin:/usr/local/bin:/Applications/Tailscale.app/Contents/MacOS:$PATH"
for tool in node t3 python3 tailscale; do
  command -v "$tool" >/dev/null || { echo "Install $tool first. See START HERE.txt."; exit 1; }
done
echo "Install a dashboard, a five-minute refresh job and a private Tailscale receiver on port 10000."
echo "This creates Workshop shortcuts on your Desktop. Keep T3 Code running."
printf "Type install to continue: "
read -r choice
[ "$choice" = install ] || exit 0
sh deploy-mac.sh
sh deploy-network.sh
echo "Open Workshop Pair on the Desktop to connect a Windows computer."
exec "$HOME/Desktop/Workshop Usage.command"
