import {assessReadiness} from '../public/readiness.js';
import test from 'node:test';import assert from 'node:assert/strict';import sharp from 'sharp';
import {options,compare} from '../lib/compare.mjs';import {reviewGeometry,pairRegions} from '../lib/geometry.mjs';import {reviewText} from '../lib/text-review.mjs';import {reportSummary,coverageMessage} from '../public/report-view.js';
const size={width:240,height:320},box=(x,y,width=80,height=80)=>({x,y,width,height});
const raster=async(r,color='#f00')=>sharp({create:{...size,channels:3,background:'#fff'}}).composite([{input:await sharp({create:{width:r.width,height:r.height,channels:3,background:color}}).png().toBuffer(),left:r.x,top:r.y}]).png().toBuffer();
test('photo content is excluded but moved/resized edges and geometry survive',async()=>{
 const a={...box(30,40),imageRole:'photo'},b={...box(40,60,100,80),imageRole:'photo'},config=options({ignoreImages:true});
 const before={path:await raster(a),images:[a],texts:[],textBlocks:[]},changed={path:await raster(b),images:[b],texts:[],textBlocks:[]};
 const report=await compare(before,changed,config);assert.ok(report.changedPixels>0);assert.ok(report.geometryReview.issues.some(i=>i.message.includes('Ширина: 80 → 100')&&i.message.includes('Положение Y: 40 → 60')));report.readiness=assessReadiness({...report,config});assert.match(reportSummary(report),/Нужны исправления/);
 const content=await compare(before,{...before,path:await raster(a,'#00f')},config);assert.equal(content.geometryReview.issues.length,0); // Interior is excluded; the 3 px edge is intentionally checked.
 assert.ok(content.changedPixels<80*80/2);
});
test('geometry still reports defects even when there is no pixel evidence',async()=>{
 const white=await sharp({create:{...size,channels:3,background:'#fff'}}).png().toBuffer();const r=await compare({path:white,images:[box(30,40)]},{path:white,images:[box(30,60)]},options({ignoreImages:true}));
 assert.equal(r.similarity,100);assert.ok(r.geometryReview.issues.length);r.readiness=assessReadiness({...r,config:options({ignoreImages:true})});assert.match(reportSummary(r),/Нужны исправления/);assert.ok(!reportSummary(r).includes('100'));assert.match(coverageMessage(r),/Общего процента соответствия нет/);
});
test('text layout dimensions and spacing are checked with text comparison disabled',()=>{
 const a=[{...box(20,20,80,20),text:'Название',layoutBox:box(20,20,80,20)},{...box(20,60,80,20),text:'Описание',layoutBox:box(20,60,80,20)}],b=[{...a[0],layoutBox:box(20,20,100,20)},{...a[1],y:75,layoutBox:box(20,75,80,20)}];
 const g=reviewGeometry({images:[],textBlocks:a},{images:[],textBlocks:b},options({checkText:false,ignoreText:true}),size);assert.ok(g.issues.some(i=>i.message.includes('Ширина блока: 80 → 100')));assert.ok(g.issues.some(i=>i.title==='Отступ между элементами'&&i.message.includes('20 → 35')));
});
test('legacy glyph bounds do not become false width or horizontal-position errors',()=>{
 const a={...box(20,20,200,22),text:'Stars'},b={...box(90,20,60,20),text:'Stars'};const g=reviewGeometry({images:[],textBlocks:[a]},{images:[],textBlocks:[b]},options(),size);assert.equal(g.issues.length,0);assert.equal(g.status,'partial');assert.ok(g.warnings.some(s=>s.includes('границы букв')));
});
test('missing or ambiguous masks are not silently excluded',async()=>{
 const a=box(30,40),image=await raster(a);const r=await compare({path:await sharp({create:{...size,channels:3,background:'#fff'}}).png().toBuffer(),images:[a]},{path:image,images:[]},options({ignoreImages:true}));assert.equal(r.excludedPixels,0);assert.ok(r.maskWarnings.length);assert.equal(r.geometryReview.status,'partial');
 assert.equal(pairRegions([box(10,10),box(10,10)],[box(10,10)]).pairs.length,0);
});
test('font aliases suppress only family names, never weight, size, color or another font',()=>{
 const a={...box(20,20,120,24),text:'Мои заказы',style:{fontFamily:'SB Sans Text',fontSize:16,fontWeight:500,color:'#000000'}},b={...a,style:{...a.style,fontFamily:'sbsans'}};
 const run=target=>reviewText({textBlocks:[a]},{textBlocks:[target]},options(),size);
 assert.equal(run(b).issues.length,0);
 assert.ok(run({...b,style:{...b.style,fontWeight:600,fontSize:20,color:'#ff0000'}}).issues.some(i=>i.kind==='visual-style'&&i.message.includes('Насыщенность')&&i.message.includes('Размер')&&i.message.includes('Цвет')));
 assert.ok(run({...b,style:{...b.style,fontFamily:'Arial'}}).issues.some(i=>i.message.includes('Шрифт:')));
});
test('menu vocabulary respects real terms but still catches misspelled names',()=>{
 const words='Латте Крем-Брюле Тарт Сэндвич Мортаделлой Страчателлой Флэт Эспрессо Фраппе Эспрессо-Тоник';
 const run=text=>reviewText({textBlocks:[]},{textBlocks:[{...box(0,0,240,80),text}]},options({menuDictionary:true}),size);
 assert.equal(run(words).issues.filter(i=>i.kind==='spelling').length,0);assert.ok(run('Латтее Фрапппе').issues.some(i=>i.kind==='spelling'));
});
test('image corner defects survive identical pixels and excluded image content',async()=>{
 const white=await sharp({create:{...size,channels:3,background:'#fff'}}).png().toBuffer(),a={...box(20,40),cornerRadii:Array.from({length:4},()=>({x:24,y:24}))},b={...a,cornerRadii:Array.from({length:4},()=>({x:0,y:0}))};const report=await compare({path:white,images:[a]},{path:white,images:[b]},options({ignoreImages:true}));assert.equal(report.changedPixels,0);assert.equal(report.geometryReview.radiusChecks,1);assert.ok(report.geometryReview.issues.some(i=>i.message.includes('Скругление (верхний левый): 24 → 0')));
 const unchanged=await compare({path:white,images:[a]},{path:white,images:[a]},options({ignoreImages:true}));assert.equal(unchanged.geometryReview.issues.length,0);
});
test('unknown or clipped radii do not invent corner differences; CSS oversized radii normalize',()=>{
 const a={...box(10,20,80,80),cornerRadii:Array.from({length:4},()=>({x:100,y:100}))},b={...a,cornerRadii:Array.from({length:4},()=>({x:40,y:40}))};assert.equal(reviewGeometry({images:[a],textBlocks:[]},{images:[b],textBlocks:[]},options(),size).issues.length,0);
 const unknown={...b};delete unknown.cornerRadii;const g=reviewGeometry({images:[a],textBlocks:[]},{images:[unknown],textBlocks:[]},options(),size);assert.equal(g.issues.length,0);assert.equal(g.radiusChecks,0);assert.ok(g.warnings.some(w=>w.includes('Скругления')));
 const clipped=reviewGeometry({images:[a],textBlocks:[]},{images:[b],textBlocks:[]},options({designTop:30,captureTop:30}),size);assert.equal(clipped.radiusChecks,0);
});
test('Figma auto width labels compare lines, not hit areas; real spacing survives',()=>{
 const a={...box(20,20,79,18),text:'Мои заказы',textGeometry:{source:'figma-frame',autoResize:'WIDTH_AND_HEIGHT',align:'LEFT',lineHeight:18}};
 const b={...a,layoutBox:box(20,11,253,36),textGeometry:{source:'dom-lines',lineBox:box(20,20,78.5,18),containerKind:'control'}};
 const run=c=>reviewGeometry({images:[],textBlocks:[a]},{images:[],textBlocks:[c]},options(),size);
 assert.equal(run(b).issues.length,0);assert.ok(run({...b,textGeometry:{...b.textGeometry,lineBox:box(20,32,78.5,18)}}).issues.some(i=>i.message.includes('20 → 32')));
 const fixed={...a,textGeometry:{...a.textGeometry,autoResize:'HEIGHT'}},capture={...b,layoutBox:box(20,20,100,18),textGeometry:{...b.textGeometry,containerKind:'text'}};
 assert.ok(reviewGeometry({images:[],textBlocks:[fixed]},{images:[],textBlocks:[capture]},options({ignoreText:true}),size).issues.some(i=>i.message.includes('Ширина блока: 79 → 100')));
});
test('center aligned different copy does not compare arbitrary frame widths or invent gaps',()=>{
 const a={...box(20,20,200,22),text:'Stars',textGeometry:{source:'figma-frame',autoResize:'HEIGHT',align:'CENTER'}};
 const b={...box(80,21,80,20),text:'Stars Coffee',layoutBox:box(50,20,140,22),textGeometry:{source:'dom-lines',lineBox:box(80,20,80,22),containerKind:'text'}};
 const g=reviewGeometry({images:[],textBlocks:[a]},{images:[],textBlocks:[b]},options(),size);assert.equal(g.issues.length,0);assert.equal(g.gaps.length,0);assert.ok(g.warnings.some(w=>w.includes('Неоднозначные')));
});
test('rounded photo overlays keep their opaque pixels checked without leaking photo corners',async()=>{
 const {opaqueInterior}=await import('../lib/compare.mjs');const b={x:10,y:20,width:28,height:28,cornerRadii:Array.from({length:4},()=>({x:8,y:8}))};assert.equal(opaqueInterior(10,20,b),false);assert.equal(opaqueInterior(24,34,b),true);assert.equal(opaqueInterior(14,24,b),true);
 const white=await sharp({create:{...size,channels:3,background:'#fff'}}).png().toBuffer(),image={...box(0,0,100,100),occlusions:[b]},changed=await sharp(white).composite([{input:await sharp({create:{width:8,height:8,channels:3,background:'#f00'}}).png().toBuffer(),left:20,top:30}]).png().toBuffer();const r=await compare({path:white,images:[image]},{path:changed,images:[image]},options({ignoreImages:true}));assert.ok(r.changedPixels>=64);
});
