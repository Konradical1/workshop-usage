#!/bin/sh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
choice=$(osascript -e 'button returned of (display dialog "Read reports from your private synced folder on each refresh. Workshop will not upload your Mac reports there." buttons {"Cancel","Disconnect","Choose Folder"} default button "Choose Folder")')
folder=off
if [ "$choice" = "Choose Folder" ]; then
  folder=$(osascript -e 'POSIX path of (choose folder with prompt "Choose the private folder used by Sync reports")')
fi
exec "$HOME/Desktop/Workshop Usage.command" --import-folder "$folder"
