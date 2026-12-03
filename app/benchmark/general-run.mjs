import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {cases,screens,fixture,art} from './general-fixtures.mjs';
import {grade} from './grade.mjs';
import {extractScreens} from '../lib/figma.mjs';
import {compare,options} from '../lib/compare.mjs';
import {reviewText} from '../lib/text-review.mjs';
import {inspectDom} from '../lib/dom-text.mjs';
import {exportReport} from '../lib/report-export.mjs';
import {renderGeneral} from './general-results.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const suite=path.join(root,'pilot/universality'),runId=new Date().toISOString().replace(/[:.]/g,'-');
const out=path.join(suite,'runs',runId),assets=path.join(out,'assets');
await fs.mkdir(assets,{recursive:true});
process.env.PLAYWRIGHT_BROWSERS_PATH=fileURLToPath(new URL('../.browsers',import.meta.url));
const {chromium}=await import('playwright'),{crawl}=await import('../lib/crawler.mjs');
const hash=b=>createHash('sha256').update(b).digest('hex');
const engineFiles=['lib/crawler.mjs','lib/dom-text.mjs','lib/figma.mjs','lib/regions.mjs','lib/product-content.mjs','lib/compare.mjs','lib/image-policy.mjs','lib/geometry.mjs','lib/text-review.mjs','lib/text-settings.mjs','public/report-view.js'];
const fingerprints=async()=>Object.fromEntries(await Promise.all(engineFiles.map(async f=>[f,hash(await fs.readFile(new URL('../'+f,import.meta.url)))])));
const manifest={runId,createdAt:new Date().toISOString(),cases,engine:await fingerprints(),fixtureHash:hash(await fs.readFile(new URL('./general-fixtures.mjs',import.meta.url))),graderHash:hash(await fs.readFile(new URL('./grade.mjs',import.meta.url))),runnerHash:hash(await fs.readFile(fileURLToPath(import.meta.url)))};
await fs.writeFile(path.join(out,'ground-truth.json'),JSON.stringify(manifest,null,2));
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),v=cases.find(c=>u.pathname==='/case/'+c.id),s=screens.find(s=>u.pathname==='/reference/'+s),a=u.pathname.match(/^\/art\/([a-z-]+)\.svg$/)?.[1];
 const body=a?art(a):v?fixture(v.screen,v.change):s?fixture(s,{},true):null;
 res.writeHead(body?200:404,{'Content-Type':a?'image/svg+xml':'text/html; charset=utf-8'});res.end(body||'Not found');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const config=options({width:393,height:812,designTop:52,ignoreImages:true,checkText:true,separateText:true,menuDictionary:false,allowPartialHeight:false});
