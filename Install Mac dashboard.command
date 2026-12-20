#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:$HOME/.t3/bin:/opt/homebrew/bin:/usr/local/bin:/Applications/Tailscale.app/Contents/MacOS:$PATH"
for tool in node t3 python3; do
  command -v "$tool" >/dev/null || { echo "Install $tool first. See START HERE.txt."; exit 1; }
done
config="$HOME/Library/Application Support/Workshop/controller.json"
if [ -f "$config" ]; then
  echo "Use your configured encrypted Workshop hub. Install the dashboard and a five-minute refresh job."
else
  echo "No internet hub configured. See README.md for pairing over the internet."
  echo "To continue in private Tailscale mode, install the CLI and use port 10000."
  command -v tailscale >/dev/null || exit 1
fi
echo "This creates Workshop shortcuts on your Desktop. Keep T3 Code running."
printf "Type install to continue: "
read -r choice
[ "$choice" = install ] || exit 0
sh deploy-mac.sh
if [ ! -f "$config" ]; then sh deploy-network.sh; fi
echo "Open Workshop Pair on the Desktop to connect a Windows computer."
exec "$HOME/Desktop/Workshop Usage.command"
