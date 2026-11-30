import test from 'node:test';import assert from 'node:assert/strict';import sharp from 'sharp';
import {captureViewport} from '../lib/viewport.mjs';import {options,compare} from '../lib/compare.mjs';import {reviewText} from '../lib/text-review.mjs';
const image=(height)=>sharp({create:{width:393,height,channels:3,background:'#fff'}}).png().toBuffer();
test('system bars reduce browser content height, not screenshot scale',()=>{
 const c=options({designTop:52});assert.deepEqual(captureViewport(c),{width:393,height:760,contentHeight:760});
 assert.equal(captureViewport(options({designTop:52,designBottom:34})).height,726);
 assert.equal(captureViewport(options({designTop:52,captureTop:20,captureBottom:5})).height,785);
 assert.equal(captureViewport(c,{width:393,height:806}).height,754);
 assert.equal(captureViewport(options({designTop:52,adaptViewport:false})).height,812);
 assert.throws(()=>captureViewport(options({height:320,designTop:300})));
});
test('unequal content heights do not produce a misleading full comparison',async()=>{
 const r=await compare({path:await image(812)},{path:await image(812)},options({designTop:52}));assert.equal(r.status,'height-mismatch');assert.equal(r.similarity,null);assert.equal(r.designHeight,760);assert.equal(r.captureHeight,812);
 const partial=await compare({path:await image(812)},{path:await image(812)},options({designTop:52,allowPartialHeight:true}));assert.equal(partial.status,'compared');assert.equal(partial.coverage,93.6);
});
test('structured text leaves red pixel mask while typography remains a visual issue',async()=>{
 const white=await image(812),black=await sharp(white).composite([{input:await sharp({create:{width:80,height:20,channels:3,background:'#000'}}).png().toBuffer(),left:20,top:100}]).png().toBuffer();
 const a={path:white,texts:[{x:20,y:100,width:80,height:20}],textBlocks:[{text:'Мои заказы',x:20,y:100,width:80,height:20,style:{fontSize:16,color:'#000000'}}]},b={...a,path:black,textBlocks:[{...a.textBlocks[0],text:'Ваши заказы',style:{fontSize:20,color:'#ff0000'}}]};
 const c=options();const r=await compare(a,b,c);assert.equal(r.textSeparation,'structured');assert.equal(r.changedPixels,0);
 const text=reviewText(a,b,c,r);assert.ok(text.issues.some(i=>i.kind==='difference'));assert.ok(text.issues.some(i=>i.kind==='visual-style'&&i.message.includes('Размер шрифта')));
 const raw=await compare(a,b,options({separateText:false}));assert.equal(raw.changedPixels,1600);
 const missing=await compare({path:white},{path:black},c);assert.equal(missing.textSeparation,'unavailable');assert.equal(missing.changedPixels,1600);
});
