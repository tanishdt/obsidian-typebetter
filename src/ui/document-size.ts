import { CanvasTextFrameSize } from './canvas-text-frame-size';
import { resizeTextCards, type ResizableCanvas } from '../editor/canvas-resize';
import { MarkdownView, Modal, Notice, TFile, type View } from 'obsidian';
import type InkwellPlugin from '../main';
import type { EditorView } from '@codemirror/view';
import { setTypingStyle } from '../editor/typing-style';
import { isSizeDocument, parseDocumentSize, scaledHeading, canvasHeadingSize } from '../editor/document-size-values';

export type CanvasView = View & { file?: TFile; contentEl?: HTMLElement; canvas?: ResizableCanvas };
const NOTE = 'typebetter-doc-note';
const CANVAS = 'typebetter-doc-canvas';
const ROOT = 'typebetter-doc-resize';
const SIZE = '--typebetter-doc-size';
const RATIO = '--typebetter-doc-size-ratio';

function clear(root: HTMLElement): void {
	root.classList.remove(ROOT, NOTE, CANVAS);
	root.style.removeProperty(SIZE);
	root.style.removeProperty(RATIO);
	for (let i = 1; i <= 6; i++) root.style.removeProperty('--typebetter-doc-h' + i);
}
function basePoints(root?: HTMLElement): number {
	if (!root) return 12;
	const probe = root.createSpan({ cls: 'typebetter-doc-font-probe' });
	const px = Number.parseFloat(root.ownerDocument.defaultView?.getComputedStyle(probe).fontSize ?? '');
	probe.remove();
	return Number.isFinite(px) && px > 0 ? px * .75 : 12;
}
function apply(root: HTMLElement, canvas: boolean, size: number, frames?: CanvasTextFrameSize): void {
	root.classList.add(ROOT, canvas ? CANVAS : NOTE);
	root.classList.remove(canvas ? NOTE : CANVAS);
	root.style.setProperty(SIZE, size + 'pt');
	const doc = root.ownerDocument;
	const win = doc.defaultView;
	if (!win) return;
	const ratio = String(size / basePoints(root));
	root.style.setProperty(RATIO, ratio);
	const theme = win.getComputedStyle(root);
	for (let i = 1; i <= 6; i++) {
		const key = '--typebetter-doc-h' + i;
		const native = theme.getPropertyValue('--h'+i+'-size');
		const scaled = canvas ? canvasHeadingSize(native, i, 'var(' + SIZE + ')', 'var(' + RATIO + ')') : scaledHeading(native, i);
		if (scaled) root.style.setProperty(key, scaled);
		else root.style.removeProperty(key);
	}
	frames?.set(size, ratio, theme);
}

export function addWholeDocumentCheckbox(host: HTMLElement, canvas: boolean): HTMLInputElement {
	const row = host.createEl('label', { cls: 'typebetter-default-size-check' });
	const box = row.createEl('input', { type: 'checkbox' });
	row.createSpan({ text: canvas ? 'Set as default for this Canvas' : 'Set as default for this note' });
	return box;
}

class CanvasSizeModal extends Modal {
	constructor(private manager: DocumentSizeManager, private view: CanvasView,
		private path: string, private caret?: EditorView) { super(manager.plugin.app); }

	onOpen(): void {
		this.setTitle('TypeBetter text size');
		const { contentEl, path } = this;
		const input = contentEl.createEl('input', { type: 'number', attr: {
			min: '4', max: '144', step: '0.1', placeholder: '12', 'aria-label': 'Text size in points',
		} });
		const current = this.manager.plugin.settings.documentFontSizes[path];
		if (current !== undefined) input.value = String(current);
		contentEl.createSpan({ text: ' pt' });
		const box = addWholeDocumentCheckbox(contentEl, true);
		box.checked = !this.caret;
		const resizeRow = contentEl.createEl('label', { cls: 'typebetter-default-size-check' });
		const resize = resizeRow.createEl('input', { type: 'checkbox' });
		resizeRow.createSpan({ text: 'Resize plain-text cards proportionally' });
		contentEl.createDiv({ cls: 'setting-item-description', text: 'Keeps cards in place. Cards with graphs, embeds, or linked notes are skipped, as are unsafe overlaps.' });
		const syncResize = () => { resize.disabled = !box.checked; if (resize.disabled) resize.checked = false; };
		box.addEventListener('change', syncResize);
		syncResize();
		const controls = contentEl.createDiv({ cls: 'modal-button-container' });
		const reset = controls.createEl('button', { text: 'Reset Canvas default' });
		const submit = controls.createEl('button', { text: 'Apply', cls: 'mod-cta' });
		const run = async (restore: boolean) => {
			if (submit.disabled) return;
			if (this.view.file?.path !== path) { new Notice('Canvas changed. Open the text-size control again.'); return; }
			const size = restore ? null : parseDocumentSize(input.value + 'pt');
			if (!restore && size === null) { new Notice('Enter a size from 4 to 144 pt.'); return; }
			if (!restore && !box.checked) {
				const caret = this.caret;
				if (!caret?.dom.isConnected || !caret.state.selection.main.empty || !setTypingStyle(caret, {size: size + 'pt'})) {
					new Notice('Place the cursor inside a Canvas text card to size your next typed text, or check the Canvas default option.');
					return;
				}
				this.close();
				caret.focus();
				return;
			}
			submit.disabled = reset.disabled = true;
			const oldSize = this.manager.plugin.settings.documentFontSizes[path] ?? basePoints(this.view.contentEl);
			const nextSize = size ?? basePoints(this.view.contentEl);
			const shouldResize = resize.checked;
			try {
				await this.manager.set(path, size);
			} catch {
				new Notice('TypeBetter could not save the text size.');
				submit.disabled = reset.disabled = false;
				return;
			}
			if (shouldResize && this.view.file?.path === path) {
				try {
					const {resized, skipped, protectedCards} = resizeTextCards(this.view.canvas, nextSize / oldSize);
					if (skipped || protectedCards) {
						const safety = protectedCards ? ' Protected ' + protectedCards + ' complex or linked cards.' : '';
						const layout = skipped ? ' Skipped ' + skipped + ' to avoid overlap or group overflow.' : '';
						new Notice('Resized ' + resized + ' cards.' + safety + layout);
					}
				} catch (error) {
					new Notice('Text size saved. ' + (error instanceof Error ? error.message : 'Card resizing was unavailable.'));
				}
			}
			this.close();
		};
		submit.addEventListener('click', () => { void run(false); });
		reset.addEventListener('click', () => { void run(true); });
		input.addEventListener('keydown', event => {
			if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void run(false); }
		});
	}
	onClose(): void { this.contentEl.empty(); }
}