// Reference-only collector. Authored layer labels never enter the capture collector or matching logic.
// Figma-like text frames and image fills, independently of production inspectDom.
function authoredLayers(){
 const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
 const content=e=>{const r=rect(e),s=getComputedStyle(e),l=parseFloat(s.paddingLeft)+parseFloat(s.borderLeftWidth),t=parseFloat(s.paddingTop)+parseFloat(s.borderTopWidth);return {x:r.x+l,y:r.y+t,width:r.width-l-parseFloat(s.paddingRight)-parseFloat(s.borderRightWidth),height:r.height-t-parseFloat(s.paddingBottom)-parseFloat(s.borderBottomWidth)};};
 const texts=Array.from(document.querySelectorAll('[data-text]')).map(e=>{
  const input=e.tagName==='INPUT',cs=getComputedStyle(e),color=input?getComputedStyle(e,'::placeholder').color:cs.color,rgb=color.match(/\d+/g).slice(0,3).map(Number),lineHeight=parseFloat(cs.lineHeight),mode=input?'WIDTH_AND_HEIGHT':e.dataset.resize||'HEIGHT';
  let box=content(e);const copy=input?e.placeholder:e.textContent;
  if(input){const ctx=document.createElement('canvas').getContext('2d');ctx.font=`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;box.width=ctx.measureText(copy).width;box.height=lineHeight;}
  else if(mode==='WIDTH_AND_HEIGHT'){const range=document.createRange();range.selectNodeContents(e);const r=range.getBoundingClientRect();box={x:r.x,y:r.y+(r.height-lineHeight)/2,width:r.width,height:lineHeight};}
  return {id:e.dataset.probe,type:'TEXT',characters:copy,absoluteBoundingBox:box,style:{fontSize:parseFloat(cs.fontSize),fontFamily:cs.fontFamily.split(',')[0].replace(/["']/g,''),fontWeight:Number(cs.fontWeight),textAutoResize:mode,lineHeightPx:lineHeight,textAlignHorizontal:cs.textAlign==='center'?'CENTER':'LEFT'},fills:[{type:'SOLID',color:{r:rgb[0]/255,g:rgb[1]/255,b:rgb[2]/255}}]};
 });
 const images=Array.from(document.images).map((e,i)=>({id:'image-'+i,type:'RECTANGLE',absoluteBoundingBox:rect(e),rectangleCornerRadii:['borderTopLeftRadius','borderTopRightRadius','borderBottomRightRadius','borderBottomLeftRadius'].map(k=>{const value=getComputedStyle(e)[k];return value.endsWith('%')?parseFloat(value)*Math.min(e.width,e.height)/100:parseFloat(value);}),fills:[{type:'IMAGE'}]}));
 const frames=Array.from(document.querySelectorAll('div,section,article,main,aside,header,footer,button,input,textarea,select,[role="switch"],[role="checkbox"]')).flatMap((e,i)=>{
  const b=rect(e),cs=getComputedStyle(e),rgb=cs.backgroundColor.match(/\d+(?:\.\d+)?/g),filled=rgb&&(rgb.length===3||Number(rgb[3])>0),border=['Top','Right','Bottom','Left'].some(side=>parseFloat(cs['border'+side+'Width'])>0&&cs['border'+side+'Style']!=='none');
  if((!filled&&!border)||b.width<12||b.height<12||b.x<0||b.y<0||b.x+b.width>innerWidth||b.y+b.height>innerHeight)return [];
  return [{id:'frame-'+i,type:'RECTANGLE',absoluteBoundingBox:b,rectangleCornerRadii:['borderTopLeftRadius','borderTopRightRadius','borderBottomRightRadius','borderBottomLeftRadius'].map(k=>{const v=cs[k];return v.endsWith('%')?parseFloat(v)*Math.min(b.width,b.height)/100:parseFloat(v);}),fills:filled?[{type:'SOLID',color:{r:Number(rgb[0])/255,g:Number(rgb[1])/255,b:Number(rgb[2])/255}}]:[],strokes:border?[{type:'SOLID',color:{r:0,g:0,b:0}}]:[]}];
 });
 const oracle=Object.fromEntries(Array.from(document.querySelectorAll('[data-probe]')).map(e=>[e.dataset.probe,rect(e)]));
 return {texts,images,frames,oracle};
}
let browser;const references={},oracle={reference:{},capture:{}},results=[];
try{
 browser=await chromium.launch({headless:true});manifest.browserVersion=browser.version();
 const page=await browser.newPage({viewport:{width:393,height:812},deviceScaleFactor:1});
 for(const s of screens){await page.goto(origin+'/reference/'+s);await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()));});const layers=await page.evaluate(authoredLayers);
  for(const layer of [...layers.texts,...layers.images,...layers.frames])if(!Object.values(layer.absoluteBoundingBox).every(Number.isFinite)||layer.absoluteBoundingBox.width<=0||layer.absoluteBoundingBox.height<=0)throw new Error('Invalid reference layer: '+layer.id);
  const reference=extractScreens({type:'DOCUMENT',children:[{type:'FRAME',id:s,name:s,absoluteBoundingBox:{x:0,y:0,width:393,height:812},children:[...layers.texts,...layers.images,...layers.frames]}]})[0];
  if(reference.textBlocks.length!==layers.texts.length)throw new Error('Reference text lost during import: '+s);
  const filename='reference-'+s+'.png';await page.screenshot({path:path.join(assets,filename)});references[s]={...reference,id:'reference-'+s,filename,source:'controlled-noncommerce-reference'};
  oracle.reference[s]=Object.fromEntries(Object.entries(layers.oracle).map(([k,r])=>[k,{...r,y:r.y-52}]));
 }
 await page.setViewportSize({width:393,height:760});
 for(const v of cases){await page.goto(origin+'/case/'+v.id);await page.evaluate(()=>document.fonts.ready);oracle.capture[v.id]=(await page.evaluate(authoredLayers)).oracle;}
 await browser.close();browser=null;
 await fs.writeFile(path.join(out,'oracle.json'),JSON.stringify(oracle,null,2));
 for(const v of cases){
  console.log(`${v.id}/${cases.length} · ${v.title}`);
  const reference=references[v.screen];
  let collected;
  try{collected=await crawl({url:origin+'/case/'+v.id,config:{...config,height:760,maxStates:1},dir:assets,replayActions:[]});}
  catch(error){
   // Preserve the production failure. A local harness fallback isolates comparison
   // quality from the crawler's assumption that every password field is an auth gate.
   if(v.screen!=='login'||!error.message.startsWith('Авторизация не завершена'))throw error;
   const fallback=await chromium.launch({headless:true});
   try{const page=await fallback.newPage({viewport:{width:393,height:760},deviceScaleFactor:1,locale:'ru-RU',reducedMotion:'reduce'});await page.goto(origin+'/case/'+v.id);await page.evaluate(()=>document.fonts.ready);await page.addStyleTag({content:'*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'});const info=await page.evaluate(inspectDom,{}),id=randomUUID(),filename=id+'.png';await page.screenshot({path:path.join(assets,filename),animations:'disabled'});collected={items:[{...info,id,filename,width:393,height:760,capturedAt:new Date().toISOString(),captureMethod:'local-harness-fallback',productionCaptureFailure:error.message}]};}finally{await fallback.close();}
  }
  if(collected.items.length!==1)throw new Error('Expected one captured screen');
  const capture={...collected.items[0],name:v.title,source:'noncommerce-benchmark'};const modes={};
  for(const mode of ['off','on']){
   const cfg={...config,variableProducts:mode==='on'};
   const result=await compare({...reference,path:path.join(assets,reference.filename)},{...capture,path:path.join(assets,capture.filename)},cfg);
   if(result.status!=='compared')throw new Error('Comparison failed: '+result.status);
   result.textReview=reviewText(reference,capture,cfg,result);const id=randomUUID();
   for(const k of ['diff','diffMask','designPreview','capturePreview'])if(result[k]){const filename=id+'-'+k+'.png';await fs.writeFile(path.join(assets,filename),result[k]);result[k]='/assets/'+filename;}
   const report={id,referenceId:reference.id,captureId:capture.id,referenceName:'Контрольный эталон · '+v.screen,captureName:v.title,config:cfg,createdAt:new Date().toISOString(),...result};
   modes[mode]={report,assessment:grade(v,report,oracle.reference[v.screen],oracle.capture[v.id])};
   await fs.writeFile(path.join(out,`report-${v.id}-${mode}.html`),await exportReport(report,assets));
  }
  results.push({variant:v,capture,modes});
 }
 const engineUnchanged=JSON.stringify(manifest.engine)===JSON.stringify(await fingerprints());
 if(!engineUnchanged)throw new Error('Analyzer changed during benchmark');
 const summary=Object.fromEntries(['off','on'].map(mode=>{const positives=results.filter(r=>!r.variant.control),controls=results.filter(r=>r.variant.control);return [mode,{seeded:positives.length,localized:positives.filter(r=>r.modes[mode].assessment.found).length,explained:positives.filter(r=>r.modes[mode].assessment.explained).length,controls:controls.length,cleanControls:controls.filter(r=>r.modes[mode].assessment.status==='clean').length,extraNotes:results.reduce((n,r)=>n+r.modes[mode].assessment.extraCount,0),unresolvedNotes:results.reduce((n,r)=>n+r.modes[mode].assessment.unresolvedCount,0)}];}));
 const run={...manifest,engineUnchanged,config,summary,references,results,captureFailures:results.filter(r=>r.capture.productionCaptureFailure).map(r=>({id:r.variant.id,message:r.capture.productionCaptureFailure})),durationSeconds:Math.round((Date.now()-Date.parse(manifest.createdAt))/1000),methodology:'20 independent non-commerce variants / 5 authored references. Same Chromium renderer; known screen pairs; 393×812 reference with 52 px crop, 393×760 capture. Figma-like layers from independent reference collector, not live Figma. Production crawler/comparator; local screenshot fallback with production inspectDom only for login screens refused by crawler, recorded as captureFailures. Both modes use identical captures. Ground truth frozen before analysis and never supplied to analyzer. Automatic grading by regions/categories, extras require audit. No network service or AI.'};
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify(run,null,2));
 await fs.writeFile(path.join(out,'index.html'),await renderGeneral(run,assets));
 await fs.writeFile(path.join(suite,'latest.json'),JSON.stringify({runId,summary},null,2));
 console.log(JSON.stringify({runId,summary,seconds:run.durationSeconds,report:path.join(out,'index.html')},null,2));
}catch(error){await fs.writeFile(path.join(out,'failure.txt'),String(error.stack));throw error;}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
