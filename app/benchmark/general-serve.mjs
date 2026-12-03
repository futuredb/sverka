import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const suite=fileURLToPath(new URL('../../pilot/universality/',import.meta.url));
http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(req.method!=='GET'||!/^\/(?:index\.html|report-(?:0[1-9]|1[0-9]|20)-(?:off|on)\.html|download)?$/.test(url.pathname)){res.writeHead(404);return res.end('Not found');}
  const {runId}=JSON.parse(await fs.readFile(path.join(suite,'latest.json'),'utf8'));
  if(!/^[0-9TZ-]+$/.test(runId))throw new Error('Invalid run');
  const file=url.pathname.startsWith('/report-')?url.pathname.slice(1):'index.html';
  const body=await fs.readFile(path.join(suite,'runs',runId,file));
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',...(url.pathname==='/download'?{'Content-Disposition':`attachment; filename="sverka-universality-${runId}.html"`}:{})});res.end(body);
 }catch{res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Нет завершённого прогона. Запустите npm run benchmark:general.');}
}).listen(4176,'127.0.0.1',()=>console.log('Non-commerce benchmark: http://127.0.0.1:4176'));
