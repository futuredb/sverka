import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {codexStatus,reviewWithCodex,reviewCacheKey} from '../lib/codex-review.mjs';
import {comparisonBoard} from '../lib/comparison-board.mjs';
import {reportIssues,reportMarkup} from '../public/report-view.js';

test('Codex CLI adapter passes a joint comparison and bounds structured findings',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'sverka-fake-codex-'));
 const file=path.join(dir,'codex');const previous=process.env.SVERKA_CODEX_BIN;
 try{
  await writeFile(file,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);
if(args[0]==='login'){process.stdout.write('Logged in using ChatGPT');process.exit(0);}
if(args[0]!=='exec'||!args.includes('--sandbox')||!args.includes('read-only')||!args.includes('--json')||args[args.indexOf('-c')+1]!=='model_reasoning_effort="low"')process.exit(2);
const images=args.flatMap((a,i)=>a==='-i'?[args[i+1]]:[]);
if(images.length!==3||images.some(p=>!fs.existsSync(p)))process.exit(3);
const schema=JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema')+1]));
if(!schema.properties.issues)process.exit(4);
fs.writeFileSync(args[args.indexOf('-o')+1],JSON.stringify({summary:'Найдены отличия',conclusion:'issues',issues:[{title:'Сдвиг',message:'Кнопка смещена',severity:'high',x:95,y:75,width:40,height:30}]}));
process.stdout.write(JSON.stringify({type:'turn.completed',usage:{input_tokens:1200,cached_input_tokens:200,output_tokens:80}})+'\\n');
`);
  await chmod(file,0o755);process.env.SVERKA_CODEX_BIN=file;
  assert.equal((await codexStatus()).available,true);
  const design=await sharp({create:{width:100,height:80,channels:3,background:'#eee'}}).png().toBuffer();
  const capture=await sharp({create:{width:100,height:80,channels:3,background:'#ddd'}}).png().toBuffer();
  const r=await reviewWithCodex({design,capture,width:100,height:80});
  assert.equal(r.conclusion,'issues');assert.equal(r.issues.length,1);
  assert.deepEqual(r.issues[0].rect,{x:95,y:75,width:5,height:5});
  assert.deepEqual(r.usage,{inputTokens:1200,cachedInputTokens:200,outputTokens:80});
 }finally{if(previous===undefined)delete process.env.SVERKA_CODEX_BIN;else process.env.SVERKA_CODEX_BIN=previous;await rm(dir,{recursive:true,force:true});}
});

test('comparison board keeps both complete images in left-to-right order',async()=>{
 const design=await sharp({create:{width:40,height:60,channels:3,background:'#ff0000'}}).png().toBuffer();
 const capture=await sharp({create:{width:40,height:80,channels:3,background:'#0000ff'}}).png().toBuffer();
 const board=await comparisonBoard(design,capture),meta=await sharp(board).metadata();
 assert.equal(meta.width,100);assert.equal(meta.height,108);
 const left=await sharp(board).extract({left:10,top:38,width:1,height:1}).removeAlpha().raw().toBuffer();
 const right=await sharp(board).extract({left:70,top:38,width:1,height:1}).removeAlpha().raw().toBuffer();
 assert.deepEqual([...left],[255,0,0]);assert.deepEqual([...right],[0,0,255]);
});

test('review cache key changes with images or product context',()=>{
 const input={design:Buffer.from('a'),capture:Buffer.from('b')};
 assert.equal(reviewCacheKey(input),reviewCacheKey({...input}));
 assert.notEqual(reviewCacheKey(input),reviewCacheKey({...input,capture:Buffer.from('c')}));
 assert.notEqual(reviewCacheKey(input),reviewCacheKey({...input,variableProducts:true}));
});

test('Codex report presents only AI findings and escapes model text',()=>{
 const report={analysisMode:'codex',status:'compared',captureName:'Экран',referenceName:'Макет',createdAt:'2026-11-30T12:00:00Z',readiness:{status:'fixes',label:'Есть возможные отличия'},aiReview:{summary:'<script>alert(1)</script>',usage:{inputTokens:1200,cachedInputTokens:200,outputTokens:80},issues:[{id:'codex-0',title:'Кнопка',message:'Сдвиг',severity:'medium',rect:{x:1,y:2,width:3,height:4}}]},regions:[{x:0,y:0,width:20,height:20}],geometryReview:{issues:[{id:'old',title:'Старое замечание'}]}};
 assert.deepEqual(reportIssues(report).map(i=>i.id),['codex-0']);
 const html=reportMarkup(report);
 assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);assert.doesNotMatch(html,/Старое замечание/);assert.match(html,/1\s?200 вход/);
 assert.match(reportMarkup({...report,aiReview:{...report.aiReview,reused:true}}),/новый вызов Codex не выполнялся/);
});
