/**
 * Canvas can mount a text editor in a blank, same-origin iframe. CSS on the
 * Canvas pane does not cross that document boundary, including for new cards.
 */
const PROTECTED = '.sg-block, .block-language-sketchgraph, .note-separator, .internal-embed, pre, img, table, .math-block';
const EMBED_CARD = '.canvas-node.is-file, .canvas-node.is-link, [data-node-type="file"], [data-node-type="link"]';
const TEXT_SURFACE = '.markdown-preview-view, .markdown-rendered, .markdown-source-view, .cm-editor, .cm-scroller, .cm-content';
const DEFAULT_HEADING = ['1.802em', '1.602em', '1.424em', '1.266em', '1.125em', '1em'];
const FRAME_STYLE = 'typebetter-canvas-frame-size';

function frameRules(size: number, ratio: string, theme: CSSStyleDeclaration): string {
	const heading = DEFAULT_HEADING.map((fallback, index) => {
		const n = index + 1;
		const native = theme.getPropertyValue('--h' + n + '-size').trim();
		const value = /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|pt|rem)$/i.test(native)
			? 'calc(' + native + ' * ' + ratio + ')'
			: /^(?:\d+(?:\.\d+)?|\.\d+)(?:em|%)$/i.test(native) ? native : fallback;
		return ':root :is(.markdown-preview-view h' + n + ', .markdown-rendered h' + n
			+ ', .cm-editor .HyperMD-header-' + n + '):not(:is(' + PROTECTED + ') *) { font-size: ' + value + '; }';
	});
	return ':root :is(' + TEXT_SURFACE + '):not(:is(' + PROTECTED + ', iframe) *, :has(' + PROTECTED + ', iframe)) { font-size: '
		+ size + 'pt; }\n' + heading.join('\n');
}

function isCanvasEditorFrame(frame: HTMLIFrameElement): boolean {
	const content = frame.closest('.canvas-node-content');
	const src = frame.getAttribute('src')?.trim();
	return !!content && !frame.closest(PROTECTED + ', ' + EMBED_CARD)
		&& !content.querySelector(PROTECTED)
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
