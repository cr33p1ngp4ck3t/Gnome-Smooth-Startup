# GNOME Smooth Startup

Staggers secondary GNOME Shell extensions after login settles so GNOME Shell doesn't suffer login FPS drops and CPU spikes from enabling all extensions in a single synchronous burst — **without disabling animations, blur, or visual polish**.

## Why a Pre-Shell Helper Is Included

GNOME Shell reads `org.gnome.shell enabled-extensions` at startup and calls each extension's `enable()` synchronously on its single main thread *before* any extension runs. Because of that, a standalone `extensions.gnome.org` extension cannot prevent the initial burst on its own.

**GNOME Smooth Startup** pairs:
1. **`smooth-startup-prep.service`** (`systemd --user` oneshot ordered `Before=org.gnome.Shell@wayland.service org.gnome.Shell@x11.service graphical-session-pre.target`) — temporarily removes your chosen deferred extensions from `enabled-extensions` right before `gnome-shell` starts (with a fail-safe if `smooth-startup@local` is disabled/missing).
2. **`smooth-startup@local`** (GNOME Shell 45–51 extension) — waits for `startup-complete` + a settle delay (`1000 ms`), enables deferred extensions one by one on idle frames (`GLib.PRIORITY_DEFAULT_IDLE`, `350 ms` apart, pausing briefly if an overview animation is running), and syncs cleanly with Extension Manager toggles.

## Requirements

- **GNOME Shell 45 – 51** (Wayland or X11)
- **`systemd --user`** session management (Fedora, Fedora Silverblue/Atomic, Ubuntu, Arch, openSUSE, etc.)
- `python3`, `gsettings`, `systemctl`

## Installation

```bash
git clone <your-repo-url> gnome-smooth-startup
cd gnome-smooth-startup
./scripts/install.sh
```

Then **log out and log back in** (GNOME Shell on Wayland scans `~/.local/share/gnome-shell/extensions/` only at session startup).

## Configuration

Open **Extension Manager** → **Smooth Startup** → **Settings** (or edit `~/.config/smooth-startup.json`):

- **Quick Presets → Auto-Stage**: Automatically stages enabled non-core extensions while keeping visual anchors (`user-theme`, `dash-to-dock`, `ubuntu-dock`, `blur-my-shell`, `just-perfection-desktop`, etc.) immediate so the panel, dock, and theme look right from frame 0.
- **Individual Toggles**: Choose *Immediate* vs. *Staggered* for any user or system extension.
- **Timing Controls**: Tune `Initial Settle Delay` (`1000 ms`), `Stagger Interval` (`350 ms`), and whether to also stagger on screen unlock (`false` by default for instant unlock).
- **Last Boot Timings**: Inspect how many milliseconds each deferred extension took to `enable()`.

Logs are also written to the user journal:

```bash
journalctl --user -b | grep smooth-startup
```

## Uninstall

Restores all active deferred extensions back into `org.gnome.shell enabled-extensions` before removing the service and extension:

```bash
./scripts/uninstall.sh          # keeps ~/.config/smooth-startup.json
./scripts/uninstall.sh --purge  # also removes config and timing state
```

## Testing

```bash
python3 -m unittest discover -s tests
```
