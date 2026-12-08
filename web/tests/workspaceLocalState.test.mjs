import {test,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {canRestore,openWorkspace,saveWorkspace,draftPrefix,writeLocal,readLocal,clearLocalPrefix,documentRevision} from '../src/workspace/localState.js';
class Storage {
  data=new Map();
  get length(){return this.data.size;}
  key(i){return [...this.data.keys()][i]??null;}
  getItem(key){return this.data.get(key)??null;}
  setItem(key,value){this.data.set(key,String(value));}
  removeItem(key){this.data.delete(key);}
}
beforeEach(()=>{globalThis.localStorage=new Storage();globalThis.sessionStorage=new Storage();globalThis.window=new EventTarget();});
const user={id:1,role:'admin'};
const tab=(path,instance='tab-a')=>({key:path,instance,location:{pathname:path,search:'?q=STM32',hash:'#detail'},scroll:{x:0,y:250}});
test('refresh retains tab instance, query, scroll and active page',()=>{
 const scope=openWorkspace(user);saveWorkspace(scope,[tab('/inventory'),tab('/inbounds/new','tab-b')],'/inbounds/new');
 const next=openWorkspace(user);
 assert.equal(next.scope,scope.scope);assert.equal(next.tabs[0].instance,'tab-a');assert.equal(next.tabs[0].scroll.y,250);
 assert.equal(next.tabs[0].search,'?q=STM32');assert.equal(next.active,'/inbounds/new');
});
test('a new browser tab clones mappings without sharing mutable draft keys',()=>{
 const first=openWorkspace(user);saveWorkspace(first,[tab('/inbounds/new')],'/inbounds/new');
 const source=draftPrefix(first.scope,'tab-a')+'inbound';writeLocal(source,{path:'/inbounds/new',value:{quantity:7}});
 globalThis.sessionStorage=new Storage();const second=openWorkspace(user);
 assert.notEqual(first.scope,second.scope);assert.notEqual(second.tabs[0].instance,'tab-a');
 const target=draftPrefix(second.scope,second.tabs[0].instance)+'inbound';assert.equal(readLocal(target).value.quantity,7);
 clearLocalPrefix(draftPrefix(second.scope,second.tabs[0].instance));assert.equal(readLocal(source).value.quantity,7);
});
test('old route and admin routes are filtered, different accounts cannot inherit drafts',()=>{
 assert.equal(canRestore('/removed-page',user),false);assert.equal(canRestore('/materials',{id:1,role:'viewer'}),false);
 const first=openWorkspace(user);saveWorkspace(first,[tab('/materials')],'/materials');
 assert.deepEqual(openWorkspace({id:2,role:'admin'}).tabs,[]);
});
test('quota failure notifies and preserves the previously stored version',()=>{
 writeLocal('draft',{quantity:7});let notifications=0;window.addEventListener('erp-workspace-storage-error',()=>notifications++);
 localStorage.setItem=()=>{throw Error('quota');};assert.equal(writeLocal('draft',{quantity:8}),false);
 assert.equal(readLocal('draft').quantity,7);assert.equal(notifications,1);
});
test('corrupt storage is rejected rather than deleting or crashing',()=>{
 localStorage.setItem('broken','{not json');assert.equal(readLocal('broken'),null);assert.equal(localStorage.getItem('broken'),'{not json');
});
test('revision includes editable business fields, excludes transient available stock',()=>{
 const base={id:1,status:'draft',items:[{materialId:1,quantity:5,currentQty:100}]};
 assert.equal(documentRevision(base),documentRevision({...base,items:[{...base.items[0],currentQty:99}]}));
 assert.notEqual(documentRevision(base),documentRevision({...base,items:[{...base.items[0],quantity:6}]}));
 assert.notEqual(documentRevision(base),documentRevision({...base,status:'confirmed'}));
});
