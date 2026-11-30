import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';import sharp from 'sharp';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../.browsers',import.meta.url));const {chromium}=await import('playwright');
test('compare API replays a URL capture at cropped viewport and preserves the old capture',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-recapture-test-'));await fs.mkdir(path.join(dir,'assets'));
 const html='<style>body{margin:0;background:white}footer{position:fixed;bottom:0;left:0;width:100%;height:40px;background:#6550dc}</style><footer></footer>';
 const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(r=>fixture.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${fixture.address().port}/`;
 let child;const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:393,height:760},deviceScaleFactor:1});await page.goto(url);const expected=await page.screenshot();await sharp(expected).extend({top:52,background:'#ddd'}).png().toFile(path.join(dir,'assets','ref.png'));
  await page.setViewportSize({width:393,height:812});await page.screenshot({path:path.join(dir,'assets','cap.png')});
  const reference={id:'ref',filename:'ref.png',name:'Viewport test',width:393,height:812},capture={id:'cap',filename:'cap.png',name:'Viewport test',source:'url',url,startUrl:url,replayActions:[],width:393,height:812};
  await fs.writeFile(path.join(dir,'state.json'),JSON.stringify({references:[reference],captures:[capture],reports:[],mappings:{}}));
  const probe=http.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  child=spawn(process.execPath,['start.mjs'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...process.env,PORT:String(port),SVERKA_DATA_DIR:dir},stdio:['ignore','pipe','pipe']});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Test server startup timed out')),10000);child.once('exit',()=>{clearTimeout(timer);reject(new Error('Test server stopped'));});child.stdout.on('data',d=>{if(d.toString().includes('Сверка:')){clearTimeout(timer);resolve();}});});
  const base=`http://127.0.0.1:${port}`,response=await fetch(base+'/api/compare',{method:'POST',headers:{'Content-Type':'application/json','Origin':base},body:JSON.stringify({referenceId:'ref',captureId:'cap',config:{width:393,height:812,designTop:52,checkText:false}})});const report=await response.json();assert.equal(response.status,200,JSON.stringify(report));assert.equal(report.status,'compared');assert.equal(report.similarity,100);assert.equal(report.viewport.recaptured,true);assert.equal(report.viewport.actual.height,760);
  const state=await (await fetch(base+'/api/state')).json();assert.equal(state.captures.length,2);assert.equal(state.captures.find(c=>c.id==='cap').height,812);assert.equal(state.captures.find(c=>c.id===report.captureId).height,760);
 }finally{await browser.close();if(child){child.kill('SIGTERM');await new Promise(r=>child.exitCode!==null?r():child.once('exit',r));}await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
