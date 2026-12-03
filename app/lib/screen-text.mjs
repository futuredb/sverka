import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec=promisify(execFile),cache=new Map();
const script=path.join(path.dirname(fileURLToPath(import.meta.url)),'screen-text.swift');

export async function recognizeScreens(paths){
 const unique=[...new Set(paths)],pending=unique.filter(file=>!cache.has(file));
 if(process.platform==='darwin')for(let offset=0;offset<pending.length;offset+=80){
  const batch=pending.slice(offset,offset+80);
  try{
   const {stdout}=await exec('swift',[script,...batch],{timeout:120000,maxBuffer:8*1024*1024,env:{...process.env,CLANG_MODULE_CACHE_PATH:path.join(os.tmpdir(),'sverka-clang-cache'),SWIFT_MODULECACHE_PATH:path.join(os.tmpdir(),'sverka-swift-cache')}});
   const result=JSON.parse(stdout);
   for(const file of batch)cache.set(file,String(result[file]||'').slice(0,6000));
  }catch(error){console.warn(`Распознавание текста экрана недоступно: ${error.message}`);for(const file of batch)cache.set(file,'');}
 }
 for(const file of pending)if(!cache.has(file))cache.set(file,'');
 return paths.map(file=>cache.get(file)||'');
}
