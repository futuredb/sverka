import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../.browsers',import.meta.url));
const {crawl,browserOptions,captureError}=await import('../lib/crawler.mjs');
const {installBuildTransport}=await import('../lib/compatible-https.mjs');
const {chromium}=await import('playwright');
test('document redirects remain on compatible transport and preserve URL and cookies',async()=>{
 const fixture=http.createServer((req,res)=>{if(req.url==='/'){res.writeHead(302,{Location:'/final','Set-Cookie':'gate=ok; Path=/; HttpOnly'});return res.end();}res.setHeader('Content-Type','text/html');res.end(req.headers.cookie?.includes('gate=ok')?'<h1>Ready</h1>':'<h1>Missing cookie</h1>');});await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 const url=`http://127.0.0.1:${fixture.address().port}/`,browser=await chromium.launch({headless:true});
 try{const context=await browser.newContext(),events=[];await installBuildTransport(context,url,e=>events.push(e));const page=await context.newPage();await page.goto(url);await page.getByRole('heading',{name:'Ready',exact:true}).waitFor();assert.equal(new URL(page.url()).pathname,'/final');assert.deepEqual(events.map(e=>e.path),['/','/final']);}finally{await browser.close();await new Promise(r=>fixture.close(r));}
});
test('browser options never disable certificate checks or TLS protection',()=>{
 assert.deepEqual(browserOptions({}),{headless:true});
 assert.deepEqual(browserOptions(),{headless:true});
 assert.equal(captureError(new Error('Timeout with secret=value'),'Подключение к сборке').safeMessage.includes('secret'),false);
});
test('crawler passes delayed second gate requiring a Service Worker and captures mobile DOM',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-auth-test-')),stages=[];let submissions=0;
 const fixture=http.createServer(async(req,res)=>{
  if(req.url==='/sw.js'){res.setHeader('Content-Type','application/javascript');return res.end("self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));self.addEventListener('fetch',event=>{if(new URL(event.request.url).pathname==='/catalog-data')event.respondWith(new Response('catalog-ready'));});");}
  if(req.url==='/catalog-data'){res.writeHead(503);return res.end('worker required');}
  const cookies=req.headers.cookie||'';
  if(req.method==='POST'){
   submissions++;let body='';for await(const chunk of req)body+=chunk;
   if(new URLSearchParams(body).get('password')!=='fixture-password'){res.writeHead(403);return res.end();}
   res.writeHead(303,{'Set-Cookie':req.url==='/gate1'?'gate1=ok; Path=/':'gate2=ok; Path=/','Location':'/'});return res.end();
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');
  const gate=!cookies.includes('gate1=ok')?'gate1':!cookies.includes('gate2=ok')?'gate2':null;
  res.end(gate?`<form method="post" action="/${gate}"><input type="password" name="password"><button>Войти</button></form>${gate==='gate2'?`<script>document.querySelector('form').onsubmit=function(event){event.preventDefault();const form=this;form.querySelector('button').textContent='Открываем…';setTimeout(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));const response=await fetch('/catalog-data');if(await response.text()!=='catalog-ready')return;await fetch(form.action,{method:'POST',body:new URLSearchParams(new FormData(form))});location.reload();},1800);}</script>`:''}`:'<meta name="viewport" content="width=device-width"><title>Ready</title><body><div>Загрузка…</div><script>setTimeout(()=>document.body.innerHTML="<h1>Каталог</h1><footer style=\\"position:fixed;bottom:0\\">Готово</footer>",1400)</script></body>');
 });await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{
  const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,password:'fixture-password',config:{width:393,height:760,maxStates:1,compatibleHttps:true},dir,onProgress:s=>stages.push(s)});
  assert.equal(result.items.length,1);assert.equal(result.items[0].height,760);assert.equal(result.items[0].source,'url');assert.ok(result.items[0].textBlocks.some(t=>t.text==='Каталог'));assert.ok(stages.includes('Вход: шаг 1'));assert.ok(stages.includes('Вход: шаг 2'));
  assert.equal(JSON.stringify(result).includes('fixture-password'),false);
  assert.equal(result.transport,'compatible-https');assert.equal(submissions,2);assert.ok(stages.includes('Запуск Service Worker сборки'));
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('scenario replay waits for illustrated loader and records each requested viewport',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-scenarios-'));
 const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<body><div role="status" aria-label="Загрузка" style="position:fixed;inset:0"><img style="width:160px;height:192px" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"></div><script>setTimeout(()=>document.body.innerHTML='<h1>Готовый каталог</h1><footer style="position:fixed;bottom:0">Низ экрана</footer>',1200)</script></body>`);});await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const r=await crawl({url:`http://127.0.0.1:${fixture.address().port}`,config:{width:393,height:760,maxStates:2},dir,replayScenarios:[{steps:[],viewport:{width:393,height:760}},{steps:[],viewport:{width:393,height:754}}]});assert.equal(r.items.length,2);assert.deepEqual(r.items.map(i=>i.height),[760,754]);assert.ok(r.items.every(i=>i.textBlocks.some(t=>t.text==='Готовый каталог')));}finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
