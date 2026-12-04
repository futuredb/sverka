import {feedbackContext,fingerprint,annotateFeedback,recordFeedback,latestDecisionId} from './lib/feedback.mjs';
import {assessReadiness} from './public/readiness.js';
import {selectionKey,revision,validateSelections,currentSelections,applySelections} from './lib/region-selections.mjs';
import {exportReport,exportJob} from './lib/report-export.mjs';
import {codexStatus,reviewWithCodex,reviewCacheKey} from './lib/codex-review.mjs';
import {reportCSS,feedbackJournalMarkup,reportDocument,reportIssues} from './public/report-view.js';
import {StudioStore} from './lib/studio.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {options,compare,rank} from './lib/compare.mjs';
import {importFigma} from './lib/figma.mjs';
import {importFigmaMcp,FigmaMcpClient} from './lib/figma-mcp.mjs';
import {importPixso,PixsoClient} from './lib/pixso.mjs';
import {FigmaOAuth} from './lib/figma-oauth.mjs';
import {crawl} from './lib/crawler.mjs';
import {reviewText} from './lib/text-review.mjs';
import {captureViewport} from './lib/viewport.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(root,'.browsers');
const data=process.env.SVERKA_DATA_DIR?path.resolve(process.env.SVERKA_DATA_DIR):path.join(root,'data'),assets=path.join(data,'assets');await fs.mkdir(assets,{recursive:true});
const oauth=await new FigmaOAuth({dir:path.join(data,'oauth')}).init();
const analyzerVersion=fingerprint(await Promise.all(['compare.mjs','geometry.mjs','product-content.mjs','text-review.mjs','regions.mjs','image-policy.mjs','region-selections.mjs','text-settings.mjs'].map(name=>fs.readFile(path.join(root,'lib',name),'utf8'))));
const stateFile=path.join(data,'state.json');let db={references:[],captures:[],reports:[],mappings:{}};
const aiReviewFlights=new Map();
try{db={...db,...JSON.parse(await fs.readFile(stateFile,'utf8'))};}catch{}
let writeQueue=Promise.resolve();function save(){const snapshot=JSON.stringify(db,null,2);writeQueue=writeQueue.then(async()=>{await fs.writeFile(stateFile+'.tmp',snapshot);await fs.rename(stateFile+'.tmp',stateFile);});return writeQueue;}
function reportWithFeedback(r){const feedback=annotateFeedback(r,db.feedbackEvents||[]);feedback.decisionIds=Object.fromEntries(reportIssues(r).map(i=>[i.id,latestDecisionId(r,i.id,db.feedbackEvents||[])]));return {...r,feedback};}
function itemPath(item){return {...item,path:path.join(assets,item.filename)};}
async function seed(){if(db.references.length||db.captures.length)return;
 const refs=JSON.parse(await fs.readFile(path.join(root,'seed.json'),'utf8'));
 for(const r of refs){const id=randomUUID(),filename=id+'.png';await fs.copyFile(path.join(root,'../pilot/assets',r.filename),path.join(assets,filename));db.references.push({...r,id,filename,source:'pilot',page:'Flow (IOS)',link:'https://www.figma.com/design/1Y1hcscWYYs70KTiZxgR4Y/?node-id='+r.nodeId.replace(':','-')});}
 for(const [name,file] of [['Главная','site-home.jpg'],['Поиск · начальное состояние','site-search.jpg'],['Карточка товара','site-product.jpg'],['Корзина','site-cart.jpg']]){const id=randomUUID(),filename=id+'.png',p=path.join(root,'../pilot/assets',file);const m=await sharp(p).metadata();await sharp(p).png().toFile(path.join(assets,filename));db.captures.push({id,filename,name,source:'pilot',width:m.width,height:m.height});}
 await save();}
