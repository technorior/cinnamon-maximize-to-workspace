
const Settings = imports.ui.settings;
const Main = imports.ui.main;
const Meta = imports.gi.Meta;
const Mainloop = imports.mainloop;
const Lang = imports.lang;

let settings = null;
let maximizeToWorkspace = null;

const TIMEOUT = 400;
const CLEANUP_INTERVAL = 3000;
const WORKSPACE_IS_UNDEFINED = -1;

const STATE_OPENED = 1;
const STATE_MAXIMIZED = 2;
const STATE_UNMAXIMIZED = 3;
const STATE_CLOSED = 4;
const STATE_MINIMIZED = 5;

function logMessage(message, alwaysLog = false) {
    if (alwaysLog || settings.enableLogs) {
        global.log(`[Maximize To Workspace] ${message}`);
    }
}

function MaximizeToWorkspace(settings) {
    this._init(settings);
}

MaximizeToWorkspace.prototype = {
    _init: function(settings) {
        this._settings = settings;
        this._openedEventID = 0;
        this._sizeChangeEventID = 0;
        this._closedEventID = 0;
        this._minimizeEventID = 0;
        this._watchdogID = 0;
    },
    _opened: function (shellwm, actor) {
        if (!actor) {
            return;
        }
        let window = actor.get_meta_window();
        if (this._isIgnored(window)) {
            logMessage(`opened (ignored): ${window.get_id()} [${window.get_wm_class()}]`);
            return;
        }
        window._maximizeToWorkspaceState = STATE_OPENED;
        window._previousWorkspaceIndex = window.get_workspace().index();
        window._currentWorkspaceIndex = window.get_workspace().index();
        logMessage(`opened: ${window.get_id()} [${window.get_wm_class()}]`);
        if (window.get_maximized() !== Meta.MaximizeFlags.BOTH) {
            // Regular (non-maximized) windows belong to the main workspace:
            // they must not spawn on top of a dedicated app workspace.
            this._sendToMainWorkspace(window);
            return;
        }
        this._maximize(shellwm, actor);
    },
    _sendToMainWorkspace: function(window) {
        if (window.get_workspace().index() === 0) {
            return;
        }
        // the app may have set a target workspace hint; override it
        Mainloop.timeout_add(TIMEOUT, () => {
            if (!window || window._maximizeToWorkspaceState !== STATE_OPENED) {
                return;
            }
            // the window may have been maximized or minimized in the meantime
            if (window.get_maximized() === Meta.MaximizeFlags.BOTH || window.minimized) {
                return;
            }
            if (window.get_workspace().index() === 0) {
                return;
            }
            logMessage(`opened (move to main): ${window.get_id()} [${window.get_wm_class()}]`);
            // move the window to main and follow it there
            window.change_workspace_by_index(0, true, global.get_current_time());
            this._refreshWorkspaceNames();
            let mainWorkspace = global.screen.get_workspace_by_index(0);
            mainWorkspace.activate_with_focus(window, global.get_current_time());
        });
    },
    _handleResize: function(shellwm, actor, change) {
        logMessage("handle resize");
        if (change === Meta.SizeChange.MAXIMIZE) {
            this._maximize(shellwm, actor);
        } else if (change === Meta.SizeChange.UNMAXIMIZE) {
            this._unmaximize(shellwm, actor);
        }
    },
    // Some applications (dropdown terminals like Guake, docks, panels) ask the
    // window manager to maximize them as soon as they are shown, and they are
    // never maximized by hand. Moving those to a fresh workspace is never what
    // the user wants, so we leave them alone.
    _isIgnored: function(window) {
        if (!window) {
            return false;
        }
        if (window.get_window_type() !== Meta.WindowType.NORMAL) {
            return true;
        }
        // dropdown terminals, docks, panels: never maximized by hand
        if (window.is_skip_taskbar()) {
            return true;
        }
        if (!this._settings.useIgnoreList) {
            return false;
        }
        let list = (this._settings.ignoreAppsList || '').trim();
        if (list.length === 0) {
            return false;
        }
        let wmClass = (window.get_wm_class() || '').toLowerCase();
        let instance = (window.get_wm_class_instance() || '').toLowerCase();
        for (let entry of list.split(',')) {
            entry = entry.trim().toLowerCase();
            if (entry.length === 0) {
                continue;
            }
            if (wmClass.includes(entry) || instance.includes(entry)) {
                return true;
            }
            try {
                if (new RegExp(entry, 'i').test(wmClass)) {
                    return true;
                }
            } catch (e) {
                // not a valid regexp, the substring match above is enough
            }
        }
        return false;
    },
    _getFirstEmptyWorkspace: function(window) {
        const workspaceManager = window.get_display().get_workspace_manager();
        const numberOfWorkspaces = workspaceManager.get_n_workspaces();

        for (let i = 0; i < numberOfWorkspaces; ++i) {
            const currentWorkspace = workspaceManager.get_workspace_by_index(i);
            const windowsOnCurrentWorkspace = currentWorkspace.list_windows()
                .filter(w => !w.is_always_on_all_workspaces() && !w.minimized && window.get_monitor() === w.get_monitor());
            if (windowsOnCurrentWorkspace.length < 1) {
                return currentWorkspace;
            }
        }

        return null;
    },
    _maximize: function(shellwm, actor) {
        if (!actor) {
            return;
        }
        let window = actor.get_meta_window();
        if (this._isIgnored(window)) {
            logMessage(`maximized (ignored): ${window.get_id()} [${window.get_wm_class()}]`);
            return;
        }
        // Only a full maximize (both directions) is worth a workspace of its own:
        // windows maximized in one direction are tiling, not "fullscreen".
        if (window.get_maximized() !== Meta.MaximizeFlags.BOTH) {
            logMessage(`maximized (partial): ${window.get_id()} [${window.get_wm_class()}]`);
            return;
        }
        logMessage(`maximized: ${window.get_id()} [${window.get_wm_class()}]`);
        let workspace = window.get_workspace();
        if (
            workspace.index() !== 0
            && workspace.list_windows().filter(w => !w.is_on_all_workspaces() && w !== window && !w.minimized).length === 0
        ) {
            window._previousWorkspaceIndex = WORKSPACE_IS_UNDEFINED;
            this._refreshWorkspaceNames();
            return;
        }
        window._previousWorkspaceIndex = workspace.index();
        window._maximizeToWorkspaceState = STATE_MAXIMIZED;

        let currentTime = global.get_current_time();
        let targetWorkspace = this._getFirstEmptyWorkspace(window);
        if ((targetWorkspace === null || targetWorkspace.index() === 0) && !this._settings.isOpenToExistWorkspace) {
            targetWorkspace = global.screen.append_new_workspace(false, currentTime);
        }

        if (targetWorkspace == null) {
            window._previousWorkspaceIndex = WORKSPACE_IS_UNDEFINED;
            return;
        }
        window._currentWorkspaceIndex = targetWorkspace.index();
        Mainloop.timeout_add(TIMEOUT, () => {
            logMessage(`maximized (change workspace): ${window.get_id()} [${window.get_wm_class()}]`);
            if (!window || window._maximizeToWorkspaceState !== STATE_MAXIMIZED) return;
            window.change_workspace(targetWorkspace);
            this._refreshWorkspaceNames();
            targetWorkspace.activate_with_focus(window, currentTime);
        });
    },
    _unmaximize: function(shellwm, actor) {
        if (!actor) {
            return;
        }
        let window = actor.get_meta_window();
        if (this._isIgnored(window)) {
            logMessage(`unmaximized (ignored): ${window.get_id()} [${window.get_wm_class()}]`);
            return;
        }
        if (window._previousWorkspaceIndex === WORKSPACE_IS_UNDEFINED) {
            return;
        }

        let targetWorkspace = window.get_workspace();
        let previousWorkspaceIndex = window._previousWorkspaceIndex;
        window._maximizeToWorkspaceState = STATE_UNMAXIMIZED;
        let currentTime = global.get_current_time();
        logMessage(`unmaximized: ${window.get_id()} [${window.get_wm_class()}] workspace #${previousWorkspaceIndex}`);
        if (targetWorkspace.list_windows().filter(w => !w.is_on_all_workspaces() && w !== window && !w.minimized).length > 0) {
            return;
        }
        Mainloop.timeout_add(TIMEOUT, () => {
            logMessage(`unmaximized (change&remove workspace): ${window.get_id()} [${window.get_wm_class()}]`);
            if (
                window._maximizeToWorkspaceState !== STATE_UNMAXIMIZED
                || window._previousWorkspaceIndex === WORKSPACE_IS_UNDEFINED
            ) {
                return;
            }
            if (previousWorkspaceIndex === targetWorkspace.index()) {
                if (!this._settings.isOpenToExistWorkspace) {
                    const workspaceManager = window.get_display().get_workspace_manager();
                    global.screen.remove_workspace(workspaceManager.get_workspace_by_index(window._currentWorkspaceIndex), currentTime);
                }
                return;
            }
            let previousWorkspace = global.screen.get_workspace_by_index(previousWorkspaceIndex);
            window.change_workspace(previousWorkspace);
            previousWorkspace.activate_with_focus(window, currentTime);
            this._refreshWorkspaceNames();
            if (!this._settings.isOpenToExistWorkspace) {
                global.screen.remove_workspace(targetWorkspace, currentTime);
                this._refreshWorkspaceNames();
            }
            window._previousWorkspaceIndex = WORKSPACE_IS_UNDEFINED;
        });
    },
    _closed: function (shellwm, actor) {
        if (!actor) {
            return;
        }
        let window = actor.get_meta_window();
        if (this._isIgnored(window)) {
            return;
        }
        let currentWorkspace = window.get_workspace();
        if (currentWorkspace.index() === 0) {
            return;
        }
        // The window being destroyed can still show up in list_windows() at
        // this point (especially when the app was minimized and killed from
        // a task manager), so exclude it from the emptiness check.
        if (currentWorkspace.list_windows().filter(w => w !== window && !w.is_on_all_workspaces() && !w.minimized).length !== 0) {
            return;
        }
        logMessage(`closed: ${window.get_id()} [${window.get_wm_class()}]`);
        window._previousWorkspaceIndex = WORKSPACE_IS_UNDEFINED;
        window._maximizeToWorkspaceState = STATE_CLOSED;
        let mainWorkspaceIndex = 0;

        Mainloop.timeout_add(TIMEOUT, () => {
            if (window._maximizeToWorkspaceState !== STATE_CLOSED) return;
            let currentTime = global.get_current_time();
            // the workspace may have become non-empty while we waited
            if (currentWorkspace.list_windows().filter(w => !w.is_on_all_workspaces() && !w.minimized).length !== 0) {
                return;
            }
            // never remove a workspace that still hosts minimized windows
            if (currentWorkspace.list_windows().some(w => w.minimized)) {
                return;
            }
            let previousWorkspace = global.screen.get_workspace_by_index(mainWorkspaceIndex);
            previousWorkspace.activate(currentTime);
            logMessage(`closed (remove workspace): ${window.get_id()} [${window.get_wm_class()}]`);

            this._refreshWorkspaceNames();
            if (!this._settings.isOpenToExistWorkspace) {
                if (currentWorkspace.index() > 0) {
                    global.screen.remove_workspace(currentWorkspace, currentTime);
                }
                this._refreshWorkspaceNames();
            }
        });
    },
    // A minimized window still "occupies" its workspace, so a dedicated
    // workspace would linger for the whole time the app sits in the taskbar.
    // To mimic macOS "hide": park the minimized window on the main workspace
    // and remove the now-empty one. Restoring brings it back on main, where
    // maximizing will give it a fresh workspace again.
    _minimized: function(shellwm, actor) {
        if (!actor) {
            return;
        }
        let window = actor.get_meta_window();
        if (this._isIgnored(window)) {
            return;
        }
        let workspace = window.get_workspace();
        if (workspace.index() === 0) {
            return;
        }
        window._maximizeToWorkspaceState = STATE_MINIMIZED;
        window._previousWorkspaceIndex = WORKSPACE_IS_UNDEFINED;
        logMessage(`minimized: ${window.get_id()} [${window.get_wm_class()}]`);
        let currentTime = global.get_current_time();
        Mainloop.timeout_add(TIMEOUT, () => {
            if (!window || window._maximizeToWorkspaceState !== STATE_MINIMIZED) {
                return;
            }
            if (!window.minimized) {
                return;
            }
            // re-resolve the workspace, it may have shifted after removals
            let currentWorkspace = window.get_workspace();
            if (currentWorkspace.index() === 0) {
                return;
            }
            if (currentWorkspace.list_windows().filter(w => w !== window && !w.is_on_all_workspaces() && !w.minimized).length !== 0) {
                return;
            }
            let mainWorkspace = global.screen.get_workspace_by_index(0);
            logMessage(`minimized (move to main, remove workspace): ${window.get_id()} [${window.get_wm_class()}]`);
            window.change_workspace(mainWorkspace);
            this._refreshWorkspaceNames();
            if (!this._settings.isOpenToExistWorkspace && currentWorkspace.index() > 0 && !currentWorkspace.list_windows().some(w => w.minimized && w !== window)) {
                global.screen.remove_workspace(currentWorkspace, global.get_current_time());
                this._refreshWorkspaceNames();
            }
        });
    },
    _cleanupEmptyWorkspaces: function() {
        try {
            const workspaceManager = global.workspace_manager;
            const activeIndex = workspaceManager.get_active_workspace_index();
            let removed = 0;
            for (let i = workspaceManager.n_workspaces - 1; i > 0; i--) {
                // never remove the workspace the user is currently looking at
                if (i === activeIndex) {
                    continue;
                }
                let ws = workspaceManager.get_workspace_by_index(i);
                // a minimized window still needs its workspace to live on
                if (ws.list_windows().some(w => w.minimized)) {
                    continue;
                }
                if (ws.list_windows().filter(w => !w.is_on_all_workspaces() && !w.minimized).length !== 0) {
                    continue;
                }
                workspaceManager.remove_workspace(ws, global.get_current_time());
                removed++;
            }
            if (removed > 0) {
                this._refreshWorkspaceNames();
                logMessage(`empty workspaces closed: ${removed}`);
            }
        } catch (e) {
            logMessage(`cleanup error: ${e.message}`, true);
        }
    },
    // A workspace can be left behind when a window is destroyed during the
    // TIMEOUT window of _maximize/_unmaximize, or when an app is killed while
    // minimized. This watchdog periodically removes such leftovers.
    _startWatchdog: function() {
        if (this._watchdogID) {
            return;
        }
        this._watchdogID = Mainloop.timeout_add(CLEANUP_INTERVAL, () => {
            this._cleanupEmptyWorkspaces();
            return true;
        });
    },
    _refreshWorkspaceNames: function () {
        if (!this._settings.autoRenameWorkspaces) {
            return;
        }
        const workspaceManager = global.workspace_manager;
        const numberOfWorkspaces = workspaceManager.get_n_workspaces();

        for (let i = 0; i < numberOfWorkspaces; ++i) {
            const currentWorkspace = workspaceManager.get_workspace_by_index(i);
            const windowsList = currentWorkspace.list_windows().filter(w => !w.is_on_all_workspaces());
            if (i === 0) {
                Main.setWorkspaceName(i, 'main');
            } else if (windowsList.length === 1) {
                Main.setWorkspaceName(i, windowsList[0].get_wm_class().toLowerCase());
            } else if (windowsList.length === 0) {
                Main.setWorkspaceName(i, `Workspace ${i + 1}`);
            }
        }
    },
    enable: function() {
        logMessage("Enable");
        Mainloop.timeout_add(2000, () => {
            this._cleanupEmptyWorkspaces();
            return false;
        });
        this._startWatchdog();
        this._openedEventID = global.window_manager.connect("map", Lang.bind(this, this._opened));
        this._sizeChangeEventID = global.window_manager.connect("size-change", Lang.bind(this, this._handleResize));
        this._closedEventID = global.window_manager.connect("destroy", Lang.bind(this, this._closed));
        this._minimizeEventID = global.window_manager.connect("minimize", Lang.bind(this, this._minimized));
    },
    disable: function() {
        if (this._watchdogID) {
            Mainloop.source_remove(this._watchdogID);
            this._watchdogID = 0;
        }
        if (this._minimizeEventID) {
            global.window_manager.disconnect(this._minimizeEventID);
            this._minimizeEventID = 0;
        }
        if (this._openedEventID) {
            global.window_manager.disconnect(this._openedEventID);
            this._openedEventID = 0;
        }
        if (this._sizeChangeEventID) {
            global.window_manager.disconnect(this._sizeChangeEventID);
            this._sizeChangeEventID = 0;
        }
        if (this._closedEventID) {
            global.window_manager.disconnect(this._closedEventID);
            this._closedEventID = 0;
        }
        logMessage("Disable");
    },
    refresh: function () {
        this.disable();
        this.enable();
    }
}

