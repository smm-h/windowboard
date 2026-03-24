import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';

export default class WindowBoardPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        // -- Page 1: General --
        const generalPage = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(generalPage);

        // -- Group 1: Animation --
        const animGroup = new Adw.PreferencesGroup({
            title: 'Animation',
        });
        generalPage.add(animGroup);

        const animEnabledRow = new Adw.SwitchRow({
            title: 'Enable Animation',
            subtitle: 'Smooth crossfade when tiling windows',
        });
        settings.bind('animation-enabled', animEnabledRow, 'active',
            Gio.SettingsBindFlags.DEFAULT);
        animGroup.add(animEnabledRow);

        // animation-duration GSettings key exists but is not yet wired to the
        // runtime (native GNOME animation uses its own fixed duration). UI for
        // it will be added once custom duration support is implemented.

        // -- Group 2: Board Mode --
        const boardGroup = new Adw.PreferencesGroup({
            title: 'Board Mode',
            description: 'Press Super+W to toggle the visual grid overlay',
        });
        generalPage.add(boardGroup);

        // Range 1-9, step 1
        const columnsRow = Adw.SpinRow.new_with_range(1, 9, 1);
        columnsRow.title = 'Board Mode Columns';
        columnsRow.subtitle = 'Number of columns in the grid';
        settings.bind('board-grid-columns', columnsRow, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        boardGroup.add(columnsRow);

        const rowsRow = Adw.SpinRow.new_with_range(1, 9, 1);
        rowsRow.title = 'Board Mode Rows';
        rowsRow.subtitle = 'Number of rows in the grid';
        settings.bind('board-grid-rows', rowsRow, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        boardGroup.add(rowsRow);
    }
}
