# Demo GIF for Extension Listing

## Context

A static screenshot won't do justice to WindowBoard's interactive features. A short animated GIF (or WebP) is needed to demonstrate the extension for the extensions.gnome.org listing and the GitHub README.

## What to show

The GIF should demonstrate in roughly this order (15-20 seconds total):

- Direct keybinds: press a shortcut, window snaps instantly to a grid position (show 2-3 different layouts)
- Board Mode activation: press Super+W, grid overlay appears on all monitors
- Grid control: click the +/- buttons to change column/row count
- Drag-to-snap: drag a window into a cell center, see the highlight appear, release to snap
- Line dragging: drag a grid line to create an unequal split
- Dismiss: press Super+W again to close

## Recording tools

- `kooha` (Flatpak) -- simple screen recorder, supports GIF/WebP output
- `peek` -- GIF screen recorder (may be outdated)
- `gnome-shell-recorder` / `Ctrl+Shift+Alt+R` -- built-in GNOME recorder (WebM only, needs conversion)
- `ffmpeg` for conversion/cropping

## Specs

- Resolution: 1280x720 or smaller (EGO has size limits)
- Duration: under 20 seconds
- Format: GIF or WebP (EGO supports both)
- File size: under 5MB

## Effort

Low -- just need to record a scripted demo session and trim it.
