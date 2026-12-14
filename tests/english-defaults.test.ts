import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSettings } from '../src/settings/types';

test('English upgrade changes only untouched French built-in palette labels', () => {
	const { palettes } = sanitizeSettings({ palettes: [
		{ id: 'built-in-text', name: 'Palette intégrée', type: 'text', isBuiltIn: true, colors: [
			{ id: 'red', name: 'Rouge', value: '#e03131' },
			{ id: 'blue', name: 'My blue', value: '#1971c2' },
			{ id: 'yellow', name: 'Jaune', value: '#ffff00' },
		] },
		{ id: 'built-in-highlight', name: 'My highlights', type: 'highlight', isBuiltIn: true, colors: [
			{ id: 'pink', name: 'Rose', value: 'rgba(240,101,149,.35)' },
		] },
		{ id: 'my-palette', name: 'Palette intégrée', type: 'text', colors: [
			{ id: 'red', name: 'Rouge', value: '#e03131' },
		] },
	] });
	assert.equal(palettes[0]?.name, 'Built-in colors');
	assert.deepEqual(palettes[0]?.colors.map((color) => color.name), ['Red', 'My blue', 'Jaune']);
	assert.equal(palettes[1]?.name, 'My highlights');
	assert.equal(palettes[1]?.colors[0]?.name, 'Rose');
	assert.equal(palettes[2]?.name, 'Palette intégrée');
	assert.equal(palettes[2]?.colors[0]?.name, 'Rouge');
	const exact = sanitizeSettings({ palettes: [
		{ id: 'built-in-highlight', name: 'Surlignages intégrés', type: 'highlight', isBuiltIn: true, colors: [
			{ id: 'pink', name: 'Rose', value: 'rgba(240, 101, 149, 0.35)' },
		] },
	] }).palettes;
	assert.equal(exact[0]?.name, 'Built-in highlights');
	assert.equal(exact[0]?.colors[0]?.name, 'Pink');
});
