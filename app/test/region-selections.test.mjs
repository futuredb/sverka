import test from 'node:test';import assert from 'node:assert/strict';
import {applySelections,validateSelections,currentSelections,selectionKey,revision} from '../lib/region-selections.mjs';
import {matchProductContent} from '../lib/product-content.mjs';
import {reviewGeometry} from '../lib/geometry.mjs';
import {options} from '../lib/compare.mjs';
const item={id:'a',filename:'a.png',width:360,height:600,images:[{x:20,y:80,width:130,height:80,cornerRadii:Array.from({length:4},()=>({x:12,y:12}))}],textBlocks:[{text:'120 ₽',x:20,y:170,width:80,height:20},{text:'Название',x:20,y:200,width:130,height:24}]};
const region={x:10,y:70,width:150,height:170,kind:'product'};
test('UI selection confirms only contained product; geometry is still compared',()=>{
 const a=applySelections(item,[region]),b=applySelections(item,[region]),cfg=options({variableProducts:true});
 assert.equal(matchProductContent(a,b,cfg,item).groups.length,1);
 assert.equal(matchProductContent(item,item,cfg,item).groups.length,0);
 assert.equal(matchProductContent(a,item,cfg,item).groups.length,0);
 b.images[0].width=120;assert.ok(reviewGeometry(a,b,cfg,item).issues.some(i=>i.message.includes('Ширина')));
 assert.equal(item.confirmedProducts,undefined);
});
test('photo scope preserves original image geometry and vetoed chart role',()=>{const marked=applySelections(item,[{...region,kind:'photo'}]);assert.equal(marked.images[0].imageRole,'photo');assert.deepEqual(marked.images[0].cornerRadii,item.images[0].cornerRadii);assert.equal(applySelections({...item,images:[{...item.images[0],imageRole:'chart'}]},[{...region,kind:'photo'}]).images[0].imageRole,'chart');});
test('saved selections invalidate after source replacement and keys isolate pairs',()=>{const cap={...item,id:'b'},saved={referenceRevision:revision(item),captureRevision:revision(cap),reference:[region],capture:[region]};assert.equal(currentSelections(saved,item,cap),saved);assert.equal(currentSelections(saved,{...item,filename:'updated.png'},cap),null);assert.notEqual(selectionKey(item,cap),selectionKey(item,{...cap,id:'c'}));});
test('invalid scopes rejected; empty selections clear and PNG products do not become blanket masks',()=>{assert.throws(()=>validateSelections([{...region,width:900}],item));assert.throws(()=>validateSelections([{...region,x:NaN}],item));assert.deepEqual(validateSelections([],item),[]);const png=applySelections({width:360,height:600},[region]);assert.equal(matchProductContent(png,png,options({variableProducts:true}),item).groups.length,0);});
