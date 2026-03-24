# WindowBoard: Setup, Testing, and Everything We Learned

## What WindowBoard Is

A GNOME Shell extension that places windows at grid positions via direct keyboard shortcuts. One keypress = one specific screen position. No cycling, no overlays, no directional navigation.

Three layouts, 16 keybindings total:

- **Quadrants (2x2)**: 4 screen corners
- **Horizontal strips (1x4)**: 4 full-width rows
- **Eighths (4x2)**: 8 cells (4 columns, 2 rows)


## Current State

The extension is fully built and installed (symlinked). It has NOT been enabled yet because that requires a GNOME Shell restart, which on Wayland means logging out and back in.

### Files

```
~/Projects/WindowBoard/
  metadata.json          - GNOME 49 extension metadata (uuid: windowboard@windowboard.dev)
  extension.js           - Core logic, ~85 lines
  schemas/
    *.gschema.xml        - 16 keybinding definitions with defaults
    gschemas.compiled    - Compiled binary (already built)
  scripts/
    install.sh           - Symlinks project dir into GNOME extensions path
    uninstall.sh         - Removes the symlink
  todo/
    (this file)
```

Symlink is in place:
```
~/.local/share/gnome-shell/extensions/windowboard@windowboard.dev -> ~/Projects/WindowBoard
```


## First-Time Activation Steps

1. Disable Put Windows first (its quadrant keys conflict with ours):
   ```
   gnome-extensions disable putWindow@clemens.lab21.org
   ```

2. Log out and back in (required on Wayland for new extensions).

3. Enable WindowBoard:
   ```
   gnome-extensions enable windowboard@windowboard.dev
   ```

4. Test the quadrant keys (Ctrl+Super+A/S/Z/X) -- these should work identically to Put Windows.

5. Test strips (Super+Alt+1/Q/A/Z) and eighths (Ctrl+Super+Alt+Q/W/E/R/A/S/D/F).


## After the First Logout: Iterating Without Logging Out

Once the extension is loaded, code changes to `extension.js` can be picked up by toggling:
```
gnome-extensions disable windowboard@windowboard.dev && gnome-extensions enable windowboard@windowboard.dev
```

This works because the symlink means GNOME reads source files from `~/Projects/WindowBoard/` directly.

**Exception**: changes to the GSettings schema XML require recompiling and a full logout/login:
```
glib-compile-schemas ~/Projects/WindowBoard/schemas/
# then log out/in
```


## Testing in a Nested Session (No Logout)

Install the mutter devkit:
```
sudo dnf install mutter-devel
```

Launch a sandboxed GNOME Shell in a window:
```
dbus-run-session -- gnome-shell --devkit --wayland
```

Inside the nested session, enable the extension and test. This does NOT affect the real desktop -- it's a sandbox for verifying that the extension loads, keybindings register, and windows tile correctly.

For verbose logging in the nested session:
```
G_MESSAGES_DEBUG=all SHELL_DEBUG=all dbus-run-session -- gnome-shell --devkit --wayland
```


## Viewing Logs / Debugging

Extension errors show up in the journal:
```
journalctl _COMM=gnome-shell -f -o cat
```

Interactive debugger (Looking Glass): press Alt+F2, type `lg`, press Enter.
- "Extensions" tab shows load status and errors
- "Evaluator" tab is a JS REPL where you can test API calls

Logging from extension code uses the `console` API:
- `console.log()` -- general info
- `console.warn()` -- warnings
- `console.error()` -- errors


## Default Keybindings

### Quadrants (2x2 grid) -- Ctrl+Super

Keyboard layout mirrors screen positions:
```
A (top-left)     S (top-right)
Z (bottom-left)  X (bottom-right)
```

### Horizontal Strips (1x4 grid) -- Super+Alt

Vertical column of keys mirrors vertical screen strips:
```
1  -> top 25%
Q  -> upper-middle 25%
A  -> lower-middle 25%
Z  -> bottom 25%
```

### Eighths (4x2 grid) -- Ctrl+Super+Alt

Two keyboard rows mirror two screen rows:
```
Q  W  E  R  -> top-left, top-2nd, top-3rd, top-right
A  S  D  F  -> bottom-left, bottom-2nd, bottom-3rd, bottom-right
```


## Changing Keybindings

All keybindings are stored in dconf and fully reconfigurable.

Dump current settings:
```
dconf dump /org/gnome/shell/extensions/windowboard/
```

Change a specific binding:
```
dconf write /org/gnome/shell/extensions/windowboard/quad-nw "['<Control><Super>a']"
```

Unbind a key (empty array):
```
dconf write /org/gnome/shell/extensions/windowboard/strip-1 "@as []"
```

Reset all to defaults:
```
dconf reset -f /org/gnome/shell/extensions/windowboard/
```

### Key name syntax

