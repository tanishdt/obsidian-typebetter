import { syntaxTree } from '@codemirror/language';
import { Annotation, EditorState, Prec, StateEffect, StateField, Text, Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import {
	buildSpan, findStyledSegmentAtCaret, getLinePrefixLength, hasDecoration,
	isSameAppearance, parseLine, type HighlightAppearance,
} from '../format/color-spans';

export interface TypingStyle {
	bold: boolean;
	italic: boolean;
	underline: boolean;
	strikethrough: boolean;
	color: string | null;
	highlight: string | null;
	size: string | null;
	fontFamily: string | null;
	highlightAppearance: HighlightAppearance | null;
}

export const plainTypingStyle: Readonly<TypingStyle> = Object.freeze({
	bold: false, italic: false, underline: false, strikethrough: false,
	color: null, highlight: null, size: null, fontFamily: null, highlightAppearance: null,
});

export const typingStyleRewrite = Annotation.define<boolean>();
const setStyle = StateEffect.define<TypingStyle | null>();
const state = StateField.define<TypingStyle | null>({
	create: () => null,
	update(style, tr) {
		for (const effect of tr.effects) if (effect.is(setStyle)) return effect.value;
		if (!style) return null;
		if (tr.docChanged && !tr.isUserEvent('input.type') && !tr.isUserEvent('delete') && !tr.isUserEvent('undo') && !tr.isUserEvent('redo')) return null;
		if (!tr.docChanged && tr.selection && !tr.newSelection.eq(tr.startState.selection)) return null;
		return style;
	},
});

const encode = (s: string) => s.replace(/[&<>]/g, c => c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;');
const hasStyle = (s: TypingStyle) =>
	Boolean(s.bold || s.italic || s.underline || s.strikethrough || s.color || s.highlight || s.size || s.fontFamily);

function inheritedStyle(span: ReturnType<typeof findStyledSegmentAtCaret>): TypingStyle {
	if (!span) return { ...plainTypingStyle };
	return {
		bold: span.fontWeight === 'bold' || Number(span.fontWeight) >= 600,
		italic: span.fontStyle === 'italic' || span.fontStyle === 'oblique',
		underline: hasDecoration(span.textDecoration, 'underline'),
		strikethrough: hasDecoration(span.textDecoration, 'line-through'),
		color: span.color, size: span.fontSize, fontFamily: span.fontFamily, highlight: span.highlight,
		highlightAppearance: span.highlightAppearance ?? null,
	};
}

export function readTypingStyle(view: EditorView): TypingStyle {
	const armed = view.state.field(state, false);
	if (armed) return { ...armed };
	const range = view.state.selection.main;
	const line = view.state.doc.lineAt(range.head);
	return inheritedStyle(findStyledSegmentAtCaret(parseLine(line.text), range.head - line.from));
}

/** Returns false for unsupported, read-only, or noncollapsed editor states. */
export function setTypingStyle(view: EditorView, patch: Partial<TypingStyle>): boolean {
	const { state: editor } = view;
	if (editor.field(state, false) === undefined || editor.readOnly || editor.selection.ranges.length !== 1 || !editor.selection.main.empty) return false;
	const pos = editor.selection.main.head;
	if (!canStyleAt(editor, pos)) return false;
	const combined = { ...readTypingStyle(view), ...patch };
	if (!combined.highlight) combined.highlightAppearance = null;
	view.dispatch({ effects: setStyle.of(combined), annotations: Transaction.addToHistory.of(false) });
	return true;
}

export function clearTypingStyle(view: EditorView): boolean {
	return setTypingStyle(view, plainTypingStyle);
}

function canStyleAt(editor: EditorState, pos: number): boolean {
	const blocked = /(?:hmd-codeblock|code[-_ ]?(?:block|fence|mark)|fencedcode|inlinecode|hypermd.+code|formatting-link|hmd-internal-link|wikilink|linklabel|linkdestination|barelink|url|math)/i;
	for (const side of [-1, 1] as const) {
		let node = syntaxTree(editor).resolveInner(pos, side);
		for (;;) {
			if (pos > node.from && pos < node.to && blocked.test(node.name)) return false;
			if (!node.parent) break;
			node = node.parent;
		}
	}
	const line = editor.doc.lineAt(pos);
	const offset = pos - line.from;
	if (offset < getLinePrefixLength(line.text) || /^\s*(?:\x60{3,}|~{3,})/.test(line.text)) return false;
	const inline = /(`+)[^`]*?\1|\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^\n)]*\)|\${1,2}[^$\n]+\${1,2}/g;
	for (const match of line.text.matchAll(inline)) {
		const i = match.index;
		if (offset > i && offset < i + match[0].length) return false;
	}
	return true;
}

