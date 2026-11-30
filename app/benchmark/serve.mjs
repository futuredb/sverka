import http from 'node:http';import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';import {fixtureResponse} from './fixture-server.mjs';
const suite=fileURLToPath(new URL('../../pilot/benchmark/',import.meta.url)),port=4175;let active=null,lastFailure='';
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const server=http.createServer(async(req,res)=>{const send=(code,body,type='text/html; charset=utf-8',headers={})=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store',...headers});res.end(body);};try{
 const url=new URL(req.url,'http://127.0.0.1:'+port);
 if(req.method==='POST'&&url.pathname==='/run'){
  if(req.headers.host!==`127.0.0.1:${port}`||(req.headers.origin&&req.headers.origin!==`http://127.0.0.1:${port}`))return send(403,'Forbidden');
  if(!active){lastFailure='';const child=spawn(process.execPath,[fileURLToPath(new URL('./run.mjs',import.meta.url))],{cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:['ignore','pipe','pipe']});active={child,log:''};const append=data=>{if(active?.child===child)active.log=(active.log+data).slice(-8000);};child.stdout.on('data',append);child.stderr.on('data',append);child.on('error',error=>{lastFailure=String(error);active=null;});child.on('close',code=>{if(code)lastFailure=active?.log||`Exit ${code}`;active=null;});}
  res.writeHead(303,{Location:'/'});return res.end();
 }
 if(req.method!=='GET')return send(405,'Method not allowed');
 const f=fixtureResponse(req.url);if(f)return send(200,f.body,f.type);
 if(url.pathname==='/'&&active)return send(200,`<!doctype html><html lang="ru"><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Проверка 12 экранов</title><style>body{font:16px/1.6 sans-serif;max-width:900px;margin:60px auto;padding:20px}pre{white-space:pre-wrap;background:#f4f4fa;padding:20px}</style><h1>Проверяем 12 экранов…</h1><p>Страница обновится автоматически. Каждый запуск сохраняется отдельно.</p><pre>${esc(active.log||'Запускаем браузер')}</pre><a href="/latest">Предыдущий отчёт</a></html>`);
 if(url.pathname==='/'&&lastFailure)return send(500,`<meta charset="utf-8"><h1>Прогон не завершён</h1><pre>${esc(lastFailure)}</pre><a href="/latest">Предыдущий отчёт</a>`);
 let runId,file,download=false;
 if(['/', '/latest'].includes(url.pathname)){({runId}=JSON.parse(await fs.readFile(path.join(suite,'latest.json'),'utf8')));file='index.html';}
 else {const match=url.pathname.match(/^\/runs\/([0-9TZ-]+)\/(index\.html|report-(?:0[1-9]|1[0-2])\.html|download)$/);if(!match)return send(404,'Not found');runId=match[1];download=match[2]==='download';file=download?'index.html':match[2];}
 if(!/^[0-9TZ-]+$/.test(runId))return send(400,'Invalid run');
 return send(200,await fs.readFile(path.join(suite,'runs',runId,file)),'text/html; charset=utf-8',download?{'Content-Disposition':`attachment; filename="sverka-benchmark-${runId}.html"`}:{});
 }catch(error){send(error.code==='ENOENT'?404:500,error.code==='ENOENT'?'Результатов пока нет. Запустите npm run benchmark:run.':'Не удалось открыть отчёт.');}});
server.listen(port,'127.0.0.1',()=>console.log(`Benchmark: http://127.0.0.1:${port}`));
