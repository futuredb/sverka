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

test('Figma MCP page link cannot expand into every frame',async()=>{
 const client={connect:async()=>{},metadata:async()=>'<canvas id="1:1" name="Page">\n  <frame id="2:2" name="First" width="393" height="852" />\n  <frame id="2:3" name="Second" width="393" height="852" />\n</canvas>',screenshot:async()=>{throw Error('unexpected screenshot');}};
 await assert.rejects(importFigmaMcp({url:'https://www.figma.com/design/abc123/Page?node-id=1-1',dir:os.tmpdir(),client}),/конкретный фрейм/i);
});

test('Figma API exports only the frame named by node-id',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-figma-scope-')),originalFetch=globalThis.fetch,calls=[];
 try{
  const png=await sharp({create:{width:393,height:852,channels:3,background:'#eee'}}).png().toBuffer();
  const document={type:'DOCUMENT',children:[{id:'1:1',type:'CANVAS',name:'Page',children:[{id:'2:2',type:'FRAME',name:'Chosen',absoluteBoundingBox:{x:0,y:0,width:393,height:852}},{id:'2:3',type:'FRAME',name:'Other',absoluteBoundingBox:{x:400,y:0,width:393,height:852}}]}]};
  globalThis.fetch=async value=>{const url=String(value);calls.push(url);if(url.includes('/files/'))return new Response(JSON.stringify({document,version:'v1'}));if(url.includes('/images/')){assert.equal(new URL(url).searchParams.get('ids'),'2:2');return new Response(JSON.stringify({images:{'2:2':'https://example.test/chosen.png'}}));}if(url==='https://example.test/chosen.png')return new Response(png);throw Error('unexpected URL '+url);};
  await assert.rejects(importFigma({url:'https://www.figma.com/design/key/Page?node-id=1-1',token:'test',dir}),/конкретный фрейм/i);
  assert.equal(calls.filter(x=>x.includes('/images/')).length,0);
  const result=await importFigma({url:'https://www.figma.com/design/key/Page?node-id=2-2',token:'test',dir});
  assert.deepEqual(result.items.map(x=>x.nodeId),['2:2']);
  assert.equal(calls.filter(x=>x.includes('/images/')).length,1);
 }finally{globalThis.fetch=originalFetch;await fs.rm(dir,{recursive:true,force:true});}
});
