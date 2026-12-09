#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

UUID="smooth-startup@local"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}"

EXT_DEST="$DATA_DIR/gnome-shell/extensions/$UUID"
BIN_DEST="$HOME/.local/bin/smooth-startup-prep"
UNIT_DEST="$CONFIG_DIR/systemd/user/smooth-startup-prep.service"

PURGE=0
if [[ "${1:-}" == "--purge" ]]; then
    PURGE=1
fi

if [[ -f "$BIN_DEST" ]] && command -v python3 >/dev/null 2>&1 && command -v gsettings >/dev/null 2>&1; then
    python3 "$BIN_DEST" --restore || true
fi

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions disable "$UUID" 2>/dev/null || true
fi

if command -v python3 >/dev/null 2>&1 && command -v gsettings >/dev/null 2>&1; then
    python3 - <<'PY'
import ast, subprocess
raw = subprocess.check_output(["gsettings", "get", "org.gnome.shell", "enabled-extensions"], text=True).strip()
text = raw[4:].strip() if raw.startswith("@as ") else raw
cur = [] if text in ("", "[]") else ast.literal_eval(text)
new = [u for u in cur if u != "smooth-startup@local"]
if new != cur:
    val = "@as []" if not new else "[" + ", ".join(f"'{u}'" for u in new) + "]"
    subprocess.run(["gsettings", "set", "org.gnome.shell", "enabled-extensions", val], check=True)
PY
fi

if command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable smooth-startup-prep.service 2>/dev/null || true
    rm -f "$UNIT_DEST"
    systemctl --user daemon-reload || true
else
    rm -f "$UNIT_DEST"
fi

rm -f "$BIN_DEST"
rm -rf "$EXT_DEST"

if [[ "$PURGE" -eq 1 ]]; then
    rm -f "$CONFIG_DIR/smooth-startup.json"
    rm -rf "$STATE_DIR/smooth-startup"
fi

echo "Uninstalled Smooth Startup and restored active deferred extensions."
