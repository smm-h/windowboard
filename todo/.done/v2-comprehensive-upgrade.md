# WindowBoard v2: Comprehensive Upgrade

## Overview

A major upgrade to WindowBoard adding: new layouts and keybinds, Board Mode (visual drag-to-snap tiling), animation, a preferences GUI, and GNOME 45-50 compatibility.

Two-tier tiling system:
- **Direct keybinds**: instant snap to hardcoded grids (power users, muscle memory)
- **Board Mode**: visual grid overlay with drag-to-snap (custom layouts, visual placement)

Both work simultaneously and independently.

---

## 1. New Layouts and Keybindings

### Context

The current extension has 16 keybindings across 3 layouts. We're adding 2 new layouts (vertical strips and vertical eighths) and reassigning all keybinds for consistency.

### New Layout Table (24 keybindings total)

| Layout | Grid | Modifier | Keys (spatial) |
|---|---|---|---|
| Quadrants | 2x2 | Ctrl+Super | A S / Z X |
| Vertical Strips | 4x1 | Alt+Super | Z X C V (left to right) |
| Horizontal Strips | 1x4 | Ctrl+Alt | 1 Q A Z (top to bottom) |
| H-Eighths | 4x2 | Ctrl+Shift+Super | A S D F / Z X C V |
| V-Eighths | 2x4 | Ctrl+Alt+Shift+Super | 1 2 / Q W / A S / Z X |

### Changes Required

- **extension.js**: Update `POSITIONS` array with new entries for vstrips (4x1 grid) and v-eighths (2x4 grid). Update existing entries with new GSettings key names if modifiers change.
- **gschema.xml**: Add 8 new keybinding keys (4 for vstrips, 4 for v-eighths -- wait, v-eighths has 8 keys). Total: add schema keys for vstrip-1 through vstrip-4 and veighth-r1c1 through veighth-r4c2 (or similar naming). Update default values for all existing keys to match new modifier combos.
- **Recompile schemas**: `glib-compile-schemas schemas/` after XML changes. Requires logout/login.

### Effort

Low. Purely data-driven: add entries to POSITIONS array and schema XML. No logic changes.

---

## 2. GNOME 45-50 Compatibility

### Context

Currently pinned to GNOME 49 only (`"shell-version": ["49"]`). The core APIs (`addKeybinding`, `move_resize_frame`, `move_frame`, `Meta.KeyBindingFlags`, `Shell.ActionMode`) are stable across 45-50. The only breaking change is the maximize/unmaximize API in GNOME 49.

### Changes Required

- **metadata.json**: Change `"shell-version"` to `["45", "46", "47", "48", "49", "50"]`.
- **extension.js**: Add runtime feature detection for maximize/unmaximize:
  - GNOME 45-48: `win.unmaximize(Meta.MaximizeFlags.BOTH)`
  - GNOME 49+: `win.set_unmaximize_flags(Meta.MaximizeFlags.BOTH); win.unmaximize();`
  - Detection: `typeof win.set_unmaximize_flags === 'function'`
- **Testing**: Ideally test in nested sessions for GNOME 45 and 50 to verify. At minimum, test on the host (49) and trust the API stability research.

### Effort

Very low. One version guard around 4 lines of code.

---

## 3. Animation

### Context

Currently windows jump instantly. We want smooth GNOME-native crossfade animation using Mutter's internal `_prepareAnimationInfo()` pipeline (same animation as maximize/unmaximize). This is the approach used by Tiling Shell and has been stable across GNOME 42-49.

### Design Decisions

- Animation toggle and duration stored in **GSettings** (boolean `animation-enabled`, uint `animation-duration-ms`)
- Use `Main.wm._prepareAnimationInfo()` to trigger GNOME's native crossfade
- Respect global `St.Settings.get().enable_animations` (if user disabled system animations, skip ours too)
- Graceful fallback: if `_prepareAnimationInfo` is unavailable (future GNOME version removes it), fall back to instant snap silently

### Changes Required

