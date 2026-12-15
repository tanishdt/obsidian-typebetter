import test from 'node:test';
import assert from 'node:assert/strict';
import {formatForHotkey} from '../src/editor/format-hotkeys';
import {hasFormattingToolbarSignature} from '../src/ui/selection-toolbar-compat';

const key = (key: string, opts: Partial<KeyboardEvent> = {}) =>
	({key,ctrlKey:true,metaKey:false,shiftKey:false,altKey:false,...opts});

test('TypeBetter takes the three editing shortcuts on Windows and Mac, without taking unrelated shortcuts', () => {
	for (const [k,name] of ([['b','bold'],['i','italic'],['u','underline']] as const)) {
		assert.equal(formatForHotkey(key(k),{},true,false),name);
		assert.equal(formatForHotkey(key(k,{ctrlKey:false,metaKey:true}),{},true,true),name);
	}
	assert.equal(formatForHotkey(key('b'),{},false,false),undefined);
	assert.equal(formatForHotkey(key('k'),{},true,false),undefined);
	assert.equal(formatForHotkey(key('b',{altKey:true}),{},true,false),undefined);
});

test('user remaps override defaults and explicit empty bindings release the chord', () => {
	const custom = {
		'typebetter:toggle-bold': [{modifiers:['Mod' as const,'Shift' as const],key:'B'}],
		'typebetter:toggle-underline': [],
		'typebetter:toggle-strikethrough': [{modifiers:['Mod' as const,'Shift' as const],key:'S'}],
	};
	assert.equal(formatForHotkey(key('b'),custom,true,false),undefined);
	assert.equal(formatForHotkey(key('u'),custom,true,false),undefined);
	assert.equal(formatForHotkey(key('b',{shiftKey:true}),custom,true,false),'bold');
	assert.equal(formatForHotkey(key('s',{shiftKey:true}),custom,true,false),'strikethrough');
});

test('selection toolbar detection requires a cluster of formatting actions', () => {
	assert.ok(hasFormattingToolbarSignature(['lucide-bold','Italic','Strikethrough','Inline code','Insert link','Text color']));
	assert.equal(hasFormattingToolbarSignature(['Delete','Color','Zoom to selection','Edit']),false);
	assert.equal(hasFormattingToolbarSignature(['Copy','Paste','Link','Italic']),false);
});
