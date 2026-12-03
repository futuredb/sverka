import path from 'node:path';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';

const endpoint=process.env.PIXSO_MCP_URL||'http://127.0.0.1:3667/mcp';
const headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream'};

export function parsePixsoUrl(value){
 let url;try{url=new URL(String(value||''));}catch{throw Error('Вставьте ссылку Pixso');}
 if(url.protocol!=='https:'||!['pixso.net','www.pixso.net','pixso.cn','www.pixso.cn'].includes(url.hostname))throw Error('Нужна ссылка pixso.net или pixso.cn');
 const match=/^\/app\/design\/([^/]+)/.exec(url.pathname);if(!match)throw Error('Нужна ссылка на файл дизайна Pixso');
 const pageId=url.searchParams.get('page-id'),itemId=url.searchParams.get('item-id');
 for(const id of [pageId,itemId])if(id&&!/^\d+:\d+$/.test(id))throw Error('Некорректный ID страницы или слоя Pixso');
 return {fileKey:match[1],pageId,itemId,url:url.href};
}

function decodeMcp(text){
 const events=String(text).split(/\r?\n\r?\n/).map(block=>block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trim()).join('\n')).filter(Boolean);
 let payload;try{payload=JSON.parse(events.at(-1)||text);}catch{throw Error('Pixso MCP вернул неизвестный формат ответа');}
 if(payload.error)throw Error('Pixso MCP: '+payload.error.message);
 if(payload.result?.isError)throw Error('Pixso MCP: '+(payload.result.content?.find(x=>x.type==='text')?.text||'операция не выполнена'));
 return payload.result;
}

export class PixsoClient{
 constructor(url=endpoint){this.url=url;this.session=null;this.nextId=1;}
 async request(method,params={}){
  let response;try{response=await fetch(this.url,{method:'POST',headers:{...headers,...(this.session?{'mcp-session-id':this.session}:{})},body:JSON.stringify({jsonrpc:'2.0',id:this.nextId++,method,params}),signal:AbortSignal.timeout(30000)});}catch{throw Error('Pixso MCP недоступен. Откройте файл в Pixso Desktop и включите MCP в верхней панели.');}
  if(response.headers.get('mcp-session-id'))this.session=response.headers.get('mcp-session-id');
  const raw=await response.text();if(!response.ok){try{decodeMcp(raw);}catch(e){throw e;}throw Error(`Pixso MCP: HTTP ${response.status}`);}return decodeMcp(raw);
 }
 async connect(){await this.request('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'Sverka',version:'0.1.0'}});}
 async tool(name,args){const result=await this.request('tools/call',{name,arguments:args});const message=result.content?.find(x=>x.type==='text')?.text;if(!message)throw Error(`Pixso не вернул данные для ${name}`);return message;}
 async frames(pageId){const raw=await this.tool('get_top_level_frames',{type:'frame',...(pageId?{pageIds:[pageId]}:{})});try{return JSON.parse(raw).flatMap(page=>(page.frames||[]).map(frame=>({pageId:page.pageId,pageName:page.pageName,id:frame.frameId,name:frame.frameName})));}catch{throw Error('Не удалось прочитать список фреймов Pixso');}}
 async exportPng(guid){const raw=await this.tool('get_export_image',{guid,exportSettings:{constraint:{type:1,value:1},imageType:1}});const match=/http:\/\/(?:localhost|127\.0\.0\.1):\d+\/export\/[a-zA-Z0-9-]+\.png/.exec(raw);if(!match)throw Error('Pixso не вернул адрес PNG для фрейма');const download=new URL(match[0]),service=new URL(this.url);if(download.port!==service.port||!['localhost','127.0.0.1'].includes(service.hostname))throw Error('Адрес экспорта Pixso не совпадает с локальным MCP');const response=await fetch(download,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error(`Не удалось скачать PNG из Pixso (${response.status})`);const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>30*1024*1024)throw Error('Макет Pixso больше 30 МБ');return bytes;}
}

export async function importPixso({url,dir,onProgress=()=>{},client=new PixsoClient()}){
 const target=parsePixsoUrl(url);if(!target.itemId)throw Error('Ссылка ведёт на страницу Pixso. Скопируйте ссылку на конкретный экран с item-id.');await client.connect();
 const frames=[{pageId:target.pageId,id:target.itemId,name:`Экран ${target.itemId}`}];
 if(!frames.length)throw Error('На странице Pixso нет видимых фреймов. Откройте нужный экран и скопируйте ссылку на слой с item-id.');
 if(frames.length>150)throw Error('В странице больше 150 фреймов. Укажите ссылку на конкретный слой.');
 const items=[];for(const [index,frame] of frames.entries()){
  onProgress(`Pixso: ${index+1} из ${frames.length} · ${frame.name}`);
  const bytes=await client.exportPng(frame.id),id=randomUUID(),filename=id+'.png',file=path.join(dir,filename);
  const metadata=await sharp(bytes,{limitInputPixels:40000000}).metadata();if(!metadata.width||!metadata.height)throw Error('Pixso вернул пустой PNG');if(metadata.width<240||metadata.width>2560||metadata.height<320)throw Error('Выбранный слой Pixso не похож на экран. Скопируйте ссылку на фрейм экрана.');
  await sharp(bytes).png().toFile(file);
  const link=new URL(target.url);link.searchParams.set('item-id',frame.id);if(frame.pageId)link.searchParams.set('page-id',frame.pageId);
  items.push({id,filename,name:frame.name,source:'pixso',fileKey:target.fileKey,nodeId:frame.id,pageName:frame.pageName||'',link:link.href,width:metadata.width,height:metadata.height});
 }
 return {items,count:items.length};
}