function styledText(text: string, style: TypingStyle): { insert: string; offset: number } {
	if (!hasStyle(style)) return { insert: text, offset: text.length };
	const encoded = encode(text);
	const decorations = [style.underline ? 'underline' : '', style.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ');
	const insert = buildSpan(encoded, {
		isInkwell: true, color: style.color, highlight: style.highlight, fontSize: style.size,
		fontFamily: style.fontFamily, highlightAppearance: style.highlightAppearance,
		fontWeight: style.bold ? 'bold' : null, fontStyle: style.italic ? 'italic' : null,
		textDecoration: decorations || null,
	});
	return { insert, offset: insert.endsWith('</span>') ? insert.length - '</span>'.length : insert.length };
}

function sameStyle(a: TypingStyle, b: TypingStyle): boolean {
	return a.bold === b.bold && a.italic === b.italic && a.underline === b.underline
		&& a.strikethrough === b.strikethrough && a.color === b.color && a.highlight === b.highlight
		&& a.size === b.size && a.fontFamily === b.fontFamily && isSameAppearance(a.highlightAppearance, b.highlightAppearance);
}

type Edit = { from: number; to: number; insert: string; cursor: number };
export function planStyledTyping(doc: Text, pos: number, text: string, style: TypingStyle): Edit | undefined {
	if (!text || /[\r\n]/.test(text)) return undefined;
	const line = doc.lineAt(pos);
	const local = pos - line.from;
	const segments = parseLine(line.text);
	const span = findStyledSegmentAtCaret(segments, local);
	if (!span) {
		// Never insert markup inside the source of any HTML tag or unmanaged span.
		if (!hasStyle(style) || /<[^>]*$/.test(line.text.slice(0, local)) || segments.some(s => s.isUnmarked && s.rawStart < local && local < s.rawEnd)) return undefined;
		const result = styledText(text, style);
		return { from: pos, to: pos, insert: result.insert, cursor: pos + result.offset };
	}
	// Complex legacy spans can contain Markdown or unrelated attributes. Let the normal editor guard handle them.
	if (/[<>]/.test(span.text) || Object.keys(span.otherAttrs).length || Object.keys(span.otherStyles).length) return undefined;
	const open = line.text.slice(span.rawStart, span.innerStart);
	const inner = local - span.innerStart;
	const suffix = span.text.length - inner;
	if (sameStyle(inheritedStyle(span), style)) {
		const insert = encode(text);
		return { from: pos, to: pos, insert, cursor: pos + insert.length };
	}
	const result = styledText(text, style);
	if (!suffix) {
		const after = line.from + span.rawEnd;
		return { from: after, to: after, insert: result.insert, cursor: after + result.offset };
	}
	if (!inner) {
		const before = line.from + span.rawStart;
		return { from: before, to: before, insert: result.insert, cursor: before + result.offset };
	}
	const close = '</span>';
	return { from: pos, to: pos, insert: close + result.insert + open, cursor: pos + close.length + result.offset };
}

function applyFormattedInput(tr: Transaction) {
	const old = tr.startState;
	const style = old.field(state, false);
	if (!style || old.readOnly || !tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) return tr;
	const caret = old.selection.main;
	if (!caret.empty || old.selection.ranges.length !== 1 || !canStyleAt(old, caret.head)) return tr;
	const edits: { from: number; to: number; text: string }[] = [];
	tr.changes.iterChanges((from, to, _b, _e, text) => { edits.push({ from, to, text: text.toString() }); });
	const edit = edits[0];
	if (edits.length !== 1 || !edit || edit.from !== caret.head || edit.to !== caret.head) return tr;
	const plan = planStyledTyping(old.doc, caret.head, edit.text, style);
	if (!plan) return tr;
	if (plan.from === caret.head && plan.to === caret.head && plan.insert === edit.text) return tr;
	// The structural guard skips this one balanced, validated formatting rewrite.
	// It belongs to the same history event as the user’s input.
	return {
		changes: { from: plan.from, to: plan.to, insert: plan.insert },
		selection: { anchor: plan.cursor }, effects: tr.effects,
		annotations: [Transaction.userEvent.of('input.type'), typingStyleRewrite.of(true)], scrollIntoView: tr.scrollIntoView,
	};
}

type Composition = { doc: Text; at: number; style: TypingStyle };
const composition = ViewPlugin.fromClass(class {
	session: Composition | null = null;
	timer: number | undefined;
	constructor(readonly view: EditorView) {}
	destroy() { this.view.dom.ownerDocument.defaultView?.clearTimeout(this.timer); }
}, {
	eventHandlers: {
		compositionstart(_event, view) {
			const { state: editor } = view;
			const caret = editor.selection.main;
			const style = editor.field(state, false);
			const line = editor.doc.lineAt(caret.head);
			const inSpan = findStyledSegmentAtCaret(parseLine(line.text), caret.head - line.from);
			if (style && hasStyle(style) && caret.empty && !inSpan && canStyleAt(editor, caret.head)) {
				this.session = { doc: editor.doc, at: caret.head, style };
			}
			return false;
		},
		compositionend(_event, view) {
			const session = this.session;
			this.session = null;
			if (!session) return false;
			// Let CodeMirror/browser settle the final composition before adding markup.
			this.timer = view.dom.ownerDocument.defaultView?.setTimeout(() => {
				const current = view.state;
				const added = current.doc.length - session.doc.length;
				if (view.composing || !view.dom.isConnected || current.readOnly || added < 1 || current.selection.main.head !== session.at + added) return;
				const end = session.at + added;
				if (!current.doc.replace(session.at, end, Text.empty).eq(session.doc)) return;
				const entered = current.doc.sliceString(session.at, end);
				const plan = planStyledTyping(session.doc, session.at, entered, session.style);
				if (!plan || plan.from !== session.at || plan.to !== session.at) return;
				view.dispatch({
					changes: { from: session.at, to: end, insert: plan.insert },
					selection: { anchor: plan.cursor }, effects: setStyle.of(session.style), filter: false,
					annotations: Transaction.userEvent.of('input.type.compose'),
				});
			}, 30);
			return false;
		},
	},
});

export const typingStyleExtension = [
	state, Prec.lowest(EditorState.transactionFilter.of(applyFormattedInput)), composition,
];