export class DocumentSizeManager {
	private readonly styled = new Set<HTMLElement>();
	private readonly canvasFrames = new Map<HTMLElement, CanvasTextFrameSize>();
	private stopped = false;
	private writing: Promise<void> = Promise.resolve();

	constructor(readonly plugin: InkwellPlugin) {
		const workspace = plugin.app.workspace;
		const refresh = () => this.refresh();
		workspace.onLayoutReady(refresh);
		plugin.registerEvent(workspace.on('file-open', refresh));
		plugin.registerEvent(workspace.on('layout-change', refresh));
		plugin.registerEvent(workspace.on('active-leaf-change', refresh));
		plugin.registerEvent(workspace.on('css-change', refresh));
		plugin.registerEvent(plugin.app.vault.on('rename', (file, oldPath) => {
			const sizes = plugin.settings.documentFontSizes;
			const old = Object.keys(sizes).filter(key => key === oldPath || key.startsWith(oldPath+'/'));
			if (!old.length) return;
			void this.update(next => {
				for (const key of old) {
					const value = next[key];
					const moved = file.path + key.slice(oldPath.length);
					if (value !== undefined && isSizeDocument(moved)) { next[moved] = value; delete next[key]; }
				}
			}).catch(() => new Notice('TypeBetter could not move a saved text size.'));
		}));
	}

	set(path: string, size: number | null): Promise<void> {
		if (!isSizeDocument(path) || (size !== null && parseDocumentSize(size) === null)) {
			return Promise.reject(new Error('Invalid document size or path.'));
		}
		return this.update(sizes => {
			if (size === null) delete sizes[path];
			else sizes[path] = size;
		});
	}
	private update(edit: (sizes: Record<string, number>) => void): Promise<void> {
		const job = this.writing.then(async () => {
			if (this.stopped) return;
			const previous = this.plugin.settings.documentFontSizes;
			const next = { ...previous };
			edit(next);
			this.plugin.settings.documentFontSizes = next;
			try { await this.plugin.saveSettings(); }
			catch (error) {
				if (this.plugin.settings.documentFontSizes === next) this.plugin.settings.documentFontSizes = previous;
				throw error;
			}
			this.refresh();
		});
		this.writing = job.catch(() => {});
		return job;
	}

	refresh(): void {
		if (this.stopped) return;
		const styled = new Set<HTMLElement>();
		this.plugin.app.workspace.iterateAllLeaves(({view}) => {
			const canvas = view.getViewType() === 'canvas';
			if (!canvas && !(view instanceof MarkdownView)) return;
			const { contentEl: root, file } = view as CanvasView;
			if (!root || !file) return;
			const size = this.plugin.settings.documentFontSizes[file.path];
			if (size === undefined) return;
			let frames = this.canvasFrames.get(root);
			if (canvas && !frames) {
				frames = new CanvasTextFrameSize(root);
				this.canvasFrames.set(root, frames);
			}
			if (!canvas && frames) {
				frames.destroy();
				this.canvasFrames.delete(root);
				frames = undefined;
			}
			apply(root, canvas, size, frames);
			styled.add(root);
		});
		for (const root of this.styled) {
			if (styled.has(root)) continue;
			clear(root);
			this.canvasFrames.get(root)?.destroy();
			this.canvasFrames.delete(root);
		}
		for (const root of styled) this.styled.add(root);
		for (const root of this.styled) if (!styled.has(root)) this.styled.delete(root);
	}

	openCanvasTextSize(view: CanvasView, current?: EditorView): void {
		const path = view.file?.path;
		if (!path) return;
		if (current && !current.state.selection.main.empty) {
			new Notice('Clear the selection to set the Canvas default. Use Size and headings for selected text.');
			return;
		}
		new CanvasSizeModal(this, view, path, current).open();
	}

	destroy(): void {
		this.stopped = true;
		for (const root of this.styled) clear(root);
		this.styled.clear();
		for (const frames of this.canvasFrames.values()) frames.destroy();
		this.canvasFrames.clear();
	}
}
