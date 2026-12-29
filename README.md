# TypeBetter

Drag-select across lines in an editable note or Canvas card to apply inline formatting to the selected text. Code, equations, and other protected Markdown are skipped.

**Style your text in Obsidian without seeing the markup.**

TypeBetter is an independent fork of [Inkwell](https://github.com/martinbixente89-lab/obsidian-inkwell), maintained by [Tanish Vijay](https://tanish.digital/). It builds on Inkwell 2.0.0 with its own name, plugin ID, and editing toolbars.

## Latest release

[2.5.7](https://github.com/tanishdt/obsidian-typebetter/releases/tag/2.5.7)

TypeBetter fixes Enter at the edge of styled text, can hide duplicate floating formatting bars, use the standard formatting shortcuts in editable notes and Canvas cards, and keep formatting active as you type. Plugin menus, settings, and messages are in English.

## Default font size for a note or Canvas

With no text selected, open **Size and headings** in a note or **Text size** in the pinned TypeBetter toolbar at the top-left of a Canvas. Check **Set as default for this note** or **Set as default for this Canvas**, then pick a size and apply it. Select **Default size** with the box checked (or **Reset Canvas default** in Canvas) to restore the theme size. With the box off, the existing typing-size action still applies only to what you type next. Selected text keeps the existing formatting behavior.

The setting applies only to that file. New unformatted text uses this size as you type. Body text and Markdown headings resize without changing Canvas zoom or text labels inside charts. Existing fixed-size inline formatting is preserved. On Canvas only, optionally check **Resize plain-text cards proportionally** to scale eligible cards’ width and height by the change in font size, keeping their top-left corners fixed. This option is off by default. Complex cards with SketchGraph, code blocks, embeds, tables, or linked notes are excluded from automatic card resizing. Cards that would overlap more or outgrow their group are skipped. When a card renders a chart or other large embedded content, it also keeps its original text styling in reading view. Images, links, and groups are not resized.

## One toolbar for inline formatting

Open a note for editing and use the **TypeBetter ribbon at the top**. Selecting text in a Markdown note or an editable Canvas text card opens a compact, labeled TypeBetter toolbar near the selection. This also works in Markdown Source mode, where raw note syntax may remain visible. Both are on by default. Turn off **Floating selection toolbar** or **Top formatting toolbar** under **Settings → TypeBetter** without disabling the commands or keyboard shortcuts.

Use either toolbar to stack **bold, italic, underline, strikethrough, text color, highlight, and font size** on the same words. Try recoloring an already-bold word: the bold stays. Click an active **Bold**, **Italic**, **Underline**, or **Strikethrough** button again to remove just that style. To format new text, place the caret without selecting anything, click the styles you want in the note ribbon, then type. The ribbon applies those styles to what you type next, without changing existing words.

**Paragraph alignment:** Select any part of one or more Markdown paragraphs, then choose **Alignment → Left, Center, Right, or Justify**. **Reset alignment** returns touched paragraphs to the theme default. This works in notes and editable Canvas text cards. Alignment skips lists, headings, quotes, and protected Markdown such as code, equations, and links rather than restructuring them.

[See the original Inkwell toolbar](assets/inkwell_toolbar_compact.png).

Styling is saved as inline HTML in your Markdown. TypeBetter hides the tags during supported editing so you can work with the text directly. A plain-text editor will still show the tags. For multi-paragraph selections, style each paragraph separately.

## Formatting shortcuts

- **Ctrl+B, Ctrl+I, Ctrl+U** (or **Cmd+B, Cmd+I, Cmd+U** on macOS) use TypeBetter in the focused text editor by default. Select a span to toggle its style, or place the caret and use the shortcuts to style what you type next. Pressing the same shortcut again turns off only that style.
- In **Obsidian Settings → Hotkeys**, search **TypeBetter** to assign **Toggle bold**, **Toggle italic**, **Toggle underline**, **Toggle strikethrough**, text color, highlight, size, font, and clear styles. Strikethrough has no default shortcut. When remapping, check Obsidian’s conflict indicator for any existing assignment.
- To return to the built-in shortcuts, turn off **Prefer TypeBetter formatting hotkeys**. TypeBetter does not rewrite the vault’s hotkey preferences.
- **Hide duplicate selection toolbars** hides competing formatting bars near text only while TypeBetter’s floating selection toolbar is open. It leaves the pinned toolbar and Canvas card controls alone. Turn it off if you use another formatting toolbar alongside TypeBetter.

## Install with BRAT

Add `tanishdt/obsidian-typebetter` as a beta plugin in BRAT, then enable **TypeBetter** under Obsidian's community plugins. Use the latest release when BRAT asks for a version.

## Install manually

1. Run `npm ci` and `npm run build` in this repository.
2. Copy `main.js`, `manifest.json`, and `styles.css` into your vault’s `.obsidian/plugins/typebetter/` folder.
3. Reload Obsidian and enable **TypeBetter** under **Settings → Community plugins**.
4. If you're switching from Inkwell, disable it first to avoid duplicate toolbars. TypeBetter retains Inkwell’s formatting markup. Obsidian stores the two plugins’ settings separately.

TypeBetter requires Obsidian **1.4.4 or newer**, the same minimum as upstream. See [Inkwell’s platform notes](https://github.com/martinbixente89-lab/obsidian-inkwell/tree/2.0.0#compatibility--platforms) and try a scratch note before relying on a new platform.

## Develop

```sh
npm ci
npm test
npm run build
```

## Credit and license

The original **Inkwell** plugin was created by **westkronos147** and the [Inkwell contributors](https://github.com/martinbixente89-lab/obsidian-inkwell/graphs/contributors). TypeBetter is based on [Inkwell 2.0.0](https://github.com/martinbixente89-lab/obsidian-inkwell/releases/tag/2.0.0). Original credit and the upstream [license](LICENSE) are retained.

### Toggles for Obsidian integration (2.5.7)
When Toggles for Obsidian 0.1.1 or later is enabled alongside the TypeBetter custom slash menu, type `/toggle` to see Toggle and H1–H6 Toggle. These use the dedicated Toggles plugin’s compatible markup. The original TypeBetter heading and callout actions remain available from their normal searches; no formatting behavior or menu preference is changed.
