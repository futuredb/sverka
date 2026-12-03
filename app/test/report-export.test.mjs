import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {exportReport,exportJob} from '../lib/report-export.mjs';
import {reportMarkup} from '../public/report-view.js';
test('HTML export is standalone and escapes untrusted screen text',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-report-'));
 try{await fs.writeFile(path.join(dir,'screen.png'),Buffer.from('test-image'));
 const html=await exportReport({status:'compared',captureName:'<script>alert(1)</script>',similarity:95,config:{},capturePreview:'/assets/screen.png',designPreview:'https://untrusted.invalid/image',textReview:{issues:[{id:'1',kind:'difference',actual:'<img src=x onerror=alert(1)>',expected:'Good',message:'Changed'}]}},dir);
 assert.ok(html.includes('data:image/png;base64,'));assert.ok(!html.includes('src="/assets/'));assert.ok(!html.includes('https://untrusted.invalid'));assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;img'));assert.ok(html.includes('Настройки этой проверки'));assert.ok(!html.includes('data-report-issue='));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('failed capture and unavailable review never imply successful comparison',()=>{
 const html=exportJob({status:'error',message:'Вход: шаг 2: TIMEOUT.',stages:[{message:'Вход: шаг 2'}],network:[{method:'GET',path:'<bad>',error:'TIMEOUT'}]});assert.ok(html.includes('Сбор не завершён'));assert.ok(html.includes('на шаге 2'));assert.ok(html.includes('&lt;bad&gt;'));
 const review=reportMarkup({status:'height-mismatch',message:'Нужна новая съёмка',regions:[],config:{}});assert.ok(review.includes('Сравнение не выполнено'));assert.ok(review.includes('Разная высота экранов'));assert.ok(review.includes('Выберите снимок подходящей высоты'));assert.ok(review.includes('текст не проверен'));assert.ok(!review.includes('0% сходства'));
});
test('Codex report marks the same numbered area on design and implementation',()=>{
 const report={status:'compared',analysisMode:'codex',referenceName:'Макет',captureName:'Реализация',width:393,height:760,designPreview:'/assets/design.png',capturePreview:'/assets/capture.png',aiReview:{summary:'Различия найдены',conclusion:'issues',issues:[{id:'codex-0',title:'Сдвинута кнопка',message:'Проверьте положение',severity:'medium',rect:{x:20,y:30,width:80,height:40}}]}};
 const html=reportMarkup(report,{images:true});
 assert.equal((html.match(/class="report-annotated-image"/g)||[]).length,2);
 assert.equal((html.match(/<rect x="20" y="30" width="80" height="40"/g)||[]).length,2);
 assert.ok(html.includes('на макете показаны те же области'));
});
