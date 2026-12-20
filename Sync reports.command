#!/bin/sh
set -eu
export PATH="$HOME/.local/bin:$HOME/.t3/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
echo 'Select a private synced folder you control for machine names, usage, account meter summaries and local limits.'
if [ "$(uname)" = Darwin ]; then
  folder=$(osascript -e 'POSIX path of (choose folder with prompt "Choose a private synced folder for Workshop usage reports")')
else
  printf "Full folder path: "
  IFS= read -r folder
fi
case "$folder" in /*) ;; *) echo 'Please choose an absolute path.'; exit 1;; esac
[ -d "$folder" ] || exit 1
cd "$(dirname "$0")"
node ./workshop.cjs --watch --folder "$folder"
