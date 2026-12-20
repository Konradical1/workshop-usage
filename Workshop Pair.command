#!/bin/sh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
exec node "$HOME/Library/Application Support/Workshop/workshop.cjs" --invite
