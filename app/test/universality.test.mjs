import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {compare,options} from '../lib/compare.mjs';
import {reviewText} from '../lib/text-review.mjs';
import {reviewGeometry} from '../lib/geometry.mjs';
import {inspectDom} from '../lib/dom-text.mjs';
import {extractScreens} from '../lib/figma.mjs';
import {matchProductContent} from '../lib/product-content.mjs';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../.browsers',import.meta.url));
const {chromium}=await import('playwright'),{crawl}=await import('../lib/crawler.mjs');
const size={width:360,height:600},cfg=options({ignoreImages:true,variableProducts:true});
const block=(text,x=20,y=200)=>({text,x,y,width:130,height:24});
test('financial card resemblance and one-sided product annotation cannot discard copy',()=>{
 const item=()=>({images:[{x:20,y:80,width:130,height:80},{x:200,y:80,width:130,height:80}],textBlocks:[block('$120',20,170),block('Revenue',20,200),block('$90',200,170),block('Profit',200,200)]});
 const a=item(),b=item();b.textBlocks[1].text='Expenses';
 assert.equal(matchProductContent(a,b,cfg,size).groups.length,0);
 assert.ok(reviewText(a,b,cfg,size).issues.some(i=>i.kind==='difference'&&i.actual==='Expenses'));
 a.images[0].productId='declared';a.textBlocks[0].productId=a.textBlocks[1].productId='declared';a.textBlocks[0].productRole='price';a.textBlocks[1].productRole='name';
 assert.equal(matchProductContent(a,b,cfg,size).groups.length,0);
});
test('unknown images and chart roles veto blanket photo exclusions',async()=>{
 const a=await sharp({create:{...size,channels:3,background:'white'}}).png().toBuffer();
 const b=await sharp(a).composite([{input:await sharp({create:{width:60,height:40,channels:3,background:'#800'}}).png().toBuffer(),left:40,top:100}]).png().toBuffer();
 const region={x:20,y:80,width:130,height:80};
 for(const [roleA,roleB,expected] of [[undefined,undefined,true],['photo','chart',true],['diagram','photo',true],['photo','photo',false]]){
  const report=await compare({path:a,images:[{...region,imageRole:roleA}]},{path:b,images:[{...region,imageRole:roleB}]},cfg);
  assert.equal(report.changedPixels>0,expected);
 }
});
test('DOM captures small avatars, input copy and solid containers without collecting secrets',async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({viewport:size});await page.setContent(`<style>body{margin:20px;font:16px/24px Arial}input{display:block;height:48px;width:250px;font:inherit}section{background:#eee;border-radius:24px;padding:10px}.avatar{width:32px;height:32px;border-radius:50%}</style><section><img class="avatar" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Crect width='32' height='32' fill='red'/%3E%3C/svg%3E"><input placeholder="Почта"><input type="password" value="never-collect"><input name="token" value="secret-token"><input type="text" value="Номер заявки"></section>`);
  const data=await page.evaluate(inspectDom,{});assert.equal(data.images[0].imageRole,'avatar');assert.equal(data.images[0].width,32);
  assert.ok(data.textBlocks.some(b=>b.text==='Почта'&&b.formField));assert.ok(data.textBlocks.some(b=>b.text==='Номер заявки'));
  assert.ok(!JSON.stringify(data).includes('never-collect'));assert.ok(!JSON.stringify(data).includes('secret-token'));
  assert.ok(data.containers.some(b=>b.cornerRadii.every(r=>r.x===24)));
 }finally{await browser.close();}
});
test('Figma roles and non-image rounded containers survive import and crop',()=>{
 const ref=extractScreens({type:'FRAME',id:'screen',absoluteBoundingBox:{x:0,y:0,...size},children:[{type:'RECTANGLE',name:'panel',cornerRadius:24,absoluteBoundingBox:{x:20,y:80,width:300,height:180},fills:[{type:'SOLID',color:{r:.9,g:.9,b:.9}}]},{type:'RECTANGLE',name:'review:chart',absoluteBoundingBox:{x:20,y:300,width:300,height:150},fills:[{type:'IMAGE'}]}]})[0];
 assert.equal(ref.images[0].imageRole,'chart');assert.equal(ref.containers.length,1);
 const actual={...ref,containers:ref.containers.map(c=>({...c,cornerRadii:Array.from({length:4},()=>({x:0,y:0}))}))};
 assert.ok(reviewGeometry(ref,actual,options(),size).issues.some(i=>i.message.includes('Скругление')));
});
test('unchanged surname is uncertain rather than a typo; changed names and ordinary typos still checked',()=>{
 const a={textBlocks:[block('Анна Иванова')]},same=reviewText(a,a,cfg,size);
 assert.ok(!same.issues.some(i=>i.kind==='spelling'));assert.ok(same.warnings.length);
 assert.ok(reviewText(a,{textBlocks:[block('Анна Петрова')]},cfg,size).issues.some(i=>i.kind==='difference'));
 const bad={textBlocks:[block('Превет Мир')]};assert.ok(reviewText(bad,bad,cfg,size).issues.some(i=>i.kind==='spelling'&&i.word==='Превет'));
});
test('login screen can be captured without attempting or claiming login',async()=>{
 let submits=0;const server=http.createServer((req,res)=>{if(req.method==='POST')submits++;res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<title>Вход</title><input type="password"><button>Войти</button>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'login-screen-'));
 try{const result=await crawl({url:`http://127.0.0.1:${server.address().port}`,config:{...size,maxStates:1},dir});assert.equal(result.items.length,1);assert.equal(result.items[0].authenticationState,'login-screen');assert.equal(submits,0);}finally{await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
