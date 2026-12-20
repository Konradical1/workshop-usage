#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build/Workshop
# Assemble only distributable files. Never update a previous archive in place.
stage=$(mktemp -d build/release.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/Workshop"
node_modules/.bin/esbuild main.mjs --bundle --platform=node --target=node22 --format=cjs --loader:.html=text --outfile="$stage/Workshop/workshop.cjs"
cp 'Set up Windows.cmd' 'Set up Mac or Linux.command' 'Machine usage.cmd' 'Machine usage.command' \
  'Sync reports.cmd' 'Sync reports.command' 'Workshop Limits.cmd' 'Workshop Limits.command' \
  'Join Workshop.cmd' 'Repair reporting.cmd' 'Disconnect Workshop.cmd' reporter.ps1 \
  'Workshop Pair.command' 'Workshop Report Folder.command' 'Install Mac dashboard.command' \
  deploy-mac.sh deploy-network.sh setup.ps1 README.md WINDOWS.md 'START HERE.txt' "$stage/Workshop/"
if [ "${1:-}" = "--personal" ]; then
  cp "$HOME/Library/Application Support/Workshop/receiver.txt" "$stage/Workshop/receiver.txt"
fi
cp node_modules/jose/LICENSE.md "$stage/Workshop/jose-LICENSE.md"
cp node_modules/ws/LICENSE "$stage/Workshop/ws-LICENSE.txt"
(cd "$stage" && COPYFILE_DISABLE=1 zip -X -q -r Workshop.zip Workshop)
if [ "${1:-}" != "--personal" ]; then
  cp "$stage/Workshop/"* build/Workshop/
fi
if [ "${1:-}" = "--personal" ]; then
  mv "$stage/Workshop.zip" build/Personal.zip
else
  mv "$stage/Workshop.zip" build/Workshop.zip
fi
