// Isolated, reproducible demo. No pilot sources or existing reports are changed.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {inspectDom} from '../lib/dom-text.mjs';
import {compare,options} from '../lib/compare.mjs';
import {reviewText} from '../lib/text-review.mjs';
process.env.PLAYWRIGHT_BROWSERS_PATH=fileURLToPath(new URL('../.browsers',import.meta.url));
const {chromium}=await import('playwright');
const data=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-text-demo-')),assets=path.join(data,'assets');await fs.mkdir(assets);
const html=changed=>`<!doctype html><html lang="ru"><meta charset="UTF-8"><style>*{box-sizing:border-box}body{margin:0;background:#f5f3fa;color:#292438;font:17px/1.5 Arial}header{padding:28px 24px 20px;background:#fff;border-bottom:1px solid #e5e1ef}small{font-size:12px;color:#82788e}h1{font-size:27px;margin:8px 0}main{padding:24px}.card{background:white;border:1px solid #e5e1ef;border-radius:16px;padding:22px;margin-bottom:18px}h2{font-size:${changed?'22':'20'}px;margin:0 0 12px}p{margin:0}.delivery{font:16px/24px monospace;width:${changed?'75':'250'}px}button{font:inherit;border:0;background:${changed?'#4059bf':'#6550dc'};color:white;padding:12px 22px;border-radius:10px;width:100%;margin-top:24px}</style><header><small>Демонстрация проверки текста</small><h1>${changed?'Ваши':'Мои'} заказы</h1></header><main><div class="card"><h2>${changed?'Превет , Анна':'Привет, Анна'}</h2><p>Ваш заказ готов</p></div><div class="card"><h2>Доставка</h2><p class="delivery">Заказ в магазин</p></div><button>Продолжить</button></main></html>`;
const browser=await chromium.launch({headless:true}),items=[];
try{const page=await browser.newPage({viewport:{width:393,height:812},deviceScaleFactor:1});for(const changed of [false,true]){await page.setContent(html(changed));await page.evaluate(()=>document.fonts.ready);const info=await page.evaluate(inspectDom),id=randomUUID(),filename=id+'.png';await page.screenshot({path:path.join(assets,filename)});items.push({...info,id,filename,name:changed?'Демо · сборка с ошибками':'Демо · эталон',source:'demo',width:393,height:812});}}finally{await browser.close();}
const [reference,capture]=items,config=options({width:393,height:812,ignoreText:true}),result=await compare({...reference,path:path.join(assets,reference.filename)},{...capture,path:path.join(assets,capture.filename)},config);
result.textReview=reviewText(reference,capture,config,result);const id=randomUUID();
for(const key of ['diff','diffMask','designPreview','capturePreview']){const filename=id+'-'+key+'.png';await fs.writeFile(path.join(assets,filename),result[key]);result[key]='/assets/'+filename;}
const report={id,referenceId:reference.id,captureId:capture.id,referenceName:reference.name,captureName:capture.name,config,createdAt:new Date().toISOString(),...result};
await fs.writeFile(path.join(data,'state.json'),JSON.stringify({references:[reference],captures:[capture],reports:[report],mappings:{}}));
process.env.SVERKA_DATA_DIR=data;process.env.PORT='4174';await import('../server.mjs');
console.log('Изолированное демо текста: http://127.0.0.1:4174/ — откройте отчёт.');
