# Changelog

## v1 (2026-12-10)

- Initial release of `smooth-startup@local` (GNOME Shell 45–51) and `smooth-startup-prep.service`.
- Idle-frame staggered extension activation with `Main.overview.animationInProgress` yielding.
- Per-boot runtime marker (`$XDG_RUNTIME_DIR/smooth-startup.done`) for instant screen unlock.
- GTK4/Adwaita `prefs.js` with user + system extension discovery, 1-click Auto-Stage / Reset, and boot timing telemetry.
- Safe `--restore` uninstall flow and Python unit tests (`tests/test_prep.py`).
