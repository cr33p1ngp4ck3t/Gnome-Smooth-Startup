// SPDX-License-Identifier: MIT

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    CORE_VISUAL_PATTERNS,
    SELF_UUID,
    TIMINGS_PATH,
    loadConfig,
    readJsonFile,
    saveConfig,
} from './config.js';

const SHELL_SCHEMA = 'org.gnome.shell';
const ENABLED_KEY = 'enabled-extensions';

function scanExtensionDir(dirPath, scope, byUuid) {
    const extRoot = Gio.File.new_for_path(dirPath);
    if (!extRoot.query_exists(null))
        return;

    let enumerator;
    try {
        enumerator = extRoot.enumerate_children(
            `${Gio.FILE_ATTRIBUTE_STANDARD_NAME},${Gio.FILE_ATTRIBUTE_STANDARD_TYPE}`,
            Gio.FileQueryInfoFlags.NONE,
            null
        );
    } catch (_err) {
        return;
    }

    let info;
    while ((info = enumerator.next_file(null)) !== null) {
        if (info.get_file_type() !== Gio.FileType.DIRECTORY)
            continue;
        const uuid = info.get_name();
        if (uuid === SELF_UUID || byUuid.has(uuid))
            continue;
        const metaPath = GLib.build_filenamev([dirPath, uuid, 'metadata.json']);
        const meta = readJsonFile(metaPath);
        if (!meta)
            continue;
        byUuid.set(uuid, {
            uuid,
            name: meta.name || uuid,
            scope,
        });
    }
    enumerator.close(null);
}

