import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Compute the pixel rect for a single cell in a grid laid over a work area.
 * Last column/row absorbs rounding remainder so tiles cover the full area.
 */
export function computeCellRect(workArea, cols, rows, col, row) {
    const cellW = Math.floor(workArea.width / cols);
    const cellH = Math.floor(workArea.height / rows);

    const x = workArea.x + col * cellW;
    const y = workArea.y + row * cellH;
    const w = (col === cols - 1) ? workArea.width  - col * cellW : cellW;
    const h = (row === rows - 1) ? workArea.height - row * cellH : cellH;

    return {x, y, width: w, height: h};
}

/**
 * Snap a window to an exact rect. Handles validation, unmaximize, and
 * the Mutter size-increment workaround. Returns true if the window was
 * actually moved, false if it was filtered out.
 *
 * @param {Meta.Window} win
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {object} [settings] - reserved for animation options (phase 5)
 */
export function snapWindow(win, rect, settings = null) {
    // Skip non-normal windows, transients, dialogs, and minimized windows
    if (win.get_window_type() !== Meta.WindowType.NORMAL) return false;
    if (win.get_transient_for() !== null) return false;
    if (win.is_attached_dialog()) return false;
    if (win.minimized) return false;

    // Unmaximize before tiling (API changed in GNOME 49)
    if (win.maximizedHorizontally || win.maximizedVertically) {
        if (typeof win.set_unmaximize_flags === 'function') {
            // GNOME 49+: unmaximize() takes no flags
            win.set_unmaximize_flags(Meta.MaximizeFlags.BOTH);
            win.unmaximize();
        } else {
            // GNOME 45-48: flags passed directly
            win.unmaximize(Meta.MaximizeFlags.BOTH);
        }
    }

    // Native GNOME crossfade animation via _prepareAnimationInfo.
    // Triggers only when: extension animation is enabled, GNOME global
    // animations are on, and the internal API exists. Falls back gracefully
    // to an instant snap otherwise.
    if (settings
        && settings.get_boolean('animation-enabled')
        && St.Settings.get().enable_animations
        && typeof Main.wm._prepareAnimationInfo === 'function') {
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

    // Workaround: Mutter's constrain_size_increments() in constraints.c
    // recalculates position using resize gravity after adjusting dimensions
    // for size-increment hints, overriding our requested coordinates during
    // combined move+resize. Affects apps with character-cell size hints:
    // gnome-terminal, gVim, Emacs, xterm, urxvt. A standalone move_frame()
    // bypasses this because pure moves skip the constraint pipeline.
    // Ecosystem-standard fix (gTile, Material Shell, Forge, PaperWM).
    // Not fixed in Mutter 46-49. See: https://github.com/gTile/gTile/issues/176
    win.move_frame(true, rect.x, rect.y);
    win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);

    return true;
}