- **gschema.xml**: Add `animation-enabled` (boolean, default true) and `animation-duration` (uint, default 200) keys.
- **extension.js**: Before calling `move_resize_frame()`, check animation settings and call `_prepareAnimationInfo()` if enabled. Wrap in try/catch or guard with `typeof Main.wm._prepareAnimationInfo === 'function'`.
- **prefs.js**: Adw.SwitchRow for toggle, Adw.SpinRow or Gtk.Scale for duration (see section 5).

### Implementation Pattern

```javascript
_tileWindow(cols, rows, col, row) {
    // ... existing window filtering and unmaximize logic ...

    const stSettings = St.Settings.get();
    const animEnabled = this._settings.get_boolean('animation-enabled')
        && stSettings.enable_animations;

    if (animEnabled && typeof Main.wm._prepareAnimationInfo === 'function') {
        const actor = win.get_compositor_private();
        if (actor) {
            actor.remove_all_transitions();
            Main.wm._prepareAnimationInfo(
                global.windowManager,
                actor,
                win.get_frame_rect().copy(),
                Meta.SizeChange.UNMAXIMIZE
            );
        }
    }

    win.move_frame(true, x, y);
    win.move_resize_frame(true, x, y, w, h);
}
```

### Effort

Low-medium. ~20 lines of logic + schema keys + prefs UI widget.

---

## 4. Board Mode (Visual Drag-to-Snap)

### Context

A visual grid overlay activated by `Super+W` that lets users drag windows into grid cells. Non-modal interaction: the grid is passive, the user drags windows normally, and snap zones trigger preview highlights. This is the largest feature in the upgrade.

### UX Specification

**Activation:**
- `Super+W` toggles Board Mode on/off (configurable via GSettings + prefs)
- Grid appears on whichever monitor the cursor is on
- Default grid on first use: 2x2 (quadrants)
- Grid state (line positions, column/row counts) persists in GSettings between sessions

**Grid editing (when NOT dragging a window):**
- `pushModal` with `Shell.ActionMode.NORMAL` captures digit keys while allowing other keybinds (Ctrl+Super+A, Alt+Tab, etc.) to still work
- `2`-`9` sets column count (evenly spaced)
- `Alt+2` through `Alt+9` sets row count (evenly spaced)
- Mouse drag on grid lines repositions them for unequal splits
- Lines snap to common percentages: 25%, 33%, 50%, 66%, 75%
- `Escape` or `Super+W` exits Board Mode

**Window snapping (while dragging a window):**
- GNOME fires `grab-op-begin` when user starts dragging a window
- Extension tracks cursor position via polling (`GLib.timeout_add`, ~16ms / 60fps)
- When cursor enters the center 10% of a cell (minimum 32x32px), that cell's border/outline highlights
- Releasing the mouse inside a snap zone snaps the window to that cell (with animation)
- Releasing outside any snap zone drops the window normally
- When drag ends (`grab-op-end`), stop cursor tracking, clear highlights, re-enable line interactivity

**No multi-cell spanning** for now (can be added later as a separate todo).

### Architecture

```
BoardOverlay (per-monitor St.Widget, added via addChrome -- below windows)
 |-- GridLine[] (St.Widget actors, reactive when not dragging a window)
 |-- InfoLabel (St.Label, subtle "Super+W to close" text)

SnapHighlight (St.Widget, added via addTopChrome -- above windows)
 |-- Shows cell border/outline when cursor enters snap zone
```

Two-layer approach:
- Grid lines sit BELOW windows (`addChrome`) so windows can be dragged over them
- Snap highlight sits ABOVE windows (`addTopChrome`) so the preview is always visible

### Components

**GridModel** (pure data, no UI):
- `verticalLines: number[]` -- positions as percentages 0.0-1.0
- `horizontalLines: number[]` -- positions as percentages 0.0-1.0
- `getCellAt(col, row) -> {x, y, w, h}` -- absolute pixel rect
- `getSnapZone(col, row) -> {x, y, w, h}` -- center 10%, min 32px
- `hitTestSnapZones(cursorX, cursorY) -> cell | null`
- Persist to / restore from GSettings (store as string arrays of floats)

