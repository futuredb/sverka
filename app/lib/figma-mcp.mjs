import path from 'node:path';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';

const endpoint=process.env.FIGMA_MCP_URL||'http://127.0.0.1:3845/mcp';
const headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream'};

function payload(raw){
 const event=String(raw).split(/\r?\n\r?\n/).flatMap(block=>block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trim())).at(-1);
 let parsed;try{parsed=JSON.parse(event||raw);}catch{throw Error('Figma MCP вернул неизвестный ответ');}
 if(parsed.error)throw Error('Figma MCP: '+parsed.error.message);
 if(parsed.result?.isError)throw Error('Figma MCP: '+(parsed.result.content?.find(x=>x.type==='text')?.text||'операция не выполнена'));
 return parsed.result;
}

export class FigmaMcpClient{
 constructor(url=endpoint){this.url=url;this.session=null;this.nextId=1;}
 async request(method,params={}){
  let response;try{response=await fetch(this.url,{method:'POST',headers:{...headers,...(this.session?{'mcp-session-id':this.session}:{})},body:JSON.stringify({jsonrpc:'2.0',id:this.nextId++,method,params}),signal:AbortSignal.timeout(60000)});}catch{throw Error('Figma MCP недоступен. Откройте файл в Figma Desktop, включите Dev Mode и MCP server.');}
  if(response.headers.get('mcp-session-id'))this.session=response.headers.get('mcp-session-id');
  const raw=await response.text();if(!response.ok){payload(raw);throw Error(`Figma MCP: HTTP ${response.status}`);}return payload(raw);
 }
 async connect(){await this.request('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'Sverka',version:'0.1.0'}});}
 async call(name,args){return (await this.request('tools/call',{name,arguments:args})).content||[];}
 async metadata(fileKey,nodeId){return (await this.call('get_metadata',{fileKey,...(nodeId?{nodeId}:{})})).filter(x=>x.type==='text').map(x=>x.text).join('\n');}
 async screenshot(fileKey,nodeId){const image=(await this.call('get_screenshot',{fileKey,nodeId})).find(x=>x.type==='image');if(!image?.data)throw Error(`Figma MCP не вернул PNG для ${nodeId}`);return Buffer.from(image.data,'base64');}
}

export function parseFigmaSelection(url){
 let parsed;try{parsed=new URL(String(url||''));}catch{throw Error('Вставьте ссылку Figma');}
 if(parsed.protocol!=='https:'||!['figma.com','www.figma.com'].includes(parsed.hostname))throw Error('Нужна ссылка figma.com');
 const match=/^\/(?:design|file)\/([A-Za-z0-9]+)/.exec(parsed.pathname);if(!match)throw Error('Нужна ссылка на файл Figma Design');
 const raw=parsed.searchParams.get('node-id'),nodeId=raw?.replace('-',':')||null;
 if(nodeId&&!/^\d+:\d+$/.test(nodeId))throw Error('Некорректный node-id Figma');
 return {fileKey:match[1],nodeId,url:parsed.href};
}

const attr=(line,key)=>new RegExp(`\\b${key}="([^"]*)"`).exec(line)?.[1];
const decode=s=>String(s||'').replace(/&(?:amp|quot|lt|gt|apos);/g,x=>({'&amp;':'&','&quot;':'"','&lt;':'<','&gt;':'>','&apos;':"'"}[x]));
export function framesFromMetadata(xml){
 const lines=String(xml).split(/\r?\n/),root=lines.find(line=>/^<(canvas|frame|section)\b/.test(line));if(!root)throw Error('Figma не вернула структуру страницы');
 const type=/<(canvas|frame|section)\b/.exec(root)[1];
 const frame=line=>({id:attr(line,'id'),name:decode(attr(line,'name')),width:Number(attr(line,'width')),height:Number(attr(line,'height'))});
 if(type==='frame')return [frame(root)];
 const result=[];let inSection=false;
 for(const line of lines.slice(lines.indexOf(root)+1)){
  if(/^<\/(canvas|section)>/.test(line))break;
  if(/^  <section\b/.test(line)){inSection=true;continue;}
  if(/^  <\/section>/.test(line)){inSection=false;continue;}
  if(/^  <frame\b/.test(line)||inSection&&/^    <frame\b/.test(line)){
   if(attr(line,'hidden')==='true')continue;
   const item=frame(line);if(item.id&&item.width>=240&&item.width<=2560&&item.height>=320)result.push(item);
  }
 }
 return result;
}

export async function importFigmaMcp({url,dir,onProgress=()=>{},client=new FigmaMcpClient()}){
 const target=parseFigmaSelection(url);if(!target.nodeId)throw Error('Скопируйте в Figma ссылку на конкретный фрейм или секцию с node-id');
 await client.connect();const xml=await client.metadata(target.fileKey,target.nodeId);if(/^<canvas\b/m.test(xml))throw Error('Ссылка ведёт на страницу Figma. Скопируйте ссылку на конкретный фрейм или секцию.');const frames=framesFromMetadata(xml);
 if(!frames.length)throw Error('В указанной странице Figma не найдены видимые экранные фреймы');
 if(frames.length>150)throw Error('В странице больше 150 экранов. Скопируйте ссылку на конкретный фрейм.');
 const items=[];for(const [index,frame] of frames.entries()){
  onProgress(`Figma: ${index+1} из ${frames.length} · ${frame.name}`);
  const bytes=await client.screenshot(target.fileKey,frame.id),id=randomUUID(),filename=id+'.png';
  if(bytes.length>30*1024*1024)throw Error('Экспортированный макет Figma больше 30 МБ');
  const info=await sharp(bytes,{limitInputPixels:40000000}).metadata();if(!info.width||!info.height)throw Error('Figma вернула пустой PNG');if(info.width<240||info.width>2560||info.height<320)throw Error('Выбранный фрейм Figma не похож на экран. Скопируйте ссылку на фрейм экрана.');
  await sharp(bytes).png().toFile(path.join(dir,filename));
  const link=new URL(target.url);link.searchParams.set('node-id',frame.id.replace(':','-'));
  items.push({id,filename,name:frame.name||`Фрейм ${frame.id}`,source:'figma',fileKey:target.fileKey,nodeId:frame.id,link:link.href,width:info.width,height:info.height});
 }
 return {items,failed:[],total:items.length};
}
