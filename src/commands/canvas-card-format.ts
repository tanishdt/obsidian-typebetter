import { splitAlignmentMarker } from '../format/alignment-marker';
import { EditorSelection, Transaction } from '@codemirror/state';
import type { Editor } from 'obsidian';
import { getLinePrefixLength, parseLine, transformLine, type OperationType } from '../format/color-spans';
import { analyzeSelectionFormatting, type FormattingStateMap, type FormatType } from '../format/markdown-formats';
import { toolbarSurfaceFromNode } from '../editor/toolbar-surface';
import type { EditorView } from '@codemirror/view';

const formats = ['bold', 'italic', 'underline', 'strikethrough'] as const;
type TextLine = { index: number; line: string; from: number; to: number };

/** Treat code, display math, links, embeds and unmanaged markup as protected. */
export function proseLines(text: string, first = 0, last = Infinity): TextLine[] {
	const lines = text.split('\n');
	const prose: TextLine[] = [];
	let fence: { sign: string; count: number } | undefined;
	let math = false;
	let comment = false;
	let html: string | undefined;
	let table = false;
	const frontmatterEnd = lines[0]?.trim() === '---' ? lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)$/.test(line.trim())) : -1;
	const tableDivider = (line: string) => /^\s*\|?\s*:?-{3,}:?\s*\|/.test(line);
	for (const [index, raw] of lines.entries()) {
		const { marker: align, body: line } = splitAlignmentMarker(raw);
		if (index > last) break;
		if (index <= frontmatterEnd) continue;
		const quote = /^(?:\s*>[ \t]?)+/.exec(line)?.[0].length ?? 0;
		const body = line.slice(quote);
		const listPrefix = /^ {0,3}(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(body)?.[0].length ?? 0;
		const block = body.slice(listPrefix);
		const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(block);
		if (fence) {
			if (marker && marker[1]?.[0] === fence.sign && marker[1].length >= fence.count && !marker[2]?.trim()) fence = undefined;
			continue;
		}
		if (marker?.[1]?.[0]) {
			fence = { sign: marker[1][0], count: marker[1].length };
			continue;
		}
		const dollar = /^\s*\$\$/.test(block);
		if (math || dollar) {
			if (dollar && (math || !block.trim().slice(2).includes('$$'))) math = !math;
			continue;
		}
		if (comment || body.includes('<!--')) {
			comment = !body.includes('-->');
			continue;
		}
		if (html) {
			if (body.toLowerCase().includes('</' + html + '>')) html = undefined;
			continue;
		}
		const open = /^\s*<(div|details|section|figure|pre|table|ul|ol|blockquote)\b/i.exec(block)?.[1]?.toLowerCase();
		if (open) {
			if (!body.toLowerCase().includes('</' + open + '>')) html = open;
			continue;
		}
		if (lines[index + 1] && tableDivider(lines[index + 1] ?? '')) { table = true; continue; }
		if (table && body.includes('|')) continue;
		table = false;
		if (index < first || !body.trim() || /^ {4}|^\t/.test(body) || /^\s*(?:[-*_]\s*){3,}$/.test(body)
			|| /^\s*=+\s*$/.test(body) || /^\s*\[.+?\]:/.test(body)
			|| /^\s*\[![^\]]+\]/.test(body) || /\x60|\$(?!\s)[^$\n]+\$|\[\[|\]\(|https?:\/\/|%%/.test(body)) continue;

		const isManagedTag = (tag: string) => /^<\/?u\s*>$/i.test(tag) || /^<\/span\s*>$/i.test(tag)
			|| /^<span\b[^>]*\bdata-inkwell\s*=\s*["']1["'][^>]*>$/i.test(tag);
		if (Array.from(body.matchAll(/<\/?[A-Za-z][^>]*>/g)).some(m => !isManagedTag(m[0]))) continue;
		if (parseLine(body).some(segment => segment.isUnmarked)) continue;
		const prefix = Math.max(listPrefix, getLinePrefixLength(body)) || /^\s*\d+\)\s+/.exec(body)?.[0].length || 0;
		const from = quote + prefix;
		const to = line.trimEnd().length;
		if (from < to) prose.push({ index, line: raw, from: from + align.length, to: to + align.length });
	}
	return prose;
}

export function wholeCanvasSelection(editor: Editor): string | undefined {
	const view = (editor as Editor & { cm?: EditorView }).cm;
	if (!view || !toolbarSurfaceFromNode(view.dom)?.canvas) return undefined;
	const selection = view.state.selection;
	if (selection.ranges.length !== 1 || selection.main.empty || selection.main.from !== 0
		|| selection.main.to !== view.state.doc.length) return undefined;
	return view.state.doc.toString();
}

function lineFormatting({ line, from, to }: TextLine): FormattingStateMap {
	return analyzeSelectionFormatting(line, from, to);
}

export function canvasFormattingState(text: string): FormattingStateMap {
	const lines = proseLines(text).map(lineFormatting);
	const state = (format: FormatType) => lines.length && lines.every(l => l[format] === 'all') ? 'all'
		: lines.some(l => l[format] !== 'none') ? 'mixed' : 'none';
	return { bold: state('bold'), italic: state('italic'), underline: state('underline'), strikethrough: state('strikethrough') };
}

export function planCanvasCardFormat(text: string, requested: OperationType): string {
	const lines = text.split('\n');
	const format = formats.find(f => requested.type === 'toggle-' + f);
	const op = format ? { type: (canvasFormattingState(text)[format] === 'all' ? 'remove-' : 'set-') + format } as OperationType : requested;
	for (const { index, line, from, to } of proseLines(text)) {
		// Separate the structural prefix so nested headings, quotes and lists survive.
		const result = transformLine(line.slice(from, to), 0, to - from, op);
		if (result.success && result.result) lines[index] = line.slice(0, from) + result.result.text + line.slice(to);
	}
	return lines.join('\n');
}

export function applyCanvasCardFormat(editor: Editor, original: string, op: OperationType): boolean {
	const view = (editor as Editor & { cm?: EditorView }).cm;
	if (!view?.dom.isConnected || view.state.readOnly || !toolbarSurfaceFromNode(view.dom)?.canvas
		|| view.state.doc.toString() !== original) return false;
	const next = planCanvasCardFormat(original, op);
	if (next === original) return false;
	view.dispatch({
		changes: { from: 0, to: original.length, insert: next },
		selection: EditorSelection.single(0, next.length),
		annotations: Transaction.userEvent.of('typebetter.format'),
	});
	return true;
}
