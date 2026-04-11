#!/bin/sh
# Perch hook: PreToolUse (AskUserQuestion, ExitPlanMode, etc.)
# Called by Claude Code before a tool runs. Only writes a payload for
# interactive tools that need Slack buttons — ignores regular tools
# (Read, Bash, etc.) to avoid false "needs attention" notifications.

# Read the full JSON payload from stdin
INPUT=$(cat)

# Extract tool_name (handle JSON with or without spaces after colons)
TOOL_NAME=$(echo "$INPUT" | sed -n 's/.*"tool_name" *: *"\([^"]*\)".*/\1/p' | head -1)

# Only write for tools that actually require user interaction
case "$TOOL_NAME" in
  AskUserQuestion|ExitPlanMode|EnterPlanMode)
    INTERACTIVE_DIR="${HOME}/.config/perch/interactive"
    mkdir -p "${INTERACTIVE_DIR}"

    SESSION_ID=$(echo "$INPUT" | sed -n 's/.*"session_id" *: *"\([^"]*\)".*/\1/p' | head -1)
    SESSION_ID="${SESSION_ID:-${CLAUDE_SESSION_ID:-unknown}}"

    echo "$INPUT" > "${INTERACTIVE_DIR}/${SESSION_ID}.json"
    ;;
esac
