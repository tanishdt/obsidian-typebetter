# TypeBetter

**Style your text in Obsidian without seeing the markup.**

TypeBetter is an independent fork of [Inkwell](https://github.com/martinbixente89-lab/obsidian-inkwell), maintained by [Tanish Vijay](https://tanish.digital/). This version keeps Inkwell 2.0.0's formatting behavior under a separate name and plugin ID.

## One toolbar for inline formatting

Select a phrase in **Live Preview**. Use the floating toolbar to stack **bold, italic, underline, strikethrough, text color, highlight, and font size** on the same words. Try recoloring an already-bold word: the bold stays. Remove a style without clearing the others.

![Upstream Inkwell toolbar, showing the formatting controls retained by TypeBetter](assets/inkwell_toolbar_compact.png)

Styling is saved as inline HTML in your Markdown. TypeBetter hides the tags during supported editing so you can work with the text directly. A plain-text editor will still show the tags. For multi-paragraph selections, style each paragraph separately.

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
