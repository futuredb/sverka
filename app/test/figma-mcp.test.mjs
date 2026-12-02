import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {framesFromMetadata,importFigmaMcp,parseFigmaSelection} from '../lib/figma-mcp.mjs';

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
