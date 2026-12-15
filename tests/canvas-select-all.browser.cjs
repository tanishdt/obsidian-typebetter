// Run after npm ci with Playwright installed or PLAYWRIGHT_PATH set.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const bundle = buildSync({ bundle: true, write: false, platform: 'browser',
	alias: { obsidian: './tests/helpers/obsidian-stub.ts' },
	stdin: { resolveDir: process.cwd(), contents: String.raw`
		import { EditorState } from '@codemirror/state';
		import { EditorView } from '@codemirror/view';
		import { FloatingToolbarManager } from './src/ui/floating-toolbar';
		import { registerTypeBetterFormatHotkeys } from './src/editor/format-hotkeys';
		import { DEFAULT_SETTINGS } from './src/settings/types';
		globalThis.activeWindow = window;
		globalThis.Platform ??= {};
		function configureDOM(win) {
			win.HTMLElement.prototype.setText = function (value) { this.textContent = value; };
			Object.defineProperty(win.HTMLElement.prototype, 'doc', { get() { return this.ownerDocument; } });
		}
		configureDOM(window);
		const root = document.querySelector('.canvas-wrapper');
		const canvasView = { file: {path: 'test.canvas'}, contentEl: root };
		const extensions = [];
		const tracker = { getSelection: () => null };
		const plugin = { manifest: {id: 'typebetter'}, tracker, settings: {...DEFAULT_SETTINGS, hideDuplicateSelectionToolbars: false},
			formatEditorActions: new Map(), addCommand() {}, registerEvent() {},
			registerDomEvent(target, name, cb, options) { target.addEventListener(name, cb, options); },
			registerEditorExtension(ext) { extensions.push(ext); },
			app: {workspace: {containerEl: root, iterateAllLeaves() {}, on() {}, getActiveFile: () => canvasView.file,
				getActiveViewOfType: () => null}},
			documentSizeManager: {openCanvasTextSize() { window.defaultModalOpened = true; }},
		};
		const ribbon = new FloatingToolbarManager(plugin, tracker, undefined, canvasView);
		new FloatingToolbarManager(plugin, tracker);
		registerTypeBetterFormatHotkeys(plugin);
		window.addEditor = (parent, text) => new EditorView({parent,state: EditorState.create({doc:text,extensions})});
		window.capture = view => ({doc: view.state.doc.toString(), from: view.state.selection.main.from, to:view.state.selection.main.to});
		window.openFrame = async () => {
			const iframe = document.createElement('iframe');
			await new Promise(resolve => {
				iframe.addEventListener('load', resolve, {once:true});
				document.querySelector('#framed').appendChild(iframe);
			});
			configureDOM(iframe.contentWindow);
			window.framed = window.addEditor(iframe.contentDocument.body, 'First line\nSecond line\n');
		};
		window.plain = window.addEditor(document.querySelector('#plain'), '# Heading\n\n- First bullet\nFinal line\n');
		window.outerSelectAll = 0;
		document.body.addEventListener('keydown', e => { if (e.ctrlKey && e.key.toLowerCase() === 'a') window.outerSelectAll++; });
	`},
}).outputFiles[0].text;

(async () => {
	const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
	try {
		const page = await browser.newPage({viewport:{width:1200,height:800}});
		const errors = [];
		page.on('pageerror', e=>errors.push(e.message));
		await page.setContent('<main class="canvas-wrapper"><button id="outside">Canvas background</button><section class="canvas-node"><div id="plain"></div></section><section class="canvas-node"><div id="framed"></div></section></main>');
		await page.addStyleTag({content: readFileSync('styles.css','utf8')});
		await page.addScriptTag({content: bundle});
		const toolbar = page.getByRole('toolbar', {name: 'TypeBetter Canvas formatting'});
		const snapshot = key => page.evaluate(id => window.capture(window[id]), key);
		const assertSelected = async key => { const it = await snapshot(key); assert.equal(it.from,0);assert.equal(it.to,it.doc.length);return it.doc; };
		await page.locator('#plain .cm-content').click();
		await page.keyboard.press('Control+a');
		await assertSelected('plain');
		assert.equal(await page.evaluate(()=>window.outerSelectAll),0);
		await toolbar.getByRole('button',{name:'Default Canvas text size'}).click();
		await page.getByRole('spinbutton',{name:'Custom size in points'}).fill('23');
		await page.getByRole('spinbutton',{name:'Custom size in points'}).press('Enter');
		const sized = await assertSelected('plain');
		assert.match(sized,/^# <span.+font-size: 23pt/);
		assert.equal((sized.match(/font-size: 23pt/g)??[]).length,3);
		assert.equal(await page.evaluate(()=>window.defaultModalOpened),undefined);
		await toolbar.getByRole('button',{name:'Bold',exact:true}).click();
		assert.equal(((await assertSelected('plain')).match(/font-weight: bold/g)??[]).length,3);
		await page.keyboard.press('Control+i');
		assert.equal(((await assertSelected('plain')).match(/font-style: italic/g)??[]).length,3);
		await toolbar.getByRole('button',{name:'Bold',exact:true}).click();
		assert.doesNotMatch(await assertSelected('plain'),/font-weight: bold/);
		await page.evaluate(()=>window.openFrame());
		await page.frameLocator('#framed iframe').locator('.cm-content').click();
		await page.keyboard.press('Control+a');
		await assertSelected('framed');
		assert.equal(await toolbar.getByRole('button',{name:'Italic',exact:true}).isEnabled(),true);
		await toolbar.getByRole('button',{name:'Italic',exact:true}).click();
		assert.equal(((await assertSelected('framed')).match(/font-style: italic/g)??[]).length,2);
		await page.locator('#outside').focus();
		await page.keyboard.press('Control+a');
		assert.equal(await page.evaluate(()=>window.outerSelectAll),1);
		assert.deepEqual(errors,[]);
		console.log('Passed: focused Ctrl+A, named Canvas size button, numeric input, ribbon toggles, hotkey, iframe and Canvas background');
	} finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
