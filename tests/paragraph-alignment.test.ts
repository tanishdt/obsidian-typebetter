import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planParagraphAlignment} from '../src/commands/paragraph-alignment';
import {alignmentMarker} from '../src/format/alignment-marker';
import {planCanvasCardFormat} from '../src/commands/canvas-card-format';

test('only touched paragraphs change, including a continuation line; untouched markup is not rewritten', () => {
	const doc = 'Before\n\nFirst **bold** line\ncontinued\n\nSecond paragraph\n\nAfter';
	assert.deepEqual(planParagraphAlignment(doc,{from:{line:3,ch:2},to:{line:5,ch:3}},'center'),[
		{line:2,old:'',text:alignmentMarker('center')},{line:5,old:'',text:alignmentMarker('center')},
	]);
	assert.deepEqual(planParagraphAlignment(doc,{from:{line:2,ch:1},to:{line:5,ch:0}},'left'),[
		{line:2,old:'',text:alignmentMarker('left')},
	]);
});

test('reset only removes the marker and alignment can be replaced without stacking markers', () => {
	const marker = alignmentMarker('right');
	const doc = marker + 'Keep **bold** text\n\n' + marker + 'Leave alone';
	const range = {from:{line:0,ch:marker.length+1},to:{line:0,ch:marker.length+3}};
	assert.deepEqual(planParagraphAlignment(doc,range,null),[{line:0,old:marker,text:''}]);
	assert.deepEqual(planParagraphAlignment(doc,range,'justify'),[{line:0,old:marker,text:alignmentMarker('justify')}]);
	assert.deepEqual(planParagraphAlignment(doc,range,'right'),[]);
	assert.ok(planCanvasCardFormat(doc,{type:'set-bold'}).startsWith(marker+'<span'));
});

test('wide ranges skip lists, lazy continuation, links, quoted content, HTML, graphs, and display math', () => {
	const doc = [
		'Before','','- [ ] Checkbox','lazy continuation','','> Quoted','','~~~sketchgraph',
		'{"curve":true}','','untouched fence','~~~','','$$','x^2','$$','',
		'Use [example](https://example.com)','','<div>','Unmanaged','</div>','','# Heading','',
		'Title','===','','Plain **right** paragraph','','Paragraph ^block-id','','After'
	].join('\n');
	assert.deepEqual(planParagraphAlignment(doc,{from:{line:0,ch:1},to:{line:doc.split('\n').length-1,ch:0}},'right').map(x=>x.line),[0,28]);
});
