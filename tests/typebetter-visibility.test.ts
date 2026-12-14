import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSettings } from '../src/settings/types';

test('both TypeBetter toolbars are on by default, including existing installs', () => {
	for (const settings of [sanitizeSettings(null), sanitizeSettings({})]) {
		assert.equal(settings.toolbarEnabled, true);
		assert.equal(settings.noteToolbarEnabled, true);
	}
	assert.equal(sanitizeSettings({ toolbarEnabled: false }).noteToolbarEnabled, true);
});

test('floating and note toolbar preferences can be disabled independently', () => {
	const floatingOnly = sanitizeSettings({ toolbarEnabled: true, noteToolbarEnabled: false });
	const noteOnly = sanitizeSettings({ toolbarEnabled: false, noteToolbarEnabled: true });
	const hidden = sanitizeSettings({ toolbarEnabled: false, noteToolbarEnabled: false });
	assert.deepEqual([floatingOnly.toolbarEnabled, floatingOnly.noteToolbarEnabled], [true, false]);
	assert.deepEqual([noteOnly.toolbarEnabled, noteOnly.noteToolbarEnabled], [false, true]);
	assert.deepEqual([hidden.toolbarEnabled, hidden.noteToolbarEnabled], [false, false]);
	assert.equal(hidden.experimentalTagNavigation, true);
});
