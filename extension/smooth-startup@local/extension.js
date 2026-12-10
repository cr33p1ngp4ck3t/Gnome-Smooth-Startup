// SPDX-License-Identifier: MIT

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import {
    BOOT_MARKER_PATH,
    TIMINGS_PATH,
    loadConfig,
    saveConfig,
    writeJsonFile,
} from './config.js';

const SHELL_SCHEMA = 'org.gnome.shell';
const ENABLED_KEY = 'enabled-extensions';
const DISABLE_USER_KEY = 'disable-user-extensions';
const ANIMATION_YIELD_MS = 150;
const SYNC_ARM_DELAY_MS = 750;
const FADE_TAIL_MS = 600;

function hasBootMarker() {
    return Gio.File.new_for_path(BOOT_MARKER_PATH).query_exists(null);
}

function writeBootMarker() {
    try {
        const file = Gio.File.new_for_path(BOOT_MARKER_PATH);
        const parent = file.get_parent();
        if (parent && !parent.query_exists(null))
            parent.make_directory_with_parents(null);
        file.replace_contents(
            new TextEncoder().encode(`${Date.now()}\n`),
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            null
        );
    } catch (err) {
        console.warn(`[smooth-startup] Failed writing boot marker: ${err}`);
    }
}

export default class SmoothStartupExtension extends Extension {
    enable() {
        this._shellSettings = new Gio.Settings({ schema_id: SHELL_SCHEMA });
        this._cfg = loadConfig({ createIfMissing: true });
        this._queue = [];
        this._timings = [];
        this._staggerActive = false;
        this._startupSignalId = 0;
        this._settingsSignalId = 0;
        this._timerId = 0;
        this._syncArmTimerId = 0;
        this._fadeTailTimerId = 0;
        this._fadeSignals = [];

        if (this._shellSettings.get_boolean(DISABLE_USER_KEY))
            return;

        const alreadyBooted = hasBootMarker();
        if (alreadyBooted && !this._cfg.stagger_on_unlock) {
            this._armSettingsSync();
            return;
        }

        const enabledSet = new Set(this._shellSettings.get_strv(ENABLED_KEY));
        if (!this._cfg.reconciled) {
            for (const entry of this._cfg.deferred_extensions)
                entry.paused = !enabledSet.has(entry.uuid);
            this._cfg.reconciled = true;
            saveConfig(this._cfg);
        }

        const eligible = this._cfg.deferred_extensions
            .filter(entry => !entry.paused && !enabledSet.has(entry.uuid))
            .filter(entry => Boolean(Main.extensionManager.lookup(entry.uuid)));

        const fastItems = eligible
            .filter(entry => entry.tier !== 'slow')
            .map(entry => ({ uuid: entry.uuid, tier: 'fast' }));
        const slowItems = eligible
            .filter(entry => entry.tier === 'slow')
            .map(entry => ({ uuid: entry.uuid, tier: 'slow' }));

        this._queue = [...fastItems, ...slowItems];

        if (this._queue.length === 0) {
            writeBootMarker();
            this._armSettingsSync();
            return;
        }

        this._staggerActive = true;
        const startDelay = fastItems.length > 0
            ? this._cfg.initial_delay_ms
            : this._cfg.initial_delay_ms + this._cfg.slow_delay_ms;

        if (Main.layoutManager?._startingUp) {
            this._startupSignalId = Main.layoutManager.connect('startup-complete', () => {
                if (this._startupSignalId) {
                    Main.layoutManager.disconnect(this._startupSignalId);
                    this._startupSignalId = 0;
                }
                this._scheduleNext(startDelay);
            });
        } else {
            this._scheduleNext(startDelay);
        }
    }

    disable() {
        this._clearTimers();
        this._disconnectFadeWatchers();
        if (this._startupSignalId && Main.layoutManager) {
            Main.layoutManager.disconnect(this._startupSignalId);
            this._startupSignalId = 0;
        }
        if (this._settingsSignalId && this._shellSettings) {
            this._shellSettings.disconnect(this._settingsSignalId);
            this._settingsSignalId = 0;
        }
        this._staggerActive = false;
        this._queue = [];
        this._shellSettings = null;
    }

