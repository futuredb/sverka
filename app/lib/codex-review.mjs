import {execFile} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {existsSync} from 'node:fs';

function run(command,args,options){return new Promise((resolve,reject)=>{const child=execFile(command,args,options,(error,stdout,stderr)=>{if(error){error.stderr=stderr;reject(error);}else resolve({stdout,stderr});});child.stdin.end();});}
const macCodex='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const bin=()=>process.env.SVERKA_CODEX_BIN||(process.platform==='darwin'&&existsSync(macCodex)?macCodex:'codex');
const schema={
 type:'object',additionalProperties:false,
 properties:{
  summary:{type:'string'},
  conclusion:{type:'string',enum:['issues','none','uncertain']},
  issues:{type:'array',items:{type:'object',additionalProperties:false,properties:{
   title:{type:'string'},message:{type:'string'},severity:{type:'string',enum:['high','medium','low']},
   x:{type:'number'},y:{type:'number'},width:{type:'number'},height:{type:'number'}
  },required:['title','message','severity','x','y','width','height']}}
 },required:['summary','conclusion','issues']
};

export async function codexStatus(){
 try{const {stdout,stderr}=await run(bin(),['login','status'],{timeout:10000,maxBuffer:100000});const loggedIn=/Logged in/i.test(stdout+stderr);return {available:loggedIn,message:loggedIn?'Codex подключён через ChatGPT':'Войдите в Codex CLI: codex login'};}
 catch{return {available:false,message:'Codex CLI не найден или вход не выполнен. Запустите codex login.'};}
}

export async function reviewWithCodex({design,capture,width,height,variableProducts=false}){
 const dir=await mkdtemp(path.join(os.tmpdir(),'sverka-codex-'));
 try{
  const designPath=path.join(dir,'design.png'),capturePath=path.join(dir,'capture.png');
  const schemaPath=path.join(dir,'schema.json'),outputPath=path.join(dir,'result.json');
  await Promise.all([writeFile(designPath,design),writeFile(capturePath,capture),writeFile(schemaPath,JSON.stringify(schema))]);
  const prompt=`Ты проводишь визуальное ревью пары экранов. Первое вложенное изображение — макет, второе — реализация. Анализируй только эти два изображения. Не открывай другие файлы и не запускай команды. Размер общей области ${width} × ${height} px. Найди до 12 самых заметных отличий интерфейса: расположение, размеры, отступы, оформление, текст и отсутствующие элементы. ${variableProducts?'Названия, фото, цены и описания товаров могут быть другими; оценивай их геометрию и оформление, не содержимое.':'Содержимое товаров сравнивай осторожно: разные данные и состояния сами по себе не доказывают дефект.'} Не называй предположение доказанным дефектом. Не оценивай логику и невидимые состояния. Для каждого замечания дай короткое название, объяснение и прямоугольник на ВТОРОМ изображении в пикселях. При сомнении выбери conclusion=uncertain. Не выдавай разрешение на релиз. Ответь по-русски в заданной JSON-схеме.`;
  await run(bin(),['exec',prompt,'--ephemeral','--ignore-user-config','--ignore-rules','--sandbox','read-only','--skip-git-repo-check','-C',dir,'--output-schema',schemaPath,'-o',outputPath,'-i',designPath,'-i',capturePath],{cwd:dir,timeout:180000,maxBuffer:2_000_000});
  const raw=JSON.parse(await readFile(outputPath,'utf8'));
  if(!['issues','none','uncertain'].includes(raw.conclusion)||!Array.isArray(raw.issues))throw new Error('Некорректный ответ Codex');
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,Number.isFinite(n)?Math.round(n):min));
  const issues=raw.issues.slice(0,12).map((i,n)=>{
   const x=clamp(i.x,0,width-1),y=clamp(i.y,0,height-1);
   return {id:`codex-${n}`,title:String(i.title||'Возможное отличие').slice(0,120),message:String(i.message||'Проверьте эту область.').slice(0,1000),severity:['high','medium','low'].includes(i.severity)?i.severity:'medium',rect:{x,y,width:clamp(i.width,1,width-x),height:clamp(i.height,1,height-y)}};
  });
  return {provider:'Codex CLI',conclusion:issues.length?'issues':raw.conclusion==='issues'?'uncertain':raw.conclusion,summary:String(raw.summary||'').slice(0,1200),issues};
 }catch(error){
  if(process.env.SVERKA_CODEX_DEBUG==='1')console.error('Codex CLI:',String(error.stderr||error.message).slice(-3000));
  if(error.code==='ENOENT')throw new Error('Codex CLI не найден. Установите Codex или задайте SVERKA_CODEX_BIN.');
  if(error.killed)throw new Error('Codex не ответил за 3 минуты. Повторите проверку.');
  throw new Error('ИИ-проверка не завершилась. Проверьте вход командой codex login status и попробуйте снова.');
 }finally{await rm(dir,{recursive:true,force:true});}
}
