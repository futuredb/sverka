import test from 'node:test';import assert from 'node:assert/strict';import sharp from 'sharp';
import {compare,options} from '../lib/compare.mjs';import {reviewText} from '../lib/text-review.mjs';import {reviewGeometry} from '../lib/geometry.mjs';import {matchProductContent} from '../lib/product-content.mjs';
const size={width:360,height:600},radius=r=>Array.from({length:4},()=>({x:r,y:r}));
const text=(id,value,x,y,width,height,source='figma')=>({id,text:value,x,y,width,height,layoutBox:{x,y,width,height},style:{fontSize:14,fontFamily:'Arial',fontWeight:400,color:'#000000'},textGeometry:source==='figma'?{source:'figma-frame',autoResize:'HEIGHT',align:'LEFT',lineHeight:20}:{source:'dom-lines',lineBox:{x,y,width,height},containerKind:'text',widthMode:'available',heightMode:'content',lineHeight:20}});
function catalogue(source='figma',names=['Camera','Headphones'],prices=['$125','$85']){const images=[{x:16,y:80,width:150,height:100,cornerRadii:radius(12)},{x:194,y:80,width:150,height:100,cornerRadii:radius(12)}],blocks=[text('heading','Equipment',16,20,328,24,source)];for(let i=0;i<2;i++){const x=images[i].x;images[i].productId='item-'+i;blocks.push(text('price'+i,prices[i],x,188,50,20,source),text('name'+i,names[i],x,216,150,40,source));}for(const b of blocks){const m=b.id.match(/^(name|price)(\d)$/);if(m){b.productId='item-'+m[2];b.productRole=m[1];}}return {images,textBlocks:blocks,texts:blocks.map(({x,y,width,height})=>({x,y,width,height}))};}
const cfg=options({variableProducts:true,checkText:true,separateText:true});
async function render(item,color='#d22'){const pixels=[];for(const r of item.images)pixels.push({input:await sharp({create:{width:Math.round(r.width),height:Math.round(r.height),channels:3,background:color}}).png().toBuffer(),left:r.x,top:r.y});for(const t of item.textBlocks)pixels.push({input:Buffer.from(`<svg width="${t.width}" height="${t.height}" xmlns="http://www.w3.org/2000/svg"><text x="0" y="15" font-size="14">${t.text.replaceAll('&','&amp;')}</text></svg>`),left:t.x,top:t.y});return sharp({create:{...size,channels:3,background:'#fff'}}).composite(pixels).png().toBuffer();}
test('other product names, values and photos are allowed; header is still checked',async()=>{const a=catalogue(),b=catalogue('dom',['Travel bag','Tripod'],['$999','$7']);const p=matchProductContent(a,b,cfg,size);assert.equal(p.groups.length,2);assert.equal(p.pairs.length,4);const review=reviewText(a,b,cfg,size);assert.equal(review.issues.filter(i=>['difference','unmatched','unmatched-reference'].includes(i.kind)).length,0);assert.equal(reviewGeometry(a,b,cfg,size).issues.length,0);const r=await compare({...a,path:await render(a)},{...b,path:await render(b,'#22d')},cfg);assert.equal(r.changedPixels,0);assert.equal(r.productReview.allowedDifferences,4);
 b.textBlocks[0].text='Wrong heading';assert.ok(reviewText(a,b,cfg,size).issues.some(i=>i.kind==='difference'&&i.actual==='Wrong heading'));
 assert.ok(reviewText(a,b,options({variableProducts:false}),size).issues.some(i=>i.kind==='difference'&&i.actual==='Travel bag'));
});
test('content exclusions preserve image width, corners, name width, and price spacing defects',async()=>{const a=catalogue(),b=catalogue('dom',['Travel bag','Tripod'],['$999','$7']);b.images[0].width=136;b.images[0].cornerRadii=radius(0);const name=b.textBlocks.find(t=>t.id==='name0');name.width=name.layoutBox.width=120;const price=b.textBlocks.find(t=>t.id==='price1');price.y+=8;price.layoutBox.y+=8;const r=await compare({...a,path:await render(a)},{...b,path:await render(b,'#22d')},cfg);assert.equal(r.geometryReview.radiusChecks,2);for(const property of ['Скругление','Ширина: 150 → 136','Ширина блока: 150 → 120','Отступ поля сверху: 8 → 16'])assert.ok(r.geometryReview.issues.some(i=>i.message.includes(property)),property);
});
test('promotion state allows old price and price color, but still checks font size',()=>{const a=catalogue(),b=catalogue('dom',['Travel bag','Tripod'],['$999','$7']);const p=b.textBlocks.find(t=>t.id==='price0');p.style={...p.style,color:'#00aa00',fontWeight:600,fontSize:18};b.textBlocks.push({...text('old','$1200',75,188,70,18,'dom'),productId:'item-0',productRole:'old-price'});const review=reviewText(a,b,cfg,size);assert.ok(review.issues.some(i=>i.kind==='visual-style'&&i.message.includes('Размер шрифта')));assert.ok(!review.issues.some(i=>i.message.includes('Цвет текста')||i.message.includes('Насыщенность')||i.actual==='$1200'));assert.ok(review.productReview.warnings.some(w=>w.includes('состояния акции')));
});
test('ambiguous duplicate image anchors do not silently exclude content',()=>{const a=catalogue(),b=catalogue('dom');a.images[1]={...a.images[0]};const p=matchProductContent(a,b,cfg,size);assert.equal(p.groups.length,0);assert.equal(p.consumedB.size,0);assert.ok(p.warnings.length);});
test('explicit roles support a horizontal non-food layout and report a missing required price',()=>{const a=catalogue(),b=catalogue('dom',['Novel','Notebook'],['€18','€32']);for(const item of [a,b]){item.images=item.images.slice(0,1);item.images[0].productId='book';item.textBlocks=item.textBlocks.filter(t=>t.id==='name0'||t.id==='price0');for(const t of item.textBlocks){t.productId='book';t.productRole=t.id.startsWith('name')?'name':'price';t.x=t.layoutBox.x=200;t.y=t.layoutBox.y=t.productRole==='name'?80:140;}}
 assert.equal(matchProductContent(a,b,cfg,size).groups[0].method,'explicit');assert.equal(reviewGeometry(a,b,cfg,size).issues.length,0);b.textBlocks=b.textBlocks.filter(t=>t.productRole!=='price');const r=reviewText(a,b,cfg,size);assert.ok(r.issues.some(i=>i.message.includes('не найдено поле «цена»')));
});
test('control changes outside product fields remain visible in pixel review',async()=>{const a=catalogue(),b=catalogue('dom',['Travel bag','Tripod'],['$999','$7']),white=await render(b,'#22d');const cap=await sharp(white).composite([{input:await sharp({create:{width:80,height:30,channels:3,background:'#f0f'}}).png().toBuffer(),left:250,top:520}]).png().toBuffer();const r=await compare({...a,path:await render(a)},{...b,path:cap},cfg);assert.ok(r.changedPixels>=2400);});
test('longer product name may wrap while the gap to its unit stays unchanged',()=>{
 const a=catalogue(),b=catalogue('dom',['Camera with accessories','Headphones']);a.textBlocks.push({...text('unit0','2 pcs',16,264,150,20),productId:'item-0',productRole:'unit'});b.textBlocks.push({...text('unit0','4 pcs',16,284,150,20,'dom'),productId:'item-0',productRole:'unit'});const name=b.textBlocks.find(t=>t.id==='name0');name.height=name.layoutBox.height=60;name.textGeometry.lineBox.height=60;const g=reviewGeometry(a,b,cfg,size);assert.equal(g.issues.length,0);
});
test('centered natural-width price changes its digits without a false alignment error',()=>{const a=catalogue(),b=catalogue('dom');const pa=a.textBlocks.find(t=>t.id==='price0'),pb=b.textBlocks.find(t=>t.id==='price0');pa.textGeometry.autoResize='WIDTH_AND_HEIGHT';pa.x=pa.layoutBox.x=66;pb.x=pb.layoutBox.x=56;pb.width=pb.layoutBox.width=70;pb.text='$10000';const g=reviewGeometry(a,b,cfg,size);assert.ok(!g.issues.some(i=>i.title.includes('цена')));pb.x=pb.layoutBox.x=62;assert.ok(reviewGeometry(a,b,cfg,size).issues.some(i=>i.message.includes('Смещение центра поля')));});
test('a product promotion badge is allowed without masking an adjacent purchase control',async()=>{
 const a=catalogue(),b=catalogue('dom',['Bag','Tripod'],['$99','$7']),badge={x:24,y:88,width:40,height:24,cornerRadii:radius(12)},control={x:125,y:140,width:30,height:30,cornerRadii:radius(8)};
 a.images[0].occlusions=[control];b.images[0].occlusions=[badge,control];b.textBlocks.push({...text('badge','new',30,92,28,16,'dom'),productId:'item-0',productRole:'badge'});
 const p=matchProductContent(a,b,cfg,size);assert.deepEqual(p.masksB.find(m=>m.role==='badge').box,badge);
 const fill=async(buffer,r,color)=>sharp(buffer).composite([{input:await sharp({create:{width:r.width,height:r.height,channels:3,background:color}}).png().toBuffer(),left:r.x,top:r.y}]).png().toBuffer();
 const reference=await fill(await render(a),control,'#fff'),capture=await fill(await fill(await render(b,'#22d'),control,'#fff'),badge,'#f80');
 const clean=await compare({...a,path:reference},{...b,path:capture},cfg);assert.equal(clean.changedPixels,0);
 const defect=await fill(capture,{x:130,y:145,width:20,height:20},'#0f0'),changed=await compare({...a,path:reference},{...b,path:defect},cfg);assert.ok(changed.changedPixels>=400);
});
test('a new-item badge alone never suppresses a price color error',()=>{const a=catalogue(),b=catalogue('dom');b.textBlocks.push({...text('new','new',25,90,30,18,'dom'),productId:'item-0',productRole:'badge'});b.textBlocks.find(t=>t.id==='price0').style.color='#ff0000';assert.ok(reviewText(a,b,cfg,size).issues.some(i=>i.kind==='visual-style'&&i.message.includes('Цвет текста')));});