**BoardOverlay** (UI):
- Per-monitor `St.Widget` added via `Main.layoutManager.addChrome()`
- Positioned at work area (respects panels/docks)
- Creates/destroys `GridLine` actors when column/row count changes
- Manages `pushModal`/`popModal` for digit key capture

**GridLine** (draggable actor):
- Thin `St.Widget` (2px wide/tall, bright color)
- Thickens to 4px on hover to indicate grabbability
- Draggable via manual `vfunc_button_press_event` / `vfunc_motion_event` / `vfunc_button_release_event`
- Uses `global.stage.grab(this)` during drag for reliable event delivery outside actor bounds
- Constrained movement: vertical lines only move horizontally, horizontal lines only move vertically
- Snaps to nearest percentage point on release (25%, 33%, 50%, etc.)

**InputManager** (event routing):
- On Board Mode enter: `Main.pushModal(overlay, { actionMode: Shell.ActionMode.NORMAL })`
- Routes digit keypress events to GridModel (set columns/rows)
- On Board Mode exit: `Main.popModal(grab)`

**DragTracker** (window drag monitoring):
- Connects to `global.display.connect('grab-op-begin', ...)` -- only for `Meta.GrabOp.MOVING`
- On drag start: disable line interactivity, start cursor polling
- Polls `global.get_pointer()` every ~16ms via `GLib.timeout_add`
- Hit-tests cursor against all cell snap zones
- Updates SnapHighlight position/visibility
- On drag end (`grab-op-end`): snap window if hovering a cell, stop polling, re-enable lines

**SnapHighlight** (preview overlay):
- `St.Widget` added via `Main.layoutManager.addTopChrome()` (above windows)
- Styled as border/outline only (no fill) -- e.g., 2px solid blue border
- Positioned to match the hovered cell's bounds
- Invisible by default, shown/hidden based on DragTracker hit-test results

**WindowSnapper** (reusable):
- Shared between direct keybinds and Board Mode
- `snapWindow(win, {x, y, w, h})` -- handles unmaximize, animation, move_frame + move_resize_frame
- Contains the version guard for GNOME 45-48 vs 49+ maximize API
- Contains the move_frame workaround with comment linking to Mutter bug

### Modal Behavior During Board Mode

Using `pushModal` with `Shell.ActionMode.NORMAL` means:
- Digit keys are captured by the overlay (for grid editing)
- All other keybinds (Ctrl+Super+A for direct tiling, Alt+Tab, etc.) still work
- When a window drag starts (`grab-op-begin`), we `popModal` temporarily so the drag works, then `pushModal` again after `grab-op-end`
- Actually: window drags are initiated by the user clicking a title bar, which happens BEFORE the grab-op. Since we're in a modal, the click might be captured by the overlay. We need to handle this carefully.

**Critical issue to solve:** When `pushModal` is active, clicks on window title bars may be intercepted by the overlay. Solutions:
- Option A: Don't use `pushModal` at all. Use a `key-press-event` handler on `global.stage` instead. Less reliable but avoids the click-interception problem.
- Option B: Use `pushModal` but with the overlay positioned only over the work area, not covering title bars. Problematic because title bars are within the work area.
- Option C: Use `pushModal`, but when the user clicks somewhere that isn't a grid line, `popModal`, let the click through, re-`pushModal` after a short delay. Hacky.
- Option D: Register digit keybindings (Super+2 through Super+9, Super+Alt+2-9) via `addKeybinding` while Board Mode is active, instead of using pushModal at all. Most GNOME-native, no modal needed, but requires temporary GSettings keys.

**Recommendation:** Investigate Option A first (global stage key handler). If unreliable, fall back to Option D (temporary keybindings). The pushModal approach has a fundamental conflict with wanting the user to interact with windows normally.