    _clearTimers() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._syncArmTimerId) {
            GLib.source_remove(this._syncArmTimerId);
            this._syncArmTimerId = 0;
        }
        if (this._fadeTailTimerId) {
            GLib.source_remove(this._fadeTailTimerId);
            this._fadeTailTimerId = 0;
        }
    }

    _connectFadeWatchers() {
        if (!this._cfg.fade_in || this._fadeSignals.length > 0)
            return;

        const containers = [
            Main.panel?._leftBox,
            Main.panel?._centerBox,
            Main.panel?._rightBox,
            Main.layoutManager?._backgroundGroup,
        ].filter(c => c && typeof c.connect === 'function');

        for (const container of containers) {
            const id = container.connect('child-added', (_box, actor) => {
                if (!actor || typeof actor.ease !== 'function')
                    return;
                const targetOpacity = actor.opacity > 0 ? actor.opacity : 255;
                actor.opacity = 0;
                actor.ease({
                    opacity: targetOpacity,
                    duration: this._cfg.fade_duration_ms,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            });
            this._fadeSignals.push({ container, id });
        }
    }

    _disconnectFadeWatchers() {
        for (const { container, id } of this._fadeSignals) {
            try {
                container.disconnect(id);
            } catch (_err) {
                // Container may already be disposed during shell teardown.
            }
        }
        this._fadeSignals = [];
    }

    _scheduleNext(delayMs) {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        const safeDelay = Math.max(0, Math.round(delayMs));
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, safeDelay, () => {
            this._timerId = 0;
            this._processNext();
            return GLib.SOURCE_REMOVE;
        });
    }

    _processNext() {
        if (!this._staggerActive)
            return;

        if (Main.overview?.animationInProgress) {
            this._scheduleNext(ANIMATION_YIELD_MS);
            return;
        }

        const next = this._queue.shift();
        if (!next) {
            this._finishStagger();
            return;
        }

        this._connectFadeWatchers();

        const t0 = GLib.get_monotonic_time();
        let ok = false;
        try {
            ok = Boolean(Main.extensionManager.enableExtension(next.uuid));
        } catch (err) {
            console.warn(`[smooth-startup] Error enabling ${next.uuid}: ${err}`);
        }
        const elapsedMs = Number(((GLib.get_monotonic_time() - t0) / 1000).toFixed(1));
        this._timings.push({ uuid: next.uuid, tier: next.tier, ok, elapsed_ms: elapsedMs });
        console.info(`[smooth-startup] Enabled ${next.uuid} [${next.tier}] (${ok ? 'ok' : 'failed'}) in ${elapsedMs}ms`);

        if (this._queue.length === 0) {
            this._finishStagger();
            return;
        }

        const upcoming = this._queue[0];
        let nextDelay = upcoming.tier === 'slow'
            ? this._cfg.slow_interval_ms
            : this._cfg.fast_interval_ms;

        if (next.tier === 'fast' && upcoming.tier === 'slow')
            nextDelay = this._cfg.slow_delay_ms;

        this._scheduleNext(nextDelay);
    }

    _finishStagger() {
        this._staggerActive = false;
        writeBootMarker();

        if (this._fadeSignals.length > 0) {
            this._fadeTailTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, FADE_TAIL_MS, () => {
                this._fadeTailTimerId = 0;
                this._disconnectFadeWatchers();
                return GLib.SOURCE_REMOVE;
            });
        }

        if (this._timings.length > 0) {
            writeJsonFile(TIMINGS_PATH, {
                recorded_at: new Date().toISOString(),
                total_ms: Number(
                    this._timings.reduce((acc, item) => acc + item.elapsed_ms, 0).toFixed(1)
                ),
                extensions: this._timings,
            });
        }
        // Delay arming GSettings sync so any final queued enabled-extensions write
        // from enableExtension() settles first and cannot misclassify the last item.
        this._armSettingsSync(SYNC_ARM_DELAY_MS);
    }

    _armSettingsSync(delayMs = 0) {
        if (!this._shellSettings || this._settingsSignalId)
            return;

        const attach = () => {
            if (!this._shellSettings || this._settingsSignalId || this._staggerActive)
                return;
            this._settingsSignalId = this._shellSettings.connect(
                `changed::${ENABLED_KEY}`,
                () => this._syncPausedFromShell()
            );
        };

        if (delayMs > 0) {
            this._syncArmTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, delayMs, () => {
                this._syncArmTimerId = 0;
                attach();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            attach();
        }
    }

    _syncPausedFromShell() {
        if (this._staggerActive || !this._shellSettings || Main.screenShield?.locked)
            return;
        if (this._shellSettings.get_boolean(DISABLE_USER_KEY))
            return;

        const cfg = loadConfig({ createIfMissing: false });
        const enabledSet = new Set(this._shellSettings.get_strv(ENABLED_KEY));
        let changed = false;

        for (const entry of cfg.deferred_extensions) {
            const shouldPause = !enabledSet.has(entry.uuid);
            if (entry.paused !== shouldPause) {
                entry.paused = shouldPause;
                changed = true;
            }
        }

        if (changed) {
            this._cfg = cfg;
            saveConfig(cfg);
        }
    }
}
