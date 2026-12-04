import test from 'node:test';import assert from 'node:assert/strict';import sharp from 'sharp';
import {compare,options,rank} from '../lib/compare.mjs';import {extractScreens,fileKey} from '../lib/figma.mjs';import {safeAction,validUrl} from '../lib/crawler.mjs';
const base=options({width:240,height:320});
async function white(w=240,h=320){return sharp({create:{width:w,height:h,channels:3,background:'#fff'}}).png().toBuffer();}
async function changed(){return sharp(await white()).composite([{input:await sharp({create:{width:50,height:50,channels:3,background:'#f00'}}).png().toBuffer(),left:40,top:50}]).png().toBuffer();}
test('identical captures are 100%; changed region is detected',async()=>{const a={path:await white()},b={path:await changed()};const same=await compare(a,a,base);assert.equal(same.similarity,100);const r=await compare(a,b,base);assert.equal(r.changedPixels,2500);assert.ok(r.regions.length);assert.ok(r.similarity<100);});
test('different widths do not fabricate a score',async()=>{const r=await compare({path:await white()},{path:await white(300)},base);assert.equal(r.status,'width-mismatch');assert.equal(r.similarity,null);});
test('exclusions require both sources to have explicit masks',async()=>{const r=await compare({path:await white(),images:[]},{path:await changed()},options({ignoreImages:true}));assert.equal(r.status,'masks-required');});
test('photo exclusion suppresses content but preserves changed boundary',async()=>{const a={path:await white(),images:[{x:35,y:45,width:60,height:60,imageRole:'photo'}]},b={path:await changed(),images:[{x:35,y:45,width:60,height:60,imageRole:'photo'}]};const r=await compare(a,b,options({ignoreImages:true}));assert.equal(r.similarity,100);assert.ok(r.excludedPixels>0);const edge=await sharp(await white()).composite([{input:await sharp({create:{width:60,height:2,channels:3,background:'#000'}}).png().toBuffer(),left:35,top:45}]).png().toBuffer();assert.ok((await compare(a,{...b,path:edge},options({ignoreImages:true}))).changedPixels>0);});
test('cropping system bar does not become a visual defect; unequal heights expose coverage',async()=>{const w=await white();const tall=await sharp(w).extend({top:52,background:'#000'}).png().toBuffer();const r=await compare({path:tall},{path:w},options({designTop:52}));assert.equal(r.similarity,100);assert.equal(r.coverage,100);const partial=await compare({path:await white(240,400)},{path:w},options({allowPartialHeight:true}));assert.equal(partial.coverage,80);});
test('ranking does not treat mostly white screens with different foregrounds as near identical',async()=>{
 const whiteBase=await white();
 const square=async color=>sharp(whiteBase).composite([{input:await sharp({create:{width:70,height:70,channels:3,background:color}}).png().toBuffer(),left:85,top:110}]).png().toBuffer();
 const unrelated=await square('#d52f45'),capture=await square('#2156d8');
 const result=await rank([{id:'unrelated',name:'Другой экран',path:unrelated},{id:'matching',name:'Нужный экран',path:capture}],{path:capture},base);
 assert.equal(result[0].id,'matching');
 assert.ok(result.find(x=>x.id==='unrelated').visualScore<90);
});
test('ranking prefers the matching frame, without auto-approval',async()=>{const a=await white(),b=await changed();const r=await rank([{id:'a',name:'A',path:a},{id:'b',name:'B',path:b}],{path:b},base);assert.equal(r[0].id,'b');});
test('Figma traversal selects outer screen frames, excludes hidden, builds local masks',()=>{const doc={type:'DOCUMENT',children:[{type:'CANVAS',name:'Mobile',children:[{id:'1:1',type:'FRAME',name:'Main',absoluteBoundingBox:{x:100,y:200,width:393,height:812},children:[{type:'TEXT',absoluteBoundingBox:{x:110,y:220,width:80,height:20}},{type:'RECTANGLE',fills:[{type:'IMAGE'}],absoluteBoundingBox:{x:100,y:300,width:393,height:200}}]},{id:'1:2',type:'FRAME',visible:false,absoluteBoundingBox:{width:393,height:812}}]}]};const r=extractScreens(doc,'Mobile');assert.equal(r.length,1);assert.equal(r[0].texts[0].y,20);assert.equal(r[0].images[0].y,100);assert.deepEqual(extractScreens(doc,'Other'),[]);});
test('invalid settings and unsafe navigation are rejected',()=>{assert.throws(()=>options({width:0}));assert.throws(()=>options({tolerance:'bad'}));assert.equal(options({maxStates:0}).maxStates,0);assert.equal(options({maxStates:100}).maxStates,100);assert.throws(()=>options({maxStates:201}));assert.throws(()=>validUrl('file:///etc/passwd'));assert.throws(()=>validUrl('https://user:pass@example.com'));assert.equal(safeAction('Оплатить 500 ₽','button'),false);assert.equal(safeAction('Оплатить 500 ₽','button',true),false);assert.equal(safeAction('Оплатить 500 ₽','button',true,true),true);assert.equal(safeAction('Оформить заказ','button',true),true);assert.equal(safeAction('Удалить аккаунт','link'),false);assert.equal(safeAction('Добавить товар в корзину','button'),false);assert.equal(safeAction('Поиск','button'),true);assert.equal(fileKey('https://www.figma.com/design/ABC123/Test'),'ABC123');});
test('transparent diff mask highlights only changed, unexcluded pixels in cropped coordinates',async()=>{
 const plain=await white(),modified=await changed();
 const extended=await sharp(plain).extend({top:52,background:'#000'}).png().toBuffer();
 const report=await compare({path:extended},{path:modified},options({designTop:52}));
 const {data,info}=await sharp(report.diffMask).raw().toBuffer({resolveWithObject:true});
 assert.equal(info.channels,4);assert.equal(info.width,240);assert.equal(info.height,320);
 const alpha=(x,y)=>data[(y*info.width+x)*4+3];
 assert.equal(alpha(0,0),0);assert.equal(alpha(40,50),180);assert.equal(alpha(89,99),180);assert.equal(alpha(90,100),0);
 let highlighted=0;for(let i=3;i<data.length;i+=4)if(data[i])highlighted++;assert.equal(highlighted,report.changedPixels);
 const excluded=await compare({path:plain,texts:[{x:40,y:50,width:50,height:50}]},{path:modified,texts:[]},options({ignoreText:true}));
 assert.equal(excluded.excludedPixels,0);assert.ok(excluded.changedPixels>0);assert.ok(excluded.maskWarnings.length); // Unmatched masks must not conceal the other screen.
 const noChange=await compare({path:modified},{path:modified},base);assert.equal(noChange.changedPixels,0);
 const preview=await compare({path:plain},{path:modified},base,{previewOnly:true});assert.equal(preview.diffMask,undefined);
});