### GSettings Keys for Board Mode

- `board-mode-keybinding` (type `as`, default `['<Super>w']`) -- toggle keybind
- `board-grid-columns` (type `u`, default `2`) -- last-used column count
- `board-grid-rows` (type `u`, default `2`) -- last-used row count
- `board-vertical-lines` (type `as`, default `['0.5']`) -- vertical line positions as percentage strings
- `board-horizontal-lines` (type `as`, default `['0.5']`) -- horizontal line positions as percentage strings

### Edge Cases

| Scenario | Behavior |
|---|---|
| User drags a dialog/transient into a snap zone | Ignore -- only snap `Meta.WindowType.NORMAL` windows |
| User drags a window from another monitor into a cell | Snap works -- use the grid's monitor work area for positioning |
| User resizes (not moves) a window | Ignore -- only track `Meta.GrabOp.MOVING`, not `RESIZING_*` |
| Monitor configuration changes while Board Mode is on | Destroy and recreate overlay for new monitor geometry. Connect to `Meta.MonitorManager 'monitors-changed'` signal. |
| Extension disabled while Board Mode is on | `disable()` must: pop any modal, remove all timeout sources, disconnect all signals, remove chrome actors, destroy all widgets |
| User presses Super+W while dragging a window | Ignore -- don't toggle Board Mode during a grab operation |
| Screen locks while Board Mode is on | GNOME calls `disable()` due to `session-modes: ["user"]`, which cleans up everything. On unlock, `enable()` re-registers keybinds but Board Mode is off (user must press Super+W again). |

### Effort

High. This is the largest feature. Estimated components:
- GridModel: ~60 lines
- BoardOverlay: ~80 lines
- GridLine (draggable): ~60 lines
- DragTracker: ~50 lines
- SnapHighlight: ~30 lines
- InputManager: ~40 lines
- WindowSnapper (refactored from existing _tileWindow): ~40 lines
- GSettings keys + schema: ~20 lines XML
- Signal management + cleanup: ~30 lines
- Total: ~400 lines of new code

---

## 5. Preferences GUI (prefs.js)

### Context

Currently all configuration is via `dconf`/`gsettings` CLI. We need a preferences window using Adw (libadwaita) widgets.

### Design

Adw.PreferencesWindow with the following groups:

**Group 1: Layouts**
- Toggle switch per layout (enable/disable quadrants, vstrips, hstrips, h-eighths, v-eighths)
- Each layout row shows its modifier combo and can be expanded to reassign individual keybindings

**Group 2: Board Mode**
- Toggle key configuration (default Super+W)
- Default grid size (columns x rows spinners)

**Group 3: Animation**
- Enable/disable toggle (Adw.SwitchRow bound to `animation-enabled`)
- Duration slider or spin row (Adw.SpinRow bound to `animation-duration`, range 50-500ms)

**Group 4: Backup**
- Export button: runs `dconf dump /org/gnome/shell/extensions/windowboard/` and saves to a file via Gtk.FileDialog
- Import button: reads a file and runs `dconf load`

### Changes Required

- **New file**: `prefs.js` in the project root
- **gschema.xml**: Add keys for layout enable/disable toggles (5 booleans)
- **extension.js**: Check layout enable/disable settings before registering keybindings
- **metadata.json**: No changes needed (prefs.js is auto-detected)

### Effort

Medium. Adw widget binding is straightforward but keybinding reassignment UI requires more work (custom widget or using Gtk.ShortcutLabel + capture dialog). Could start with just animation + layout toggles and add keybinding reassignment later.

---

## 6. move_frame Workaround Documentation

### Context

The `move_frame()` + `move_resize_frame()` double-call is a workaround for a Mutter bug where `move_resize_frame()` alone fails to reposition windows that have size increment hints (gnome-terminal, gVim, Emacs, xterm, urxvt). The bug is in `constrain_size_increments()` in Mutter's `constraints.c`, where gravity-based position recalculation overrides explicitly requested coordinates. NOT fixed as of Mutter 49. All major tiling extensions use this workaround.