function discoverInstalledExtensions() {
    const byUuid = new Map();
    const userDir = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions']);
    scanExtensionDir(userDir, 'User', byUuid);

    for (const sysDir of GLib.get_system_data_dirs())
        scanExtensionDir(GLib.build_filenamev([sysDir, 'gnome-shell', 'extensions']), 'System', byUuid);

    return Array.from(byUuid.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function isCoreVisualExtension(uuid) {
    return CORE_VISUAL_PATTERNS.some(pattern => pattern.test(uuid));
}

export default class SmoothStartupPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const cfg = loadConfig({ createIfMissing: true });
        const shellSettings = new Gio.Settings({ schema_id: SHELL_SCHEMA });

        const page = new Adw.PreferencesPage({
            title: 'Smooth Startup',
            icon_name: 'preferences-system-symbolic',
        });

        const timingGroup = new Adw.PreferencesGroup({
            title: 'Startup Timing',
            description: 'Delay and spacing used to stagger extensions after login settles.',
        });

        const initialDelayRow = Adw.SpinRow.new_with_range(0, 10000, 100);
        initialDelayRow.title = 'Initial Settle Delay (ms)';
        initialDelayRow.subtitle = 'Wait time after shell startup completes before enabling deferred extensions';
        initialDelayRow.value = cfg.initial_delay_ms;
        initialDelayRow.connect('notify::value', () => {
            cfg.initial_delay_ms = Math.round(initialDelayRow.value);
            saveConfig(cfg);
        });
        timingGroup.add(initialDelayRow);

        const intervalRow = Adw.SpinRow.new_with_range(50, 5000, 50);
        intervalRow.title = 'Stagger Interval (ms)';
        intervalRow.subtitle = 'Spacing between each deferred extension activation';
        intervalRow.value = cfg.stagger_interval_ms;
        intervalRow.connect('notify::value', () => {
            cfg.stagger_interval_ms = Math.round(intervalRow.value);
            saveConfig(cfg);
        });
        timingGroup.add(intervalRow);

        const unlockRow = new Adw.SwitchRow({
            title: 'Stagger on Screen Unlock',
            subtitle: 'Keep off for instant screen unlock; enable only if unlock lags',
            active: cfg.stagger_on_unlock,
        });
        unlockRow.connect('notify::active', () => {
            cfg.stagger_on_unlock = unlockRow.active;
            saveConfig(cfg);
        });
        timingGroup.add(unlockRow);

        page.add(timingGroup);

        const quickGroup = new Adw.PreferencesGroup({
            title: 'Quick Presets',
            description: 'Automatically stage enabled non-core extensions or revert everything to immediate startup.',
        });

        const installed = discoverInstalledExtensions();
        const deferredMap = new Map(cfg.deferred_extensions.map(e => [e.uuid, e]));
        const rowMap = new Map();
        let bulkUpdating = false;

        const autoStageBtn = new Gtk.Button({
            label: 'Auto-Stage',
            valign: Gtk.Align.CENTER,
            css_classes: ['suggested-action'],
        });
        const autoStageRow = new Adw.ActionRow({
            title: 'Auto-Stage Secondary Extensions',
            subtitle: 'Defers enabled non-core extensions while keeping dock, panel, theme, and blur immediate',
        });
        autoStageRow.add_suffix(autoStageBtn);
        autoStageRow.activatable_widget = autoStageBtn;
        quickGroup.add(autoStageRow);

        const resetBtn = new Gtk.Button({
            label: 'Reset',
            valign: Gtk.Align.CENTER,
        });
        const resetRow = new Adw.ActionRow({
            title: 'Set All Extensions Immediate',
            subtitle: 'Clears the deferred queue so GNOME Shell loads all extensions normally',
        });
        resetRow.add_suffix(resetBtn);
        resetRow.activatable_widget = resetBtn;
        quickGroup.add(resetRow);

        page.add(quickGroup);

        const stagingGroup = new Adw.PreferencesGroup({
            title: 'Extension Staging',
            description: 'Turn on to defer an extension after login. Core visual extensions are best left Immediate.',
        });

        for (const ext of installed) {
            const existing = deferredMap.get(ext.uuid);
            const row = new Adw.SwitchRow({
                title: ext.name,
                subtitle: this._formatExtensionSubtitle(ext, existing),
                active: Boolean(existing),
            });

            row.connect('notify::active', () => {
                if (bulkUpdating)
                    return;
                const enabledSet = new Set(shellSettings.get_strv(ENABLED_KEY));
                if (row.active) {
                    const entry = { uuid: ext.uuid, paused: !enabledSet.has(ext.uuid) };
                    deferredMap.set(ext.uuid, entry);
                } else {
                    deferredMap.delete(ext.uuid);
                }
                cfg.deferred_extensions = Array.from(deferredMap.values());
                cfg.reconciled = true;
                saveConfig(cfg);
                row.subtitle = this._formatExtensionSubtitle(ext, deferredMap.get(ext.uuid));
            });

            rowMap.set(ext.uuid, { ext, row });
            stagingGroup.add(row);
        }

        if (installed.length === 0) {
            stagingGroup.add(new Adw.ActionRow({
                title: 'No other extensions found',
                subtitle: 'Install GNOME extensions to manage their startup order here.',
            }));
        }

        autoStageBtn.connect('clicked', () => {
            const enabledSet = new Set(shellSettings.get_strv(ENABLED_KEY));
            bulkUpdating = true;
            deferredMap.clear();
            let stagedCount = 0;

            for (const { ext, row } of rowMap.values()) {
                const shouldStage = enabledSet.has(ext.uuid) && !isCoreVisualExtension(ext.uuid);
                if (shouldStage) {
                    const entry = { uuid: ext.uuid, paused: false };
                    deferredMap.set(ext.uuid, entry);
                    stagedCount++;
                }
                row.active = shouldStage;
                row.subtitle = this._formatExtensionSubtitle(ext, deferredMap.get(ext.uuid));
            }

            cfg.deferred_extensions = Array.from(deferredMap.values());
            cfg.reconciled = true;
            saveConfig(cfg);
            bulkUpdating = false;
            window.add_toast(new Adw.Toast({
                title: `Staged ${stagedCount} secondary extension${stagedCount === 1 ? '' : 's'}`,
            }));
        });

        resetBtn.connect('clicked', () => {
            bulkUpdating = true;
            deferredMap.clear();
            for (const { ext, row } of rowMap.values()) {
                row.active = false;
                row.subtitle = this._formatExtensionSubtitle(ext, undefined);
            }
            cfg.deferred_extensions = [];
            cfg.reconciled = true;
            saveConfig(cfg);
            bulkUpdating = false;
            window.add_toast(new Adw.Toast({
                title: 'Cleared deferred queue — all extensions set to Immediate',
            }));
        });

        page.add(stagingGroup);

        const timingsGroup = new Adw.PreferencesGroup({
            title: 'Last Boot Timings',
            description: 'Measured enable() durations from the most recent staggered startup.',
        });

        const timings = readJsonFile(TIMINGS_PATH);
        if (timings?.extensions?.length) {
            const summaryRow = new Adw.ActionRow({
                title: `Total Staggered Enable Time: ${timings.total_ms} ms`,
                subtitle: `Recorded at ${timings.recorded_at}`,
            });
            timingsGroup.add(summaryRow);

            for (const item of timings.extensions) {
                const statusLabel = new Gtk.Label({
                    label: `${item.elapsed_ms} ms`,
                    css_classes: ['dim-label', 'numeric'],
                    valign: Gtk.Align.CENTER,
                });
                const row = new Adw.ActionRow({
                    title: item.uuid,
                    subtitle: item.ok ? 'Enabled cleanly' : 'Failed to enable',
                });
                row.add_suffix(statusLabel);
                timingsGroup.add(row);
            }
        } else {
            timingsGroup.add(new Adw.ActionRow({
                title: 'No timings recorded yet',
                subtitle: 'Timings will appear here after your next login with Smooth Startup active.',
            }));
        }

        page.add(timingsGroup);
        window.add(page);
    }

    _formatExtensionSubtitle(ext, entry) {
        if (!entry)
            return `${ext.uuid} • ${ext.scope} • Immediate at login`;
        if (entry.paused)
            return `${ext.uuid} • ${ext.scope} • Staggered (paused — disabled in Extension Manager)`;
        return `${ext.uuid} • ${ext.scope} • Staggered after login`;
    }
}
