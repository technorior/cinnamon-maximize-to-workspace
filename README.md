# Cinnamon Maximize to Workspace

Puts windows in a new workspace when maximized.

This fork extends the original extension to bring the Cinnamon window
management experience close to **macOS Spaces**: every fullscreen app gets
its own dedicated workspace, and that workspace is cleaned up automatically
as soon as the app leaves it — no orphaned workspaces left behind.

# Screencast

![](assets/screencast.gif)

# Features

## Original (upstream)

- A window that is maximized moves to a new dedicated workspace.
- Unmaximizing a window returns it to its previous workspace and removes
  the dedicated one.
- Workspaces can be renamed automatically after the app that occupies them.

## Added in this fork

- **macOS-like app workspaces.** Maximizing an app gives it a workspace of
  its own; the workspace is named after the app, just like Spaces are named
  after the fullscreen app on macOS.
- **New windows always open on the main workspace.** A regular (non-maximized)
  window never spawns on top of a dedicated app workspace — it is moved to
  the `main` workspace, and the focus follows it there.
- **Minimize behaves like macOS "Hide".** Minimizing a window that owns a
  dedicated workspace parks it on the `main` workspace and removes the
  now-empty one. Restoring the window from the panel brings it back on
  `main`; maximizing it again allocates a fresh workspace.
- **No orphaned workspaces on app close.** The workspace is removed even
  when the app is killed from a task manager while minimized (the destroyed
  window is excluded from the emptiness check).
- **Workspace cleanup watchdog.** Every 3 seconds, leftover empty workspaces
  (except `main` and the currently active one) are removed, so no workspace
  can linger after races between window events and the internal timeout.
- **Race-safe transitions.** Workspace emptiness and existence are re-checked
  after the internal 400 ms timeout, so windows destroyed mid-transition no
  longer leave empty workspaces behind.
- **Ignore list.** Dropdown terminals (Guake, Yakuake, Tilda), docks and
  panels that self-maximize are never moved to a dedicated workspace.
  The list is configurable (`useIgnoreList` / `ignoreAppsList` settings,
  case-insensitive substrings or regexps on `WM_CLASS`).

# Settings

| Setting | Description |
|---|---|
| `isOpenToExistWorkspace` | Reuse the first empty workspace instead of always appending a new one |
| `autoRenameWorkspaces` | Name workspaces after the app that occupies them (`main` for the first one) |
| `autoCleanupWorkspaces` | Remove all empty workspaces (except the first) right after Cinnamon starts |
| `useIgnoreList` / `ignoreAppsList` | Apps that are never moved to a dedicated workspace |
| `enableLogs` | Verbose logging to Looking Glass (Alt+F2 → `looking-glass`) |

# Installation

```
git clone https://github.com/technorior/cinnamon-maximize-to-workspace ~/.local/share/cinnamon/extensions/cinnamon-maximize-to-workspace@pvaviloff
```

Open Cinnamon **System Settings** and go to the **Extensions** section.

Go to the **Manage** tab, select the extension and then use the **+** button to enable the extension.

# Updating

```
cd ~/.local/share/cinnamon/extensions/cinnamon-maximize-to-workspace@pvaviloff
git pull
```

Then reload Cinnamon (Alt+F2 → `r` on X11, or log out and back in on Wayland).

# Credits

Based on [cinnamon-maximize-to-workspace](https://github.com/pvaviloff/cinnamon-maximize-to-workspace) by pvaviloff.
