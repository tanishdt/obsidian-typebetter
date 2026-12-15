import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasFormattingState, planCanvasCardFormat } from '../src/commands/canvas-card-format';

test('whole Canvas range styles prose without moving Markdown structural prefixes or whitespace', () => {
	const original = '# Heading\n\n- [ ] Task\n> Quote  \nPrice is $10\n';
	const sized = planCanvasCardFormat(original, { type: 'set-size', size: '20pt' });
	assert.equal((sized.match(/font-size: 20pt/g) ?? []).length, 4);
	assert.match(sized, /^# <span[^>]*>Heading<\/span>\n\n- \[ \] <span[^>]*>Task<\/span>\n> <span[^>]*>Quote<\/span> {2}\n/);
	assert.equal(planCanvasCardFormat(sized, { type: 'set-size', size: '20pt' }), sized);
	assert.equal(planCanvasCardFormat(sized, { type: 'remove-size' }), original);
});

test('mixed full-card selections toggle uniformly and preserve other styles', () => {
	const mixed = '**Bold**\nPlain';
	const bolded = planCanvasCardFormat(mixed, { type: 'toggle-bold' });
	assert.equal(canvasFormattingState(mixed).bold, 'mixed');
	assert.equal(canvasFormattingState(bolded).bold, 'all');
	const italic = planCanvasCardFormat(bolded, { type: 'toggle-italic' });
	assert.equal(canvasFormattingState(italic).bold, 'all');
	assert.equal(canvasFormattingState(italic).italic, 'all');
	const unbolded = planCanvasCardFormat(italic, { type: 'toggle-bold' });
	assert.equal(canvasFormattingState(unbolded).bold, 'none');
	assert.equal(canvasFormattingState(unbolded).italic, 'all');
});

test('whole-card font updates leave graph, math, links, tables and HTML intact', () => {
	const protect = [
		'---\ntitle: Protected\n---',
		'```sketchgraph\ncurve true\n```',
		'$$\nx^2\n$$', 'See [[Note]] and [external](https://example.org)',
		'Column | Other\n--- | ---\nentry | entry',
		'<details>\nNot normal prose\n</details>',
		'<span style="color: green">Unmanaged</span>',
	];
	const input = protect.join('\n\n') + '\n\nNormal text';
	const out = planCanvasCardFormat(input, { type: 'set-size', size: '16pt' });
	for (const raw of protect) assert.ok(out.includes(raw), raw);
	assert.equal((out.match(/font-size: 16pt/g) ?? []).length, 1);
	assert.match(out, />Normal text<\/span>$/);
});
