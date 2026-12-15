import { toolbarPortalDocument, toToolbarPortalRect, type ToolbarSurface } from '../editor/toolbar-surface';

const ownUI = '.inkwell-floating-toolbar,.inkwell-toolbar-popover,.typebetter-note-toolbar,.canvas-menu,.canvas-node-toolbar,.view-header,.menu,.suggestion-container,.modal-container';
const actionSelector = 'button,[role="button"],.clickable-icon,[data-command]';
const hiddenClass = 'typebetter-duplicate-selection-toolbar';

// Detect the formatting controls by command, label or Lucide icon rather than the theme or plugin name.
export function hasFormattingToolbarSignature(values: readonly string[]): boolean {
	const contains = (pattern: RegExp) => values.some(value => pattern.test(value));
	return contains(/\b(?:bold|gras|strong)\b/i) && contains(/\b(?:italic|italique)\b/i)
		&& contains(/\b(?:strikethrough|strike|underline|barré)\b/i)
		&& (contains(/\b(?:code|code-xml|code2)\b/i) || contains(/\b(?:link|lien)\b/i))
		&& values.length >= 4 && values.length <= 24;
}

function controlLabel(button: Element): string {
	return ['aria-label','title','data-tooltip','data-command','data-command-id','data-action','class']
		.map(name => button.getAttribute(name) ?? '')
		.concat(Array.from(button.querySelectorAll('svg,use'), icon =>
			[icon.getAttribute('class'),icon.getAttribute('data-lucide'),icon.getAttribute('href')].join(' ')))
		.concat(button.textContent?.trim() ?? '')
		.join(' ');
}

/** Suppress only competing floating formatting controls while our selection bar is visible. */
export class SelectionToolbarCompat {
	private view?: ToolbarSurface['view'];
	private observers: MutationObserver[] = [];
	private styles: HTMLStyleElement[] = [];
	private hidden = new Set<HTMLElement>();

	start(surface: ToolbarSurface): void {
		if (this.view === surface.view) { this.scan(surface); return; }
		this.stop();
		this.view = surface.view;
		const editorDoc = surface.view.dom.ownerDocument;
		for (const doc of new Set([editorDoc, toolbarPortalDocument(editorDoc)])) {
			const Observer = doc.defaultView?.MutationObserver;
			if (!Observer || !doc.body) continue;
			if (doc !== toolbarPortalDocument(editorDoc)) {
				const style = doc.createElement('style');
				style.textContent = '.' + hiddenClass + ' { display:none !important; }';
				doc.head.appendChild(style);
				this.styles.push(style);
			}
			const observer = new Observer(records => {
				if (records.some(record => Array.from(record.addedNodes).some(node => node.nodeType === 1)
					|| (record.type === 'attributes' && (record.target as Element).matches?.('[role="toolbar"],[class*="toolbar"],[class*="format"]')))) this.scan(surface);
			});
			observer.observe(doc.body, { childList:true, subtree:true, attributes:true, attributeFilter:['style','aria-hidden','hidden'] });
			this.observers.push(observer);
		}
		this.scan(surface);
	}

	private scan(surface: ToolbarSurface): void {
		const {view} = surface;
		if (!view.dom.isConnected) return;
		const editorDoc = view.dom.ownerDocument;
		const portalDoc = toolbarPortalDocument(editorDoc);
		const selection = view.state.selection.main;
		const caret = view.coordsAtPos(selection.head) ?? view.coordsAtPos(selection.anchor);
		if (!caret) return;
		for (const doc of new Set([editorDoc,portalDoc])) {
			const win = doc.defaultView;
			if (!win) continue;
			const point = doc === editorDoc ? caret : toToolbarPortalRect(caret,editorDoc);
			const visited = new Set<HTMLElement>();
			for (const control of Array.from(doc.querySelectorAll<HTMLElement>(actionSelector))) {
				if (control.closest(ownUI) || !/\b(?:bold|gras|strong)\b/i.test(controlLabel(control))) continue;
				for (let el = control.parentElement, depth = 0; el && el !== doc.body && depth < 5; el = el.parentElement, depth++) {
					if (el.matches('.cm-editor,.cm-content,.workspace-leaf,.canvas-node') || el.closest(ownUI)) break;
					if (visited.has(el)) continue;
					visited.add(el);
					const style = win.getComputedStyle(el);
					if (style.position !== 'absolute' && style.position !== 'fixed') continue;
					const bounds = el.getBoundingClientRect();
					if (bounds.width < 70 || bounds.width > 1050 || bounds.height < 14 || bounds.height > 110
						|| bounds.left > point.right + 180 || bounds.right < point.left - 180
						|| bounds.top > point.bottom + 135 || bounds.bottom < point.top - 135) continue;
					const controls = Array.from(el.querySelectorAll(actionSelector))
						.filter(action => !action.parentElement?.closest(actionSelector));
					if (!hasFormattingToolbarSignature(controls.map(controlLabel))) continue;
					el.classList.add(hiddenClass);
					this.hidden.add(el);
					break;
				}
			}
		}
	}

	stop(): void {
		this.view = undefined;
		for (const observer of this.observers) observer.disconnect();
		this.observers.length = 0;
		for (const style of this.styles) style.remove();
		this.styles.length = 0;
		for (const element of this.hidden) element.classList.remove(hiddenClass);
		this.hidden.clear();
	}
}
