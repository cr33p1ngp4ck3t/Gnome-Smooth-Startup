# GNOME Smooth Startup

Staggers secondary GNOME Shell extensions after login settles so GNOME Shell doesn't suffer login FPS drops and CPU spikes from enabling all extensions in a single synchronous burst — **without disabling animations, blur, or visual polish**.

## Why This Exists (and Why It Is Distributed Outside extensions.gnome.org)

At session startup, `gnome-shell` reads `org.gnome.shell enabled-extensions` and calls each extension's `enable()` synchronously on its single compositor/JS main thread *before* any extension runs. Because of that ordering, a standalone extension package from `extensions.gnome.org` cannot prevent the initial burst on its own.

**GNOME Smooth Startup** works around that limitation cleanly at the user-session level by pairing:
1. **`smooth-startup-prep.service`** (`systemd --user` oneshot ordered `Before=org.gnome.Shell@wayland.service org.gnome.Shell@x11.service graphical-session-pre.target`) — temporarily removes your chosen deferred extensions from `enabled-extensions` right before `gnome-shell` starts (with a fail-safe if `smooth-startup@local` is disabled or missing).
2. **`smooth-startup@local`** (GNOME Shell 45–51 ESM extension) — waits for `Main.layoutManager`'s `startup-complete` plus a settle delay (`1000 ms`), enables deferred extensions one by one on idle frames (`GLib.PRIORITY_DEFAULT_IDLE`, `350 ms` apart, yielding if `Main.overview.animationInProgress`), and syncs cleanly with Extension Manager toggles.

> **Note for GNOME Shell reviewers / contributors**: This repository intentionally is **not** submitted to `extensions.gnome.org` because EGO packages must be self-contained without `systemd --user` helpers or `enabled-extensions` staging. Ideally, native idle-yielded or prioritized extension loading would live upstream inside GNOME Shell's `ExtensionManager`.

## Safety & Lifecycle Guarantees

- **Fail-safe pre-shell prep**: If `smooth-startup@local` is disabled, missing, or `disable-user-extensions` is `true`, `smooth-startup-prep` makes zero GSettings changes.
- **Instant screen unlock**: Uses a per-boot runtime marker (`$XDG_RUNTIME_DIR/smooth-startup.done`) so lock/unlock cycles remain instant by default (`stagger_on_unlock: false`).
- **Extension Manager sync**: Arms `changed::enabled-extensions` 750 ms after the stagger queue finishes and ignores lock-screen transitions, so toggling a deferred extension off/on in Extension Manager persists cleanly (`paused: true/false`).
- **Clean uninstall**: `./scripts/uninstall.sh` runs `smooth-startup-prep --restore` to put all active deferred extensions back into `org.gnome.shell enabled-extensions` before removing the service and extension.

## Requirements

- **GNOME Shell 45 – 51** (Wayland or X11)
- **`systemd --user`** session management (Fedora, Fedora Silverblue/Atomic, Ubuntu, Arch, openSUSE, etc.)
- `python3`, `gsettings`, `systemctl`

## Installation

```bash
git clone https://github.com/cr33p1ngp4ck3t/Gnome-Smooth-Startup.git
cd Gnome-Smooth-Startup
./scripts/install.sh
```

Then **log out and log back in** (GNOME Shell on Wayland scans `~/.local/share/gnome-shell/extensions/` only at session startup).

## Configuration

Open **Extension Manager** → **Smooth Startup** → **Settings** (or edit `~/.config/smooth-startup.json`):

- **Quick Presets → Auto-Stage**: Automatically stages enabled non-core extensions while keeping visual anchors (`user-theme`, `dash-to-dock`, `ubuntu-dock`, `dash-to-panel`, `blur-my-shell`, `just-perfection-desktop`, etc.) immediate so the panel, dock, and theme look right from frame 0.
- **Individual Toggles**: Choose *Immediate* vs. *Staggered* for any user or system extension.
- **Timing Controls**: Tune `Initial Settle Delay` (`1000 ms`), `Stagger Interval` (`350 ms`), and whether to also stagger on screen unlock (`false` by default).
- **Last Boot Timings**: Inspect how many milliseconds each deferred extension took to `enable()`.

Logs are written to the user journal:

```bash
journalctl --user -b | grep smooth-startup
```

## Uninstall

Restores all active deferred extensions back into `org.gnome.shell enabled-extensions` before removing the service and extension:

```bash
./scripts/uninstall.sh          # keeps ~/.config/smooth-startup.json
./scripts/uninstall.sh --purge  # also removes config and timing state
```

## Development & Testing

```bash
python3 -m unittest discover -s tests -v
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for syntax checks and dry-run testing details, and [LICENSE](LICENSE) (MIT).
