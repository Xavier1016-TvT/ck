import test from 'node:test';
import assert from 'node:assert/strict';
import {createPreviewRequest} from '../src/utils/subcontractPreviewRequest.js';
test('selection quantity refresh accepts only latest response, including errors and invalidation before the next request',async()=>{
 const gate=createPreviewRequest(),seen=[];
 const callbacks={apply:r=>seen.push(r),error:e=>seen.push(e.message),settled:()=>seen.push('done')};
 let oldResolve,newResolve;
 const old=gate.run(()=>new Promise(resolve=>{oldResolve=resolve;}),callbacks);
 gate.invalidate();oldResolve({code:'old',available:100});await old;assert.deepEqual(seen,[]);
 let rejectOld;const failed=gate.run(()=>new Promise((_,reject)=>{rejectOld=reject;}),callbacks);
 const latest=gate.run(()=>new Promise(resolve=>{newResolve=resolve;}),callbacks);
 newResolve({code:'PC0032',available:0});await latest;rejectOld(Error('old error'));await failed;
 assert.deepEqual(seen,[{code:'PC0032',available:0},'done']);
});
