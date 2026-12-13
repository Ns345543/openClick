<p align="center">
  <img src="docs/images/icon.png" width="80" alt="">
</p>

<h1 align="center">openClick</h1>

<p align="center">
  <strong>16 timeline tools, keyboard search, and a curve editor for Adobe Premiere Pro.</strong><br>
  Windows 10 &amp; 11 · Premiere Pro 2022 or later
</p>

<p align="center">
  <a href="https://github.com/Ns345543/openClick/releases/latest/download/openClick-Setup.exe"><strong>Download for Windows ↓</strong></a> ·
  <a href="#install">Install</a> ·
  <a href="#opensearch">openSearch</a> ·
  <a href="#tool-reference">Tool reference</a> ·
  <a href="https://github.com/Ns345543/openClick/releases/latest">Release notes</a>
</p>

![The horizontal openClick toolbar with 16 color-coded tools and a settings gear](docs/images/toolbar.png)

Select three clips and click **Adjustment Layer** to give each shot its own layer. Hold **Shift** and click the same button to span all three with one layer. Or press <kbd>Ctrl</kbd> + <kbd>Space</kbd> and type the name of an effect, preset, transition, or tool.

## Install

1. [Download openClick-Setup.exe](https://github.com/Ns345543/openClick/releases/latest/download/openClick-Setup.exe) and close Premiere Pro.
2. Run the installer and choose **Install**.
3. Reopen Premiere Pro and choose **Window → Extensions → openClick**. Dock the panel beside your timeline or stretch it across the top.

![openClick Windows installer showing Premiere status, installation folder, and update controls](docs/images/installer.png)

The installer adds the extension to `%APPDATA%\Adobe\CEP\extensions\com.openclick2` and enables CEP’s `PlayerDebugMode` for the current user. **Reverb** requires FFmpeg. The other tools work without it.

## openSearch

Select a clip or another timeline item, then press <kbd>Ctrl</kbd> + <kbd>Space</kbd>. Try **blur** to find video effects or **nest** to see the different nesting commands. With nothing selected, the shortcut leaves the search bar closed.

<p align="center">
  <img src="docs/images/opensearch.png" width="49%" alt="Dark openSearch results for blur, with VR Blur selected">
  <img src="docs/images/search-light.png" width="49%" alt="White Theme showing Unnest Clips, Nest Each Clip, and Nest All Into One">
</p>

| Key | Action |
| --- | --- |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move through results |
| <kbd>Tab</kbd> | Cycle through All, Presets, Effects, Transitions, and Tools |
| <kbd>Enter</kbd> | Apply the highlighted result |
| <kbd>Esc</kbd> | Close search without applying anything |

Click **×** to clear the query or click outside to dismiss the bar. In **Settings → Options → openSearch**, choose **White Theme**, open at the mouse cursor, or turn off **Animation** to disable both the opening bounce and the suggestion transitions.

## Adjustment layers

![Premiere timeline with three separate adjustment layers on V2 aligned to the cuts on V1](docs/images/timeline.png)

Use separate layers for shot-by-shot corrections, a combined layer for a shared look, or short layers centered on cuts for transitions.

| Default gesture | Result |
| --- | --- |
| Click | One layer per selected video clip. Without a selection, the tool follows the clip under the playhead. |
| Shift + click | One layer from the start of the first selected clip to the end of the last |
| Ctrl + click | A short adjustment layer at each eligible cut |
| Alt + click | Adjustment layers without the bundled Transform preset |

The first layer in a new project can take a few seconds while Premiere imports the source. When you reopen a sequence, openClick checks for a reusable layer before importing again.

## Graph Curve

![Graph Curve displaying a Cubic In-Out easing curve, its handles, and the preset browser](docs/images/curve.png)

Select a clip with keyframes and open **Graph Curve**. Try **Cubic In-Out** for a move that starts gently, speeds up, and eases to a stop. Drag the handles to change the timing, then use the play button to preview the motion.

Choose **Handles** to adjust the existing keyframes, **Smart** to combine handles with additional keys, or **Bake** to sample the curve into keyframes.

## Tool reference

The toolbar uses these default gestures. You can change them in **Settings → Shortcuts**.

| Tool | Click | Other gestures |
| --- | --- | --- |
| [Adjustment Layer](#adjustment-layers) | Match selected clips | Shift combines · Ctrl targets cuts · Alt skips Transform |
| Color Matte | Choose a color and place a sequence-sized matte | |
| New Sequence | Create an empty sequence with matching settings | |
| Staircase / Unstaircase | Step clips up across tracks | Shift limits to video · Alt steps down · Shift+Alt steps video down |
| Freeze Frame | Freeze the frame at the playhead | Shift starts the hold at the playhead |
| Fit to Frame | Fit the clip inside the frame | Shift fills the frame · Alt resets scale |
| Clip Effects | Copy effects | Shift pastes · Alt removes effects |
| QC Check | Close gaps and flag offline, disabled, or very short clips | Shift clears QC markers |
| Transparency Grid | Toggle the checkerboard | Alt returns to black |
| Nested Clips | Nest each clip separately | Shift nests together · Alt unnests |
| Reverb | Render a reverb tail on a free audio track | Adjust space, size, mix, and tail in Settings |
| Delete Empty Tracks | Remove empty video and audio tracks | |
| True Duplicate | Make an independent copy of a nested sequence | |
| Paste Image | Save the clipboard image in the project’s `openClick Paste` folder and place it on the timeline | |
| Step Delay | Stagger stacked clips progressively later | Alt staggers them earlier |
| [Graph Curve](#graph-curve) | Open the keyframe editor | |

## Customize the toolbar

Open the **gear** at the end of the toolbar. Under **Buttons**, drag tools into order, toggle their visibility, or click a color dot to choose a new color. Hidden buttons keep their shortcuts.

<details>
<summary><strong>View the Buttons panel</strong></summary>

<p align="center">
  <img src="docs/images/settings-panel.png" width="410" alt="openClick Buttons settings with visibility switches, drag handles, color dots, and Tinted or Solid styles">
</p>

</details>

## Troubleshooting

- **Ctrl+Space does nothing.** Select an item in the active timeline. Check **Enable openSearch** under **Options** and confirm the assigned key in **Shortcuts**.
- **Only tools appear in search.** Enable **Search Effects & Presets** under **Options**.
- **The panel still looks like the previous version.** Close and reopen openClick. If the old search helper is still running, restart Premiere Pro.

[Report an issue](https://github.com/Ns345543/openClick/issues/new) with your Premiere Pro version, openClick version, and the steps that reproduce the problem.