### Changes Required

- **extension.js**: Add a clear comment block above the `move_frame` call explaining:
  - What the bug is (size increment hints cause position override)
  - Which apps are affected (gnome-terminal, gVim, Emacs, xterm, urxvt)
  - That this is the ecosystem-standard workaround (gTile #176, Material Shell #643, Forge #119)
  - That it has NOT been fixed in Mutter 46-49
  - Link to gTile issue: https://github.com/gTile/gTile/issues/176

### Effort

Trivial. Comment-only change.

---

## Implementation Order

Recommended sequence (each item is independently committable):

1. **move_frame workaround documentation** (trivial, commit immediately)
2. **GNOME 45-50 compatibility** (very low effort, one version guard)
3. **New layouts and keybindings** (low effort, data-driven)
4. **Refactor _tileWindow into WindowSnapper** (low effort, prep for animation + Board Mode)
5. **Animation** (low-medium effort, depends on WindowSnapper)
6. **Board Mode** (high effort, largest feature, depends on WindowSnapper)
7. **Preferences GUI** (medium effort, can be done in parallel with Board Mode)

Items 1-3 can be done in one session. Items 4-5 in another. Item 6 is a multi-session effort. Item 7 can happen anytime after schema keys are defined.

---

## Technical References

### APIs (stable across GNOME 45-50)

- `Main.wm.addKeybinding(key, settings, flags, mode, handler)`
- `Main.wm.removeKeybinding(key)`
- `Meta.Window.move_frame(user_op, x, y)`
- `Meta.Window.move_resize_frame(user_op, x, y, w, h)`
- `Meta.Window.get_work_area_current_monitor()` -> MtkRectangle
- `Meta.Window.get_compositor_private()` -> Clutter.Actor (for animation)
- `Meta.Window.get_frame_rect()` -> MtkRectangle
- `global.display.connect('grab-op-begin', handler)` -- window drag start
- `global.display.connect('grab-op-end', handler)` -- window drag end
- `global.display.connect('notify::focus-window', handler)` -- focus change
- `global.get_pointer()` -> [x, y, mods]
- `Main.layoutManager.addChrome(actor)` -- add overlay below windows
- `Main.layoutManager.addTopChrome(actor)` -- add overlay above windows
- `Main.layoutManager.removeChrome(actor)`
- `Main.layoutManager.monitors` -- array of {x, y, width, height, index}
- `Main.layoutManager.getWorkAreaForMonitor(index)` -> rect
- `Main.pushModal(actor, { actionMode })` -> Clutter.Grab
- `Main.popModal(grab)`
- `St.Settings.get().enable_animations` -- global animation toggle
- `actor.ease({ ...props, duration, mode, onComplete })` -- Clutter animation

### APIs (changed in GNOME 49)

- `win.maximize()` / `win.unmaximize()` -- no flags parameter (was `Meta.MaximizeFlags.BOTH`)
- `win.set_maximize_flags()` / `win.set_unmaximize_flags()` -- new in 49
- `win.is_maximized()` -- replaces removed `win.get_maximized()`
- `Clutter.ClickGesture` -- replaces removed `Clutter.ClickAction`

### Key Sources

- Mutter move_resize_frame bug: https://github.com/gTile/gTile/issues/176
- GNOME 49 porting guide: https://gjs.guide/extensions/upgrading/gnome-shell-49.html
- GNOME 50 porting guide: https://gjs.guide/extensions/upgrading/gnome-shell-50.html
- Tiling Shell animation approach: https://github.com/domferr/tilingshell
- GNOME Shell windowManager.js: https://github.com/GNOME/gnome-shell/blob/main/js/ui/windowManager.js
- Draggable actors (manual vfunc pattern): https://github.com/domferr/tilingshell/blob/main/src/components/editor/slider.ts
- pushModal/popModal: https://github.com/GNOME/gnome-shell/blob/main/js/ui/main.js
