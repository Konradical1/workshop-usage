#!/bin/sh
set -eu
export PATH="$HOME/.local/bin:$HOME/.t3/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then echo 'Install Node.js 22 or newer for the optional report, or use Usage in T3.'; exit 1; fi
node ./workshop.cjs "$@"
