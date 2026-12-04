import { chromium, webkit } from 'playwright';
import {inspectDom} from './dom-text.mjs';
import {installBuildTransport} from './compatible-https.mjs';
import {ScreenCatalog,meaningfulText} from './screen-identity.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const danger=/payment|delete|удал|logout|выйти|sign out|book now|subscribe|подпис|сохран|save|accept|принять/i;
const orderAction=/оформить(?:\s+заказ)?|сделать\s+заказ|заказать|подтвердить\s+заказ|отправить\s+заказ|place\s+order|checkout|order\s+now/i;
const cartAction=/добавить.*корзин|в\s+корзину|add\s+to\s+cart|add\s+to\s+basket/i;
const paymentAction=/^\s*(?:оплатить|pay(?:\s+now)?\b|purchase\b|buy\s+now\b)/i;
const orderCardPatterns={ready:/готов\s+к\s+выдаче|готово\s+к\s+получению|ready\s+for\s+pickup/i,preparing:/готовим|готовится|в\s+работе|preparing|in\s+progress/i,placed:/создан|заказ\s+принят|order\s+placed/i};
function homeOrderStatus(text){
 const lines=String(text||'').split(/\n/).map(line=>line.trim()).filter(Boolean),states=[];
 for(const line of lines){
  if(/^(?:готово\s+к\s+получению|готов\s+к\s+выдаче|готово|готов|заказ\s+готов|ready(?:\s+for\s+pickup)?)$/i.test(line))states.push({key:'ready',label:'Готов к выдаче',terminal:true});
  else if(/^(?:готовим|готовится|заказ\s+готовится|в\s+работе|preparing|in\s+progress)$/i.test(line))states.push({key:'preparing',label:'Готовим',terminal:false});
  else if(/^(?:в\s+обработке|заказ\s+в\s+обработке)$/i.test(line))states.push({key:'placed',label:'В обработке',terminal:false});
  else if(/^(?:заказ\s+создан|заказ\s+принят|создан|order\s+placed|accepted)$/i.test(line))states.push({key:'placed',label:'Заказ создан',terminal:false});
  else if(/^(?:заверш[её]н|выдан|completed)$/i.test(line))states.push({key:'completed',label:'Заказ завершён',terminal:true});
 }
 return states.at(-1)||null;
}
async function waitForHomeStatus(page){
 try{await page.waitForFunction(()=>{
  const lines=(document.body?.innerText||'').split(/\n/).map(line=>line.trim());
  return lines.some(line=>/^(?:готовим|готовится|в работе|в обработке|заказ в обработке|готово|готов|готов к выдаче|готово к получению|заказ создан|заказ принят|создан|заверш[её]н|выдан|preparing|ready(?: for pickup)?|order placed|completed)$/i.test(line));
 },null,{timeout:8000});}catch(error){if(error.name!=='TimeoutError')throw error;}
}
export function safeAction(label,role,allowCart=false,allowTestPayment=false){
 if(paymentAction.test(label))return allowCart&&allowTestPayment;
 if(danger.test(label))return false;
 if(orderAction.test(label)||cartAction.test(label))return allowCart;
 if(/подтвердить|отправить|submit/i.test(label))return false;
 if(/добавить|add to|уменьшить|remove/i.test(label))return allowCart&&/корзин|cart/i.test(label);
 return role==='link'||role==='tab'||/поиск|search|каталог|catalog|меню|menu|категор|кофе|чай|для вас|мои заказы|корзин|cart|подробнее|details|открыть|view|next|далее|создан|в работе|готовим|готово к выдаче|статус заказа/i.test(label);
}
export function validUrl(value){const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw new Error('Нужна HTTP(S)-ссылка без пароля в адресе');return u;}
export function browserOptions(engine){return engine==='chrome'?{headless:true,channel:'chrome'}:{headless:true};}
export function captureError(error,stage){
 const raw=String(error?.message||error),code=(raw.match(/net::(ERR_[A-Z_]+)|\b(HTTP_\d{3})\b/)||[]).slice(1).find(Boolean)||(/timeout|timed out/i.test(raw)?'TIMEOUT':'CAPTURE_FAILED');
 const hint=['TIMEOUT','ERR_TIMED_OUT'].includes(code)&&stage==='Подключение к сборке'?' Браузер не завершил подключение. Проверьте сеть; попробуйте другой движок в настройках источника или проверьте TLS на стороне стенда.':'';
 const result=new Error(`${stage}: ${code}.${hint}`);result.safeMessage=result.message;return result;
}
async function ready(page){
 await page.waitForLoadState('domcontentloaded',{timeout:45000});
 // A loaded HTML shell is not a ready SPA. Do not accept an empty splash/spinner.
 await page.waitForFunction(()=>{
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
  // A full-screen illustrated loader is not a captured application screen.
  if(Array.from(document.querySelectorAll('[role="status"],[aria-busy="true"]')).some(e=>visible(e)&&/загруз|loading|подождите/i.test((e.getAttribute('aria-label')||'')+' '+e.textContent)&&e.getBoundingClientRect().width*e.getBoundingClientRect().height>innerWidth*innerHeight*.5))return false;
  const text=(document.body?.innerText||'').trim();
  return (text.length>3&&!/^(загрузка|loading|подождите|please wait)[\s.…!]*$/i.test(text))||Array.from(document.querySelectorAll('input,button,a,canvas,footer')).some(visible)||Array.from(document.images).some(e=>visible(e)&&e.clientWidth>100&&e.clientHeight>100);
 },null,{timeout:20000});
 await page.evaluate(async()=>{await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,4000))]);await Promise.all(Array.from(document.images).filter(i=>{const r=i.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0;}).map(i=>i.complete?Promise.resolve():new Promise(resolve=>{i.addEventListener('load',resolve,{once:true});i.addEventListener('error',resolve,{once:true});setTimeout(resolve,3000);})));});
 await page.waitForTimeout(700);
}
async function inspect(page,config){return page.evaluate(inspectDom,{diagnostics:!!config.diagnostics});}
async function waitForPaymentResult(page,before){
 try{
  const result=await page.waitForFunction(previous=>{
   const text=document.body?.innerText||'';
   if(text===previous)return false;
   if(/не удалось.{0,40}заказ|ошибка.{0,40}(?:заказ|оплат)|оплата отклонена|(?:payment|order) failed/i.test(text))return 'failed';
   if(/спасибо за заказ|заказ\s+(?:создан|принят|оформлен|в\s+обработке|готовится)|готовим\s+(?:ваш\s+)?заказ|готово\s+к\s+получению|order\s+(?:placed|confirmed|received)|payment successful/i.test(text))return 'success';
   return false;
  },before,{timeout:20000});
  await ready(page);
  return result.jsonValue();
 }catch(error){if(error.name==='TimeoutError')return 'timeout';throw error;}
}
export function targetScore(label,targetNames=[]){
 const words=value=>String(value||'').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(word=>word.length>=3&&!/^(экран|макет|состояние|страница|дизайн|кадр)$/.test(word))||[];
 const labelWords=words(label);if(!labelWords.length)return 0;
 return Math.max(0,...targetNames.map(name=>{const targetWords=words(name);return targetWords.reduce((sum,word)=>sum+(labelWords.some(value=>value===word||word.length>=5&&value.startsWith(word.slice(0,4)))?1:0),0);}));
}
async function actions(page,allowCart,allowTestPayment,query,targetNames=[],deepSearch=false,exhaustive=false){
 const result=[];
 for(const role of ['link','tab','button']){
   const list=page.getByRole(role);for(let i=0,n=Math.min(await list.count(),exhaustive?240:deepSearch?160:80);i<n;i++){const el=list.nth(i);if(!await el.isVisible())continue;
     const label=(await el.getAttribute('aria-label')||await el.innerText()).trim().slice(0,160);if(!label||danger.test(label)||paymentAction.test(label)&&!(allowCart&&allowTestPayment)||!allowCart&&(orderAction.test(label)||cartAction.test(label)||/добавить|add to|уменьшить|remove/i.test(label))||!safeAction(label,role,allowCart,allowTestPayment)&&!(role==='button'&&targetScore(label,targetNames))||!await el.isEnabled())continue;
     if(role==='button'&&(await el.getAttribute('type'))==='submit')continue;
     const href=role==='link'?await el.getAttribute('href'):null;if(href){try{if(new URL(href,page.url()).origin!==new URL(page.url()).origin)continue;}catch{continue;}}
     result.push({role,label,index:i,type:'click'});
   }
 }
 if(query){const inputs=page.locator('input[type="search"],input[placeholder*="Поиск"],input[placeholder*="Search"]');if(await inputs.count()&&await inputs.first().isVisible())result.unshift({type:'search',value:query,label:'Поиск: '+query});}
 // Large content images often open product details. This is a bounded heuristic, not a full app model.
 const imgs=page.getByRole('img');let added=0;
 for(let i=0,n=await imgs.count();i<n&&added<(exhaustive?12:2);i++){const el=imgs.nth(i),label=(await el.getAttribute('alt')||'').trim();if(!label||/logo|логотип|banner|баннер/i.test(label)||!await el.isVisible())continue;const box=await el.boundingBox();if(box&&box.width>80&&box.height>80){result.push({type:'image',label});added++;}}
 // Product cards may use an unnamed clickable container while their cart button
 // carries the product name in its accessible label.
 const namedProducts=new Set();
 for(const el of await page.locator('button[aria-label]').all()){if(namedProducts.size>=(exhaustive?12:3))break;const label=await el.getAttribute('aria-label')||'';if(!cartAction.test(label))continue;const name=label.match(/[«"]([^»"]{4,100})[»"]/)?.[1];if(!name||namedProducts.has(name)||!await page.getByText(name,{exact:true}).filter({visible:true}).count())continue;namedProducts.add(name);result.push({type:'product',label:name});}
 const status=page.getByText(/^\s*[•·]?\s*(?:создан|в работе|готовится|готовим|готов к выдаче|готово к получению|order placed|preparing)\s*$/i).filter({visible:true});
 if(await status.count()){const el=status.first(),clickable=await el.evaluate(node=>{for(let parent=node,depth=0;parent&&depth<4;parent=parent.parentElement,depth++)if(getComputedStyle(parent).cursor==='pointer'||parent.matches('button,a,[role="button"],[role="link"]'))return true;return false;});if(clickable)result.push({type:'status',label:(await el.innerText()).trim()});}
 if(deepSearch&&(/\/orders(?:\/)?(?:[?#]|$)/i.test(page.url())||await page.getByRole('heading',{name:/мои заказы|my orders|order history/i}).count()))for(const [statusKey,label] of [['ready','Готов к выдаче'],['preparing','Готовим'],['placed','Заказ создан']])if(await page.getByText(orderCardPatterns[statusKey]).filter({visible:true}).count())result.push({type:'order-card',statusKey,label});
 const canScroll=await page.evaluate(()=>{
  if(Math.max(document.documentElement.scrollHeight,document.body?.scrollHeight||0)-scrollY-innerHeight>innerHeight*.35)return true;
  return Array.from(document.querySelectorAll('*')).some(el=>{const style=getComputedStyle(el),box=el.getBoundingClientRect();return /auto|scroll/.test(style.overflowY)&&el.scrollHeight-el.clientHeight>innerHeight*.35&&box.width>innerWidth*.5&&box.height>innerHeight*.3&&box.top<innerHeight&&box.bottom>0;});
 });
 if(canScroll)result.push({type:'scroll',label:'Скролл · прокрутка',pixels:Math.round(page.viewportSize().height*.8)});
 const group=a=>a.type==='scroll'?'scroll':a.type==='search'?'search':a.type==='product'?'product':a.type==='status'||a.type==='order-card'?'orders':paymentAction.test(a.label)?'payment':orderAction.test(a.label)?'checkout':cartAction.test(a.label)?'add':/^(?:открыть )?корзин|cart|basket/i.test(a.label)?'cart':/заказ|готовим|в работе|готово к выдаче/i.test(a.label)?'orders':a.type==='image'?'product':/поиск|search/i.test(a.label)?'search':/каталог|кофе|чай|для вас|категор/i.test(a.label)?'category':'other';
 const goal=a=>{const text=targetNames.join(' ').toLowerCase(),kind=group(a);return kind==='scroll'&&/скролл|прокрут|главная/.test(text)?3:kind==='orders'&&/заказ|готовим|готово/.test(text)?3:kind==='checkout'&&/заказ|готовим|готово|оплат/.test(text)?4:kind==='cart'&&/корзин|добавлен|товар/.test(text)?3:kind==='add'&&/корзин|добавлен|товар/.test(text)?2:0;};
 const priority=a=>-(targetScore(a.label,targetNames)*10+goal(a)*3)+(/подтвердить\s+заказ|confirm\s+order/i.test(a.label)?-1:group(a)==='orders'?0:group(a)==='cart'?1:group(a)==='checkout'||group(a)==='payment'?2:group(a)==='scroll'?3:group(a)==='search'?4:group(a)==='product'?5:group(a)==='add'?6:7);
 const limits=deepSearch?{add:4,cart:3,checkout:3,payment:1,orders:6,scroll:2,search:2,product:5,category:4,other:6}:{add:2,cart:2,checkout:2,payment:1,orders:2,scroll:1,search:1,product:3,category:2,other:3},counts={};
 const sorted=result.sort((a,b)=>priority(a)-priority(b));
 return exhaustive?sorted:sorted.filter(a=>{const kind=group(a);if((counts[kind]||0)>=limits[kind])return false;counts[kind]=(counts[kind]||0)+1;return true;}).slice(0,deepSearch?24:12);
}
async function act(page,a){
 if(a.type==='search'){await page.locator('input[type="search"],input[placeholder*="Поиск"],input[placeholder*="Search"]').first().fill(a.value);}
 else if(a.type==='scroll'){await page.evaluate(pixels=>{
  const candidates=Array.from(document.querySelectorAll('*')).filter(el=>{const style=getComputedStyle(el),box=el.getBoundingClientRect();return /auto|scroll/.test(style.overflowY)&&el.scrollHeight-el.clientHeight>innerHeight*.35&&box.width>innerWidth*.5&&box.height>innerHeight*.3&&box.top<innerHeight&&box.bottom>0;});
  candidates.sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight);
  if(candidates.length)candidates[0].scrollBy(0,pixels);else scrollBy(0,pixels);
 },a.pixels||600);await page.waitForTimeout(350);}
 else if(a.type==='image')await page.getByRole('img',{name:a.label,exact:true}).first().click({timeout:4000});
 else if(a.type==='product')await page.getByText(a.label,{exact:true}).filter({visible:true}).first().click({timeout:4000});
 else if(a.type==='status')await page.getByText(a.label,{exact:true}).filter({visible:true}).first().click({timeout:4000});
 else if(a.type==='order-card'){const pattern=orderCardPatterns[a.statusKey];if(!pattern)throw Error('Неизвестный статус заказа');const before={url:page.url(),text:await page.locator('body').innerText()};await page.getByText(pattern).filter({visible:true}).first().click({timeout:4000});await page.waitForFunction(({url,text})=>{const current=document.body?.innerText||'';return (location.href!==url||current!==text)&&current.length>20&&/готово к получению|готов к выдаче|готовим|готовится|в работе|заказ создан|код получения|order status|ready for pickup|preparing/i.test(current);},before,{timeout:15000});}
 else {const exact=page.getByRole(a.role,{name:a.label,exact:true});await exact.first().click({timeout:4000});}
 await ready(page);
}
export async function crawl({url,password,query,targetNames=[],existingHashes=new Set(),existingScreens=[],visitedPaths=[],config,dir,onProgress=()=>{},onItem=async()=>{},signal,replayActions=null,replayScenarios=null}){
 if(replayScenarios&&(!Array.isArray(replayScenarios)||!replayScenarios.length||replayScenarios.length>20||replayScenarios.some(s=>!Array.isArray(s.steps)||s.steps.length>10||s.viewport&&(!Number.isInteger(s.viewport.width)||!Number.isInteger(s.viewport.height)||s.viewport.width<240||s.viewport.width>2560||s.viewport.height<320||s.viewport.height>4000))))throw new Error('Некорректный набор сценариев съёмки');
 const target=validUrl(url);let stage='Запуск фонового браузера';const engine=config.browserEngine||'chromium';if(!['chromium','webkit','chrome'].includes(engine))throw new Error('Неизвестный движок браузера');onProgress(stage+' · '+engine);const browserType=engine==='chrome'?chromium:{chromium,webkit}[engine];let browser=await browserType.launch(browserOptions(engine));const items=[],events=[],blocked=[],network=[];
 const abort=()=>{browser.close().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 try{
  const contextOptions={viewport:{width:config.width,height:config.height},deviceScaleFactor:1,locale:'ru-RU',reducedMotion:'reduce',acceptDownloads:false,serviceWorkers:'allow'};
  let context=await browser.newContext(contextOptions),page=await context.newPage();
  const prepare=()=>{context.on('serviceworker',()=>onProgress('Запуск Service Worker сборки'));page.setDefaultTimeout(10000);page.on('dialog',dialog=>dialog.dismiss());};prepare();
  const networkEvent=e=>{network.push(e);if(network.length>100)network.shift();};
  if(config.compatibleHttps){onProgress('Совместимая загрузка HTTPS · только домен сборки');await installBuildTransport(context,target.href,networkEvent);}
  stage='Подключение к сборке';onProgress(stage);
  for(let attempt=0;attempt<3;attempt++){try{const response=await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:[12000,18000,25000][attempt]});if(response?.status()>=400)throw new Error('HTTP_'+response.status());break;}catch(e){if(attempt===2||!/timeout|timed.out|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED/i.test(e.message))throw e;onProgress(`Повтор подключения ${attempt+2}/3 · новый процесс браузера`);await browser.close();browser=await browserType.launch(browserOptions(engine));context=await browser.newContext(contextOptions);page=await context.newPage();prepare();if(config.compatibleHttps)await installBuildTransport(context,target.href,networkEvent);}}
  stage='Загрузка страницы входа';onProgress(stage);await ready(page);
  if(password){for(let attempt=0;attempt<3;attempt++){
   const fields=page.locator('input[type="password"],input[name="key"],input#key');
   if(!await fields.count()||!await fields.first().isVisible())break;
   stage=`Вход: шаг ${attempt+1}`;onProgress(stage);await fields.first().fill(password);const login=page.getByRole('button',{name:/^\s*(войти(?:\s.*)?|login|sign in|продолжить|continue|открыть доступ|подтвердить пароль)\s*$/i}).filter({visible:true});
   try{await login.first().waitFor({state:'visible',timeout:10000});}catch{const labels=(await page.getByRole('button').filter({visible:true}).allTextContents()).map(s=>s.trim()).filter(Boolean).slice(0,6).join(', ');throw new Error('Не удалось найти кнопку входа. Видимые кнопки: '+(labels||'нет')+'. Для этого проекта нужен отдельный способ авторизации.');}const before={url:page.url(),action:await fields.first().evaluate(el=>el.closest('form')?.getAttribute('action')||'')};
   await login.first().click({timeout:45000});
   // SPA submission can leave the old password field visible while the request
   // is pending. Never treat that busy form as the next authentication gate.
   await page.waitForFunction(before=>{
    const field=Array.from(document.querySelectorAll('input[type="password"],input[name="key"],input#key')).find(el=>el.getBoundingClientRect().height>0&&getComputedStyle(el).visibility!=='hidden');
    return !field||location.href!==before.url||(field.closest('form')?.getAttribute('action')||'')!==before.action;
   },before,{timeout:45000});await ready(page);
  }}
  const loginScreen=!!await page.locator('input[type="password"],input[name="key"],input#key').filter({visible:true}).count();
  if(loginScreen&&password)throw new Error('Авторизация не завершена. Проверьте пароль или используйте загрузку снимков.');
  if(loginScreen){onProgress('Съёмка экрана входа · авторизация не выполнялась');replayActions=[];replayScenarios=null;}

  const home=page.url(),origin=new URL(home).origin;
  // Mutations are scoped to explicit cart/order actions. A payment endpoint is
  // reachable only during the payment click with the test-order option enabled.
  let activeMutation=null,orderPlaced=false,orderRequestSeen=false;
  context.on('request',request=>{if(activeMutation==='order'&&!['GET','HEAD','OPTIONS'].includes(request.method()))orderRequestSeen=true;});
  await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(req.isNavigationRequest()&&u.origin!==origin){blocked.push('Внешний переход');return route.abort();}if(!['GET','HEAD','OPTIONS'].includes(req.method())){const paymentPath=/pay|payment|charge|transaction/i.test(u.pathname),destructive=/delete|logout|удал/i.test(u.pathname)||req.method()==='DELETE';if(u.origin!==origin||destructive||paymentPath&&!(config.allowTestPayment&&activeMutation==='payment')||!config.allowCart||!activeMutation){blocked.push('Запрос изменения данных заблокирован');return route.abort();}}return route.fallback();});
  const queue=replayScenarios?replayScenarios.map(s=>s.steps):[replayActions||[]],seen=new Set(),catalog=new ScreenCatalog(),exploredActions=new Map(),paths=new Set(),previousPaths=new Set(visitedPaths.filter(Array.isArray).map(steps=>JSON.stringify(steps)));let attempts=0;
  for(const screen of existingScreens){try{await catalog.add({url:screen.item.url,info:screen.item});}catch{}}
  // Zero means collect until traversal ends. Bound exploratory work by time and
  // attempts so cyclic or highly dynamic sites cannot run indefinitely.
  const unlimited=config.maxStates===0,maxScreens=unlimited?Infinity:config.maxStates,maxAttempts=unlimited?480:config.maxStates*(config.deepSearch?12:6),deadline=unlimited?Date.now()+Math.min(30*60*1000,Math.max(10000,Number(config.maxDurationMs)||12*60*1000)):Infinity;
  while(queue.length&&items.length<maxScreens&&attempts<maxAttempts&&Date.now()<deadline&&!signal?.aborted){
   const steps=queue.shift();attempts++;stage='Съёмка экранов';onProgress(`Снято экранов: ${items.length}. Исследование: ${steps.at(-1)?.label||'начальная страница'}`);
   if(orderPlaced&&steps.some(step=>orderAction.test(step.label||'')||paymentAction.test(step.label||'')))continue;
   let captured=false;try{
    const viewport=replayScenarios?.[attempts-1]?.viewport||{width:config.width,height:config.height};await page.setViewportSize(viewport);
    if(attempts>1||page.url()!==home)await page.goto(home,{waitUntil:'domcontentloaded',timeout:30000});await ready(page);
    let placedInThisPath=false,paymentDisplayName=null;
    for(const step of steps){if(paymentAction.test(step.label||'')&&!config.allowTestPayment)throw Error('Для повторения тестовой оплаты включите разрешение тестового заказа');if((orderAction.test(step.label||'')||cartAction.test(step.label||''))&&!config.allowCart)throw Error('Для повторения заказа включите сценарий корзины');activeMutation=config.allowCart&&config.allowTestPayment&&paymentAction.test(step.label||'')?'payment':config.allowCart&&orderAction.test(step.label||'')?'order':config.allowCart&&cartAction.test(step.label||'')?'cart':null;if(activeMutation==='order')orderRequestSeen=false;try{const beforePayment=activeMutation==='payment'?await page.locator('body').innerText():null;await act(page,step);if(activeMutation==='payment'){
      const outcome=await waitForPaymentResult(page,beforePayment);
      // A submitted payment must not be retried merely because its result is slow.
      orderPlaced=true;placedInThisPath=outcome==='success';
      if(outcome==='success'){const heading=await page.getByRole('heading').filter({visible:true}).first().innerText().catch(()=>'');paymentDisplayName=heading||'Результат заказа';}
      else if(outcome==='timeout')events.push({steps:steps.map(s=>s.label),message:'Результат оплаты не появился за 20 секунд; сохранено текущее состояние без повторной оплаты.'});
     }else if(activeMutation){await page.waitForTimeout(350);if(activeMutation==='order'&&orderRequestSeen){orderPlaced=true;placedInThisPath=true;}}}finally{activeMutation=null;}}
    const captureCurrent=async(captureSteps,displayName,semanticStatus=null)=>{
     await page.addStyleTag({content:'*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'});
     const info={...await inspect(page,config),...(semanticStatus?{semanticStatus}:{})},buffer=await page.screenshot({animations:'disabled'}),hash=createHash('sha256').update(buffer).digest('hex');
     const identity=await catalog.add({url:page.url(),info:{...info,width:viewport.width,height:viewport.height},steps:captureSteps,buffer});
     const exploreKey=identity.family==='product'?`${identity.key}|${meaningfulText(info.headings?.[0]||captureSteps.at(-1)?.label||page.url())}`:identity.key;
     if(seen.has(hash)||!identity.fresh)return {fresh:false,key:identity.key,exploreKey};seen.add(hash);
     if(!existingHashes.has(hash)){
      const id=randomUUID(),filename=id+'.png';await fs.writeFile(path.join(dir,filename),buffer);
      const name=displayName||captureSteps.at(-1)?.label||info.title||'Начальная страница';const item={...info,id,filename,name,source:'url',authenticationState:loginScreen?'login-screen':'content',url:page.url(),startUrl:target.href,replayActions:captureSteps,width:viewport.width,height:viewport.height,steps:displayName?[...captureSteps.map(s=>s.label),displayName]:captureSteps.map(s=>s.label),browserEngine:engine,transport:config.compatibleHttps?'compatible-https':'standard',capturedAt:new Date().toISOString()};items.push(item);captured=true;await onItem(item);
     }
     return {fresh:!existingHashes.has(hash),key:identity.key,exploreKey};
    };
    let capturedScreen=await captureCurrent(steps,paymentDisplayName),browseSteps=steps,followedOrder=false;
    if(placedInThisPath&&!signal?.aborted){
     try{
      const waitMs=Math.min(180000,Math.max(0,Number(config.orderStatusWaitMs??90000))),pollMs=Math.min(15000,Math.max(100,Number(config.orderStatusPollMs??5000))),followupLimit=unlimited?Infinity:Math.max(config.maxStates,items.length+8);
      const returnHome=async()=>{
       const homeUrl=new URL(home),sameHomeUrl=()=>{const current=new URL(page.url());return current.origin===homeUrl.origin&&current.pathname===homeUrl.pathname&&current.search===homeUrl.search;};
       const atHome=async()=>sameHomeUrl()&&/главная|для вас|рекомендуем попробовать|каталог|featured products/i.test(await page.locator('body').innerText());
       for(let attempt=0;attempt<4&&!await atHome();attempt++){
        const back=page.getByRole('button',{name:/^(?:назад|закрыть|back|close)$/i}).filter({visible:true});
        if(await back.count())await back.first().click();else if(sameHomeUrl()||!await page.goBack({waitUntil:'domcontentloaded',timeout:15000}).catch(()=>null))break;
        await ready(page);
       }
       if(!await atHome()){await page.goto(home,{waitUntil:'domcontentloaded',timeout:30000});await ready(page);}
      };
      const captureHome=async()=>{await returnHome();await waitForHomeStatus(page);const status=homeOrderStatus(await page.locator('body').innerText()),name=status?`Главная · ${status.label}`:'Главная после заказа';onProgress(`Съёмка главной после заказа · ${status?.label||'ожидаем статус'}`);if(items.length<followupLimit)await captureCurrent([],name,status?.key);return status;};
      let status=await captureHome(),lastStatus=status?.key||null;
      const openOrders=async()=>{const orders=page.getByRole('button',{name:/мои заказы|my orders|orders/i}).filter({visible:true}),links=page.getByRole('link',{name:/мои заказы|my orders|orders/i}).filter({visible:true}),role=await orders.count()?'button':'link',entry=role==='button'?orders:links;if(!await entry.count())return false;const label=(await entry.first().getAttribute('aria-label')||await entry.first().innerText()).trim();await entry.first().click();await ready(page);browseSteps=[{type:'click',role,label,index:0}];if(items.length<followupLimit)capturedScreen=await captureCurrent(browseSteps);return true;};
      const openOrderDetails=async()=>{const ordersUrl=page.url(),ordersSteps=browseSteps;for(const [statusKey,label] of [['ready','Готов к выдаче'],['preparing','Готовим'],['placed','Заказ создан']]){if(signal?.aborted||items.length>=followupLimit)break;const match=page.getByText(orderCardPatterns[statusKey]).filter({visible:true});if(!await match.count())continue;const beforeUrl=page.url(),beforeText=await page.locator('body').innerText(),action={type:'order-card',statusKey,label};try{await act(page,action);const detailText=await page.locator('body').innerText();if(page.url()!==beforeUrl||detailText!==beforeText){const detailStatus=homeOrderStatus(detailText),name=`Статус заказа · ${detailStatus?.label||label}`;onProgress(`Съёмка карточки заказа · ${detailStatus?.label||label}`);await captureCurrent([...ordersSteps,action],name);}}catch(error){events.push({steps:[...ordersSteps.map(s=>s.label),label],message:captureError(error,'Открытие карточки заказа').safeMessage});}finally{if(page.url()!==ordersUrl||await page.locator('body').innerText()!==beforeText){await page.goto(ordersUrl,{waitUntil:'domcontentloaded',timeout:30000});await ready(page);}}}};
      const deadline=Date.now()+waitMs;
      while(!status?.terminal&&Date.now()<deadline&&items.length<followupLimit&&!signal?.aborted){await page.waitForTimeout(Math.max(0,Math.min(pollMs,deadline-Date.now())));if(signal?.aborted)break;status=homeOrderStatus(await page.locator('body').innerText());const nextStatus=status?.key||null;if(nextStatus!==lastStatus){lastStatus=nextStatus;const name=status?`Главная · ${status.label}`:'Главная после заказа';onProgress(`Статус заказа на главной · ${status?.label||'обновляется'}`);await captureCurrent([],name,status?.key);}}
      if(!status?.terminal&&waitMs>0&&!signal?.aborted){const message=Date.now()>=deadline?`Заказ ещё не готов. Сохранены найденные состояния; ожидание на главной ограничено ${Math.round(waitMs/1000)} секундами.`:'Сохранены найденные состояния заказа. Достигнут лимит снимков для этой сборки.';onProgress(message);events.push({steps:['Статус заказа'],message});}
      if(!signal?.aborted){followedOrder=await openOrders();if(followedOrder){await openOrderDetails();await captureHome();}}
     }catch(error){events.push({steps:steps.map(s=>s.label),message:captureError(error,'Съёмка статуса заказа').safeMessage});}
    }
    if(!replayActions&&!replayScenarios&&browseSteps.length<(config.deepSearch?6:4)){const nextSteps=[],prioritySteps=[],orderTarget=/заказ|готов|order|status/i.test(targetNames.join(' ')),screenActions=exploredActions.get(capturedScreen.exploreKey)||new Set();exploredActions.set(capturedScreen.exploreKey,screenActions);for(const action of await actions(page,config.allowCart,config.allowTestPayment,query,targetNames,config.deepSearch,unlimited)){const actionKey=`${action.type}|${action.role||''}|${action.statusKey||''}|${meaningfulText(action.label)}${/^(?:открыть|подробнее|детали|open|details)$/i.test(action.label)?`|${action.index}`:''}`;if(screenActions.has(actionKey))continue;screenActions.add(actionKey);const next=[...browseSteps,action],key=JSON.stringify(next);if(paths.has(key))continue;paths.add(key);const visited=config.deepSearch&&previousPaths.has(key);if(!visited&&(config.allowCart&&(paymentAction.test(action.label)||orderAction.test(action.label)||!unlimited&&cartAction.test(action.label)||/^(?:открыть\s+)?корзин|cart|basket/i.test(action.label))||config.deepSearch&&(targetScore(action.label,targetNames)>0||orderTarget&&/мои заказы|my orders|order history/i.test(action.label))))prioritySteps.push(next);else nextSteps.push(next);}prioritySteps.sort((a,b)=>{const order=a=>paymentAction.test(a.label)?0:/подтвердить\s+заказ|confirm\s+order/i.test(a.label)?1:orderAction.test(a.label)?2:/^(?:открыть\s+)?корзин|cart|basket/i.test(a.label)?3:cartAction.test(a.label)?4:5;return order(a.at(-1))-order(b.at(-1))||targetScore(b.at(-1).label,targetNames)-targetScore(a.at(-1).label,targetNames);});queue.unshift(...prioritySteps);queue.push(...nextSteps);}
   }catch(error){if(signal?.aborted)break;if(captured)throw error;events.push({steps:steps.map(s=>s.label),message:captureError(error,'Переход').safeMessage});}
  }
  if(!items.length&&!signal?.aborted&&!existingHashes.size)throw new Error('Не удалось получить ни одного экрана');
  const limitReason=queue.length?(Date.now()>=deadline?'time':attempts>=maxAttempts?'attempts':items.length>=maxScreens?'screens':null):null;
  return {items,events,blocked:[...new Set(blocked)],limited:queue.length>0,limitReason,attempts,browserEngine:engine,transport:config.compatibleHttps?'compatible-https':'standard',stopped:!!signal?.aborted};
 }catch(error){if(signal?.aborted)return {items,events,blocked:[...new Set(blocked)],limited:true,browserEngine:engine,transport:config.compatibleHttps?'compatible-https':'standard',stopped:true};if(/Авторизация|кнопку входа|ни одного экрана/.test(error.message)){error.network=network;throw error;}const failure=captureError(error,stage);failure.network=network;throw failure;}finally{signal?.removeEventListener('abort',abort);await browser.close().catch(()=>{});}
}