function SettingsMaximizeToWorkspace(uuid) {
    this._init(uuid);
}

SettingsMaximizeToWorkspace.prototype = {
    _init: function(uuid) {
        this.settings = new Settings.ExtensionSettings(this, uuid);

        this.settings.bindProperty(Settings.BindingDirection.IN, "enableLogs", "enableLogs", function() {
        });

        this.settings.bindProperty(Settings.BindingDirection.IN, "isOpenToExistWorkspace", "isOpenToExistWorkspace", function() {
            if (!maximizeToWorkspace) {
                return;
            }
            logMessage(`setting isOpenToExistWorkspace toggled`);
            maximizeToWorkspace.refresh();
        });

        this.settings.bindProperty(Settings.BindingDirection.IN, "autoCleanupWorkspaces", "autoCleanupWorkspaces", function() {
        });

        this.settings.bindProperty(Settings.BindingDirection.IN, "useIgnoreList", "useIgnoreList", function() {
        });

        this.settings.bindProperty(Settings.BindingDirection.IN, "ignoreAppsList", "ignoreAppsList", function() {
        });

        this.settings.bindProperty(Settings.BindingDirection.IN, "autoRenameWorkspaces", "autoRenameWorkspaces", function() {
            if (!maximizeToWorkspace) {
                return;
            }
            logMessage(`setting autoRenameWorkspaces toggled`);
            maximizeToWorkspace.refresh();
        });
    }
}

function init(metadata) {
    settings = new SettingsMaximizeToWorkspace(metadata.uuid);
    maximizeToWorkspace = new MaximizeToWorkspace(settings);
}

function enable() {
    maximizeToWorkspace.enable();
}

function disable() {
    maximizeToWorkspace.disable();
}
