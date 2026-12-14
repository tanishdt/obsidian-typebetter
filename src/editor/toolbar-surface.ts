import { type Editor, type EditorPosition, type EditorTransaction, editorInfoField } from 'obsidian';
import { EditorSelection, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

const CANVAS_CARD = '.canvas-node';
const MARKDOWN_SURFACE = '.markdown-source-view';
const adapters = new WeakMap<EditorView, Editor>();

export interface ToolbarSurface {
	editor: Editor;
	view: EditorView;
	host: HTMLElement;
	path: string | null;
	canvas: boolean;
}

/** Stable, minimal Obsidian editor facade for Canvas cards without an Editor bridge. */
export function toolbarEditorAdapter(view: EditorView): Editor {
	const existing = adapters.get(view);
	if (existing) return existing;
	const position = (offset: number): EditorPosition => {
		const line = view.state.doc.lineAt(offset);
		return { line: line.number - 1, ch: offset - line.from };
	};
	const currentOffset = (at: EditorPosition) => view.state.doc.line(at.line + 1).from + at.ch;
	const adapter = {
		cm: view,
		getLine: (n: number) => view.state.doc.line(n + 1).text,
		lineCount: () => view.state.doc.lines,
		getCursor: (side?: 'from' | 'to' | 'head' | 'anchor') => position(view.state.selection.main[side ?? 'head']),
		posToOffset: currentOffset,
		offsetToPos: position,
		getValue: () => view.state.doc.toString(),
		getSelection: () => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
		getRange: (from: EditorPosition, to: EditorPosition) => view.state.sliceDoc(currentOffset(from), currentOffset(to)),
		somethingSelected: () => !view.state.selection.main.empty,
		focus: () => view.focus(),
		hasFocus: () => view.hasFocus,
		setSelection: (from: EditorPosition, to: EditorPosition = from) => {
			view.dispatch({ selection: EditorSelection.single(currentOffset(from), currentOffset(to)) });
		},
		transaction: (transaction: EditorTransaction) => {
			if (view.state.readOnly || !view.dom.isConnected) return;
			const changes = view.state.changes((transaction.changes ?? []).map(change => ({
				from: currentOffset(change.from), to: currentOffset(change.to ?? change.from), insert: change.text,
			})));
			const after = changes.apply(view.state.doc);
			const afterOffset = (p: EditorPosition) => after.line(p.line + 1).from + p.ch;
			const range = transaction.selection;
			const selection = range ? EditorSelection.single(afterOffset(range.from), afterOffset(range.to ?? range.from)) : undefined;
			view.dispatch({
				changes, selection,
				annotations: Transaction.userEvent.of('typebetter.format'),
			});
		},
	} as unknown as Editor;
	adapters.set(view, adapter);
	return adapter;
}

function editorElement(node: Node | null): HTMLElement | undefined {
	if (!node) return;
	const element = node.nodeType === 1 ? node as Element : node.parentElement;
	return element?.closest<HTMLElement>('.cm-editor') ?? undefined;
}

export function toolbarSurfaceFromNode(node: Node | null): ToolbarSurface | undefined {
	const root = editorElement(node);
	if (!root?.isConnected) return;
	const frameCard = framesFor(root.ownerDocument)
		.map(frame => frame.closest<HTMLElement>(CANVAS_CARD)).find(card => card !== null);
	const host = root.closest<HTMLElement>(CANVAS_CARD) ?? frameCard ?? root.closest<HTMLElement>(MARKDOWN_SURFACE);
	if (!host) return;
	const view = EditorView.findFromDOM(root);
	if (!view || view.state.readOnly) return;
	const info = editorInfoField ? view.state.field(editorInfoField, false) : undefined;
	const nativeEditor = info?.editor;
	// Some widget/card editors point to a file's outer editor. Never write to that other editor.
	const exactNativeEditor = (nativeEditor as (Editor & { cm?: EditorView }) | undefined)?.cm === view ? nativeEditor : undefined;
	return {
		editor: exactNativeEditor ?? toolbarEditorAdapter(view), view, host,
		path: info?.file?.path ?? null, canvas: host.matches(CANVAS_CARD),
	};
}

/** Prefer the focused editor so a stale native selection in another pane can't win. */
export function toolbarSurfaceInDocument(doc: Document, eventTarget?: EventTarget | null): ToolbarSurface | undefined {
	const active = doc.activeElement;
	if (active?.tagName === 'IFRAME') {
		const embedded = (active as HTMLIFrameElement).contentDocument;
		if (embedded && active.closest(CANVAS_CARD)) {
			const nested = toolbarSurfaceInDocument(embedded);
			if (nested) return nested;
		}
	}
	const focused = toolbarSurfaceFromNode(active);
	if (focused) return focused;
	const selection = doc.getSelection();
	const from = selection?.anchorNode ?? null;
	const to = selection?.focusNode ?? null;
	if (from && to && !selection?.isCollapsed && editorElement(from) === editorElement(to)) {
		const selected = toolbarSurfaceFromNode(from);
		if (selected) return selected;
	}
	const target = eventTarget as Node | undefined;
	return target?.nodeType ? toolbarSurfaceFromNode(target) : undefined;
}

function framesFor(doc: Document): HTMLElement[] {
	const frames: HTMLElement[] = [];
	for (let win = doc.defaultView; win; ) {
		const frame = win.frameElement as HTMLElement | null;
		if (!frame) break;
		frames.push(frame);
		win = frame.ownerDocument.defaultView;
	}
	return frames;
}

export function toolbarPortalDocument(doc: Document): Document {
	const frames = framesFor(doc);
	return frames[frames.length - 1]?.ownerDocument ?? doc;
}

/** Transform a selection rectangle out of any scaled Canvas iframe(s). */
export function toToolbarPortalRect(rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>, doc: Document) {
	let { top, bottom, left, right } = rect;
	for (const frame of framesFor(doc)) {
		const box = frame.getBoundingClientRect();
		const sx = frame.offsetWidth ? box.width / frame.offsetWidth : 1;
		const sy = frame.offsetHeight ? box.height / frame.offsetHeight : 1;
		left = box.left + (frame.clientLeft + left) * sx;
		right = box.left + (frame.clientLeft + right) * sx;
		top = box.top + (frame.clientTop + top) * sy;
		bottom = box.top + (frame.clientTop + bottom) * sy;
	}
	return { top, bottom, left, right, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}
