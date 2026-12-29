// @ts-nocheck
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTogglesSlashItems, mergeTogglesSlashItems } from '../src/slash-menu/toggles-bridge';
import { filterSlashItems } from '../src/slash-menu/matcher';
import { SLASH_ITEM_DEFINITIONS } from '../src/slash-menu/item-definitions';
const createSlashMenuItems = () => SLASH_ITEM_DEFINITIONS.map(d=>({...d,execute:()=>{}}));

const entries = Array.from({length:7},(_,level)=>({level,name:level?'H'+level+' Toggle':'Toggle',insert:'- [!toggle'+(level?'-h'+level:'')+'] '}));
const app = {plugins:{getPlugin(id){return id==='toggles-for-obsidian'?{getToggleSlashEntries:()=>entries}:null;}}};
test('all seven toggle entries appear in TypeBetter slash search, exact names and insertion',()=>{
 const extra=getTogglesSlashItems(app);
 const base=createSlashMenuItems();
 const found=filterSlashItems(mergeTogglesSlashItems(base,extra,'toggle'),'toggle');
 assert.deepEqual(found.map(x=>x.label),entries.map(x=>x.name));
 for(let level=0;level<=6;level++){
  let transaction;
  const view={state:{doc:{length:15}},dispatch(t){transaction=t},focus(){}};
  found[level].execute({view,from:2,to:9});
  assert.deepEqual(transaction.changes,{from:2,to:9,insert:entries[level].insert});
  assert.equal(transaction.selection.anchor,2+entries[level].insert.length);
 }
});
test('missing or incompatible plugin leaves stock menu byte-for-byte by reference',()=>{
 const base=createSlashMenuItems();
 for(const app of [{},{plugins:{getPlugin:()=>null}},{plugins:{getPlugin:()=>({getToggleSlashEntries:()=>[{level:0}]})}}]){
  const extra=getTogglesSlashItems(app);
  assert.deepEqual(extra,[]);
  assert.equal(mergeTogglesSlashItems(base,extra,'toggle'),base);
 }
});
test('other searches retain every existing matching item and the original headings',()=>{
 const base=createSlashMenuItems(),extra=getTogglesSlashItems(app);
 for(const q of ['heading','paragraph','callout','table','image','']){
  const items=filterSlashItems(mergeTogglesSlashItems(base,extra,q),q).filter(x=>!x.id.startsWith('tfo-'));
  assert.deepEqual(items,filterSlashItems(base,q));
 }
 assert.equal(filterSlashItems(mergeTogglesSlashItems(base,extra,'toggleh6'),'toggleh6')[0].label,'H6 Toggle');
});
