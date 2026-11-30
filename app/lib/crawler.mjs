import { chromium, webkit } from 'playwright';
import {inspectDom} from './dom-text.mjs';
import {installBuildTransport} from './compatible-https.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const danger=/оплат|pay|purchase|buy now|оформить|подтвердить|отправить|submit|delete|удал|logout|выйти|sign out|заказать|book now|subscribe|подпис|сохран|save|accept|принять|checkout|order now/i;
export function safeAction(label,role,allowCart=false){
 if(danger.test(label))return false;
 if(/добавить|add to|уменьшить|remove/i.test(label))return allowCart&&/корзин|cart/i.test(label);
 return role==='link'||role==='tab'||/поиск|search|каталог|catalog|меню|menu|категор|кофе|чай|для вас|мои заказы|корзин|cart|подробнее|details|открыть|view|next|далее/i.test(label);
}
export function validUrl(value){const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw new Error('Нужна HTTP(S)-ссылка без пароля в адресе');return u;}
export function browserOptions(){return {headless:true};}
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
async function actions(page,allowCart,query){
 const result=[];
 for(const role of ['link','tab','button']){
   const list=page.getByRole(role);for(let i=0,n=Math.min(await list.count(),80);i<n;i++){const el=list.nth(i);if(!await el.isVisible())continue;
     const label=(await el.getAttribute('aria-label')||await el.innerText()).trim().slice(0,160);if(!label||!safeAction(label,role,allowCart)||!await el.isEnabled())continue;
     if(role==='button'&&(await el.getAttribute('type'))==='submit')continue;
     const href=role==='link'?await el.getAttribute('href'):null;if(href){try{if(new URL(href,page.url()).origin!==new URL(page.url()).origin)continue;}catch{continue;}}
     result.push({role,label,index:i,type:'click'});
   }
 }
 if(query){const inputs=page.locator('input[type="search"],input[placeholder*="Поиск"],input[placeholder*="Search"]');if(await inputs.count()&&await inputs.first().isVisible())result.unshift({type:'search',value:query,label:'Поиск: '+query});}
 // Large content images often open product details. This is a bounded heuristic, not a full app model.
 const imgs=page.getByRole('img');let added=0;
 for(let i=0,n=await imgs.count();i<n&&added<2;i++){const el=imgs.nth(i),label=(await el.getAttribute('alt')||'').trim();if(!label||/logo|логотип|banner|баннер/i.test(label)||!await el.isVisible())continue;const box=await el.boundingBox();if(box&&box.width>80&&box.height>80){result.push({type:'image',label});added++;}}
 const priority=a=>a.type==='search'?0:/^поиск$|^search$/i.test(a.label)?1:a.type==='image'?2:/корзин|cart/i.test(a.label)?3:/каталог|catalog|меню|menu/i.test(a.label)?4:5;
 return result.sort((a,b)=>priority(a)-priority(b)).slice(0,12);
}
async function act(page,a){
 if(a.type==='search'){await page.locator('input[type="search"],input[placeholder*="Поиск"],input[placeholder*="Search"]').first().fill(a.value);}
 else if(a.type==='image')await page.getByRole('img',{name:a.label,exact:true}).first().click({timeout:4000});
 else {const exact=page.getByRole(a.role,{name:a.label,exact:true});await exact.first().click({timeout:4000});}
 await ready(page);
}
export async function crawl({url,password,query,config,dir,onProgress=()=>{},replayActions=null,replayScenarios=null}){
 if(replayScenarios&&(!Array.isArray(replayScenarios)||!replayScenarios.length||replayScenarios.length>20||replayScenarios.some(s=>!Array.isArray(s.steps)||s.steps.length>10||s.viewport&&(!Number.isInteger(s.viewport.width)||!Number.isInteger(s.viewport.height)||s.viewport.width<240||s.viewport.width>2560||s.viewport.height<320||s.viewport.height>4000))))throw new Error('Некорректный набор сценариев съёмки');
 const target=validUrl(url);let stage='Запуск фонового браузера';const engine=config.browserEngine||'chromium';if(!['chromium','webkit'].includes(engine))throw new Error('Неизвестный движок браузера');onProgress(stage+' · '+engine);let browser=await ({chromium,webkit}[engine]).launch(browserOptions());const items=[],events=[],blocked=[],network=[];
 try{
  const contextOptions={viewport:{width:config.width,height:config.height},deviceScaleFactor:1,locale:'ru-RU',reducedMotion:'reduce',acceptDownloads:false,serviceWorkers:'allow'};
  let context=await browser.newContext(contextOptions),page=await context.newPage();
  const prepare=()=>{context.on('serviceworker',()=>onProgress('Запуск Service Worker сборки'));page.setDefaultTimeout(10000);page.on('dialog',dialog=>dialog.dismiss());};prepare();
  const networkEvent=e=>{network.push(e);if(network.length>100)network.shift();};
  if(config.compatibleHttps){onProgress('Совместимая загрузка HTTPS · только домен сборки');await installBuildTransport(context,target.href,networkEvent);}
  stage='Подключение к сборке';onProgress(stage);
  for(let attempt=0;attempt<3;attempt++){try{const response=await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:[12000,18000,25000][attempt]});if(response?.status()>=400)throw new Error('HTTP_'+response.status());break;}catch(e){if(attempt===2||!/timeout|timed.out|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED/i.test(e.message))throw e;onProgress(`Повтор подключения ${attempt+2}/3 · новый процесс браузера`);await browser.close();browser=await ({chromium,webkit}[engine]).launch(browserOptions());context=await browser.newContext(contextOptions);page=await context.newPage();prepare();if(config.compatibleHttps)await installBuildTransport(context,target.href,networkEvent);}}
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
  // Do not silently cross domains or submit forms during exploration.
  await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(req.isNavigationRequest()&&u.origin!==origin){blocked.push('Внешний переход');return route.abort();}if(!['GET','HEAD','OPTIONS'].includes(req.method())){if(!config.allowCart||!/(?:cart|basket)/i.test(u.pathname)||/(?:checkout|pay|order)/i.test(u.pathname)){blocked.push('Запрос изменения данных заблокирован');return route.abort();}}return route.fallback();});
  const queue=replayScenarios?replayScenarios.map(s=>s.steps):[replayActions||[]],seen=new Set(),paths=new Set();let attempts=0;
  while(queue.length&&items.length<config.maxStates&&attempts<config.maxStates*4){
   const steps=queue.shift();attempts++;stage='Съёмка экранов';onProgress(`Снято экранов: ${items.length}. Исследование: ${steps.at(-1)?.label||'начальная страница'}`);
   try{
    const viewport=replayScenarios?.[attempts-1]?.viewport||{width:config.width,height:config.height};await page.setViewportSize(viewport);
    if(attempts>1||page.url()!==home)await page.goto(home,{waitUntil:'domcontentloaded',timeout:30000});await ready(page);
    for(const step of steps)await act(page,step);
    await page.addStyleTag({content:'*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'});
    const info=await inspect(page,config),buffer=await page.screenshot({animations:'disabled'}),hash=createHash('sha256').update(buffer).digest('hex');
    if(seen.has(hash))continue;seen.add(hash);
    const id=randomUUID(),filename=id+'.png';await fs.writeFile(path.join(dir,filename),buffer);
    const name=steps.at(-1)?.label||info.title||'Начальная страница';items.push({...info,id,filename,name,source:'url',authenticationState:loginScreen?'login-screen':'content',url:page.url(),startUrl:target.href,replayActions:steps,width:viewport.width,height:viewport.height,steps:steps.map(s=>s.label),browserEngine:engine,transport:config.compatibleHttps?'compatible-https':'standard',capturedAt:new Date().toISOString()});
    if(!replayActions&&!replayScenarios&&steps.length<3)for(const action of await actions(page,config.allowCart,query)){const next=[...steps,action],key=JSON.stringify(next);if(!paths.has(key)){paths.add(key);queue.push(next);}}
   }catch(error){events.push({steps:steps.map(s=>s.label),message:captureError(error,'Переход').safeMessage});}
  }
  if(!items.length)throw new Error('Не удалось получить ни одного экрана');
  return {items,events,blocked:[...new Set(blocked)],limited:queue.length>0,attempts,browserEngine:engine,transport:config.compatibleHttps?'compatible-https':'standard'};
 }catch(error){if(/Авторизация|кнопку входа|ни одного экрана/.test(error.message)){error.network=network;throw error;}const failure=captureError(error,stage);failure.network=network;throw failure;}finally{await browser.close();}
}
