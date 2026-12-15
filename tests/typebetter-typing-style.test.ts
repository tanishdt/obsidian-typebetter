import { toggleSelectionFormat } from '../src/commands/inline-format';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState, Transaction, type TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { createEditGuard } from '../src/editor/tag-navigation/extension';
import {
	clearTypingStyle, setTypingStyle, readTypingStyle, typingStyleExtension,
} from '../src/editor/typing-style';

function editor(doc: string, cursor = doc.length) {
	const refusals: string[] = [];
	const inverses: ReturnType<EditorState['update']>['changes'][] = [];
	const view = {
		state: EditorState.create({
			doc, selection: { anchor: cursor },
			extensions: [typingStyleExtension, createEditGuard({
				isActive: () => true, isBoldSupported: () => true,
				onRefuse: (reason) => refusals.push(reason),
			})],
		}),
		dispatch(spec: TransactionSpec | Transaction) {
			const transaction = spec instanceof Transaction ? spec : this.state.update(spec);
			if (transaction.docChanged) inverses.unshift(transaction.changes.invert(this.state.doc));
			this.state = transaction.state;
		},
	};
	const styleView = view as unknown as EditorView;
	return {
		doc: () => view.state.doc.toString(), refusals, styleView,
		move(at: number) { view.dispatch({ selection: { anchor: at } }); },
		type(text: string, userEvent = 'input.type') {
			const from = view.state.selection.main.head;
			view.dispatch({ changes: { from, insert: text }, selection: { anchor: from + text.length }, userEvent });
		},
		undo: () => inverses.reduce((doc, inverse) => inverse.apply(doc), view.state.doc).toString(),
	};
}

test('arming bold, color, highlight and size inserts no markup until typing', () => {
	const e = editor('Start ');
	assert.ok(setTypingStyle(e.styleView, { bold: true, color: '#ca5533', highlight: '#FFFF00', size: '1.4em' }));
	assert.equal(e.doc(), 'Start ');
	e.type('Q'); e.type('&'); e.type('<');
	assert.match(e.doc(), /color: #ca5533/);
	assert.match(e.doc(), /font-weight: bold/);
	assert.match(e.doc(), /background-color: #FFFF00/i);
	assert.match(e.doc(), /font-size: 1\.4em/);
	assert.match(e.doc(), />Q&amp;&lt;<\/span>$/);
	assert.equal((e.doc().match(/<span /g) ?? []).length, 1);
	assert.deepEqual(e.refusals, []);
	assert.equal(e.undo(), 'Start ');
});

test('style changes or clear affect only future typing and do not nest spans', () => {
	const e = editor('');
	setTypingStyle(e.styleView, { bold: true, underline: true, strikethrough: true });
	e.type('one');
	setTypingStyle(e.styleView, { bold: false, italic: true });
	e.type('two');
	clearTypingStyle(e.styleView);
	e.type('three');
	assert.match(e.doc(), /font-weight: bold[^>]*>one<\/span><span[^>]*font-style: italic[^>]*>two<\/span>three$/);
	assert.equal((e.doc().match(/underline line-through/g) ?? []).length, 2);
	assert.deepEqual(e.refusals, []);
});

test('formatting inside a styled run splits it without changing either neighbor', () => {
	const source = '<span data-inkwell="1" style="font-weight: bold;">abcd</span>';
	const e = editor(source, source.indexOf('abcd') + 2);
	assert.equal(readTypingStyle(e.styleView).bold, true);
	assert.ok(setTypingStyle(e.styleView, { bold: false }));
	e.type('X');
	assert.equal(e.doc(), '<span data-inkwell="1" style="font-weight: bold;">ab</span>X<span data-inkwell="1" style="font-weight: bold;">cd</span>');
});

test('protect inline code, links and equations; caret movement drops pending typing style', () => {
	for (const syntax of ['`CODE`', '[[CODE]]', '[CODE](note)', '$' + 'CODE' + '$']) {
		const e = editor(syntax, syntax.indexOf('CODE') + 1);
		assert.equal(setTypingStyle(e.styleView, { bold: true }), false, syntax);
	}
	const e = editor('Plain');
	assert.equal(setTypingStyle(e.styleView, { bold: true }), true);
	e.move(1); e.type('Q');
	assert.equal(e.doc(), 'PQlain');
});

test('composition events are not rewritten while the IME is active', () => {
	const e = editor('');
	setTypingStyle(e.styleView, { bold: true });
	e.type('漢字', 'input.type.compose');
	assert.equal(e.doc(), '漢字');
	assert.equal(readTypingStyle(e.styleView).bold, true);
});


test('format commands arm and stack styles at the caret, then unarm independently', () => {
	const e = editor('Before ');
	const adapter = {cm:e.styleView} as unknown as Parameters<typeof toggleSelectionFormat>[0];
	const tracker = null as unknown as Parameters<typeof toggleSelectionFormat>[1];
	assert.equal(toggleSelectionFormat(adapter,tracker,'bold'),true);
	assert.equal(toggleSelectionFormat(adapter,tracker,'italic'),true);
	assert.equal(e.doc(),'Before ');
	e.type('both');
	assert.equal(toggleSelectionFormat(adapter,tracker,'bold'),true);
	e.type('italic only');
	assert.match(e.doc(),/font-weight: bold[^>]*font-style: italic[^>]*>both<\/span><span[^>]*font-style: italic[^>]*>italic only<\/span>/);
	assert.equal((e.doc().match(/font-weight: bold/g) ?? []).length,1);
});

test('Enter at a hidden closing tag, after styled typing, and inside styled text never breaks markup', () => {
	const span = '<span data-inkwell="1" style="font-weight: bold;">hello</span>';
	const close = span.indexOf('</span>');
	const hidden = editor(span,close+2);
	hidden.type('\n','input');
	assert.equal(hidden.doc(),span+'\n');
	assert.deepEqual(hidden.refusals,[]);
	const actual = editor('');
	setTypingStyle(actual.styleView,{bold:true,italic:true});
	actual.type('both');
	const previous = actual.doc();
	actual.type('\n','input');
	assert.equal(actual.doc(),previous+'\n');
	assert.deepEqual(actual.refusals,[]);
	const start = span.indexOf('hello');
	const middle = editor(span,start+2);
	middle.type('\n- ','input');
	assert.equal(middle.doc(),span.replace('hello','he')+'\n- '+span.replace('hello','llo'));
	assert.deepEqual(middle.refusals,[]);
});

test('Backspace through a styled word from outside its hidden closing tag', () => {
	const span = (word: string) => '<span data-inkwell="1" style="font-weight: bold;">'+word+'</span>';
	const e = editor(span('estimator')+'!');
	const backspace = () => {
		const head = e.styleView.state.selection.main.head;
		e.styleView.dispatch({changes:{from:head-1,to:head},selection:{anchor:head-1},userEvent:'delete.backward'});
	};
	backspace();
	backspace();
	assert.equal(e.doc(),span('estimato'));
	for(let i=0;i<8;i++)backspace();
	assert.equal(e.doc(),'');
	assert.deepEqual(e.refusals,[]);
	const other = editor(span('a&amp;'));
	const head = other.styleView.state.selection.main.head;
	other.styleView.dispatch({changes:{from:head-1,to:head},selection:{anchor:head-1},userEvent:'delete.backward'});
	assert.equal(other.doc(),span('a'));
});
