import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../.browsers',import.meta.url));
const {crawl,browserOptions,captureError,targetScore}=await import('../lib/crawler.mjs');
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
 assert.deepEqual(browserOptions('chrome'),{headless:true,channel:'chrome'});
 assert.equal(captureError(new Error('Timeout with secret=value'),'Подключение к сборке').safeMessage.includes('secret'),false);
});
test('crawler prioritizes paths named like a missing design',()=>{
 assert.ok(targetScore('Чай Жасмин',['Карточка товара','Чай Жасмин'])>targetScore('Кофе',['Карточка товара','Чай Жасмин']));
 assert.equal(targetScore('Оплатить',['Чай Жасмин']),0);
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
test('crawler exposes each capture before completion and keeps it when stopped',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-stop-test-'));
 const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<h1>Главная</h1><a href="/next">Каталог</a>');});
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{
  const controller=new AbortController(),seen=[];
  const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:4},dir,signal:controller.signal,onItem:async item=>{seen.push(item);controller.abort();}});
  assert.equal(result.stopped,true);assert.equal(result.items.length,1);assert.equal(seen.length,1);
  assert.ok((await fs.stat(path.join(dir,seen[0].filename))).size>0);
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('unlimited website collection continues beyond 24 unique screens',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-over-24-')),controller=new AbortController(),seen=[];
 const fixture=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,depth=pathname.split('/').filter(Boolean).length;res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<h1>Экран ${pathname}</h1>${depth<3?[['a','Каталог'],['b','Мои заказы'],['c','Поиск']].map(([segment,label])=>`<a href="${pathname.replace(/\/$/,'')}/${segment}">${label}</a>`).join(''):''}`);});
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:0,maxDurationMs:120000},dir,signal:controller.signal,onItem:async item=>{seen.push(item);if(seen.length===26)controller.abort();}});assert.equal(seen.length,26);assert.equal(result.items.length,26);assert.equal(result.stopped,true);}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('unlimited collection skips quantity-only repeats but keeps different products and order statuses',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-meaningful-screens-'));
 const fixture=http.createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(req.url==='/tea')return res.end('<h1>Чай Жасмин</h1><a href="/orders">Мои заказы</a>');
  if(req.url==='/tea2')return res.end('<h1>Чай Эрл Грей</h1><a href="/orders">Мои заказы</a>');
  if(req.url==='/tea3')return res.end('<h1>Чай Матча</h1><a href="/orders">Мои заказы</a>');
  if(req.url==='/coffee')return res.end('<h1>Латте Крем-Брюле</h1><a href="/orders">Мои заказы</a>');
  if(req.url==='/orders')return res.end('<h1>Мои заказы</h1><a href="/orders/placed">Заказ создан</a><a href="/orders/ready">Готов к выдаче</a>');
  if(req.url==='/orders/placed')return res.end('<h1>Заказ создан</h1>');
  if(req.url==='/orders/ready')return res.end('<h1>Готов к выдаче</h1>');
  res.end('<h1>Каталог</h1><p id="count">0</p><p id="price">0 ₽</p><button onclick="let n=Number(document.querySelector(\'#count\').textContent)+1;document.querySelector(\'#count\').textContent=n;document.querySelector(\'#price\').textContent=n*100+\' ₽\'">Добавить в корзину</button><a href="/tea">Чай Жасмин</a><a href="/coffee">Латте Крем-Брюле</a><a href="/tea2">Чай Эрл Грей</a><a href="/tea3">Чай Матча</a><a href="/orders">Мои заказы</a>');
 });
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:0,maxDurationMs:60000,allowCart:true},dir});const home=result.items.filter(item=>new URL(item.url).pathname==='/');const paths=result.items.map(item=>new URL(item.url).pathname);assert.equal(home.length,2);assert.ok(home.some(item=>item.textBlocks.some(block=>block.text==='0')));assert.ok(home.some(item=>item.textBlocks.some(block=>block.text==='1')));for(const path of ['/tea','/coffee','/tea2','/tea3','/orders/placed','/orders/ready'])assert.ok(paths.includes(path),`missing ${path}`);}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('website collection groups different products by interface and separates cart row counts',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-ui-states-'));
 const photo=color=>`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><rect width="220" height="220" fill="${color}"/></svg>`)}`;
 const fixture=http.createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  const product=/^\/product\/(a|b)$/.exec(req.url);
  if(product)return res.end(`<h1>${product[1]==='a'?'Чай Жасмин':'Кофе Латте'}</h1><img width="220" height="220" src="${photo(product[1]==='a'?'red':'blue')}"><button>В корзину</button>`);
  const cart=/^\/cart\/(one-a|one-b|two)$/.exec(req.url);
  if(cart){const names=cart[1]==='one-b'?['Кофе Латте']:cart[1]==='two'?['Чай Жасмин','Кофе Латте']:['Чай Жасмин'];return res.end(`<h1>Заказ</h1>${names.map((name,index)=>`<article><img width="70" height="70" src="${photo(index?'blue':'red')}"><span>${name}</span><span>${index?485:465} ₽</span></article>`).join('')}<h2>Оставить чаевые</h2><button>Оплатить 465 ₽</button>`);}
  res.end('<h1>Каталог</h1><a href="/product/a">Чай Жасмин</a><a href="/product/b">Кофе Латте</a><a href="/cart/one-a">Корзина 1</a><a href="/cart/one-b">Корзина 1 другая</a><a href="/cart/two">Корзина 2</a>');
 });
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:0,maxDurationMs:60000},dir});const products=result.items.filter(item=>item.url.includes('/product/')),carts=result.items.filter(item=>item.url.includes('/cart/'));assert.equal(products.length,1);assert.deepEqual(carts.map(item=>item.images.length).sort(),[1,2]);}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('one saved product detail still explores another product to reach a two-item cart',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-product-paths-'));
 const photo='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><rect width="220" height="220" fill="orange"/></svg>');
 const fixture=http.createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  const product=/^\/product\/(a|b)$/.exec(req.url);
  if(product)return res.end(`<h1>${product[1]==='a'?'Чай Жасмин':'Кофе Латте'}</h1><img width="220" height="220" src="${photo}"><button onclick="let items=JSON.parse(localStorage.getItem('items')||'[]');if(!items.includes('${product[1]}'))items.push('${product[1]}');localStorage.setItem('items',JSON.stringify(items));location.href='/cart'">В корзину</button>`);
  if(req.url==='/cart')return res.end(`<h1>Заказ</h1><div id="items"></div><h2>Оставить чаевые</h2><a href="/product/a">Чай Жасмин</a><a href="/product/b">Кофе Латте</a><script>document.querySelector('#items').innerHTML=JSON.parse(localStorage.getItem('items')||'[]').map(id=>'<article><img width="70" height="70" src="${photo}"><span>'+id+'</span></article>').join('')</script>`);
  res.end('<h1>Каталог</h1><a href="/product/a">Чай Жасмин</a><a href="/product/b">Кофе Латте</a>');
 });
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:0,maxDurationMs:60000,allowCart:true},dir});assert.equal(result.items.filter(item=>item.url.includes('/product/')).length,1);assert.ok(result.items.some(item=>new URL(item.url).pathname==='/cart'&&item.images.length===2),'two-item cart was not reached');}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('repeat crawl skips saved screens and still follows links to missing states',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-repeat-test-'));
 const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(req.url==='/next'?'<h1>Нужный экран</h1>':'<h1>Главная</h1><a href="/next">Нужный экран</a>');});
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${fixture.address().port}/`,config={width:393,height:760,maxStates:1};
 try{
  const first=await crawl({url,config,dir});assert.equal(first.items.length,1);
  const hash=createHash('sha256').update(await fs.readFile(path.join(dir,first.items[0].filename))).digest('hex');
  const second=await crawl({url,config:{...config,maxStates:2},dir,existingHashes:new Set([hash]),targetNames:['Нужный экран']});
  assert.equal(second.items.length,1);assert.equal(new URL(second.items[0].url).pathname,'/next');
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler records scroll, selected product, cart and existing order state',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-flow-test-'));
 const fixture=http.createServer(async(req,res)=>{
  if(req.url==='/cart/add'&&req.method==='POST'){res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(req.url==='/product')return res.end('<h1>Чай Жасмин</h1><button onclick="fetch(\'/cart/add\',{method:\'POST\'}).then(()=>document.querySelector(\'#state\').textContent=\'Выбран товар\')">Добавить в корзину</button><p id="state"></p><a href="/cart">Корзина</a>');
  if(req.url==='/cart')return res.end('<h1>Корзина</h1><p>Выбран товар</p>');
  if(req.url==='/orders')return res.end('<h1>Мои заказы</h1><a href="/orders/1">В работе · заказ 1</a>');
  if(req.url==='/orders/1')return res.end('<h1>Статус заказа</h1><p>Готовим</p>');
  res.end('<h1>Главная</h1><a href="/product">Чай Жасмин</a><a href="/orders">Мои заказы</a><div style="height:1200px"></div><h2>Ниже после скролла</h2>');
 });await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:12,allowCart:true},targetNames:['Главная/скролл','Карточка товара','Корзина','Статус заказа'],dir});
  assert.ok(result.items.some(i=>i.steps.some(x=>x.includes('Скролл'))));
  assert.ok(result.items.some(i=>i.textBlocks.some(x=>x.text==='Выбран товар')));
  assert.ok(result.items.some(i=>new URL(i.url).pathname==='/cart'));
  assert.ok(result.items.some(i=>new URL(i.url).pathname==='/orders/1'));
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler follows cart and creates one order through a nonpayment checkout action',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-order-flow-'));let orders=0;
 const fixture=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/api/cart'){res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
  if(req.method==='POST'&&req.url==='/api/orders'){orders++;res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(req.url==='/product')return res.end('<h1>Кофе</h1><button onclick="fetch(\'/api/cart\',{method:\'POST\'}).then(()=>location.href=\'/cart\')">Добавить в корзину</button>');
  if(req.url==='/cart')return res.end('<h1>Корзина</h1><button onclick="fetch(\'/api/orders\',{method:\'POST\'}).then(()=>location.href=\'/status\')">Оформить заказ</button>');
  if(req.url==='/status')return res.end('<h1>Заказ готовится</h1>');
  res.end('<h1>Главная</h1><a href="/product">Кофе</a>');
 });await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:8,allowCart:true,orderStatusWaitMs:0},dir});assert.equal(orders,1);assert.ok(result.items.some(x=>x.textBlocks.some(t=>t.text==='Заказ готовится')));}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler continues from checkout to a separate order confirmation',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-confirm-order-'));let orders=0;
 const fixture=http.createServer((req,res)=>{if(req.method==='POST'&&req.url==='/api/orders'){orders++;res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<h1>Корзина</h1><button onclick="document.querySelector(\'#confirm\').hidden=false">Оформить заказ</button><div id="confirm" hidden><h2>Подтверждение</h2><button onclick="fetch(\'/api/orders\',{method:\'POST\'}).then(()=>document.body.innerHTML=\'<h1>Заказ создан</h1>\')">Подтвердить заказ</button></div>');});
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:5,allowCart:true,orderStatusWaitMs:0},dir});assert.equal(orders,1);assert.ok(result.items.some(x=>x.steps.includes('Подтвердить заказ')&&x.textBlocks.some(t=>t.text==='Заказ создан')));}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('payment button requires the explicit test-order option',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-test-payment-'));let orders=0;
 const fixture=http.createServer((req,res)=>{if(req.method==='POST'&&req.url==='/api/order'){orders++;res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}res.setHeader('Content-Type','text/html; charset=utf-8');if(req.url==='/orders')return res.end('<h1>Мои заказы</h1><p>Заказ создан</p>');res.end('<h1>Корзина</h1><button onclick="fetch(\'/api/order\',{method:\'POST\'}).then(()=>document.body.innerHTML=\'<h1>Заказ принят</h1>\')">Оплатить 50 ₽</button>'+(orders?'<button onclick="location.href=\'/orders\'">Мои заказы</button>':''));});
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${fixture.address().port}/`;
 try{await crawl({url,config:{width:393,height:760,maxStates:3,allowCart:true},dir});assert.equal(orders,0);const result=await crawl({url,config:{width:393,height:760,maxStates:3,allowCart:true,allowTestPayment:true,orderStatusWaitMs:0},dir});assert.equal(orders,1);assert.ok(result.items.some(x=>x.textBlocks.some(t=>t.text==='Заказ принят')));assert.ok(result.items.some(x=>x.steps.includes('Мои заказы')&&x.textBlocks.some(t=>t.text==='Заказ создан')));}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler waits for a delayed post-payment screen before returning home',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-delayed-payment-'));let orders=0;
 const fixture=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/api/pay'){orders++;res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(req.url==='/orders/details')return res.end('<h1>Спасибо за заказ!</h1><p>Заказ создан</p>');
  res.end('<h1>Корзина</h1><button onclick="document.body.insertAdjacentHTML(\'beforeend\',\'<p>Оплата обрабатывается</p>\');fetch(\'/api/pay\',{method:\'POST\'}).then(()=>setTimeout(()=>location.href=\'/orders/details\',4200))">Оплатить 50 ₽</button>');
 });
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{
  const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:3,allowCart:true,allowTestPayment:true,orderStatusWaitMs:0},dir});
  assert.equal(orders,1);
  assert.ok(result.items.some(item=>new URL(item.url).pathname==='/orders/details'&&item.textBlocks.some(block=>block.text==='Спасибо за заказ!')),'the result is captured after the asynchronous transition');
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler returns home after an order and captures changing readiness there',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-home-order-status-'));let orders=0,homeVisitsAfterOrder=0;
 const fixture=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/api/order'){orders++;res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(req.url==='/orders')return res.end('<h1>Мои заказы</h1><p>Заказ создан</p><div style="cursor:pointer" onclick="location.href=\'/orders/ready\'"><span>Готов к выдаче</span><span>8381</span></div>');
  if(req.url==='/orders/ready')return res.end('<h1>Готово к получению</h1><p>8381</p>');
  if(orders){homeVisitsAfterOrder++;return res.end(`<h1>Главная</h1><p>${homeVisitsAfterOrder===1?'Готовим':'Готов к выдаче'}</p><a href="/orders">Мои заказы</a>`);}
  res.end('<h1>Главная</h1><button onclick="fetch(\'/api/order\',{method:\'POST\'}).then(()=>document.body.innerHTML=\'<h1>Заказ принят</h1>\')">Оплатить 50 ₽</button>');
 });
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:6,allowCart:true,allowTestPayment:true,orderStatusWaitMs:5000,orderStatusPollMs:100},dir});
  assert.equal(orders,1);
  assert.ok(result.items.some(x=>x.steps.includes('Главная · Готовим')&&x.textBlocks.some(t=>t.text==='Готовим')));
  assert.ok(result.items.some(x=>x.steps.includes('Главная · Готов к выдаче')&&x.textBlocks.some(t=>t.text==='Готов к выдаче')));
  assert.ok(result.items.some(x=>x.steps.includes('Мои заказы')));
  assert.ok(result.items.some(x=>x.steps.includes('Статус заказа · Готов к выдаче')&&x.textBlocks.some(t=>t.text==='Готово к получению')));
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler watches a changing home indicator without resetting its timer',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-live-home-status-'));let orders=0,homeLoads=0;
 const fixture=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/api/pay'){orders++;res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(!orders)return res.end('<h1>Главная</h1><button onclick="fetch(\'/api/pay\',{method:\'POST\'}).then(()=>document.body.innerHTML=\'<h1>Заказ принят</h1>\')">Оплатить 50 ₽</button>');
  homeLoads++;
  res.end('<h1>Главная</h1><div id="indicator"></div><script>setTimeout(()=>document.querySelector("#indicator").innerHTML="Готовим<br>8381",1200);setTimeout(()=>document.querySelector("#indicator").innerHTML="Готово<br>8381",2400)</script>');
 });
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{
  const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:4,allowCart:true,allowTestPayment:true,orderStatusWaitMs:5000,orderStatusPollMs:200},dir});
  assert.equal(orders,1);
  assert.ok(result.items.some(item=>item.name==='Главная · Готовим'),'preparing indicator should be captured');
  assert.ok(result.items.some(item=>item.name==='Главная · Готов к выдаче'),'ready indicator should be captured');
  assert.ok(homeLoads<=2,'polling should not repeatedly reload the home page');
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler returns through the app to keep an in-memory order indicator',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-soft-home-status-'));let orders=0,homeLoads=0;
 const fixture=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/api/pay'){orders++;res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
  homeLoads++;res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end(`<h1>Главная</h1><main id="screen"><button onclick="fetch('/api/pay',{method:'POST'}).then(()=>{history.pushState({},'', '/order');document.querySelector('#screen').innerHTML='<h1>Заказ создан</h1><button aria-label=Назад onclick=goHome()>Назад</button>'})">Оплатить 50 ₽</button></main><script>function goHome(){history.pushState({},'', '/');document.querySelector('#screen').innerHTML='<h1>Главная</h1><p id=status>В обработке</p>';setTimeout(()=>document.querySelector('#status').textContent='Готовим',1200);setTimeout(()=>document.querySelector('#status').textContent='Готово',2400)}</script>`);
 });
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:4,allowCart:true,allowTestPayment:true,orderStatusWaitMs:4000,orderStatusPollMs:200},dir});
  assert.equal(orders,1);assert.ok(result.items.some(item=>item.name==='Главная · В обработке'));assert.ok(result.items.some(item=>item.name==='Главная · Готовим'));assert.ok(result.items.some(item=>item.name==='Главная · Готов к выдаче'));assert.ok(homeLoads<=2);
 }finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('deep source search opens existing order cards without placing another order',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-existing-order-detail-'));
 const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');if(req.url==='/orders')return res.end('<div>Мои заказы</div><div style="cursor:pointer" onclick="location.href=\'/orders/ready\'"><span>Вчера, 09:45 · Готов к выдаче</span><span>8381</span></div>');if(req.url==='/orders/ready')return res.end('<button aria-label="Назад">←</button><script>setTimeout(()=>document.body.innerHTML+=\'<h1>Готово к получению</h1><p>Код получения 8381</p>\',1600)</script>');res.end('<h1>Главная</h1><a href="/orders">Мои заказы</a>');});
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:4,deepSearch:true},targetNames:['Готово к получению'],dir});assert.ok(result.items.some(item=>item.url.endsWith('/orders/ready')&&item.textBlocks.some(block=>block.text==='Готово к получению')));}
 finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
test('crawler scrolls an inner mobile content panel',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-inner-scroll-'));
 const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<main style="height:620px;overflow-y:auto"><h1>Верх</h1><div style="height:900px"></div><h2>Нижний раздел</h2></main>');});
 await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
 try{const result=await crawl({url:`http://127.0.0.1:${fixture.address().port}/`,config:{width:393,height:760,maxStates:2},targetNames:['Скролл'],dir});assert.ok(result.items.some(i=>i.steps.some(x=>x.includes('Скролл'))&&i.textBlocks.some(x=>x.text==='Нижний раздел')));}finally{await new Promise(r=>fixture.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
