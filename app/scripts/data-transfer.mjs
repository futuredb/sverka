import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const exec=promisify(execFile);
const names=['state.json','studio.json','assets','videos','studio-reports'];
const appDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const defaultDataDir=()=>path.resolve(process.env.SVERKA_DATA_DIR||path.join(appDir,'data'));

async function exists(file){try{return await fs.stat(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}}

export async function exportData({dataDir=defaultDataDir(),archive}={}){
 dataDir=path.resolve(dataDir);
 archive=path.resolve(archive||path.join(appDir,'..','share',`sverka-data-${new Date().toISOString().slice(0,10)}.tar.gz`));
 if(archive.startsWith(dataDir+path.sep))throw Error('Архив должен находиться вне каталога данных');
 if(await exists(archive))throw Error(`Архив уже существует: ${archive}`);
 const available=[];for(const name of names)if(await exists(path.join(dataDir,name)))available.push(name);
 if(!available.includes('studio.json')&&!available.includes('state.json'))throw Error('В каталоге нет данных проектов');
 await fs.mkdir(path.dirname(archive),{recursive:true});
 try{await exec('tar',['-czf',archive,'-C',dataDir,...available],{timeout:300000});}catch(e){await fs.rm(archive,{force:true});throw e;}
 return {archive,files:available};
}

export async function importData({dataDir=defaultDataDir(),archive}={}){
 if(!archive)throw Error('Укажите путь к архиву данных');
 dataDir=path.resolve(dataDir);archive=path.resolve(archive);
 const {stdout:list}=await exec('tar',['-tzf',archive],{maxBuffer:8*1024*1024});
 const entries=list.split('\n').filter(Boolean);
 if(!entries.length)throw Error('Архив пуст');
 for(const entry of entries){const parts=entry.replace(/\/$/,'').split('/');if(!names.includes(parts[0])||parts.some(part=>!part||part==='.'||part==='..')||entry.includes('\\'))throw Error('Архив содержит посторонний или небезопасный путь');}
 const {stdout:details}=await exec('tar',['-tvzf',archive],{maxBuffer:8*1024*1024});
 if(details.split('\n').filter(Boolean).some(line=>!['-','d'].includes(line[0])))throw Error('Архив содержит ссылки или специальные файлы');
 await fs.mkdir(dataDir,{recursive:true});
 for(const name of names){const target=path.join(dataDir,name),info=await exists(target);if(info&&(info.isFile()||info.isDirectory()&&(await fs.readdir(target)).length))throw Error(`В каталоге уже есть ${name}; импортируйте в пустой каталог данных`);}
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-import-'));
 try{
  await exec('tar',['-xzf',archive,'-C',temp],{timeout:300000});
  for(const name of names){const source=path.join(temp,name),info=await exists(source);if(!info)continue;const target=path.join(dataDir,name);if(info.isDirectory()){await fs.mkdir(target,{recursive:true});for(const child of await fs.readdir(source))await fs.cp(path.join(source,child),path.join(target,child),{recursive:true,force:false,errorOnExist:true});}else await fs.copyFile(source,target,fs.constants.COPYFILE_EXCL);}
  return {dataDir,files:names.filter(name=>entries.some(entry=>entry===name||entry.startsWith(name+'/')))};
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [action,archive]=process.argv.slice(2);
 try{const result=action==='export'?await exportData({archive}):action==='import'?await importData({archive}):null;if(!result)throw Error('Использование: data-transfer.mjs export|import [путь-к-архиву]');console.log(JSON.stringify(result,null,2));}catch(e){console.error(e.message);process.exitCode=1;}
}
