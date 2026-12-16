import { EditorSelection, Transaction } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view';
import type { Editor } from 'obsidian';
import { alignmentMarker, splitAlignmentMarker, type ParagraphAlignment } from '../format/alignment-marker';
import { proseLines } from './canvas-card-format';
import type { CapturedEditorSelection } from './selection-state';

interface Paragraph { start: number; end: number; marker: string; alignment?: ParagraphAlignment }
interface TextRange { from: {line:number;ch:number}; to: {line:number;ch:number} }

/** Blank-delimited prose paragraphs only. Structural or protected siblings make a run ineligible. */
function paragraphs(text: string): Paragraph[] {
	const lines = text.split('\n');
	const safe = new Set(proseLines(text).map(({index}) => index));
	const out: Paragraph[] = [];
	const structural = /^\s{0,3}(?:#{1,6}(?:\s|$)|>|[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$)|(?:={2,}|-{2,})\s*$|\^\S+\s*$)/;
	for (let i = 0; i < lines.length;) {
		if (!lines[i]?.trim()) { i++; continue; }
		const start = i;
		const {marker,alignment} = splitAlignmentMarker(lines[i]!);
		let valid = true;
		while (i < lines.length && lines[i]?.trim()) {
			const part = splitAlignmentMarker(lines[i]!);
			const body = part.body;
			if (!body.trim() || !safe.has(i) || structural.test(body) || /^\s/.test(body)
				|| (i > start && part.marker) || /(?:^|\s)\^[A-Za-z0-9-]+\s*$/.test(body)
				|| /(^|[^\\])\$/.test(body) || /<\/?(?!span\b|u\b)[A-Za-z]/i.test(body)
				|| /\[[^\]]+\](?:\s*\[|$)/.test(body) || /!\[/.test(body)) valid = false;
			i++;
		}
		if (valid) out.push({start,end:i - 1,marker,alignment});
	}
	return out;
}

function touched(text: string, range: TextRange): Paragraph[] {
	// A selection ending at column zero has not selected anything on that line.
	const last = range.to.line > range.from.line && range.to.ch === 0 ? range.to.line - 1 : range.to.line;
	return paragraphs(text).filter(p => p.start <= last && p.end >= range.from.line);
}

export function planParagraphAlignment(text: string, range: TextRange, alignment: ParagraphAlignment | null) {
	const next = alignment ? alignmentMarker(alignment) : '';
	return touched(text, range).filter(p=>p.marker !== next).map(p=>({line:p.start,old:p.marker,text:next}));
}

function nativeRange(selection: CapturedEditorSelection) {
	if (!selection.hasSelection || selection.widgetSelection) return null;
	const editor = selection.editor;
	const view = (editor as Editor & {cm?:EditorView}).cm;
	if (!view?.dom.isConnected || view.state.readOnly || view.state.selection.ranges.length !== 1) return null;
	const active = view.state.selection.main;
	if (active.empty) return null;
	return {
		text:view.state.doc.toString(), view, active,
		range:{from: editor.offsetToPos(active.from),to:editor.offsetToPos(active.to)},
	};
}

export function canAlignParagraphSelection(selection: CapturedEditorSelection): boolean {
	const capture = nativeRange(selection);
	return !!capture && touched(capture.text,capture.range).length > 0;
}

export function applyParagraphAlignment(selection: CapturedEditorSelection, alignment: ParagraphAlignment | null): boolean {
	const capture = nativeRange(selection);
	if (!capture) return false;
	const {text,view,active,range} = capture;
	const edits = planParagraphAlignment(text,range,alignment);
	if (!edits.length) return false;
	const changes = view.state.changes(edits.map(edit => {
		const start = view.state.doc.line(edit.line+1).from;
		return {from:start,to:start+edit.old.length,insert:edit.text};
	}));
	const from = changes.mapPos(active.from, 1), to = changes.mapPos(active.to, -1);
	view.dispatch({changes,selection:EditorSelection.single(active.anchor > active.head ? to : from,active.anchor > active.head ? from : to),
		annotations:Transaction.userEvent.of('typebetter.alignment')});
	return true;
}

function alignmentDecorations(view: EditorView): DecorationSet {
	const text = view.state.doc.toString();
	if (!text.includes('data-typebetter-align=')) return Decoration.none;
	const decorations = [];
	for (const p of paragraphs(text)) {
		if (!p.alignment) continue;
		for (let i = p.start; i <= p.end; i++) {
			const pos = view.state.doc.line(i+1).from;
			decorations.push(Decoration.line({ class:`typebetter-paragraph-align-${p.alignment}` }).range(pos));
		}
	}
	return Decoration.set(decorations);
}

export const paragraphAlignmentExtension = ViewPlugin.fromClass(class {
	decorations: DecorationSet;
	constructor(view: EditorView) { this.decorations = alignmentDecorations(view); }
	update(update: ViewUpdate) { if(update.docChanged) this.decorations = alignmentDecorations(update.view); }
}, { decorations: plugin=>plugin.decorations });
