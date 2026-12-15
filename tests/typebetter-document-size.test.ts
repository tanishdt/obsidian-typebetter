import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanDocumentSizes, isSizeDocument, parseDocumentSize, scaledHeading, canvasHeadingSize } from '../src/editor/document-size-values';
import { sanitizeSettings } from '../src/settings/types';

test('only valid local document size settings and points enter CSS', () => {
	assert.equal(parseDocumentSize('19.56pt'), 19.6);
	for (const value of ['20px', 'NaNpt', '2pt', '160pt', '20pt; color: red', Infinity, null]) {
		assert.equal(parseDocumentSize(value), null);
	}
	assert(isSizeDocument('Study.canvas'));
	assert(isSizeDocument('notes/Normal.md'));
	assert(!isSizeDocument('notes/Normal.pdf'));
	const sizes = cleanDocumentSizes({'Study.canvas': 18, 'Study.md': 14, 'bad.md': 180, junk: 20});
	assert.deepEqual({...sizes}, {'Study.canvas': 18, 'Study.md': 14});
});

test('old settings preserve appearance and new points reload separately for Canvas and notes', () => {
	assert.deepEqual({...sanitizeSettings({toolbarEnabled:false}).documentFontSizes}, {});
	const data = sanitizeSettings({noteToolbarEnabled:false,documentFontSizes: {'A.canvas':18,'A.md':16}});
	assert.equal(data.noteToolbarEnabled, false);
	assert.deepEqual({...data.documentFontSizes}, {'A.canvas':18,'A.md':16});
});

test('fixed theme headings scale; relative headings inherit the new body size once', () => {
	assert.equal(scaledHeading(' 22px ', 1), 'calc(var(--h1-size) * var(--typebetter-doc-size-ratio))');
	assert.match(scaledHeading('1.2rem',2) ?? '', /--h2-size/);
	for (const value of ['1.5em', '125%', '', 'inherit']) assert.equal(scaledHeading(value,3), null);
});

test('Canvas heading sizes use the saved body default and scale native absolute sizes', () => {
	assert.equal(canvasHeadingSize('1.5em', 2, '16pt', '1.333'), 'calc(16pt * 1.5)');
	assert.equal(canvasHeadingSize('125%', 3, '16pt', '1.333'), 'calc(16pt * 1.25)');
	assert.equal(canvasHeadingSize('24px', 1, '16pt', '1.333'), 'calc(24px * 1.333)');
	assert.equal(canvasHeadingSize('inherit', 2, '16pt', '1.333'), 'calc(16pt * 1.602)');
});
