#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UUID="smooth-startup@local"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}"

EXT_DEST="$DATA_DIR/gnome-shell/extensions/$UUID"
BIN_DEST="$HOME/.local/bin/smooth-startup-prep"
UNIT_DEST="$CONFIG_DIR/systemd/user/smooth-startup-prep.service"

for cmd in python3 systemctl gsettings; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "Error: required command '$cmd' not found." >&2
        exit 1
    fi
done

mkdir -p "$EXT_DEST" "$HOME/.local/bin" "$CONFIG_DIR/systemd/user"
cp -a "$ROOT_DIR/extension/$UUID/." "$EXT_DEST/"
install -m 0755 "$ROOT_DIR/bin/smooth-startup-prep" "$BIN_DEST"
install -m 0644 "$ROOT_DIR/systemd/smooth-startup-prep.service" "$UNIT_DEST"

systemctl --user daemon-reload
systemctl --user enable smooth-startup-prep.service

if command -v gnome-extensions >/dev/null 2>&1 && gnome-extensions enable "$UUID" 2>/dev/null; then
    echo "Enabled $UUID via gnome-extensions."
else
    python3 - <<'PY'
import ast, subprocess
raw = subprocess.check_output(["gsettings", "get", "org.gnome.shell", "enabled-extensions"], text=True).strip()
text = raw[4:].strip() if raw.startswith("@as ") else raw
cur = [] if text in ("", "[]") else ast.literal_eval(text)
if "smooth-startup@local" not in cur:
    cur.append("smooth-startup@local")
    quoted = ", ".join(f"'{u}'" for u in cur)
    subprocess.run(["gsettings", "set", "org.gnome.shell", "enabled-extensions", f"[{quoted}]"], check=True)
PY
    echo "Pre-registered $UUID in org.gnome.shell enabled-extensions (will activate on next login)."
fi

echo ""
echo "Installed successfully!"
echo "Next steps:"
echo "  1. Log out and log back in (or open Extension Manager -> Smooth Startup -> Settings after relogin)."
echo "  2. In Smooth Startup Settings, click 'Auto-Stage' or toggle which extensions to defer."
