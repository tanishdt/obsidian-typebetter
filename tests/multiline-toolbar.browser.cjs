/* Run with npm ci and PLAYWRIGHT_PATH / CHROMIUM_PATH when unavailable locally. */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const js = buildSync({ bundle: true, write: false, platform: 'browser', alias: { obsidian: './tests/helpers/obsidian-stub.ts', '@codemirror/state': require.resolve('@codemirror/state') },
	stdin: { resolveDir: process.cwd(), contents: String.raw`
		import { EditorState } from '@codemirror/state';
		import { EditorView } from '@codemirror/view';
		import { history, undo } from '@codemirror/commands';
		import { registerTypeBetterFormatHotkeys } from './src/editor/format-hotkeys';
		import { FloatingToolbarManager } from './src/ui/floating-toolbar';
		import { DEFAULT_SETTINGS } from './src/settings/types';
		globalThis.activeWindow = window;
		globalThis.Platform ??= {};
		HTMLElement.prototype.setText = function(value){this.textContent=value;};
		Object.defineProperty(HTMLElement.prototype,'doc',{get(){return this.ownerDocument;}});
		const root=document.querySelector('main');
		const canvas={file:{path:'test.canvas'},contentEl:root};
		const tracker={getSelection:()=>null};
		const extensions=[];
		const plugin={tracker,manifest:{id:'typebetter'},settings:{...DEFAULT_SETTINGS,hideDuplicateSelectionToolbars:false},
			formatEditorActions:new Map(),addCommand(){},registerEvent(){},registerEditorExtension(ext){extensions.push(ext);},registerDomEvent(el,name,cb,options){el.addEventListener(name,cb,options);},
			app:{workspace:{containerEl:root,iterateAllLeaves(){},on(){},getActiveFile:()=>null,getActiveViewOfType:()=>null}},
			saveSettings:async()=>{},documentSizeManager:{},
		};
		new FloatingToolbarManager(plugin,tracker);
		new FloatingToolbarManager(plugin,tracker,undefined,canvas);
		registerTypeBetterFormatHotkeys(plugin);
		const text=['Prefix One','- [ ] Middle','~~~sketchgraph','{"curve":true}','~~~','$$','x^2','$'+ '$','Two Suffix'].join('\n');
		window.editors=Object.fromEntries([...root.querySelectorAll('[data-editor]')].map(el=>[el.dataset.editor,new EditorView({parent:el,state:EditorState.create({doc:text,extensions:[history(),...extensions]})})]));
		window.snap=id=>{const {state}=editors[id];return {text: state.doc.toString(),anchor:state.selection.main.anchor,head:state.selection.main.head,selected:state.sliceDoc(state.selection.main.from,state.selection.main.to)};};
		window.undoOnce=id=>undo(editors[id]);
		window.endpoints=(id,reverse)=>{
			const view=editors[id], text=view.state.doc.toString(), from=text.indexOf('One'),to=text.indexOf(' Suffix');
			const positions=(reverse?[to,from]:[from,to]).map(n=>view.coordsAtPos(n));
			return positions.map(r=>({x:r.left,y:(r.top+r.bottom)/2}));
		};
	`},
}).outputFiles[0].text;
(async()=>{
	const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
	try{
		const page=await browser.newPage({viewport:{width:1000,height:900}});
		const errors=[];page.on('pageerror',e=>errors.push(e.message));
		await page.setContent('<main><div class="markdown-source-view"><div data-editor="note"></div></div><div class="canvas-node"><div data-editor="canvas"></div></div></main>');
		await page.addStyleTag({content:readFileSync('styles.css','utf8')+'\nmain {padding-top: 120px} .typebetter-canvas-toolbar {position:fixed !important;top:0 !important} [data-editor] {margin-top: 25px} .cm-content {font: 16px/1.5 monospace} .cm-editor{margin: 12px}'});
		await page.addScriptTag({content:js});
		const snap=id=>page.evaluate(k=>snap(k),id);
		for(const id of ['note','canvas']){
			const reversed=id==='canvas';
			await page.evaluate(i=>editors[i].focus(),id);
			const original=(await snap(id)).text;
			const [p1,p2]=await page.evaluate(([i,r])=>endpoints(i,r),[id,reversed]);
			const hits=await page.evaluate(([a,b])=>[a,b].map(p=>document.elementFromPoint(p.x,p.y)?.className),[p1,p2]);
			assert.deepEqual(hits,['cm-line','cm-line'],JSON.stringify({p1,p2,hits}));
			await page.mouse.move(p1.x,p1.y);await page.mouse.down();await page.mouse.move(p2.x,p2.y,{steps:18});await page.mouse.up();
			const before=await snap(id);
			assert.match(before.selected,/^One\n/);
			assert.match(before.selected,/\nTwo$/);
			const toolbar=id==='canvas'?page.getByRole('toolbar',{name:'TypeBetter Canvas formatting'}):page.getByRole('toolbar',{name:'TypeBetter selection formatting'});
			await toolbar.getByRole('button',{name:'Bold',exact:true}).click({timeout:3000});
			const after=await snap(id);
			assert.match(after.text,/^Prefix <span[^>]+>One<\/span>\n- \[ \] <span[^>]+>Middle<\/span>/);
			assert.match(after.text,/~~~sketchgraph\n\{"curve":true\}\n~~~\n\$\$\nx\^2\n\$\$/);
			assert.match(after.text,/<span[^>]+>Two<\/span> Suffix$/);
			assert.equal(after.anchor>after.head,reversed);
			await toolbar.getByRole('button',{name:'Size and headings',exact:true}).click();
			const size=page.getByRole('spinbutton',{name:'Custom size in points'});
			await size.fill('23');await size.press('Enter');
			const sized=await snap(id);
			assert.equal((sized.text.match(/font-size: 23pt/g)??[]).length,3);
			assert.equal(sized.anchor>sized.head,reversed);
			assert.equal(await page.evaluate(i=>undoOnce(i),id),true);
			assert.equal((await snap(id)).text,after.text);
			await page.keyboard.press('Control+i');
			assert.equal(((await snap(id)).text.match(/font-style: italic/g)??[]).length,3);
			assert.equal(await page.evaluate(i=>undoOnce(i),id),true);
			assert.equal((await snap(id)).text,after.text);
			assert.equal(await page.evaluate(i=>undoOnce(i),id),true);
			assert.equal((await snap(id)).text,original);
		}
		assert.deepEqual(errors,[]);
		console.log('Passed: actual forward normal-note and backward Canvas mouse drags; toolbar formatting, preserved graph/math/list, selection direction and one-step undo.');
	}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