if(process.env.SVERKA_SEED_PILOT==='1')await seed();
function friendlyError(e){
 if(e.safeMessage)return e.safeMessage;
 const message=String(e.message||e);
 if(/ERR_TIMED_OUT|Timeout|timed out|SSL connection/i.test(message))return 'Не удалось дождаться ответа сайта. Проверьте доступность URL и сетевой доступ с этого компьютера.';
 if(/Executable doesn.t exist/.test(message))return 'Фоновый браузер не установлен. Выполните npm run browser:install в папке app.';
 return message.replace(/\x1b\[[0-9;]*m/g,'').slice(0,600);
}
const jobs=new Map();let busy=false;
const lastJobFile=path.join(data,'last-job.json');try{const previous=JSON.parse(await fs.readFile(lastJobFile,'utf8'));if(previous.id&&['done','error'].includes(previous.status))jobs.set(previous.id,previous);}catch{}
function job(work,{cancellable=false,projectId=null,kind=null}={}){if(busy)throw new Error('Дождитесь завершения текущей операции');busy=true;const id=randomUUID(),controller=new AbortController(),j={id,status:'running',message:'Подготовка…',stages:[],cancellable,count:0,captureIds:[],projectId,kind};jobs.set(id,j);if(cancellable)jobControllers.set(id,controller);Promise.resolve().then(()=>work(m=>{j.message=m;j.stages.push({at:new Date().toISOString(),message:m});j.stages=j.stages.slice(-100);},controller.signal,j)).then(result=>Object.assign(j,{status:controller.signal.aborted?'cancelled':'done',result,message:controller.signal.aborted?'Остановлено':'Готово'})).catch(e=>Object.assign(j,{status:controller.signal.aborted?'cancelled':'error',message:controller.signal.aborted?'Остановлено':friendlyError(e),network:e.network})).finally(async()=>{jobControllers.delete(id);busy=false;try{await fs.writeFile(lastJobFile,JSON.stringify(j,null,2));}catch{console.error('Не удалось сохранить отчёт о сборе');}});return j;}
const jobControllers=new Map();
function publicItem(i){return {...i,image:'/assets/'+i.filename};}
async function body(req){let size=0,chunks=[];for await(const b of req){size+=b.length;if(size>35*1024*1024)throw new Error('Загрузка больше 35 МБ');chunks.push(b);}return JSON.parse(Buffer.concat(chunks).toString()||'{}');}
function validateMasks(value,item){if(!Array.isArray(value)||value.length>1500)throw new Error('Неверный список масок');return value.map(r=>{const out={};for(const k of ['x','y','width','height']){if(!Number.isFinite(r[k])||r[k]<0)throw new Error('Некорректная область');out[k]=r[k];}if(out.x+out.width>item.width+1||out.y+out.height>item.height+1)throw new Error('Область выходит за изображение');return out;});}
async function comparison(referenceId,captureId,config,password,analysisMode='classic'){
 const ref=db.references.find(x=>x.id===referenceId);let cap=db.captures.find(x=>x.id===captureId);
 if(!ref||!cap)throw new Error('Снимок или макет не найден');
 let recaptured=false;
 const target=captureViewport(config,ref);
 if(config.adaptViewport&&!config.allowPartialHeight&&cap.source==='url'&&cap.width===ref.width&&cap.height!==target.height){
  if(!Array.isArray(cap.replayActions))throw new Error('У старого снимка нет сохранённого сценария. Соберите экраны по ссылке заново, чтобы включить адаптацию окна.');
  const fresh=await crawl({url:cap.startUrl||cap.url,password,config:{...config,width:target.width,height:target.height,maxStates:1},dir:assets,replayActions:cap.replayActions});
  if(!fresh.items.length)throw new Error('Не удалось воспроизвести экран в новом размере. Соберите его заново через «Источники».');
  cap={...fresh.items[0],name:cap.name};db.captures.push(cap);recaptured=true;
 }
 const saved=db.regionSelections?.[selectionKey(ref,cap)],selected=currentSelections(saved,ref,cap);
 const checkedRef=applySelections(ref,selected?.reference),checkedCap=applySelections(cap,selected?.capture);
 const result=await compare(itemPath(checkedRef),itemPath(checkedCap),config);
 if(analysisMode==='codex'){
  result.analysisMode='codex';
  if(result.status==='compared'){
   const input={design:result.designPreview,capture:result.capturePreview,width:result.width,height:result.height,variableProducts:config.variableProducts};
   const key=reviewCacheKey(input),savedReview=db.reports.find(r=>r.aiCacheKey===key&&r.aiReview);
   result.aiCacheKey=key;
   if(savedReview)result.aiReview={...savedReview.aiReview,reused:true};
   else{
    let review=aiReviewFlights.get(key),reused=!!review;
    if(!review){review=reviewWithCodex(input);aiReviewFlights.set(key,review);review.finally(()=>aiReviewFlights.delete(key)).catch(()=>{});}
    result.aiReview={...await review,reused};
   }
  }
 }
 result.regionSelections=selected||null;
 if(saved&&!selected)(result.maskWarnings??=[]).push('Разметка устарела после обновления изображения и не применена. Выберите области заново.');
 if(recaptured)(result.maskWarnings??=[]).push('Новый снимок: ручные области прежней пары не перенесены.');
 if(selected?.reference.concat(selected.capture).some(r=>r.kind==='product')&&!result.productReview?.matchedCards)(result.maskWarnings??=[]).push('В выбранных карточках не удалось сопоставить фото, название и цену. Их содержимое не исключено; нужны структурные данные Figma и DOM.');
 result.textReview=reviewText(result.status==='width-mismatch'?{}:checkedRef,checkedCap,config,result.status==='compared'?result:{width:cap.width,height:Math.max(0,cap.height-config.captureTop-config.captureBottom)});
 result.viewport={expected:{width:target.width,height:target.height},actual:{width:cap.width,height:cap.height},recaptured};
 const id=randomUUID();for(const [key,suffix] of [['diff','diff'],['diffMask','mask'],['designPreview','design'],['capturePreview','capture']])if(result[key]){const filename=id+'-'+suffix+'.png';await fs.writeFile(path.join(assets,filename),result[key]);result[key]='/assets/'+filename;}
 const report={id,referenceId,captureId:cap.id,referenceName:ref.name,captureName:cap.name,config,createdAt:new Date().toISOString(),...result};report.feedbackContext=feedbackContext(checkedRef,checkedCap,config,selected,analyzerVersion+(analysisMode==='codex'?':codex-v1':''),await Promise.all([ref,cap].map(async i=>fingerprint((await fs.readFile(path.join(assets,i.filename))).toString('base64')))));report.readiness=analysisMode==='codex'&&result.status==='compared'?{status:result.aiReview.conclusion==='issues'?'fixes':result.aiReview.conclusion==='none'?'ready':'insufficient',label:result.aiReview.conclusion==='issues'?'Есть возможные отличия':result.aiReview.conclusion==='none'?'Явных отличий не найдено':'Нужна ручная оценка',policy:{version:1,minimumSimilarity:80},score:null,fixes:[],gaps:[],notes:[],scope:'selected-screen',releaseApproval:false}:assessReadiness(report);db.reports.unshift(report);db.reports=db.reports.slice(0,100);if(result.status==='compared')db.mappings[cap.name]=ref.id;await save();return reportWithFeedback(report);
}
const studio=await new StudioStore({dataDir:data,db:()=>db,saveDb:save,compare:comparison}).init();
const port=Number(process.env.PORT||4173);const expected=new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
const server=http.createServer(async(req,res)=>{
 const send=(code,payload)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(payload));};
 try{
 if(!expected.has(req.headers.host))return send(403,{error:'Только локальный доступ'});
 const origin=req.headers.origin;if(origin&&!expected.has(new URL(origin).host))return send(403,{error:'Недопустимый источник запроса'});
 const u=new URL(req.url,`http://127.0.0.1:${port}`);
 if(req.method==='GET'&&u.pathname==='/report.css'){res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'});return res.end(reportCSS);}
 if(req.method==='GET'&&u.pathname==='/api/studio')return send(200,{...studio.snapshot(),references:db.references.map(publicItem),captures:db.captures.map(publicItem)});
 const agentRoute=/^\/api\/studio\/projects\/([a-f0-9-]{36})\/agent\.json$/.exec(u.pathname);
 if(req.method==='GET'&&agentRoute){const payload=JSON.stringify(studio.agentBundle(agentRoute[1]),null,2);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="sverka-agent-task.json"'});return res.end(payload);}
 const studioReportRoute=/^\/studio-reports\/([a-f0-9-]{36})\.html$/.exec(u.pathname);
 if(req.method==='GET'&&studioReportRoute){const html=await fs.readFile(studio.reportPath(studioReportRoute[1]));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(u.searchParams.get('download')==='1'?{'Content-Disposition':`attachment; filename="sverka-audit-${studioReportRoute[1]}.html"`}:{})});return res.end(html);}
 if(req.method==='GET'&&u.pathname==='/mascot-report.html'){
  const html=await fs.readFile(path.join(root,'../audits/mascot-2026-12-01/sverka-report.html'));
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  return res.end(html);
 }
 const reportRoute=/^\/(reports|jobs)\/([a-zA-Z0-9-]+)\.html$/.exec(u.pathname);
 if(req.method==='GET'&&reportRoute){const [,kind,id]=reportRoute,item=kind==='reports'?db.reports.find(r=>r.id===id):jobs.get(id);if(!item){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});return res.end('Отчёт не найден');}const html=kind==='reports'?await exportReport(reportWithFeedback(item),assets):exportJob(item);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(u.searchParams.get('download')==='1'?{'Content-Disposition':`attachment; filename="sverka-${id}.html"`}:{})});return res.end(html);}
 if(req.method==='GET'&&u.pathname==='/feedback.html'){const html=reportDocument('Сохранённые решения',feedbackJournalMarkup(db.feedbackEvents||[]));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',...(u.searchParams.get('download')==='1'?{'Content-Disposition':'attachment; filename=feedback.html'}:{})});return res.end(html);}
 const sid=oauth.session(req,res);
 if(req.method==='GET'&&u.pathname==='/api/figma/connection'){const status=oauth.status(sid),personalTokenConfigured=oauth.hasPersonalToken(sid);try{await new FigmaMcpClient().connect();return send(200,{...status,mcpConnected:true,personalTokenConfigured,tokenConfigured:!!process.env.FIGMA_TOKEN});}catch{return send(200,{...status,mcpConnected:false,personalTokenConfigured,tokenConfigured:!!process.env.FIGMA_TOKEN});}}
 if(req.method==='GET'&&u.pathname==='/api/pixso/connection'){try{const client=new PixsoClient();await client.connect();return send(200,{connected:true,mode:'local-mcp'});}catch(e){return send(200,{connected:false,message:e.message});}}
 if(req.method==='GET'&&u.pathname==='/auth/figma/callback'){
   let outcome='connected';try{await oauth.finish(sid,Object.fromEntries(u.searchParams));}catch{outcome='failed';}
   res.writeHead(303,{Location:'/?figma='+outcome,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return res.end();
 }
 if(req.method==='GET'&&u.pathname==='/api/state')return send(200,{references:db.references.map(publicItem),captures:db.captures.map(publicItem),reports:db.reports.map(reportWithFeedback),feedbackEvents:db.feedbackEvents||[],mappings:db.mappings,regionSelections:db.regionSelections||{},busy,activeJob:[...jobs.values()].find(j=>j.status==='running')||null,lastJob:[...jobs.values()].at(-1)||null});
 if(req.method==='GET'&&u.pathname==='/api/codex/status')return send(200,await codexStatus());
 if(req.method==='GET'&&u.pathname.startsWith('/api/jobs/'))return send(200,jobs.get(u.pathname.split('/').at(-1))||{status:'error',message:'Задание не найдено'});
 const cancelJob=/^\/api\/jobs\/([a-f0-9-]{36})\/cancel$/.exec(u.pathname);
 if(req.method==='POST'&&cancelJob){const controller=jobControllers.get(cancelJob[1]),active=jobs.get(cancelJob[1]);if(!controller||active?.status!=='running')return send(409,{error:'Это задание уже завершено или его нельзя остановить'});active.message='Останавливаем сбор…';controller.abort();return send(202,{id:active.id,status:'stopping'});}
 const studioVideo=/^\/api\/studio\/projects\/([a-f0-9-]{36})\/video$/.exec(u.pathname);
 if(req.method==='POST'&&studioVideo){const result=await studio.uploadVideo(studioVideo[1],req,{filename:u.searchParams.get('filename'),width:u.searchParams.get('width')});return send(200,result);}
 if(req.method==='POST'){
 if(req.headers['content-type']!=='application/json')return send(415,{error:'Нужен application/json'});const b=await body(req);
 if(u.pathname==='/api/figma/token'){await oauth.setPersonalToken(sid,b.token);return send(200,{saved:true});}
 if(u.pathname==='/api/figma/token/clear'){await oauth.clearPersonalToken(sid);return send(200,{saved:false});}
 if(u.pathname==='/api/studio/agent'){if(b.provider==='codex'&&!(await codexStatus()).available)throw Error('Codex не подключён. Выполните codex login и проверьте подключение.');return send(200,{agent:await studio.configureAgent(b)});}
 if(u.pathname==='/api/studio/projects')return send(200,{project:await studio.create(b.name)});
 const studioAction=/^\/api\/studio\/projects\/([a-f0-9-]{36})\/(sources|remove-source|reference-visibility|capture-visibility|frame|replace-frame-image|assign-capture|replace-reference-source|replace-unpaired-capture|accept-candidates|findings|suggest|audit|audit-frame|frame-at|search-video|search-url|agent-findings|prepare-review|manual-finding|review-item|finalize|delete)$/.exec(u.pathname);
 if(studioAction){const [,projectId,action]=studioAction;
  if(action==='delete')return send(200,{project:await studio.deleteProject(projectId)});
  if(action==='sources')return send(200,{project:await studio.addSources(projectId,b)});
  if(action==='remove-source')return send(200,{project:await studio.removeSource(projectId,b)});
  if(action==='reference-visibility')return send(200,{project:await studio.setReferenceVisibility(projectId,b)});
  if(action==='capture-visibility')return send(200,{project:await studio.setCaptureVisibility(projectId,b)});
  if(action==='frame')return send(200,{frame:await studio.setFrame(projectId,b.frameId,b)});
  if(action==='replace-frame-image')return send(200,{frame:await studio.replaceFrameImage(projectId,b.frameId,b)});
  if(action==='assign-capture')return send(200,{frame:await studio.assignCaptureToReference(projectId,b)});
  if(action==='replace-reference-source')return send(200,{project:await studio.replaceReferenceSource(projectId,b)});
  if(action==='replace-unpaired-capture')return send(200,{project:await studio.replaceUnpairedCaptureSource(projectId,b)});
  if(action==='accept-candidates')return send(200,await studio.acceptSuggestedPairs(projectId));
  if(action==='findings'){const frame=studio.get(projectId).frames.find(f=>f.id===b.frameId);if(!frame?.agentReviewedAt)throw Error('Сначала получите результат проверки агента');return send(200,{frame:await studio.setFindings(projectId,b.frameId,b.findings)});}
  if(action==='frame-at')return send(200,{capture:await studio.frameAt(projectId,b.seconds,{attach:b.attach!==false})});
  if(action==='search-video')return send(202,job((progress,signal)=>studio.searchVideo(projectId,{referenceId:b.referenceId,onProgress:progress,signal}),{cancellable:true,projectId,kind:'source-search'}));
  if(action==='search-url')return send(202,job((progress,signal)=>studio.searchUrl(projectId,{referenceId:b.referenceId,excludeCaptureId:b.excludeCaptureId||null,url:b.url,password:b.password||'',query:b.query||'',config:b.config||{},onProgress:progress,signal}),{cancellable:true,projectId,kind:'source-search'}));
  if(action==='agent-findings')return send(200,{project:await studio.importAgent(projectId,b)});
  if(action==='manual-finding')return send(200,{item:await studio.addManualFinding(projectId,b)});
  if(action==='review-item')return send(200,{item:await studio.updateReviewItem(projectId,b.itemId,b)});
  if(action==='prepare-review')return send(202,job(async progress=>{progress('Собираем список различий для проверки…');const items=await studio.prepareReview(projectId,{force:b.force===true,partial:b.partial===true});return {count:items.length};}));
  if(action==='finalize')return send(202,job(async progress=>{progress('Собираем финальный отчёт…');const audit=await studio.finalize(projectId);return {audit};}));
  if(action==='suggest')return send(202,job(async progress=>{progress('Подбираем макеты к кадрам…');const project=await studio.suggest(projectId);return {count:project.frames.filter(f=>f.suggestions?.length).length};}));
  if(action==='audit'){const mode=b.mode==='quick'?'quick':'detailed';return send(202,job(async (progress,signal,j)=>{let run={count:0,total:0};if(studio.agentConfig?.provider==='codex'){progress(mode==='quick'?'Codex выполняет быстрый аудит…':'Codex проверяет подтверждённые пары…');run=await studio.runCodex(projectId,progress,{mode,signal,onPair:async(frame,{count,total})=>{progress(`Готовим замечания по паре ${count} из ${total}…`);await studio.prepareReviewFrame(projectId,frame.id);j.count=count;j.reviewCount=studio.get(projectId).reviewItems?.length||0;progress(`Проверено пар ${count} из ${total} · найдено различий: ${j.reviewCount}.`);}});}if(signal.aborted){progress('Готовим результаты уже проверенных пар…');const project=studio.get(projectId),checked=project.frames.filter(f=>f.status==='confirmed'&&f.referenceId&&f.agentReviewedAt&&!project.hiddenReferenceIds?.includes(f.referenceId)&&!project.hiddenCaptureIds?.includes(f.captureId)).length;const items=checked?await studio.prepareReview(projectId,{force:true,partial:true}):[];return {count:items.length,checked,total:run.total,stopped:true,mode};}progress('Завершаем список различий…');const items=await studio.prepareReview(projectId,{force:true});return {count:items.length,checked:run.count,total:run.total,analyzed:run.analyzed,reused:run.reused,mode};},{cancellable:true,projectId,kind:'audit'}));}
  if(action==='audit-frame')return send(202,job(async progress=>{if(studio.agentConfig?.provider!=='codex')throw Error('Для автоматической проверки подключите Codex');progress('Codex проверяет подтверждённую пару…');await studio.runCodex(projectId,progress,{frameIds:[b.frameId],force:true});progress('Обновляем список различий…');const items=await studio.prepareReview(projectId,{force:true});return {count:items.length};}));
 }
 if(u.pathname==='/api/feedback'){const r=db.reports.find(r=>r.id===b.reportId);if(!r)throw Error('Отчёт не найден');const events=db.feedbackEvents??=[];const event=recordFeedback(r,b,events);if(!events.some(e=>e.id===event.id))events.push(event);await save();return send(200,{report:reportWithFeedback(r),event,feedbackEvents:events});}
 if(u.pathname==='/api/figma/connect'){if('http://'+req.headers.host!==oauth.config().origin)throw new Error('Для авторизации откройте сервис по адресу '+oauth.config().origin+' в обычном браузере.');return send(200,{url:oauth.begin(sid)});}
 if(u.pathname==='/api/figma/disconnect'){await oauth.disconnect(sid);return send(200,{ok:true});}

 if(u.pathname==='/api/upload'){
 if(!['references','captures'].includes(b.kind)||!Array.isArray(b.files)||b.files.length>30)throw new Error('Некорректная загрузка');
 const items=[];for(const f of b.files){if(typeof f.data!=='string'||!/^data:image\/(png|jpeg|webp);base64,/.test(f.data))throw new Error('Разрешены PNG, JPEG и WebP');const buffer=Buffer.from(f.data.split(',')[1],'base64'),m=await sharp(buffer,{limitInputPixels:30000000}).metadata();const id=randomUUID(),filename=id+'.png';await sharp(buffer).rotate().png().toFile(path.join(assets,filename));const actual=await sharp(path.join(assets,filename)).metadata();items.push({id,filename,name:String(f.name||'Снимок').slice(0,200),source:b.source==='video'?'video':'upload',width:actual.width,height:actual.height});}
 db[b.kind].push(...items);await save();return send(200,{count:items.length,items:items.map(publicItem)});}
 if(u.pathname==='/api/region-selections'){
 const ref=db.references.find(i=>i.id===b.referenceId),cap=db.captures.find(i=>i.id===b.captureId);if(!ref||!cap)throw new Error('Выберите пару экранов');
 if(b.referenceRevision!==revision(ref)||b.captureRevision!==revision(cap))throw new Error('Изображения обновились. Откройте разметку заново.');
 const selected={reference:validateSelections(b.reference,ref),capture:validateSelections(b.capture,cap),referenceRevision:revision(ref),captureRevision:revision(cap)};
 (db.regionSelections??={})[selectionKey(ref,cap)]=selected;await save();return send(200,{ok:true});}
 if(u.pathname==='/api/masks'){
 const item=[...db.references,...db.captures].find(x=>x.id===b.id);if(!item||!['images','texts'].includes(b.kind))throw new Error('Неизвестный снимок или тип маски');item[b.kind]=validateMasks(b.rects,item);await save();return send(200,{ok:true});}
 if(u.pathname==='/api/figma'){const config=options(b.config);return send(202,job(async progress=>{const accessToken=oauth.status(sid).connected?(force=>oauth.access(sid,force)):undefined;const token=oauth.personalToken(sid)||process.env.FIGMA_TOKEN||b.token;const r=accessToken||token?await importFigma({url:b.url,token,accessToken,pageName:config.pageName,dir:assets,onProgress:progress}):await importFigmaMcp({url:b.url,dir:assets,onProgress:progress});
 // Replace only matching nodes, preserve unrelated projects and uploads.
 for(const item of r.items){const old=db.references.find(x=>x.nodeId===item.nodeId&&x.fileKey===item.fileKey);if(old){item.id=old.id;Object.assign(old,item);}else db.references.push(item);}await save();return {count:r.items.length,referenceIds:r.items.map(i=>i.id),failed:r.failed,total:r.total};}));}
 if(u.pathname==='/api/pixso')return send(202,job(async progress=>{const result=await importPixso({url:b.url,dir:assets,onProgress:progress});for(const item of result.items){const old=db.references.find(x=>x.source==='pixso'&&x.nodeId===item.nodeId&&x.fileKey===item.fileKey);if(old){item.id=old.id;Object.assign(old,item);}else db.references.push(item);}await save();return {count:result.count,referenceIds:result.items.map(x=>x.id)};}));
 if(u.pathname==='/api/crawl'){
  const config=options({...b.config,allowCart:b.config?.allowCart!==false});if(typeof b.url!=='string')throw new Error('Введите URL сборки');const projectId=typeof b.projectId==='string'?b.projectId:null,project=projectId?studio.get(projectId):null;
  if((b.missingOnly||b.skipExisting)&&!project)throw new Error('Для повторного поиска выберите проект');
  const crawlJob=job(async(progress,signal,j)=>{
   const viewport=captureViewport(config),paired=new Set(project?.frames.filter(f=>f.status==='confirmed').map(f=>f.referenceId)||[]);
   const targetNames=project?(project.referenceIds||[]).filter(id=>!b.missingOnly||!paired.has(id)).map(id=>db.references.find(item=>item.id===id)?.name).filter(Boolean):Array.isArray(b.targetNames)?b.targetNames.filter(x=>typeof x==='string').slice(0,10).map(x=>x.slice(0,100)):[];
   const existingHashes=new Set(),existingScreens=[];if(project)for(const id of project.captureIds){const item=db.captures.find(c=>c.id===id);if(!item||item.source!=='url')continue;const file=path.join(assets,item.filename);existingScreens.push({item,path:file});if(b.skipExisting)try{existingHashes.add(createHash('sha256').update(await fs.readFile(file)).digest('hex'));}catch{}}
   const result=await crawl({url:b.url,password:b.password||'',query:String(b.query||'').slice(0,80),targetNames,existingHashes,existingScreens,config:{...config,width:viewport.width,height:viewport.height},dir:assets,onProgress:progress,signal,onItem:async item=>{db.captures.push(item);await save();if(projectId)await studio.addSources(projectId,{captureIds:[item.id],suggest:false});j.captureIds.push(item.id);j.count=j.captureIds.length;progress(`Добавлено экранов: ${j.count}. Можно открыть раскадровку или остановить сбор.`);}});
   if(projectId&&result.items.length&&project.referenceIds.length){progress(`Подбираем пары для ${j.count} новых экранов…`);await studio.suggest(projectId);}
   return {count:result.items.length,captureIds:result.items.map(i=>i.id),events:result.events,blocked:result.blocked,limited:result.limited,limitReason:result.limitReason,attempts:result.attempts,transport:result.transport,stopped:result.stopped};
  },{cancellable:true});crawlJob.projectId=projectId;return send(202,crawlJob);
 }
 if(u.pathname==='/api/rank'){const config=options(b.config),cap=db.captures.find(x=>x.id===b.captureId);if(!cap)throw new Error('Выберите снимок');const candidates=await rank(db.references.map(itemPath),itemPath(cap),config);return send(200,{candidates,savedReferenceId:db.mappings[cap.name]||null});}
 if(u.pathname==='/api/compare')return send(200,await comparison(b.referenceId,b.captureId,options(b.config),b.password||''));
 if(u.pathname==='/api/ai-review')return send(200,await comparison(b.referenceId,b.captureId,options(b.config),b.password||'','codex'));
 return send(404,{error:'Неизвестный запрос'});
 }
 if(req.method!=='GET')return send(405,{error:'Метод не поддерживается'});
 let file;if(u.pathname.startsWith('/assets/')){const base=u.pathname.slice(8);if(!/^[a-zA-Z0-9-]+\.(png|jpg)$/.test(base))return send(404,{error:'Не найдено'});file=path.join(assets,base);}else{const name=u.pathname==='/'?'studio.html':u.pathname.slice(1);if(!['studio.html','index.html','classic.html','studio.js','storyboard-model.js','studio.css','app.js','region-editor.js','review-viewer.js','issue-panel.js','report-view.js','readiness.js','feedback.js','style.css'].includes(name))return send(404,{error:'Не найдено'});file=path.join(root,'public',name);}
 const bytes=await fs.readFile(file),ext=path.extname(file);res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg'})[ext],'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'"});res.end(bytes);
 }catch(e){send(400,{error:e.code==='ENOENT'?'Файл не найден':e.message});}
});server.listen(port,'127.0.0.1',()=>console.log(`Сверка: http://127.0.0.1:${port}`));
