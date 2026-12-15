// Run after npm ci with Playwright installed or PLAYWRIGHT_PATH set, plus
// CHROMIUM_PATH for an already installed Chromium (optional).
const {strict: assert} = require('node:assert');
const {readFileSync} = require('node:fs');
const {buildSync} = require('esbuild');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const js = buildSync({
	bundle: true,
	write: false,
	alias: {obsidian: './tests/helpers/obsidian-stub.ts'},
	stdin: {
		resolveDir: process.cwd(),
		contents: `
			import { DocumentSizeManager } from './src/ui/document-size';
			import { EditorView } from '@codemirror/view';
			import { EditorState } from '@codemirror/state';

			HTMLElement.prototype.createSpan = function(options) {
				const span = this.ownerDocument.createElement('span');
				span.className = options.cls;
				this.appendChild(span);
				return span;
			};
			const views = [...document.querySelectorAll('.canvas-test-pane')].map(contentEl => ({
				contentEl,
				file: {path: contentEl.id + '.canvas'},
				getViewType: () => 'canvas',
				canvas: {requestSave() { throw Error('Font-size changes may not save card geometry'); }},
			}));
			window.manager = new DocumentSizeManager({
				settings: {documentFontSizes: {'main.canvas': 16, 'other.canvas': 12}},
				app: {
					workspace: {
						onLayoutReady: ready => ready(),
						on() {},
						iterateAllLeaves: each => views.forEach(view => each({view})),
					},
					vault: {on() {}},
				},
				registerEvent() {},
				async saveSettings() {},
			});

			window.addCard = async ({pane = 'main', id, framed = false, kind = 'text'}) => {
				const card = document.createElement('div');
				card.className = 'canvas-node';
				card.dataset.nodeType = kind;
				card.id = id;
				card.style.width = '240px';
				const content = card.appendChild(document.createElement('div'));
				content.className = 'canvas-node-content';
				let parent = content;
				const root = document.getElementById(pane);
				root.appendChild(card);
				if (framed) {
					const iframe = document.createElement('iframe');
					iframe.srcdoc = '<style>.cm-content,.markdown-rendered{font-size: 12pt}</style><body></body>';
					await new Promise(resolve => {
						iframe.addEventListener('load', resolve, {once: true});
						content.appendChild(iframe);
					});
					parent = iframe.contentDocument.body;
				}
				const view = new EditorView({parent, state: EditorState.create({doc: ''})});
				window.cards ||= {};
				window.cards[id] = {view, card, parent};
			};

			window.previewCard = id => {
				const {view, parent} = window.cards[id];
				const content = view.state.doc.toString();
				view.destroy();
				const preview = parent.appendChild(parent.ownerDocument.createElement('div'));
				preview.className = 'markdown-rendered';
				const line = preview.appendChild(parent.ownerDocument.createElement('p'));
				line.textContent = content;
				const formatted = line.appendChild(parent.ownerDocument.createElement('span'));
				formatted.textContent = 'styled';
				formatted.style.fontSize = '28pt';
			};

			window.cardInfo = id => {
				const {card, parent} = window.cards[id];
				const target = parent.querySelector('.cm-content') || parent.querySelector('.markdown-rendered p');
				const win = parent.ownerDocument.defaultView;
				const span = target.querySelector('span[style]');
				return [parseFloat(win.getComputedStyle(target).fontSize), target.textContent,
					parseFloat(card.style.width), span ? parseFloat(win.getComputedStyle(span).fontSize) : null];
			};
		`,
	},
}).outputFiles[0].text;

(async () => {
	const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox']});
	try {
		const page = await browser.newPage();
		const errors = [];
		page.on('pageerror', error => errors.push(error));
		await page.setContent(`
			<style>.canvas-test-pane{--font-text-size:16px;--h1-size:24px;}
			.cm-content,.markdown-rendered {font-size:12pt}</style>
			<div class="canvas-test-pane" id="main"></div>
			<div class="canvas-test-pane" id="other"></div>
		`);
		await page.addStyleTag({content: readFileSync('styles.css', 'utf8')});
		await page.addScriptTag({content: js});
		const within = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.03, `${actual} ≠ ${expected}`);
		async function size(id, points) {
			const [px, , width] = await page.evaluate(id => window.cardInfo(id), id);
			within(px, points * 4 / 3);
			assert.equal(width, 240);
		}
		await page.evaluate(() => window.addCard({id: 'inline'}));
		const one = page.locator('#inline .cm-content');
		await one.click();
		await page.keyboard.type('First line');
		await size('inline', 16);
		assert.equal(await one.textContent(), 'First line');

		await page.evaluate(() => window.addCard({id: 'new', framed: true}));
		const two = page.frameLocator('#new iframe').locator('.cm-content');
		await two.click();
		await page.keyboard.type('Brand new');
		await size('new', 16);
		assert.equal(await two.textContent(), 'Brand new');

		await page.evaluate(() => window.addCard({pane: 'other', id: 'other-card', framed: true}));
		await size('other-card', 12);
		await page.evaluate(() => window.addCard({id: 'link-card', framed: true, kind: 'link'}));
		await size('link-card', 12);
		await page.evaluate(async () => {
			await window.addCard({id: 'graph', framed: true});
			const {view, parent} = window.cards.graph;
			view.destroy();
			const shell = parent.appendChild(parent.ownerDocument.createElement('div'));
			shell.className = 'markdown-rendered';
			shell.innerHTML = '<div class="sg-block"><p>Chart labels</p></div>';
		});
		await size('graph', 12);
		await page.evaluate(() => window.manager.set('main.canvas', null));
		await size('new', 12);
		await size('inline', 12);
		await size('other-card', 12);
		await page.evaluate(() => window.manager.set('main.canvas', 16));
		await size('new', 16);
		await size('inline', 16);
		await size('link-card', 12);
		await size('graph', 12);

		await page.evaluate(() => window.previewCard('new'));
		await size('new', 16);
		const [, text, width, explicit] = await page.evaluate(() => window.cardInfo('new'));
		assert.equal(text, 'Brand newstyled');
		assert.equal(width, 240);
		within(explicit, 28 * 4 / 3);
		assert.deepEqual(errors, []);
		await page.evaluate(() => window.manager.destroy());
		await size('new', 12);
		await size('inline', 12);
		console.log('Canvas font browser regression passed (live CodeMirror, late mount, reset/reapply, preview, split panes, linked and chart frames, explicit spans and unload).');
	} finally {
		await browser.close();
	}
})().catch(error => {
	console.error(error);
	process.exitCode = 1;
});
