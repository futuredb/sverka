import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {inspectDom} from '../lib/dom-text.mjs';
import {reviewText} from '../lib/text-review.mjs';
import {options} from '../lib/compare.mjs';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../.browsers',import.meta.url));
const {chromium}=await import('playwright');
test('DOM capture preserves text and real wrapped lines across inline spans',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:393,height:812}});
  await page.setContent(`<style>body{margin:20px;font:16px/24px monospace}p{width:75px}.hidden{display:none}.offscreen{position:absolute;top:900px}</style><p><span>Заказ </span><span>в </span><span>магазин</span></p><p style="width:300px">Заказ в&nbsp;магазин</p><div class="hidden">Превет</div><div class="offscreen">Ошиббка</div>`);
  const metadata=await page.evaluate(inspectDom);
  assert.equal(metadata.textBlocks.length,2);assert.equal(metadata.textBlocks[0].text,'Заказ в магазин');
  assert.ok(metadata.textBlocks[0].lines.length>=2);assert.ok(metadata.textBlocks[0].lines[0].text.endsWith('в'));
  const review=reviewText({},metadata,options(),{width:393,height:812});assert.equal(review.issues.filter(i=>i.kind==='hanging').length,1);
  assert.ok(!review.issues.some(i=>i.actual.includes('Превет')||i.actual.includes('Ошиббка')));
 }finally{await browser.close();}
});
test('reshooting the actual viewport realigns fixed-bottom elements after system-bar crop',async()=>{
 const {default:sharp}=await import('sharp');const {captureViewport}=await import('../lib/viewport.mjs');const {compare}=await import('../lib/compare.mjs');
 const browser=await chromium.launch({headless:true});
 try{
  const config=options({designTop:52}),target=captureViewport(config),page=await browser.newPage({viewport:{width:393,height:target.height},deviceScaleFactor:1});
  await page.setContent('<style>body{margin:0;background:white}footer{position:fixed;bottom:0;left:0;width:100%;height:40px;background:#6550dc}</style><footer></footer>');
  const expected=await page.screenshot(),design=await sharp(expected).extend({top:52,background:'#ddd'}).png().toBuffer();
  await page.setViewportSize({width:393,height:812});const wrong=await page.screenshot();assert.equal((await compare({path:design},{path:wrong},config)).status,'height-mismatch');
  await page.setViewportSize({width:target.width,height:target.height});const corrected=await page.screenshot();const r=await compare({path:design},{path:corrected},config);assert.equal(r.similarity,100);assert.equal(r.coverage,100);
 }finally{await browser.close();}
});
test('DOM records layout boxes and skips clipped lines and obscured text',async()=>{
 const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:393,height:812}});await page.setContent('<style>body{margin:0;font:14px/20px sans-serif}.clipped{height:20px;overflow:hidden;width:200px}.under{position:absolute;top:100px;left:0}.cover{position:absolute;top:95px;left:0;width:200px;height:40px;background:white;z-index:10}</style><div class="clipped">Видимая строка<br>Ошиббка скрыта</div><div class="under">Превет скрытый</div><div class="cover">Верхний слой</div>');const data=await page.evaluate(inspectDom);assert.ok(data.textBlocks.every(b=>!b.text.includes('Ошиббка')&&!b.text.includes('Превет')));assert.ok(data.textBlocks.some(b=>b.text==='Видимая строка'&&b.layoutBox.width===200));assert.equal(data.metadataVersion,6);}finally{await browser.close();}
});
test('styled inline text keeps its own font and bounds while neutral spans still merge',async()=>{
 const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:393,height:812}});await page.setContent('<style>body{margin:0;font:15px/1.4 Arial}.nutrition{width:329px;padding:14px 16px;background:#eee}.nutrition strong{font-size:13px}.nutrition p{margin:8px 0 0}</style><div class="nutrition"><strong>На 100 грамм</strong><p>95 ккал</p></div>');
 const data=await page.evaluate(inspectDom),block=data.textBlocks.find(b=>b.text==='На 100 грамм');const expected=await page.locator('strong').evaluate(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};});assert.deepEqual(block.layoutBox,expected);assert.equal(block.style.fontSize,13);assert.equal(block.style.fontWeight,700);
 const result=reviewText({textBlocks:[{...block,id:'reference'}]}, {textBlocks:[block]},options(),{width:393,height:812});assert.equal(result.issues.length,0);
 }finally{await browser.close();}
});
test('DOM preserves circular and elliptical percentage image corner radii',async()=>{
 const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:393,height:812}});await page.setContent('<style>body{margin:0}img{width:200px;height:100px;border-radius:25% 12px 0 8px / 50% 6px 0 8px}</style><img alt="Photo" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22100%22/%3E">');const data=await page.evaluate(inspectDom);assert.deepEqual(data.images[0].cornerRadii,[{x:50,y:50},{x:12,y:6},{x:0,y:0},{x:8,y:8}]);}finally{await browser.close();}
});
test('photos behind transparent actions retain clipping-container radii, opaque overlays do not',async()=>{
 const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:393,height:812}});await page.setContent(`<style>body{margin:0}.frame{position:relative;width:200px;height:100px;border-radius:20px;overflow:hidden}.frame img{width:100%;height:100%;display:block}.frame button{position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent}.covered{background:white!important}.bg{width:200px;height:100px;background-image:url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E');border-radius:12px}</style><div class="frame"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"><button aria-label="Open"></button></div><div class="frame"><img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"><button class="covered"></button></div><div class="bg"></div>`);const data=await page.evaluate(inspectDom);assert.equal(data.images.length,2);assert.equal(data.images[0].radiusSource,'clipping-container');assert.deepEqual(data.images[0].cornerRadii,Array.from({length:4},()=>({x:20,y:20})));assert.equal(data.images[1].kind,'background');}finally{await browser.close();}
});
test('text line measurement excludes large button hit area and preserves actual displacement',async()=>{
 const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:393,height:812}});await page.setContent('<style>body{margin:0}button{display:flex;align-items:center;width:253px;height:40px;padding:0;border:0;font:13px/18px Arial}</style><button>Мои заказы</button>');const data=await page.evaluate(inspectDom),b=data.textBlocks[0];assert.equal(b.layoutBox.width,253);assert.equal(b.textGeometry.lineBox.height,18);assert.ok(b.textGeometry.lineBox.width<100);assert.ok(Math.abs(b.textGeometry.lineBox.y-11)<2);assert.equal(b.textGeometry.containerKind,'control');}finally{await browser.close();}
});
test('unloaded photos expose fallback frame geometry without guessing arbitrary grey blocks',async()=>{
 const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:393,height:812}});await page.setContent('<style>body{margin:0}.frame{position:relative;width:115px;height:115px;background:#eee;border-radius:16px;overflow:hidden}.frame img{width:100%;height:100%;visibility:hidden}.frame svg{position:absolute;left:40px;top:40px;width:35px;height:35px}</style><div class="frame"><img src="data:image/png;base64,invalid"><svg><rect width="35" height="35" fill="gray"/></svg></div><div class="frame"></div>');const data=await page.evaluate(inspectDom);assert.equal(data.images.length,1);assert.equal(data.images[0].kind,'placeholder');assert.equal(data.images[0].width,115);assert.equal(data.images[0].cornerRadii[0].x,16);assert.notEqual(data.images[0].resourceState,'loaded');}finally{await browser.close();}
});
test('explicit product roles survive DOM capture; one pixel font overhang is not a missing title',async()=>{
 const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:393,height:812}});await page.setContent('<style>body{margin:0;font:13px/16px Arial}article{width:180px}.name{height:16px;overflow:hidden}img{width:120px;height:90px}</style><article data-review-product="any-item"><img data-review-role="image" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"><div class="name" data-review-role="name">Notebook</div><div data-review-role="price">€49</div></article>');const d=await page.evaluate(inspectDom);assert.ok(d.textBlocks.some(t=>t.text==='Notebook'&&t.productRole==='name'));assert.equal(d.images[0].productId,d.textBlocks[0].productId);assert.equal(d.images[0].productRole,'image');}finally{await browser.close();}
});