// Same semantic value is not the same component: inline title suffix vs selector.
function detail(source='figma',inline=true,explicit=false){
 const image={x:16,y:60,width:328,height:240,cornerRadii:radius(16)},
 name=text('name','Drink',16,330,220,28,source),
 volume=text('unit','350 ml',inline?240:150,inline?330:310,70,20,source),
 cost=text('price','$12',16,390,70,24,source);
 name.style.fontSize=24;volume.style.fontSize=inline?24:12;
 const item={images:[image],textBlocks:[name,volume,cost],confirmedProducts:[{x:0,y:50,width:360,height:550}]};
 if(explicit){image.productId='detail';for(const b of item.textBlocks){b.productId='detail';b.productRole=b.id;}}
 return item;
}
for(const explicit of [false,true])test(`unit in different UI positions is not style/geometry matched (${explicit?'authored roles':'UI confirmation'})`,()=>{
 const a=detail(),b=detail('dom',false,explicit);if(explicit){a.images[0].productId='detail';for(const t of a.textBlocks){t.productId='detail';t.productRole=t.id;}}
 // A taller inline unit must not become the spacing anchor for the price.
 a.textBlocks[1].height=a.textBlocks[1].layoutBox.height=40;
 const p=matchProductContent(a,b,cfg,size);assert.equal(p.groups.length,1);assert.equal(p.pairs.find(p=>p.role==='unit').comparable,false);
 assert.ok(p.warnings.some(w=>w.includes('разных частях карточки')));
 assert.ok(!reviewText(a,b,cfg,size).issues.some(i=>i.kind==='visual-style'&&i.actual==='350 ml'));
 assert.ok(!reviewGeometry(a,b,cfg,size).issues.some(i=>i.title.includes('объём')||i.title.includes('цена')));
 b.images[0].cornerRadii=radius(18);b.textBlocks.find(t=>t.id==='price').y+=8;b.textBlocks.find(t=>t.id==='price').layoutBox.y+=8;
 const g=reviewGeometry(a,b,cfg,size);assert.ok(g.issues.some(i=>i.message.includes('Скругление')));assert.ok(g.issues.some(i=>i.title.includes('цена')&&i.message.includes('Отступ поля сверху')));
});
test('unit in the same placement still detects font and gap errors',()=>{
 const a=detail(),b=detail('dom');b.textBlocks[1].style.fontSize=12;b.textBlocks[1].x=b.textBlocks[1].layoutBox.x=250;
 assert.equal(matchProductContent(a,b,cfg,size).pairs.find(p=>p.role==='unit').comparable,true);
 assert.ok(reviewText(a,b,cfg,size).issues.some(i=>i.kind==='visual-style'&&i.actual==='350 ml'));
 assert.ok(reviewGeometry(a,b,cfg,size).issues.some(i=>i.title.includes('объём')));
});
