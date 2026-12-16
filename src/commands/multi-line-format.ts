import { EditorSelection, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Editor, EditorPosition } from 'obsidian';
import { parseLine, transformLine, type OperationType } from '../format/color-spans';
import { analyzeSelectionFormatting, type FormattingStateMap, type FormatType } from '../format/markdown-formats';
import { minimalDiff } from '../utils/text-diff';
import { proseLines } from './canvas-card-format';

export interface MultiLineRange {
	text: string;
	from: EditorPosition;
	to: EditorPosition;
	backward: boolean;
}

function selectedProse({ text, from, to }: MultiLineRange) {
	return proseLines(text, from.line, to.line).flatMap(({ index, line, from: start, to: end }) => {
		const begin = index === from.line ? Math.max(start, from.ch) : start;
		const finish = index === to.line ? Math.min(end, to.ch) : end;
		return begin < finish ? [{index, line, start, end, begin, finish}] : [];
	});
}

export function multiLineSegments(range: MultiLineRange) {
	return selectedProse(range).flatMap(({line,begin,finish}) =>
		parseLine(line).filter(segment => segment.rawStart < finish && segment.rawEnd > begin));
}

const toggles = ['bold', 'italic', 'underline', 'strikethrough'] as const;
function formatting(parts: ReturnType<typeof selectedProse>): FormattingStateMap {
	const byLine = parts.map(({line,begin,finish}) => analyzeSelectionFormatting(line, begin, finish));
	const state = (key: FormatType) => byLine.length && byLine.every(v => v[key] === 'all') ? 'all'
		: byLine.some(v => v[key] !== 'none') ? 'mixed' : 'none';
	return {bold:state('bold'),italic:state('italic'),underline:state('underline'),strikethrough:state('strikethrough')};
}
export function multiLineFormatting(range: MultiLineRange) {
	const parts = selectedProse(range);
	return { hasProse: parts.length > 0, state: formatting(parts) };
}

export function planMultiLineFormat(range: MultiLineRange, requested: OperationType) {
	const parts = selectedProse(range);
	const toggle = toggles.find(f => requested.type === `toggle-${f}`);
	const op = toggle ? {type: `${formatting(parts)[toggle] === 'all' ? 'remove' : 'set'}-${toggle}`} as OperationType : requested;
	const changes = [];
	let from = range.from;
	let to = range.to;
	for (const {index,line,start,end,begin,finish} of parts) {
		// Keep structural Markdown prefixes and trailing whitespace outside the transform.
		const result = transformLine(line.slice(start,end), begin-start, finish-start, op).result;
		if (!result) continue;
		const next = line.slice(0,start) + result.text + line.slice(end);
		if (line === next) continue;
		const diff = minimalDiff(line,next);
		changes.push({from:{line:index,ch:diff.start},to:{line:index,ch:diff.end},text:diff.insert});
		if (index === from.line && from.ch >= start) from = {line:index,ch:start+result.from};
		if (index === to.line) to = {line:index,ch:to.ch <= end ? start+result.to : to.ch + next.length-line.length};
	}
	return { changes, from, to };
}

/** Make one undoable transaction and preserve the direction of the user's selection. */
export function applyMultiLineFormat(editor: Editor, range: MultiLineRange, op: OperationType): boolean {
	const view = (editor as Editor & {cm?:EditorView}).cm;
	if (view && (!view.dom.isConnected || view.state.readOnly || view.state.selection.ranges.length !== 1)) return false;
	if (editor.getValue() !== range.text) return false;
	const { changes, from, to } = planMultiLineFormat(range,op);
	if (!changes.length) return false;
	const anchor = range.backward ? to : from, head = range.backward ? from : to;
	if (view) {
		const offset = (p: EditorPosition) => view.state.doc.line(p.line+1).from + p.ch;
		const transaction = view.state.changes(changes.map(c => ({from:offset(c.from),to:offset(c.to),insert:c.text})));
		const next = transaction.apply(view.state.doc);
		const nextOffset = (p: EditorPosition) => next.line(p.line+1).from + p.ch;
		view.dispatch({changes:transaction,selection:EditorSelection.single(nextOffset(anchor),nextOffset(head)),
			annotations:Transaction.userEvent.of('typebetter.format')});
	} else {
		editor.transaction({changes,selection:{from:anchor,to:head}});
	}
	return true;
}