- Modifiers: `<Super>`, `<Control>`, `<Alt>`, `<Shift>`
- Letter keys: lowercase (`a`, `q`, `z`)
- Number keys: `1`, `2`, etc.
- Numpad: `KP_1` through `KP_9`
- Arrows: `Left`, `Right`, `Up`, `Down`
- Combined: `<Control><Super>a`, `<Super><Alt>1`
- Always use modifier combos. Bare keys (no modifier) become global interceptors and break normal typing.


## Architecture Decisions and Why

### Data-driven position table

All 16 positions are defined in a single `POSITIONS` array:
```javascript
['quad-nw', 2, 2, 0, 0]  // [settings-key, grid-cols, grid-rows, cell-col, cell-row]
```

Adding a new layout (e.g., thirds, sixths) means adding entries to this array and corresponding keybinding keys to the schema. No other code changes needed.

### move_frame() before move_resize_frame()

gTile, Forge, and PaperWM all call `move_frame()` before `move_resize_frame()`. This is a workaround for a known Mutter bug where `move_resize_frame()` alone only resizes but doesn't reposition certain apps (gnome-terminal, gVim). The extra call is harmless for apps that don't have this bug.

### GNOME 49 unmaximize pattern

GNOME 49 removed the flags parameter from `unmaximize()`. The correct pattern is:
```javascript
win.set_unmaximize_flags(Meta.MaximizeFlags.BOTH);
win.unmaximize();
```

The old `win.unmaximize(Meta.MaximizeFlags.BOTH)` crashes on GNOME 49.

### user_op = true

The first parameter to `move_frame()` and `move_resize_frame()` indicates whether the operation is user-initiated. We use `true` because:
- The action IS user-initiated (keyboard shortcut)
- gTile and Forge both use `true` for keyboard-triggered tiling
- `false` (programmatic) causes the WM to enforce extra constraints that can interfere with precise positioning

### Window filtering

We skip:
- Non-NORMAL window types (menus, tooltips, splashes, docks)
- Transient windows (child/popup windows attached to a parent)
- Attached dialogs
- Minimized windows

### session-modes: ["user"]

The extension only runs when the desktop is unlocked. On screen lock, GNOME calls `disable()` which removes all keybindings. On unlock, `enable()` re-registers them. This is the standard safe pattern that avoids the lock/unlock crash bug that plagues gTile.


## Why Not Existing Extensions

We investigated all major alternatives before building this:

| Extension | Per-tile keybindings? | Lock/unlock safe? | Verdict |
|---|---|---|---|
| Put Windows (was using) | Yes, but corners only | Yes | Cannot do strips or eighths |
| gTile | Yes, 30 presets | **No** -- breaks on lock/unlock (#455) | Dealbreaker |
| Tiling Shell | No, directional only | Yes | Wrong keybinding model |
| Tiling Assistant | No, directional only | Yes | Wrong keybinding model |

WindowBoard fills the gap: per-tile direct keybindings with arbitrary grid layouts, and clean lock/unlock behavior.


## GNOME 49 API Reference (Quick Cheat Sheet)

### Imports
```javascript
import Shell from 'gi://Shell';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
```

### Key APIs
```javascript
// Get focused window
const win = global.display.focus_window;

// Check window type
win.get_window_type() === Meta.WindowType.NORMAL

// Work area (excludes panels, docks)
const work = win.get_work_area_current_monitor();
// work.x, work.y, work.width, work.height

// Unmaximize (GNOME 49 pattern)
win.set_unmaximize_flags(Meta.MaximizeFlags.BOTH);
win.unmaximize();

// Move and resize
win.move_frame(true, x, y);
win.move_resize_frame(true, x, y, width, height);

// Check maximized state
win.is_maximized()           // true if both axes
win.maximizedHorizontally    // boolean
win.maximizedVertically      // boolean

// Register keybinding (settings key must match GSettings schema)
Main.wm.addKeybinding('key-name', settings, Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL, handler);
Main.wm.removeKeybinding('key-name');
```

### GNOME 49 breaking changes to be aware of
- `Meta.Rectangle` removed -- use `Mtk.Rectangle` (import from `gi://Mtk`) if you need to construct rectangles
- `maximize()` / `unmaximize()` take no parameters
- `get_maximized()` removed -- use `is_maximized()`
- `Clutter.ClickAction` removed -- use `Clutter.ClickGesture`
- Nested testing: `--nested` removed, use `--devkit`


## Future Ideas

- Gap/spacing between tiled windows (add a `gap` integer setting)
- Prefs UI (prefs.js) for visual keybinding configuration
- Multi-monitor awareness (move between monitors, per-monitor layouts)
- Custom user-defined grids (arbitrary NxM with keybinding per cell)
- Spanning multiple cells (e.g., top-left 2 cells of a 4x2 grid)
- Animation on tile (animate the window clone, snap the real window)
- Publish to extensions.gnome.org
