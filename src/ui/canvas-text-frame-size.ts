/**
 * Canvas can mount a text editor in a blank, same-origin iframe. CSS on the
 * Canvas pane does not cross that document boundary, including for new cards.
 */
import { canvasHeadingSize } from '../editor/document-size-values';

const PROTECTED = '.sg-block, .block-language-sketchgraph, .note-separator, .internal-embed, .cm-embed-block, .cm-preview-code-block, .HyperMD-codeblock, .math-block, .mathpad-editing-block, pre, table';
const EMBED_CARD = '.canvas-node.is-file, .canvas-node.is-link, [data-node-type="file"], [data-node-type="link"]';
const FRAME_STYLE = 'typebetter-canvas-frame-size';
// Set prose and editor lines directly, so neighboring widgets do not alter or inherit the override.
const PROSE = '.cm-content .cm-line, .markdown-rendered :is(p, li, dt, dd), .markdown-preview-view :is(p, li, dt, dd)';

function frameRules(size: number, ratio: string, theme: CSSStyleDeclaration): string {
	const safe = ':not(:is(' + PROTECTED + ', ' + EMBED_CARD + '), :is(' + PROTECTED + ', ' + EMBED_CARD + ') *)';
	const body = ':root :is(' + PROSE + ')' + safe + ':not(li:has(:is(' + PROTECTED + '))) { font-size: ' + size + 'pt; }';
	const heading = Array.from({ length: 6 }, (_, index) => {
		const n = index + 1;
		const value = canvasHeadingSize(theme.getPropertyValue('--h' + n + '-size'), n, size + 'pt', ratio);
		return ':root :is(.markdown-preview-view h' + n + ', .markdown-rendered h' + n
			+ ', .cm-content .HyperMD-header-' + n + ', .cm-content .cm-header-' + n + ')' + safe + ' { font-size: ' + value + '; }';
	});
	return [body, ...heading].join('\n');
}

function isCanvasEditorFrame(frame: HTMLIFrameElement): boolean {
	const content = frame.closest('.canvas-node-content');
	const src = frame.getAttribute('src')?.trim();
	return !!content && !frame.closest(PROTECTED + ', ' + EMBED_CARD)
		&& (!src || src === 'about:blank' || src === 'about:srcdoc');
}

interface FrameState {
	load: () => void;
	style?: HTMLStyleElement;
}

export class CanvasTextFrameSize {
	private readonly frames = new Map<HTMLIFrameElement, FrameState>();
	private readonly observer?: MutationObserver;
	private css = '';

	constructor(private readonly canvas: HTMLElement) {
		const Observer = canvas.ownerDocument.defaultView?.MutationObserver;
		if (!Observer) return;
		this.observer = new Observer(records => {
			// Changes to individual text nodes are unrelated to frame lifecycle.
			for (const r of records) {
				const changed = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
				if (changed.some(node => node.nodeType === 1 && (
					(node as Element).matches('iframe, ' + PROTECTED)
					|| (node as Element).querySelector('iframe, ' + PROTECTED)
				))) {
					this.sync();
					break;
				}
			}
		});
		this.observer.observe(canvas, {childList: true, subtree: true});
	}

	set(size: number, ratio: string, theme: CSSStyleDeclaration): void {
		this.css = frameRules(size, ratio, theme);
		this.sync();
	}

	private sync(): void {
		for (const [frame, state] of this.frames) {
			if (!this.canvas.contains(frame)) {
				frame.removeEventListener('load', state.load);
				state.style?.remove();
				this.frames.delete(frame);
			}
		}
		for (const frame of Array.from(this.canvas.querySelectorAll<HTMLIFrameElement>('.canvas-node-content iframe'))) {
			let state = this.frames.get(frame);
			if (!state) {
				// Observe only likely internal frames; never operate inside external embeds.
				if (!isCanvasEditorFrame(frame)) continue;
				state = {load: () => this.refreshFrame(frame)};
				this.frames.set(frame, state);
				frame.addEventListener('load', state.load);
			}
			this.refreshFrame(frame);
		}
	}

	private refreshFrame(frame: HTMLIFrameElement): void {
		const state = this.frames.get(frame);
		if (!state) return;
		const doc = this.canvas.contains(frame) && isCanvasEditorFrame(frame) ? frame.contentDocument : null;
		if (state.style && (!doc || state.style.ownerDocument !== doc)) {
			state.style.remove();
			state.style = undefined;
		}
		if (!doc?.head || !this.css || !/^about:(?:blank|srcdoc)$/.test(doc.URL)) return;
		if (!state.style?.isConnected) {
			state.style = doc.createElement('style');
			state.style.setAttribute('data-typebetter', FRAME_STYLE);
			doc.head.appendChild(state.style);
		}
		if (state.style.textContent !== this.css) state.style.textContent = this.css;
	}

	destroy(): void {
		this.observer?.disconnect();
		for (const [frame, state] of this.frames) {
			frame.removeEventListener('load', state.load);
			state.style?.remove();
		}
		this.frames.clear();
	}
}
