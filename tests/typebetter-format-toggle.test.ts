import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Editor, EditorPosition } from 'obsidian';
import { toggleSelectionFormat, type InlineFormatType } from '../src/commands/inline-format';
import { createEditGuard, executeInlineFormatOnView } from '../src/editor/tag-navigation/extension';
import type { EmbedSelectionTracker } from '../src/editor/embed-selection';
import { parseLine, transformLine } from '../src/format/color-spans';
import { analyzeSelectionFormatting } from '../src/format/markdown-formats';

const styled = 'Before <span data-inkwell="1" style="color: red; background-color: yellow; font-size: 1.25em; font-weight: bold; font-style: italic; text-decoration: underline line-through;">word</span> after';
const types = ['bold', 'italic', 'underline', 'strikethrough'] as const;

for (const format of types) {
	for (const atCaret of [true, false]) {
		void test(`CodeMirror toggles ${format} off and on with ${atCaret ? 'a caret' : 'a selected word'} and the tag guard enabled`, () => {
			const start = styled.indexOf('word');
			let st = EditorState.create({
				doc: styled,
				selection: atCaret ? { anchor: start + 2 } : { anchor: start, head: start + 4 },
				extensions: [createEditGuard({
					isActive: () => true,
					isBoldSupported: () => true,
					onRefuse: () => assert.fail('The typing guard refused an intentional formatting change'),
				})],
			});
			const view = {
				get state() { return st; },
				dispatch(next: { state: EditorState }) { st = next.state; },
			} as unknown as EditorView;

			const state = () => analyzeSelectionFormatting(st.doc.toString(), st.selection.main.from, st.selection.main.to);
			assert.equal(state()[format], 'all');
			assert.ok(executeInlineFormatOnView(view, () => true, format));
			assert.equal(state()[format], 'none');
			for (const other of types.filter(t => t !== format)) assert.equal(state()[other], 'all');
			const span = parseLine(st.doc.toString()).find(s => s.text === 'word');
			assert.equal(span?.color, 'red');
			assert.equal(span?.highlight, 'yellow');
			assert.equal(span?.fontSize, '1.25em');
			assert.ok(executeInlineFormatOnView(view, () => true, format));
			assert.equal(state()[format], 'all');
		});
	}
}

void test('caret in the second of adjacent spans changes only that span', () => {
	const line = '<span data-inkwell="1" style="color: red; font-weight: bold;">one</span><span data-inkwell="1" style="color: blue; font-weight: bold;">two</span>';
	const pos = line.indexOf('>two') + 1;
	const r = transformLine(line, pos, pos, { type: 'toggle-bold' });
	assert.ok(r.success && r.result);
	assert.equal(r.result.text, line.replace('color: blue; font-weight: bold;', 'color: blue;'));
	assert.equal(transformLine(line, line.indexOf('</span><span') + '</span>'.length, line.indexOf('</span><span') + '</span>'.length, { type: 'toggle-bold' }).success, false);
});

void test('actual editor command toggles styles off and on without losing selection or color', () => {
	let line = styled;
	const cursor = (ch: number): EditorPosition => ({ line: 0, ch });
	let from = cursor(line.indexOf('word'));
	let to = cursor(from.ch + 4);
	const editor = {
		getLine: () => line,
		getCursor: (which: string) => which === 'from' ? from : to,
		transaction: (tx: { changes: { from: EditorPosition; to: EditorPosition; text: string }[]; selection: { from: EditorPosition; to: EditorPosition } }) => {
			const [change] = tx.changes;
			assert.ok(change);
			line = line.slice(0, change.from.ch) + change.text + line.slice(change.to.ch);
			({ from, to } = tx.selection);
		},
	} as unknown as Editor;
	const tracker = {} as EmbedSelectionTracker;
	for (const format of types satisfies readonly InlineFormatType[]) {
		assert.ok(toggleSelectionFormat(editor, tracker, format));
		assert.equal(analyzeSelectionFormatting(line, from.ch, to.ch)[format], 'none');
		assert.equal(line.slice(from.ch, to.ch), 'word');
		assert.ok(line.includes('color: red;'));
		assert.ok(toggleSelectionFormat(editor, tracker, format));
		assert.equal(analyzeSelectionFormatting(line, from.ch, to.ch)[format], 'all');
	}
});
