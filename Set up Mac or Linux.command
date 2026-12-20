#!/bin/sh
set -eu
export PATH="$HOME/.local/bin:$HOME/.t3/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
mode=${1:-setup}
case "$mode" in setup|--check) ;; *) echo "Use --check for a read-only health check."; exit 2;; esac
if [ "$mode" = setup ]; then
  echo "Workshop  /  Personal computer setup"
  echo "Installs missing tools, enables usage reporting on new T3 profiles, and leaves T3 Connect settings alone."
  echo "Use your own provider sign-ins. T3 Connect is optional."
  if [ -n "${ANTHROPIC_API_KEY:-}${ANTHROPIC_AUTH_TOKEN:-}${ANTHROPIC_BASE_URL:-}${OPENAI_API_KEY:-}${OPENAI_BASE_URL:-}" ]; then
    echo "Provider overrides detected. Use a clean terminal for subscription sign-in."; exit 1
  fi
  tmp=$(mktemp -d)
  trap 'rm -f "$tmp/install.sh"; rmdir "$tmp"' EXIT
  install_tool() {
    if ! command -v "$1" >/dev/null; then
      echo "Installing $1 from $2"
      curl -fsSL --proto '=https' --proto-redir '=https' "$2" -o "$tmp/install.sh"
      CODEX_NON_INTERACTIVE=1 bash "$tmp/install.sh"
      command -v "$1" >/dev/null || { echo "Restart your terminal and run setup again."; exit 1; }
    fi
  }
  install_tool claude https://claude.ai/install.sh
  install_tool codex https://chatgpt.com/codex/install.sh
  install_tool t3 https://t3.codes/install.sh
fi
for tool in claude codex t3; do
  command -v "$tool" >/dev/null || { echo "$tool is missing. Run setup."; exit 1; }
  "$tool" --version
done
claude_ready() { claude auth status --json 2>/dev/null | grep -Eq '"authMethod"[[:space:]]*:[[:space:]]*"claude.ai"'; }
codex_ready() { codex login status 2>&1 | grep -qi 'logged in using ChatGPT'; }
if [ "$mode" = setup ]; then
  if ! claude_ready; then claude auth login --claudeai; fi
  if ! codex_ready; then codex login; fi
fi
claude_ready || { echo "Claude subscription sign-in needed."; exit 1; }
codex_ready || { echo "Sign in to Codex with ChatGPT."; exit 1; }
echo "Claude subscription and ChatGPT sign-ins detected."
profile="${T3CODE_HOME:-$HOME/.t3}/userdata"
if [ "$mode" = setup ]; then
  if [ ! -e "$profile/settings.json" ] && [ ! -e "$profile/statev2.sqlite" ] && [ ! -e "$profile/server-runtime.json" ]; then
    (umask 077; mkdir -p "$profile"; set -C; printf '%s\n' '{"providerInstances":{"claudeAgent":{"driver":"claudeAgent","usageAccess":"allowed"},"codex":{"driver":"codex","usageAccess":"allowed"}}}' > "$profile/settings.json")
  fi
fi
echo "Open the T3 Code desktop app or run t3 in a terminal and use the local environment."
echo "Switch off other computers under Settings > Environments to keep chat lists separate."
echo "Allow Usage for Claude and Codex, then run Sync reports for automatic reporting."
if [ "$mode" = --check ] && [ ! -e "$profile/server-runtime.json" ]; then
  echo "Start local T3 first."; exit 1
fi
