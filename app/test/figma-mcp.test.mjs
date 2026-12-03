import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {framesFromMetadata,importFigmaMcp,parseFigmaSelection} from '../lib/figma-mcp.mjs';
import {importFigma} from '../lib/figma.mjs';

test('Figma link selects a page or a frame without a separate page field',()=>{
 const link=parseFigmaSelection('https://www.figma.com/design/wJJboLK2hkSR6ARVoWH53R/Маскот?node-id=329-1606');
 assert.equal(link.nodeId,'329:1606');
 const xml='<canvas id="329:1606" name="Page">\n  <frame id="1:2" name="Screen" width="393" height="852" />\n  <frame id="1:3" name="Tiny" width="10" height="10" />\n</canvas>';
 assert.deepEqual(framesFromMetadata(xml),[{id:'1:2',name:'Screen',width:393,height:852}]);
 assert.deepEqual(framesFromMetadata('<frame id="1:2" name="Screen" width="393" height="852" />'),[{id:'1:2',name:'Screen',width:393,height:852}]);
});

test('Figma MCP import saves the selected frame image',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-figma-mcp-'));
 try{
  const png=await sharp({create:{width:393,height:852,channels:3,background:'#eee'}}).png().toBuffer();
  const client={connect:async()=>{},metadata:async()=>'<frame id="490:17746" name="Настройка" width="393" height="852" />',screenshot:async()=>png};
  const result=await importFigmaMcp({url:'https://www.figma.com/design/wJJboLK2hkSR6ARVoWH53R/Маскот?node-id=490-17746',dir,client});
  assert.equal(result.items.length,1);assert.equal(result.items[0].name,'Настройка');
  assert.equal(result.items[0].width,393);assert.match(result.items[0].link,/node-id=490-17746/);
  assert.ok((await fs.stat(path.join(dir,result.items[0].filename))).size>0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('Figma MCP page link imports the visible frames on that page',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-figma-page-'));
 try{
  const png=await sharp({create:{width:393,height:852,channels:3,background:'#eee'}}).png().toBuffer(),screens=[];
  const client={connect:async()=>{},metadata:async()=>'<canvas id="1:1" name="Page">\n  <frame id="2:2" name="First" width="393" height="852" />\n  <frame id="2:3" name="Second" width="393" height="852" />\n</canvas>',screenshot:async(_key,id)=>{screens.push(id);return png;}};
  const result=await importFigmaMcp({url:'https://www.figma.com/design/abc123/Page?node-id=1-1',dir,client});
  assert.deepEqual(screens,['2:2','2:3']);assert.deepEqual(result.items.map(x=>x.nodeId),screens);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('Figma MCP restores long page frames reduced to 1024 px by screenshot export',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-figma-scaled-'));
 try{
  const png=await sharp({create:{width:236,height:1024,channels:3,background:'#eee'}}).png().toBuffer();
  const client={connect:async()=>{},metadata:async()=>'<canvas id="866:5931" name="Сверка">\n  <frame id="866:7061" name="Стиль общения" width="353" height="1536" />\n</canvas>',screenshot:async()=>png};
  const result=await importFigmaMcp({url:'https://www.figma.com/design/wJJboLK2hkSR6ARVoWH53R/Маскот?node-id=866-5931',dir,client});
  assert.deepEqual(result.items.map(({nodeId,width,height})=>({nodeId,width,height})),[{nodeId:'866:7061',width:353,height:1536}]);
  const exported=await sharp(path.join(dir,result.items[0].filename)).metadata();
  assert.equal(exported.width,353);assert.equal(exported.height,1536);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('Figma API imports a selected page or only the selected frame',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-figma-scope-')),originalFetch=globalThis.fetch,calls=[];
 try{
  const png=await sharp({create:{width:393,height:852,channels:3,background:'#eee'}}).png().toBuffer();
  const document={type:'DOCUMENT',children:[{id:'1:1',type:'CANVAS',name:'Page',children:[{id:'2:2',type:'FRAME',name:'Chosen',absoluteBoundingBox:{x:0,y:0,width:393,height:852}},{id:'2:3',type:'FRAME',name:'Other',absoluteBoundingBox:{x:400,y:0,width:393,height:852}}]}]};
  globalThis.fetch=async value=>{const url=String(value);calls.push(url);if(url.includes('/files/'))return new Response(JSON.stringify({document,version:'v1'}));if(url.includes('/images/'))return new Response(JSON.stringify({images:{'2:2':'https://example.test/chosen.png','2:3':'https://example.test/chosen.png'}}));if(url==='https://example.test/chosen.png')return new Response(png);throw Error('unexpected URL '+url);};
  const page=await importFigma({url:'https://www.figma.com/design/key/Page?node-id=1-1',token:'test',dir});
  assert.deepEqual(page.items.map(x=>x.nodeId),['2:2','2:3']);
  assert.equal(new URL(calls.find(x=>x.includes('/images/'))).searchParams.get('ids'),'2:2,2:3');
  const result=await importFigma({url:'https://www.figma.com/design/key/Page?node-id=2-2',token:'test',dir});
  assert.deepEqual(result.items.map(x=>x.nodeId),['2:2']);
  assert.equal(new URL(calls.filter(x=>x.includes('/images/')).at(-1)).searchParams.get('ids'),'2:2');
 }finally{globalThis.fetch=originalFetch;await fs.rm(dir,{recursive:true,force:true});}
});
