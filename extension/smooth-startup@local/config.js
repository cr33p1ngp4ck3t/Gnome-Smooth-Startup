// SPDX-License-Identifier: MIT

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const SELF_UUID = 'smooth-startup@local';

export const CONFIG_PATH = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'smooth-startup.json',
]);

export const TIMINGS_PATH = GLib.build_filenamev([
    GLib.get_user_state_dir(),
    'smooth-startup',
    'timings.json',
]);

export const BOOT_MARKER_PATH = GLib.build_filenamev([
    GLib.get_user_runtime_dir(),
    'smooth-startup.done',
]);

// Core visual/shell anchors kept immediate by the one-click Auto-Stage helper
// so panel, dock, theme, and blur look right from frame 0.
export const CORE_VISUAL_PATTERNS = [
    /^user-theme@/,
    /^dash-to-dock@/,
    /^ubuntu-dock@/,
    /^dash-to-panel@/,
    /^blur-my-shell@/,
    /^just-perfection-desktop@/,
    /^background-logo@/,
    /^apps-menu@/,
    /^places-menu@/,
    /^window-list@/,
    /^launch-new-instance@/,
    /^smooth-auto-brightness@/,
];

// Secondary widgets/monitors suggested for the slower tier after core & fast extensions settle.
export const SLOW_TIER_PATTERNS = [
    /widget/i,
    /vitals/i,
    /monitor/i,
    /weather/i,
    /clock/i,
    /clipboard/i,
    /conky/i,
];

export const DEFAULT_CONFIG = {
    reconciled: false,
    initial_delay_ms: 1000,
    fast_interval_ms: 300,
    slow_delay_ms: 1200,
    slow_interval_ms: 650,
    stagger_on_unlock: false,
    fade_in: true,
    fade_duration_ms: 280,
    deferred_extensions: [],
};

export function readJsonFile(path) {
    try {
        const file = Gio.File.new_for_path(path);
        if (!file.query_exists(null))
            return null;
        const [ok, bytes] = file.load_contents(null);
        if (!ok)
            return null;
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch (_err) {
        return null;
    }
}

export function writeJsonFile(path, data) {
    try {
        const file = Gio.File.new_for_path(path);
        const parent = file.get_parent();
        if (parent && !parent.query_exists(null))
            parent.make_directory_with_parents(null);
        const text = `${JSON.stringify(data, null, 2)}\n`;
        file.replace_contents(
            new TextEncoder().encode(text),
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            null
        );
        return true;
    } catch (err) {
        console.warn(`[smooth-startup] Failed writing ${path}: ${err}`);
        return false;
    }
}

export function normalizeTier(tier) {
    return tier === 'slow' ? 'slow' : 'fast';
}

export function normalizeDeferredList(list) {
    if (!Array.isArray(list))
        return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
        const uuid = typeof item === 'string' ? item : item?.uuid;
        if (!uuid || uuid === SELF_UUID || seen.has(uuid))
            continue;
        seen.add(uuid);
        out.push({
            uuid,
            tier: normalizeTier(typeof item === 'object' ? item?.tier : 'fast'),
            paused: Boolean(typeof item === 'object' && item?.paused),
        });
    }
    return out;
}

export function loadConfig({ createIfMissing = true } = {}) {
    const raw = readJsonFile(CONFIG_PATH);
    if (!raw || typeof raw !== 'object') {
        const fresh = {
            ...DEFAULT_CONFIG,
            deferred_extensions: [],
        };
        if (createIfMissing)
            writeJsonFile(CONFIG_PATH, fresh);
        return fresh;
    }
    // Backwards-compatible fallback from older stagger_interval_ms configs.
    const legacyInterval = raw.stagger_interval_ms;
    return {
        reconciled: Boolean(raw.reconciled),
        initial_delay_ms: Math.max(0, Number(raw.initial_delay_ms ?? DEFAULT_CONFIG.initial_delay_ms)),
        fast_interval_ms: Math.max(50, Number(raw.fast_interval_ms ?? legacyInterval ?? DEFAULT_CONFIG.fast_interval_ms)),
        slow_delay_ms: Math.max(0, Number(raw.slow_delay_ms ?? DEFAULT_CONFIG.slow_delay_ms)),
        slow_interval_ms: Math.max(50, Number(raw.slow_interval_ms ?? DEFAULT_CONFIG.slow_interval_ms)),
        stagger_on_unlock: Boolean(raw.stagger_on_unlock ?? DEFAULT_CONFIG.stagger_on_unlock),
        fade_in: Boolean(raw.fade_in ?? DEFAULT_CONFIG.fade_in),
        fade_duration_ms: Math.max(50, Number(raw.fade_duration_ms ?? DEFAULT_CONFIG.fade_duration_ms)),
        deferred_extensions: normalizeDeferredList(raw.deferred_extensions),
    };
}

export function saveConfig(cfg) {
    return writeJsonFile(CONFIG_PATH, {
        reconciled: Boolean(cfg.reconciled),
        initial_delay_ms: Math.max(0, Math.round(Number(cfg.initial_delay_ms))),
        fast_interval_ms: Math.max(50, Math.round(Number(cfg.fast_interval_ms))),
        slow_delay_ms: Math.max(0, Math.round(Number(cfg.slow_delay_ms))),
        slow_interval_ms: Math.max(50, Math.round(Number(cfg.slow_interval_ms))),
        stagger_on_unlock: Boolean(cfg.stagger_on_unlock),
        fade_in: Boolean(cfg.fade_in),
        fade_duration_ms: Math.max(50, Math.round(Number(cfg.fade_duration_ms))),
        deferred_extensions: normalizeDeferredList(cfg.deferred_extensions),
    });
}
