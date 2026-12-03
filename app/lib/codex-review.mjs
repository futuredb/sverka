import {execFile} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {comparisonBoard} from './comparison-board.mjs';

function run(command,args,options){return new Promise((resolve,reject)=>{const child=execFile(command,args,options,(error,stdout,stderr)=>{if(error){error.stderr=stderr;reject(error);}else resolve({stdout,stderr});});child.stdin.end();});}
const macCodex='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const bin=()=>process.env.SVERKA_CODEX_BIN||(process.platform==='darwin'&&existsSync(macCodex)?macCodex:'codex');
export function reviewCacheKey({design,capture,variableProducts=false}){
 return createHash('sha256').update('sverka-codex-v3\0').update(variableProducts?'1\0':'0\0').update(design).update('\0').update(capture).digest('hex');
}
function tokenUsage(output){
 const completed=output.split('\n').flatMap(line=>{try{const event=JSON.parse(line);return event.type==='turn.completed'?[event]:[];}catch{return [];}}).at(-1);
 const usage=completed?.usage;if(!usage||!Number.isFinite(usage.input_tokens)||!Number.isFinite(usage.output_tokens))return null;
 return {inputTokens:usage.input_tokens,cachedInputTokens:Number.isFinite(usage.cached_input_tokens)?usage.cached_input_tokens:0,outputTokens:usage.output_tokens};
}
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
  const designPath=path.join(dir,'design.png'),capturePath=path.join(dir,'capture.png'),boardPath=path.join(dir,'comparison.png');
  const schemaPath=path.join(dir,'schema.json'),outputPath=path.join(dir,'result.json');
  const board=await comparisonBoard(design,capture);
  await Promise.all([writeFile(designPath,design),writeFile(capturePath,capture),writeFile(boardPath,board),writeFile(schemaPath,JSON.stringify(schema))]);
  const prompt=`Сравни изображения: 1 — макет, 2 — реализация, 3 — оба экрана рядом. Общая область первых двух ${width} × ${height} px; координаты замечаний указывай только по изображению 2, не по уменьшенной общей картинке. Сначала проверь, что это один и тот же экран и состояние; если нет — заключение uncertain, не превращай различия состояний в дефекты. Затем проверь композицию целиком и важные мелкие детали: отсутствующие элементы, геометрию, типографику, цвета, изображения и текст. Найди до 6 главных подтверждаемых отличий. ${variableProducts?'Товары могут отличаться: сравни их расположение и стиль, не содержимое.':'Разные данные сами по себе не доказывают дефект.'} Для каждого замечания назови наблюдаемое отличие макета и реализации, его влияние и конкретное исправление; дай прямоугольник на изображении 2. Не выдавай предположения о CSS или шрифте за точный замер по растру. Не анализируй скрытые состояния и не разрешай релиз. Если данных недостаточно, выбери uncertain и объясни пробел в summary. Ответь по-русски по JSON-схеме. Не открывай файлы и не запускай команды.`;
  const {stdout}=await run(bin(),['exec',prompt,'--ephemeral','--ignore-user-config','--ignore-rules','-c','model_reasoning_effort="low"','--sandbox','read-only','--skip-git-repo-check','--json','-C',dir,'--output-schema',schemaPath,'-o',outputPath,'-i',designPath,'-i',capturePath,'-i',boardPath],{cwd:dir,timeout:180000,maxBuffer:2_000_000});
  const raw=JSON.parse(await readFile(outputPath,'utf8'));
  if(!['issues','none','uncertain'].includes(raw.conclusion)||!Array.isArray(raw.issues))throw new Error('Некорректный ответ Codex');
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,Number.isFinite(n)?Math.round(n):min));
  const issues=raw.issues.slice(0,6).map((i,n)=>{
   const x=clamp(i.x,0,width-1),y=clamp(i.y,0,height-1);
   return {id:`codex-${n}`,title:String(i.title||'Возможное отличие').slice(0,120),message:String(i.message||'Проверьте эту область.').slice(0,1000),severity:['high','medium','low'].includes(i.severity)?i.severity:'medium',rect:{x,y,width:clamp(i.width,1,width-x),height:clamp(i.height,1,height-y)}};
  });
  return {provider:'Codex CLI',conclusion:issues.length?'issues':raw.conclusion==='issues'?'uncertain':raw.conclusion,summary:String(raw.summary||'').slice(0,600),issues,usage:tokenUsage(stdout)};
 }catch(error){
  if(process.env.SVERKA_CODEX_DEBUG==='1')console.error('Codex CLI:',String(error.stderr||error.message).slice(-3000));
  if(error.code==='ENOENT')throw new Error('Codex CLI не найден. Установите Codex или задайте SVERKA_CODEX_BIN.');
  if(error.killed)throw new Error('Codex не ответил за 3 минуты. Повторите проверку.');
  throw new Error('ИИ-проверка не завершилась. Проверьте вход командой codex login status и попробуйте снова.');
 }finally{await rm(dir,{recursive:true,force:true});}
}
