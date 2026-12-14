import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCardResize, resizeTextCards, type CardBox } from '../src/editor/canvas-resize';
const card = (id: string, x: number, y: number, type='text', file?: string): CardBox =>
	({id,type,file,x,y,width:200,height:120,...(type==='text'?{text:'Example note'}:{})});

test('grows plain text cards, preserving file-backed notes and all other card types', () => {
	const blocks = [card('text',0,0), card('note',300,0,'file','Page.md'),card('image',600,0,'file','image.png'),
		card('group',0,350,'group')];
	const result = planCardResize(blocks,1.25);
	assert.equal(result.skipped,0);
	assert.equal(result.protectedCards,1);
	assert.deepEqual(result.updates.map(({id,x,y,width,height})=>({id,x,y,width,height})), [
		{id:'text',x:0,y:0,width:250,height:150},
	]);
});

test('does not introduce overlaps or push cards beyond containing groups', () => {
	const result=planCardResize([card('text',0,0),card('link',225,0,'link'),
		card('inside',0,400),{...card('group',0,400,'group'),width:240,height:150}],1.25);
	assert.deepEqual(result,{updates:[],skipped:2,protectedCards:0});
});

test('native resizing updates width and height, redraws affected nodes, and requests one save', () => {
	let box=card('text',10,20), saves=0, renders=0, history=0;
	const node={getData:()=>box,resize:(size:{width:number;height:number})=>{box={...box,...size};},render:()=>{renders++;}};
	const live={nodes:new Map([['text',node]]), getData:()=>({nodes:[box]}),pushHistory:()=>{history++;},requestSave:()=>{saves++;}};
	assert.deepEqual(resizeTextCards(live,1.5),{resized:1,skipped:0,protectedCards:0});
	assert.deepEqual(box,{...card('text',10,20),width:300,height:180});
	assert.deepEqual([saves,renders,history],[1,1,1]);
	assert.throws(()=>resizeTextCards({...live,readonly:true},1.5),/read-only/);
	assert.equal(saves,1);
});

test('keeps SketchGraph, divider, embeds and other layout-sensitive cards at their original size', () => {
	const blocks = [
		{...card('graph',0,0),text:'Note\n\n```sketchgraph\n{"id":"g"}\n```'},
		{...card('divider',350,0),text:'~~~note-divider\nleft\n<!-- split -->\nright\n~~~'},
		{...card('image-embed',700,0),text:'![[Screenshot.png]]'},
		{...card('table',0,400),text:'A | B\n---|---\n1 | 2'},
		{...card('unknown',350,400),text:undefined},
		card('plain',700,400),
	];
	const result = planCardResize(blocks,1.5);
	assert.equal(result.protectedCards,5);
	assert.deepEqual(result.updates.map(c=>c.id),['plain']);
});

test('skips a resize if it would make existing overlaps worse', () => {
	const result=planCardResize([card('text',0,0),card('image',175,0,'file','x.png')],1.25);
	assert.equal(result.skipped,1);
	assert.equal(result.updates.length,0);
});
