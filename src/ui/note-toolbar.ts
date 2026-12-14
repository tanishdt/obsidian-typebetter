import type { CanvasView } from './document-size';
import { ViewPlugin } from '@codemirror/view';
import { MarkdownView } from 'obsidian';
import type InkwellPlugin from '../main';
import type { EmbedSelectionTracker } from '../editor/embed-selection';
import { FloatingToolbarManager } from './floating-toolbar';

/** Own one formatting ribbon per visible Markdown editing or Canvas pane, including split panes. */
export class NoteToolbarManager {
	private stopped = false;
	private refreshQueued = false;
	private readonly ribbons = new Map<MarkdownView | CanvasView, FloatingToolbarManager>();

	constructor(private plugin: InkwellPlugin, private tracker: EmbedSelectionTracker) {
		const { workspace } = plugin.app;
		const refresh = () => this.scheduleRefresh();
		// Reading/editing mode switches can rebuild the editor without an active-leaf event.
		plugin.registerEditorExtension(ViewPlugin.define(() => {
			refresh();
			return { destroy: refresh, update: event => { if (event.view.hasFocus && event.selectionSet) refresh(); } };
		}));
		workspace.onLayoutReady(refresh);
		plugin.registerEvent(workspace.on('file-open', refresh));
		plugin.registerEvent(workspace.on('active-leaf-change', refresh));
		plugin.registerEvent(workspace.on('layout-change', refresh));
	}

	private scheduleRefresh(): void {
		if (this.stopped || this.refreshQueued) return;
		this.refreshQueued = true;
		queueMicrotask(() => {
			this.refreshQueued = false;
			if (!this.stopped) this.refresh();
		});
	}

	public refresh(): void {
		if (this.stopped) return;
		const visible = new Set<MarkdownView | CanvasView>();
		if (this.plugin.settings.noteToolbarEnabled) {
			this.plugin.app.workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				const canvas = view.getViewType() === 'canvas' ? view as CanvasView : undefined;
				const note = view instanceof MarkdownView && view.getMode() === 'source'
					&& view.contentEl.querySelector('.markdown-source-view') ? view : undefined;
				const pinned = canvas?.contentEl && canvas.file ? canvas : note;
				if (!pinned) return;
				visible.add(pinned);
				const toolbar = this.ribbons.get(pinned);
				if (toolbar) {
					toolbar.mountRibbon();
					toolbar.update(pinned.contentEl?.ownerDocument);
				} else {
					this.ribbons.set(pinned, new FloatingToolbarManager(this.plugin, this.tracker, note, canvas));
				}
			});
		}
		for (const [view, toolbar] of this.ribbons) {
			if (!visible.has(view)) {
				toolbar.destroy();
				this.ribbons.delete(view);
			}
		}
	}

	public destroy(): void {
		this.stopped = true;
		for (const toolbar of this.ribbons.values()) toolbar.destroy();
		this.ribbons.clear();
	}
}
