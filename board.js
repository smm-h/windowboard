import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {snapWindow} from './snapper.js';

// Snap percentages for grid-line magnetism
const SNAP_PERCENTAGES = [0.25, 1/3, 0.5, 2/3, 0.75];
const SNAP_THRESHOLD_PX = 15;

// ─── GridModel ───────────────────────────────────────────────────────

class GridModel {
    /**
     * @param {number[]} verticalLines - fractional positions (0-1), excluding edges
     * @param {number[]} horizontalLines - fractional positions (0-1), excluding edges
     */
    constructor(verticalLines, horizontalLines) {
        this.verticalLines = [...verticalLines].sort((a, b) => a - b);
        this.horizontalLines = [...horizontalLines].sort((a, b) => a - b);
    }

    get columns() { return this.verticalLines.length + 1; }
    get rows() { return this.horizontalLines.length + 1; }

    /** Return all cells as {col, row, x, y, width, height} in pixel coordinates. */
    getCells(workArea) {
        const vEdges = [0, ...this.verticalLines, 1];
        const hEdges = [0, ...this.horizontalLines, 1];
        const cells = [];

        for (let r = 0; r < hEdges.length - 1; r++) {
            for (let c = 0; c < vEdges.length - 1; c++) {
                const x = workArea.x + Math.round(vEdges[c] * workArea.width);
                const y = workArea.y + Math.round(hEdges[r] * workArea.height);
                const x2 = workArea.x + Math.round(vEdges[c + 1] * workArea.width);
                const y2 = workArea.y + Math.round(hEdges[r + 1] * workArea.height);
                cells.push({
                    col: c, row: r,
                    x, y,
                    width: x2 - x,
                    height: y2 - y,
                });
            }
        }
        return cells;
    }

    /** Return the snap zone (center 10%, min 32px) for a cell rect. */
    getSnapZone(cell) {
        const zoneW = Math.max(32, Math.round(cell.width * 0.1));
        const zoneH = Math.max(32, Math.round(cell.height * 0.1));
        return {
            x: cell.x + Math.round((cell.width - zoneW) / 2),
            y: cell.y + Math.round((cell.height - zoneH) / 2),
            width: zoneW,
            height: zoneH,
        };
    }

    /** Return the cell whose snap zone contains (cx, cy), or null. */
    hitTest(cx, cy, workArea) {
        const cells = this.getCells(workArea);
        for (const cell of cells) {
            const zone = this.getSnapZone(cell);
            if (cx >= zone.x && cx < zone.x + zone.width &&
                cy >= zone.y && cy < zone.y + zone.height)
                return cell;
        }
        return null;
    }

    /** Build evenly-spaced lines for a given count of divisions. */
    static evenLines(count) {
        const lines = [];
        for (let i = 1; i < count; i++)
            lines.push(i / count);
        return lines;
    }
}

// ─── GridLine (draggable line widget) ────────────────────────────────

const GridLine = GObject.registerClass(
class GridLine extends St.Widget {
    _init(params) {
        const {isVertical, ...widgetParams} = params;
        super._init({
            reactive: true,
            style_class: 'windowboard-gridline',
            ...widgetParams,
        });
        this._isVertical = isVertical;
        this._grab = null;
        this._workArea = null;
        this._onDragEnd = null; // callback: (newFraction) => void
    }

    /** Suppress reactivity during window drags. */
    setInteractive(interactive) {
        this.reactive = interactive;
    }

    vfunc_button_press_event(event) {
        if (!this.reactive) return Clutter.EVENT_PROPAGATE;
        this._grab = global.stage.grab(this);
        return Clutter.EVENT_STOP;
    }

    vfunc_motion_event(event) {
        if (!this._grab) return Clutter.EVENT_PROPAGATE;
        if (!this._workArea) return Clutter.EVENT_PROPAGATE;
        const [mx, my] = global.get_pointer();
        if (this._isVertical) {
            // Constrain to horizontal movement within work area
            const clampedX = Math.max(this._workArea.x,
                Math.min(mx, this._workArea.x + this._workArea.width));
            this.set_position(clampedX, this._workArea.y);
        } else {
            const clampedY = Math.max(this._workArea.y,
                Math.min(my, this._workArea.y + this._workArea.height));
            this.set_position(this._workArea.x, clampedY);
        }
        return Clutter.EVENT_STOP;
    }

    vfunc_button_release_event(event) {
        if (!this._grab) return Clutter.EVENT_PROPAGATE;
        this._grab.dismiss();
        this._grab = null;

        // Compute new fractional position
        let fraction;
        if (this._isVertical) {
            const pos = this.get_position()[0];
            fraction = (pos - this._workArea.x) / this._workArea.width;
        } else {
            const pos = this.get_position()[1];
            fraction = (pos - this._workArea.y) / this._workArea.height;
        }

        // Magnetic snap to common percentages
        for (const pct of SNAP_PERCENTAGES) {
            const pxDist = this._isVertical
                ? Math.abs(fraction * this._workArea.width - pct * this._workArea.width)
                : Math.abs(fraction * this._workArea.height - pct * this._workArea.height);
            if (pxDist < SNAP_THRESHOLD_PX) {
                fraction = pct;
                break;
            }
        }

        fraction = Math.max(0.01, Math.min(0.99, fraction));

        if (this._onDragEnd)
            this._onDragEnd(fraction);

        return Clutter.EVENT_STOP;
    }

    setWorkArea(workArea) {
        this._workArea = workArea;
    }
});

