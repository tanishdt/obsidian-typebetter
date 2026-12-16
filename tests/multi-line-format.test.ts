import test from 'node:test';
import assert from 'node:assert/strict';
import type { Editor } from 'obsidian';
import type { EmbedSelectionTracker } from '../src/editor/embed-selection';
import { applyMultiLineFormat, multiLineFormatting, planMultiLineFormat, type MultiLineRange } from '../src/commands/multi-line-format';
import { captureSelectionState } from '../src/commands/selection-state';

function range(text: string, lines: number, start = 7, end = 3): MultiLineRange {
	return {text,from:{line:0,ch:start},to:{line:lines-1,ch:end},backward:false};
}
function apply(r:MultiLineRange,op:Parameters<typeof planMultiLineFormat>[1]) {
	const p=planMultiLineFormat(r,op);
	const l=r.text.split('\n');
	for(const c of p.changes) {
		assert.equal(c.from.line,c.to.line);
		const i=c.from.line;
		l[i]=l[i]!.slice(0,c.from.ch)+c.text+l[i]!.slice(c.to.ch);
	}
	return {text:l.join('\n'),from:p.from,to:p.to,backward:r.backward};
}
test('partial selection keeps a larger first-line column than last-line column', ()=>{
	const r=range('Before ONE\n- [ ] Middle\nTWO after',3);
	const e={getLine:(i:number)=>r.text.split('\n')[i],getValue:()=>r.text,getCursor:(s:string)=>s==='from'?r.from:r.to} as Editor;
	const c=captureSelectionState(e,{} as EmbedSelectionTracker,'Study.md');
	assert.equal(c.fromCh,7); assert.equal(c.toCh,3); assert.deepEqual(c.multiLine,r);
	const out=apply(r,{type:'toggle-bold'});
	assert.match(out.text,/^Before <span[^>]+>ONE<\/span>\n- \[ \] <span[^>]+>Middle<\/span>\n<span[^>]+>TWO<\/span> after$/);
	assert.match(out.text.split('\n')[0]!.slice(out.from.ch),/^ONE/);
	assert.match(out.text.split('\n')[2]!.slice(0,out.to.ch),/TWO$/);
});
test('keeps graph, display math, wiki links, inline code, HTML and nested list fences intact', ()=>{
	const l=['Before ONE','  - Safe list','- ~~~sketchgraph','  { "id": 123 }','  ~~~','$$','x + y','$$','with `inline` code','protected [[link]]','  <details>','These bytes stay','  </details>','TWO after'];
	const out=apply(range(l.join('\n'),l.length),{type:'set-size',size:'16pt'});
	assert.deepEqual(out.text.split('\n').slice(2,-1),l.slice(2,-1));
	assert.match(out.text.split('\n')[1]!,/^  - <span[^>]+>Safe list<\/span>$/);
	assert.equal((out.text.match(/font-size: 16pt/g)??[]).length,3);
});
test('mixed formatting toggles uniformly; protected-only and stale snapshots do not write', ()=>{
	const r=range('Prefix **ONE**\nTWO suffix',2);
	assert.equal(multiLineFormatting(r).state.bold,'mixed');
	const out=apply(r,{type:'toggle-bold'});
	assert.equal(multiLineFormatting(out).state.bold,'all');
	assert.doesNotMatch(apply(out,{type:'toggle-bold'}).text,/font-weight: bold|\*\*/);
	const protectedRange=range('~~~sketchgraph\ninside\n~~~',3,0);
	const ed=(text:string)=>({getValue:()=>text,transaction(){assert.fail('unexpected edit');}} as unknown as Editor);
	assert.equal(multiLineFormatting(protectedRange).hasProse,false);
	assert.equal(applyMultiLineFormat(ed(protectedRange.text),protectedRange,{type:'toggle-italic'}),false);
	assert.equal(applyMultiLineFormat(ed(r.text+'changed'),r,{type:'set-color',color:'#cc0000'}),false);
});
