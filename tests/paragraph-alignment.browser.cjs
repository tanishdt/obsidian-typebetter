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
		import { paragraphAlignmentExtension } from './src/commands/paragraph-alignment';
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
		extensions.push(paragraphAlignmentExtension);
		const text=['Before','','Prefix One **bold**','continuation','','- [ ] Middle','','~~~sketchgraph','{"curve":true}','~~~','','$$','x^2','$'+'$','','[protected](https://example.com)','','Two Suffix','','After'].join('\n');
		window.editors=Object.fromEntries([...root.querySelectorAll('[data-editor]')].map(el=>[el.dataset.editor,new EditorView({parent:el,state:EditorState.create({doc:text,extensions:[history(),...extensions]})})]));
		window.snap=id=>{const {state}=editors[id];return {text: state.doc.toString(),anchor:state.selection.main.anchor,head:state.selection.main.head,selected:state.sliceDoc(state.selection.main.from,state.selection.main.to)};};
		window.undoOnce=id=>undo(editors[id]);
		window.reopen=(id,text)=>{editors[id].setState(EditorState.create({doc:text,extensions:[history(),...extensions]}));};
		window.styleFor=id=>[...editors[id].dom.querySelectorAll('.cm-line')].map(line=>getComputedStyle(line).textAlign);
		window.reading=(raw)=>{
			const reading=document.querySelector('#reading'); reading.replaceChildren();
			for(const text of raw.split('\n\n')){
				if(!text.includes('Prefix One') && !text.includes('Two Suffix')) continue;
				const p=document.createElement('p');
				// This fixture models Obsidian Markdown output: preserved raw inline span plus rendered markup.
				p.innerHTML=text.replace('**bold**','<strong>bold</strong>');
				reading.appendChild(p);
			}
			return [...reading.children].map(p=>[getComputedStyle(p).textAlign,p.textContent,!!p.querySelector('strong')]);
		};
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
		const page=await browser.newPage({viewport:{width:1100,height:1400}});
		const errors=[];page.on('pageerror',e=>errors.push(e.message));
		await page.setContent('<main><div class="markdown-source-view"><div data-editor="note"></div></div><div class="canvas-node"><div data-editor="canvas"></div></div><section id="reading"></section></main>');
		await page.addStyleTag({content:readFileSync('styles.css','utf8')+'\nmain{padding-top:75px}.typebetter-canvas-toolbar{position:fixed!important;top:0!important}[data-editor]{margin-top:16px}.cm-content{font:14px/1.25 monospace}.cm-editor{margin:12px}'});
		await page.addScriptTag({content:js});
		const snapshot=id=>page.evaluate(key=>snap(key),id);
		for(const id of ['note','canvas']){
			const reverse=id==='canvas';
			await page.evaluate(i=>editors[i].focus(),id);
			const original=(await snapshot(id)).text;
			const [p1,p2]=await page.evaluate(([i,r])=>endpoints(i,r),[id,reverse]);
			await page.mouse.move(p1.x+1,p1.y);await page.mouse.down();await page.mouse.move(p2.x+1,p2.y,{steps:18});await page.mouse.up();
			const before=await snapshot(id);
			assert.match(before.selected,/^One /);
			assert.match(before.selected,/\nTwo$/);
			const toolbar=page.getByRole('toolbar',{name:reverse?'TypeBetter Canvas formatting':'TypeBetter selection formatting'});
			const button=toolbar.getByRole('button',{name:'Alignment',exact:true});
			await button.click({timeout:3000});
			const menu=page.getByRole('menu',{name:'Paragraph alignment'});
			await menu.getByRole('menuitem',{name:'Left',exact:true}).press('ArrowDown');
			assert.equal(await menu.getByRole('menuitem',{name:'Center',exact:true}).evaluate(el=>el===el.ownerDocument.activeElement), true);
			await page.keyboard.press('Enter');
			const centered=await snapshot(id);
			assert.equal(centered.text.replace(/<span data-typebetter-align="center"><\/span>/g,''),original);
			assert.equal((centered.text.match(/data-typebetter-align="center"/g)??[]).length,2);
			assert.equal(centered.anchor>centered.head,reverse);
			assert.equal(centered.selected.replace(/<span data-typebetter-align="center"><\/span>/g,''),before.selected);
			const align=await page.evaluate(i=>styleFor(i),id);
			assert.deepEqual([align[0],align[2],align[3],align[6],align[17],align[19]],['start','center','center','start','center','start']);
			assert.deepEqual(await page.evaluate(raw=>reading(raw),centered.text),[['center','Prefix One bold\ncontinuation',true],['center','Two Suffix',false]]);
			assert.equal(await page.evaluate(i=>undoOnce(i),id),true);
			assert.equal((await snapshot(id)).text,original);
			await page.evaluate(([i,source])=>reopen(i,source),[id,centered.text]);
			assert.equal((await page.evaluate(i=>styleFor(i),id))[2],'center');
			await page.evaluate(i=>{
				const view=editors[i]; const text=view.state.doc.toString();
				view.focus(); view.dispatch({selection:{anchor:text.indexOf('One'),head:text.indexOf('One')+3}});
			},id);
			for (const choice of ['Left', 'Right', 'Justify']) {
				await button.click({timeout:3000});
				await menu.getByRole('menuitem',{name:choice,exact:true}).click();
				assert.equal((await page.evaluate(i=>styleFor(i),id))[2],choice.toLowerCase());
				assert.equal((await page.evaluate(i=>styleFor(i),id))[17],'center');
			}
			await button.click({timeout:3000});
			await menu.getByRole('menuitem',{name:'Reset alignment',exact:true}).click();
			const reset=await snapshot(id);
			assert.match(reset.text,/\n\nPrefix One \*\*bold\*\*/);
			assert.match(reset.text,/<span data-typebetter-align="center"><\/span>Two Suffix/);
		}
		assert.deepEqual(errors,[]);
		console.log('Passed: real CodeMirror note/Canvas drag with keyboard menu, alignment in editor and reading fixture, single undo, reopen, reset and no neighboring-content edits.');
	}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
