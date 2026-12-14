import { ViewPlugin } from '@codemirror/view';
import { MarkdownView } from 'obsidian';
import type InkwellPlugin from '../main';
import type { EmbedSelectionTracker } from '../editor/embed-selection';
import { FloatingToolbarManager } from './floating-toolbar';

/** Own one formatting ribbon per visible Markdown editing pane, including split panes. */
export class NoteToolbarManager {
	private stopped = false;
	private refreshQueued = false;
	private readonly ribbons = new Map<MarkdownView, FloatingToolbarManager>();

	constructor(private plugin: InkwellPlugin, private tracker: EmbedSelectionTracker) {
		const { workspace } = plugin.app;
		const refresh = () => this.scheduleRefresh();
		// Reading/editing mode switches can rebuild the editor without an active-leaf event.
		plugin.registerEditorExtension(ViewPlugin.define(() => {
			refresh();
			return { destroy: refresh };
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
		const visible = new Set<MarkdownView>();
		if (this.plugin.settings.noteToolbarEnabled) {
			this.plugin.app.workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (view instanceof MarkdownView && view.getMode() === 'source'
					&& view.contentEl.querySelector('.markdown-source-view')) {
					visible.add(view);
					const toolbar = this.ribbons.get(view);
					if (toolbar) {
						toolbar.mountRibbon();
						toolbar.update();
					} else {
						this.ribbons.set(view, new FloatingToolbarManager(this.plugin, this.tracker, view));
					}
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
