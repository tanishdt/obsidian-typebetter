import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_PALETTE, LEGACY_HIGHLIGHT_PALETTE } from '../src/utils/constants';
import { sanitizeSettings } from '../src/settings/types';
import { parseLine, transformLine } from '../src/format/color-spans';
import { VIVID_MARKER_INK, VIVID_MARKER_INK_STYLE } from '../src/format/vivid-marker';
import { evaluateColorContrast } from '../src/palette/contrast';

test('all vivid markers have readable ink on both themes', () => {
	for (const themeBackground of ['#ffffff','#1e1e1e']) {
		for (const marker of HIGHLIGHT_PALETTE) {
			const result = evaluateColorContrast({ textColor: VIVID_MARKER_INK, highlightColor: marker.value, themeBackground });
			assert.equal(result.passesNormal, true, marker.name + ' on ' + themeBackground);
		}
	}
});

test('upgrades untouched stock colors and keeps a custom palette and old favorites intact', () => {
	const legacy = { id: 'built-in-highlight', name: 'Built-in highlights', isBuiltIn: true, type: 'highlight', colors: LEGACY_HIGHLIGHT_PALETTE };
	const active = sanitizeSettings({
		palettes: [legacy], defaultHighlightColor: LEGACY_HIGHLIGHT_PALETTE[0]?.value,
		favoriteHighlights: [LEGACY_HIGHLIGHT_PALETTE[0]?.value],
	});
	assert.deepEqual(active.palettes[0]?.colors, HIGHLIGHT_PALETTE);
	assert.equal(active.defaultHighlightColor, DEFAULT_HIGHLIGHT_COLOR);
	assert.deepEqual(active.favoriteHighlights, [LEGACY_HIGHLIGHT_PALETTE[0]?.value]);
	const custom = { ...legacy, name: 'My markers', colors: [{ id: 'yellow', name: 'My yellow', value: '#c98314' }] };
	const customActive = sanitizeSettings({ palettes: [custom], defaultHighlightColor: '#c98314' });
	assert.deepEqual(customActive.palettes[0], custom);
	assert.deepEqual(customActive.palettes.find(p => p.id === 'typebetter-vivid-markers')?.colors, HIGHLIGHT_PALETTE);
	assert.equal(customActive.defaultHighlightColor, '#c98314');
	assert.deepEqual(sanitizeSettings(customActive).palettes, customActive.palettes);
});

test('automatic ink is not parsed as a manual color and is removed with the highlight', () => {
	const highlight = DEFAULT_HIGHLIGHT_COLOR;
	const word = 'Important';
	const yellow = transformLine(word, 0, word.length, { type: 'set-highlight', highlight }).result!.text;
	assert.ok(yellow.includes(VIVID_MARKER_INK_STYLE));
	assert.match(yellow, /border-radius: 2px/);
	const seg = parseLine(yellow)[0]!;
	assert.equal(seg.color, null);
	assert.equal(seg.highlight, highlight);
	const manual = transformLine(yellow, yellow.indexOf(word), yellow.indexOf(word) + word.length, { type: 'set-color', color: '#852615' }).result!.text;
	assert.match(manual, /color: #852615/);
	assert.ok(!manual.includes(VIVID_MARKER_INK_STYLE));
	assert.equal(transformLine(yellow, 0, yellow.length, { type: 'remove-highlight' }).result?.text, word);
	const thin = transformLine(word, 0, word.length, { type: 'set-highlight', highlight, appearance:{ thickness: 40 } }).result!.text;
	assert.match(thin, /linear-gradient/);
	assert.ok(!thin.includes(VIVID_MARKER_INK_STYLE));
	const old = transformLine(word, 0, word.length, { type: 'set-highlight', highlight: LEGACY_HIGHLIGHT_PALETTE[0]!.value }).result!.text;
	assert.ok(!old.includes(VIVID_MARKER_INK_STYLE));
});