// ─── GridControl (plus-shaped column/row control widget) ─────────────

class GridControl {
    constructor(workArea, onChangeColumns, onChangeRows) {
        // onChangeColumns(delta) -- +1 or -1
        // onChangeRows(delta) -- +1 or -1

        const BUTTON_SIZE = 28;
        const GAP = 2;
        const LABEL_WIDTH = 40;
        const LABEL_HEIGHT = 20;

        // Total widget size: 3 cells wide (button + label + button), 3 cells tall
        const totalW = BUTTON_SIZE + GAP + LABEL_WIDTH + GAP + BUTTON_SIZE;
        const totalH = BUTTON_SIZE + GAP + LABEL_HEIGHT + GAP + BUTTON_SIZE;

        // Center on monitor
        const cx = workArea.x + Math.round((workArea.width - totalW) / 2);
        const cy = workArea.y + Math.round((workArea.height - totalH) / 2);

        this.actor = new St.Widget({
            reactive: true,
            x: cx, y: cy,
            width: totalW, height: totalH,
        });

        // Column label position (center cell)
        const midX = BUTTON_SIZE + GAP;
        const midY = BUTTON_SIZE + GAP;

        // Label showing "3x2" etc.
        this._label = new St.Label({
            text: '2x2',
            x: midX, y: midY,
            width: LABEL_WIDTH, height: LABEL_HEIGHT,
            style_class: 'windowboard-control-label',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.actor.add_child(this._label);

        // Top button (+row)
        this._addButton('+', midX + (LABEL_WIDTH - BUTTON_SIZE) / 2, 0, BUTTON_SIZE, BUTTON_SIZE, () => onChangeRows(1));
        // Bottom button (-row)
        this._addButton('-', midX + (LABEL_WIDTH - BUTTON_SIZE) / 2, midY + LABEL_HEIGHT + GAP, BUTTON_SIZE, BUTTON_SIZE, () => onChangeRows(-1));
        // Left button (-col)
        this._addButton('-', 0, midY, BUTTON_SIZE, BUTTON_SIZE, () => onChangeColumns(-1));
        // Right button (+col)
        this._addButton('+', midX + LABEL_WIDTH + GAP, midY, BUTTON_SIZE, BUTTON_SIZE, () => onChangeColumns(1));
    }

    _addButton(text, x, y, w, h, onClick) {
        const btn = new St.Button({
            label: text,
            x, y, width: w, height: h,
            style_class: 'windowboard-control-button',
            reactive: true,
        });
        btn.connect('clicked', () => onClick());
        this.actor.add_child(btn);
    }

    updateLabel(cols, rows) {
        this._label.set_text(`${cols}x${rows}`);
    }

    destroy() {
        this.actor.destroy();
        this.actor = null;
    }
}

// ─── MonitorBoard (per-monitor overlay, lines, highlight) ────────────

class MonitorBoard {
    /**
     * @param {number} monitorIndex
     * @param {GridModel} model - shared across all monitors
     * @param {object} settings - GSettings instance
     * @param {function} onLineDragged - callback(isVertical, index, newFrac)
     */
    constructor(monitorIndex, model, settings, onLineDragged) {
        this.monitorIndex = monitorIndex;
        this.model = model;
        this._settings = settings;
        this._onLineDragged = onLineDragged;
        this.workArea = Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
        this._backgroundOverlay = null;
        this._lineActors = [];
        this._snapHighlight = null;
        this._gridControl = null;
        this._onGridChanged = null; // set by BoardMode to propagate changes
    }

    /** Create all visual actors for this monitor's grid. */
    build() {
        // Semi-transparent background covering the work area
        this._backgroundOverlay = new St.Widget({
            reactive: false,
            style_class: 'windowboard-overlay',
            x: this.workArea.x,
            y: this.workArea.y,
            width: this.workArea.width,
            height: this.workArea.height,
        });
        Main.layoutManager.addChrome(this._backgroundOverlay);

        // Snap highlight (above everything, on this monitor)
        this._snapHighlight = new St.Widget({
            style_class: 'windowboard-snap-highlight',
            opacity: 0,
            visible: true,
        });
        Main.layoutManager.addTopChrome(this._snapHighlight);

        // Grid lines
        this.layoutGrid();

        // Grid control widget (plus-shaped column/row buttons)
        this._gridControl = new GridControl(
            this.workArea,
            (delta) => this._onChangeColumns(delta),
            (delta) => this._onChangeRows(delta)
        );
        Main.layoutManager.addTopChrome(this._gridControl.actor);
        this._updateControlLabel();
    }

    /** Tear down all actors for this monitor. */
    destroy() {
        this._destroyLineActors();

        if (this._gridControl) {
            Main.layoutManager.removeChrome(this._gridControl.actor);
            this._gridControl.destroy();
            this._gridControl = null;
        }

        if (this._backgroundOverlay) {
            Main.layoutManager.removeChrome(this._backgroundOverlay);
            this._backgroundOverlay.destroy();
            this._backgroundOverlay = null;
        }

        if (this._snapHighlight) {
            Main.layoutManager.removeChrome(this._snapHighlight);
            this._snapHighlight.destroy();
            this._snapHighlight = null;
        }
    }

    /** Create or recreate line actors to match the current model. */
    layoutGrid() {
        this._destroyLineActors();
        const wa = this.workArea;

        // Vertical lines
        for (let i = 0; i < this.model.verticalLines.length; i++) {
            const frac = this.model.verticalLines[i];
            const lineX = wa.x + Math.round(frac * wa.width);
            const line = new GridLine({
                isVertical: true,
                x: lineX,
                y: wa.y,
                width: 1,
                height: wa.height,
            });
            line.setWorkArea(wa);
            line._lineIndex = i;
            line._onDragEnd = (newFrac) => this._onLineDragged(true, i, newFrac);
            Main.layoutManager.addChrome(line);
            this._lineActors.push(line);
        }

        // Horizontal lines
        for (let i = 0; i < this.model.horizontalLines.length; i++) {
            const frac = this.model.horizontalLines[i];
            const lineY = wa.y + Math.round(frac * wa.height);
            const line = new GridLine({
                isVertical: false,
                x: wa.x,
                y: lineY,
                width: wa.width,
                height: 1,
            });
            line.setWorkArea(wa);
            line._lineIndex = i;
            line._onDragEnd = (newFrac) => this._onLineDragged(false, i, newFrac);
            Main.layoutManager.addChrome(line);
            this._lineActors.push(line);
        }

        this._updateControlLabel();
    }

    /** Return the cell whose snap zone contains (cx, cy), or null. */
    hitTestSnapZones(cx, cy) {
        return this.model.hitTest(cx, cy, this.workArea);
    }

    showHighlight(cell) {
        if (!this._snapHighlight) return;
        this._snapHighlight.set_position(cell.x, cell.y);
        this._snapHighlight.set_size(cell.width, cell.height);
        this._snapHighlight.ease({
            opacity: 255,
            duration: 100,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    hideHighlight() {
        if (!this._snapHighlight) return;
        this._snapHighlight.ease({
            opacity: 0,
            duration: 100,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    setLinesInteractive(interactive) {
        for (const line of this._lineActors)
            line.setInteractive(interactive);
    }

    /** Refresh workArea (e.g. after monitor geometry changes). */
    refreshWorkArea() {
        this.workArea = Main.layoutManager.getWorkAreaForMonitor(this.monitorIndex);
        if (this._backgroundOverlay) {
            this._backgroundOverlay.set_position(this.workArea.x, this.workArea.y);
            this._backgroundOverlay.set_size(this.workArea.width, this.workArea.height);
        }
        this.layoutGrid();
    }

    _onChangeColumns(delta) {
        const newCols = Math.max(1, Math.min(9, this.model.columns + delta));
        if (newCols === this.model.columns) return;
        this.model.verticalLines = GridModel.evenLines(newCols);
        if (this._onGridChanged) this._onGridChanged();
    }

    _onChangeRows(delta) {
        const newRows = Math.max(1, Math.min(9, this.model.rows + delta));
        if (newRows === this.model.rows) return;
        this.model.horizontalLines = GridModel.evenLines(newRows);
        if (this._onGridChanged) this._onGridChanged();
    }

    _updateControlLabel() {
        if (this._gridControl)
            this._gridControl.updateLabel(this.model.columns, this.model.rows);
    }

    _destroyLineActors() {
        for (const actor of this._lineActors) {
            Main.layoutManager.removeChrome(actor);
            actor.destroy();
        }
        this._lineActors = [];
    }
}

// ─── BoardMode (orchestrator across all monitors) ────────────────────

export class BoardMode {
    constructor() {
        this._active = false;
        this._settings = null;
        this._model = null;
        this._boards = []; // MonitorBoard[]

        // Signals & sources
        this._grabBeginId = 0;
        this._grabEndId = 0;
        this._monitorsChangedId = 0;
        this._pollSourceId = 0;

        // Drag state
        this._dragWindow = null;
        this._hitCell = null;
        this._hitBoard = null; // which MonitorBoard has the current hit
    }

    enable(settings) {
        this._settings = settings;
    }

    disable() {
        if (this._active)
            this._deactivate();
        this._settings = null;
    }

    toggle() {
        if (this._active)
            this._deactivate();
        else
            this._activate();
    }

    // ── Activation ───────────────────────────────────────────────────

    _activate() {
        // Load grid model from settings (shared across all monitors)
        this._loadModel();

        // Build a MonitorBoard for each monitor
        try {
            for (const monitor of Main.layoutManager.monitors) {
                const board = new MonitorBoard(
                    monitor.index, this._model, this._settings,
                    (isVertical, index, newFrac) => this._onLineDragged(isVertical, index, newFrac)
                );
                board.build();
                board._onGridChanged = () => {
                    this._saveModel();
                    for (const b of this._boards)
                        b.layoutGrid();
                };
                this._boards.push(board);
            }
        } catch (e) {
            console.error(`[WindowBoard] overlay build failed: ${e.message}`);
            // Destroy any boards that were successfully built
            for (const board of this._boards)
                board.destroy();
            this._boards = [];
            return;
        }

        // Connect grab signals for drag tracking
        this._grabBeginId = global.display.connect(
            'grab-op-begin', (...args) => this._onGrabBegin(...args)
        );
        this._grabEndId = global.display.connect(
            'grab-op-end', (...args) => this._onGrabEnd(...args)
        );

        // React to monitor changes
        this._monitorsChangedId = Main.layoutManager.connect(
            'monitors-changed', () => this._onMonitorsChanged()
        );

        this._active = true;
    }

    _deactivate() {
        this._active = false;

        this._stopPolling();

        if (this._grabBeginId) {
            global.display.disconnect(this._grabBeginId);
            this._grabBeginId = 0;
        }
        if (this._grabEndId) {
            global.display.disconnect(this._grabEndId);
            this._grabEndId = 0;
        }
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }

        for (const board of this._boards)
            board.destroy();
        this._boards = [];

        this._dragWindow = null;
        this._hitCell = null;
        this._hitBoard = null;
        this._model = null;
    }

    // ── Grid model persistence ───────────────────────────────────────

    _loadModel() {
        const cols = this._settings.get_uint('board-grid-columns');
        const rows = this._settings.get_uint('board-grid-rows');
        const vStrs = this._settings.get_strv('board-vertical-lines');
        const hStrs = this._settings.get_strv('board-horizontal-lines');

        const vLines = vStrs.map(Number);
        const hLines = hStrs.map(Number);

        // Validate both axes independently
        const finalV = vLines.length === cols - 1 ? vLines : GridModel.evenLines(cols);
        const finalH = hLines.length === rows - 1 ? hLines : GridModel.evenLines(rows);
        this._model = new GridModel(finalV, finalH);
    }

    _saveModel() {
        this._settings.set_uint('board-grid-columns', this._model.columns);
        this._settings.set_uint('board-grid-rows', this._model.rows);
        this._settings.set_strv('board-vertical-lines',
            this._model.verticalLines.map(String));
        this._settings.set_strv('board-horizontal-lines',
            this._model.horizontalLines.map(String));
    }

    // ── Line drag (shared model, update all boards) ──────────────────

    _onLineDragged(isVertical, index, newFrac) {
        if (isVertical)
            this._model.verticalLines[index] = newFrac;
        else
            this._model.horizontalLines[index] = newFrac;

        // Re-sort lines after drag
        this._model.verticalLines.sort((a, b) => a - b);
        this._model.horizontalLines.sort((a, b) => a - b);

        this._saveModel();

        // Re-layout ALL boards since the model is shared
        for (const board of this._boards)
            board.layoutGrid();
    }

    _setLinesInteractive(interactive) {
        for (const board of this._boards)
            board.setLinesInteractive(interactive);
    }

    // ── Drag tracking ────────────────────────────────────────────────

    _onGrabBegin(display, win, grabOp) {
        if (!this._active) return;

        // GNOME 45-47 pass grabOp as a parameter; older versions require query
        if (grabOp === undefined)
            grabOp = display.get_grab_op();
        if (!this._isMoveOp(grabOp)) return;

        this._dragWindow = win || global.display.focus_window;
        if (!this._dragWindow) return;

        // Disable grid line interaction during drag
        this._setLinesInteractive(false);

        // Start 60fps polling for snap zone hit-testing
        this._pollSourceId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, 16, () => {
                if (!this._active) return GLib.SOURCE_REMOVE;
                this._pollCursor();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    _onGrabEnd(_display, _win, _grabOp) {
        if (!this._active) return;
        if (!this._dragWindow) return;

        this._stopPolling();

        // Snap window if a cell was highlighted
        if (this._hitCell && this._dragWindow) {
            const cellRect = {
                x: this._hitCell.x,
                y: this._hitCell.y,
                width: this._hitCell.width,
                height: this._hitCell.height,
            };
            snapWindow(this._dragWindow, cellRect, this._settings);
        }

        // Hide highlight on ALL boards
        for (const board of this._boards)
            board.hideHighlight();

        // Re-enable grid line interaction on ALL boards
        this._setLinesInteractive(true);

        this._dragWindow = null;
        this._hitCell = null;
        this._hitBoard = null;
    }

    /** Check whether a grab operation is a MOVING type. */
    _isMoveOp(grabOp) {
        // Meta.GrabOp.MOVING may exist as an enum value or as a raw number
        if (Meta.GrabOp && Meta.GrabOp.MOVING !== undefined)
            return grabOp === Meta.GrabOp.MOVING;
        // Fallback: in some GNOME versions MOVING is 1
        return grabOp === 1;
    }

    _pollCursor() {
        const [cx, cy] = global.get_pointer();

        // Find which board the cursor is over and hit-test its snap zones
        let hitBoard = null;
        let hitCell = null;

        for (const board of this._boards) {
            const wa = board.workArea;
            if (cx >= wa.x && cx < wa.x + wa.width &&
                cy >= wa.y && cy < wa.y + wa.height) {
                const cell = board.hitTestSnapZones(cx, cy);
                if (cell) {
                    hitBoard = board;
                    hitCell = cell;
                }
                break; // cursor can only be on one monitor
            }
        }

        if (hitCell) {
            this._hitCell = hitCell;
            this._hitBoard = hitBoard;
            // Show highlight on the hit board, hide on all others
            for (const board of this._boards) {
                if (board === hitBoard)
                    board.showHighlight(hitCell);
                else
                    board.hideHighlight();
            }
        } else {
            this._hitCell = null;
            this._hitBoard = null;
            // Hide highlight on all boards
            for (const board of this._boards)
                board.hideHighlight();
        }
    }

    _stopPolling() {
        if (this._pollSourceId) {
            GLib.Source.remove(this._pollSourceId);
            this._pollSourceId = 0;
        }
    }

    // ── Monitor changes ──────────────────────────────────────────────

    _onMonitorsChanged() {
        if (!this._active) return;
        // Destroy all boards and recreate for the new monitor set
        for (const board of this._boards)
            board.destroy();
        this._boards = [];

        try {
            for (const monitor of Main.layoutManager.monitors) {
                const board = new MonitorBoard(
                    monitor.index, this._model, this._settings,
                    (isVertical, index, newFrac) => this._onLineDragged(isVertical, index, newFrac)
                );
                board.build();
                board._onGridChanged = () => {
                    this._saveModel();
                    for (const b of this._boards)
                        b.layoutGrid();
                };
                this._boards.push(board);
            }
        } catch (e) {
            console.error(`[WindowBoard] monitor rebuild failed: ${e.message}`);
            for (const board of this._boards)
                board.destroy();
            this._boards = [];
        }
    }
}
