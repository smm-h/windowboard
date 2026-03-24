import Shell from 'gi://Shell';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {snapWindow, computeCellRect} from './snapper.js';
import {BoardMode} from './board.js';

// Each position: [settings-key, grid-cols, grid-rows, cell-col, cell-row]
// Grid is 0-indexed. Cell (0,0) is top-left.
const POSITIONS = [
    // Quadrants: 2x2 grid
    ['quad-nw', 2, 2, 0, 0],
    ['quad-ne', 2, 2, 1, 0],
    ['quad-sw', 2, 2, 0, 1],
    ['quad-se', 2, 2, 1, 1],

    // Horizontal strips: 1x4 grid (full-width rows)
    ['strip-1', 1, 4, 0, 0],
    ['strip-2', 1, 4, 0, 1],
    ['strip-3', 1, 4, 0, 2],
    ['strip-4', 1, 4, 0, 3],

    // Horizontal eighths: 4x2 grid (4 columns, 2 rows)
    ['eighth-r1c1', 4, 2, 0, 0],
    ['eighth-r1c2', 4, 2, 1, 0],
    ['eighth-r1c3', 4, 2, 2, 0],
    ['eighth-r1c4', 4, 2, 3, 0],
    ['eighth-r2c1', 4, 2, 0, 1],
    ['eighth-r2c2', 4, 2, 1, 1],
    ['eighth-r2c3', 4, 2, 2, 1],
    ['eighth-r2c4', 4, 2, 3, 1],
    // Vertical strips: 4x1 grid (full-height columns)
    ['vstrip-1', 4, 1, 0, 0],
    ['vstrip-2', 4, 1, 1, 0],
    ['vstrip-3', 4, 1, 2, 0],
    ['vstrip-4', 4, 1, 3, 0],
    // Vertical eighths: 2x4 grid (2 columns, 4 rows)
    ['veighth-r1c1', 2, 4, 0, 0],
    ['veighth-r1c2', 2, 4, 1, 0],
    ['veighth-r2c1', 2, 4, 0, 1],
    ['veighth-r2c2', 2, 4, 1, 1],
    ['veighth-r3c1', 2, 4, 0, 2],
    ['veighth-r3c2', 2, 4, 1, 2],
    ['veighth-r4c1', 2, 4, 0, 3],
    ['veighth-r4c2', 2, 4, 1, 3],
];

export default class WindowBoardExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._bindings = [];

        for (const [key, cols, rows, col, row] of POSITIONS) {
            this._bindings.push(key);
            Main.wm.addKeybinding(
                key,
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL,
                () => this._tileWindow(cols, rows, col, row)
            );
        }

        // Board Mode
        try {
            this._board = new BoardMode();
            this._board.enable(this._settings);
            Main.wm.addKeybinding(
                'board-mode-toggle',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL,
                () => this._board.toggle()
            );
        } catch (e) {
            console.error(`[WindowBoard] Board Mode init failed: ${e.message}`);
            console.error(e.stack);
        }
    }

    disable() {
        // Board Mode
        this._board.disable();
        Main.wm.removeKeybinding('board-mode-toggle');
        this._board = null;

        for (const key of this._bindings) {
            Main.wm.removeKeybinding(key);
        }
        this._bindings = [];
        this._settings = null;
    }

    _tileWindow(cols, rows, col, row) {
        const win = global.display.focus_window;
        if (!win) return;
        const workArea = win.get_work_area_current_monitor();
        const rect = computeCellRect(workArea, cols, rows, col, row);
        snapWindow(win, rect, this._settings);
    }
}
