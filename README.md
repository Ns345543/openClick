<p align="center">
  <img src="docs/images/icon.png" width="96" alt="openClick icon">
</p>

<h1 align="center">openClick</h1>

<p align="center">
  <b>A fast, native-feeling Adobe Premiere Pro toolbar for one-click timeline editing.</b>
</p>

<p align="center">
  <a href="https://github.com/Ns345543/openClick/releases/latest">
    <img src="https://img.shields.io/badge/version-1.0.16-2f81f7?style=flat-square" alt="Version 1.0.16">
  </a>
  <img src="https://img.shields.io/badge/Premiere%20Pro-2022%2B-9999ff?style=flat-square" alt="Premiere Pro 2022 or newer">
  <img src="https://img.shields.io/badge/CEP-9%2B-232323?style=flat-square" alt="CEP 9 or newer">
  <img src="https://img.shields.io/badge/Windows-Setup%20EXE-2ea44f?style=flat-square" alt="Windows Installer">
</p>

---

## Features

- **openSearch** opens with **Ctrl+Space** when a timeline item is selected. Click outside to dismiss it or use × to clear the query. The Animation switch controls both the opening bounce and suggestion transitions.

- **16 Timeline Tools** in a compact, resizable vertical or horizontal toolbar styled like Premiere Pro's native Tools panel.
- **Modifier Shortcuts**: Every multi-mode button supports **Click**, **Shift+Click**, **Ctrl+Click**, and **Alt+Click** for faster editing without extra buttons.
- **Customize Everything**: Show/hide tools, drag-and-drop to reorder buttons directly on the toolbar or in Settings, pick custom accent colors, and bind custom keyboard shortcuts.
- **Floating Native Feedback**: Rounded floating status toasts and 1-second hover previews that stay crisp outside the panel bounds.

---

## Tools at a Glance

| Tool | Click | Modifier Clicks |
| :--- | :--- | :--- |
| **Adjustment Layer** | Add a layer over each selected clip, or match the clip under the playhead | **Shift**: combine across selection · **Ctrl**: per selected clip (multi-cut) · **Alt**: without Transform |
| **Color Matte** | Pick a color and place it over selection/playhead at sequence resolution | — |
| **New Sequence** | Create an empty sequence matching the active sequence settings | — |
| **Staircase / Unstaircase** | Step selected clips upward track-by-track | **Shift**: video only · **Alt**: flatten down · **Shift+Alt**: flatten video only |
| **Freeze Frame** | Freeze clip on the playhead frame | **Shift**: hold frame from playhead |
| **Fit to Frame** | Scale selected clips to fit the frame | **Shift**: fill frame · **Alt**: reset scale |
| **Clip Effects** | Copy effects from the selected clip | **Shift**: paste effects · **Alt**: remove all effects |
| **QC Check** | Close gaps and mark offline, disabled, or tiny clips | **Shift**: clear QC markers |
| **Transparency Grid** | Toggle Program Monitor transparency checkerboard | **Alt**: reset to black screen (grid off) |
| **Nested Clips** | Nest each selected clip individually | **Shift**: nest all into one · **Alt**: unnest back to timeline |
| **Reverb** | Apply FFmpeg convolution reverb with tail on a free audio track | Configure Space, Size, Mix, Tail & Mute in **Settings** |
| **Delete Empty Tracks** | Remove all empty video and audio tracks | — |
| **True Duplicate** | Create an independent, unlinked clone of nested clip(s) | — |
| **Paste Image** | Save clipboard image to project `openClick Paste` folder & place on timeline | — |
| **Step Delay** | Stagger stacked clips later per track (`+0`, `+1×`, `+2×`) | **Alt**: stagger upper clips earlier (`+0`, `-1×`, `-2×`) |
| **Graph Curve** | Toggle the bezier keyframe speed & ease curve editor window with Play preview | **Modes**: **Bake**, **Smart** (keys + handles), or **Handles** |

---

## Screenshots

| Toolbar & Settings Panel | Hover Previews | Timeline Result |
| :---: | :---: | :---: |
| <img src="docs/images/settings-panel.png" width="420" alt="openClick toolbar and 3-tab Settings panel"> | <img src="docs/images/hover-preview.png" width="240" alt="Floating rounded hover preview tooltip"> | <img src="docs/images/timeline.png" width="320" alt="Adjustment layers aligned on V2 above V1 clips"> |

---

## Download & Install (Windows)

1. Download [**openClick-Setup.exe**](https://github.com/Ns345543/openClick/releases/latest/download/openClick-Setup.exe) from the [latest release](https://github.com/Ns345543/openClick/releases/latest).
2. Close Premiere Pro, run `openClick-Setup.exe`, and click **Install** (automatically installs to `%APPDATA%\Adobe\CEP\extensions\com.openclick2` and enables CEP `PlayerDebugMode`).
3. Launch Premiere Pro and open **Window > Extensions > openClick**.

---

## Requirements

- **Adobe Premiere Pro 2022 (22.0)** or newer
- **Windows 10 / 11** (64-bit)
