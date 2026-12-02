import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {importPixso,parsePixsoUrl} from '../lib/pixso.mjs';

test('Pixso page and layer links are distinguished',()=>{
 const page=parsePixsoUrl('https://pixso.net/app/design/FiVwzLExRTf-ogb1rSVWzQ?file_type=10&page-id=73%3A1');
 assert.equal(page.pageId,'73:1');assert.equal(page.itemId,null);
 const layer=parsePixsoUrl('https://pixso.net/app/design/key?page-id=73%3A1&item-id=76%3A64095');
 assert.equal(layer.itemId,'76:64095');
 assert.throws(()=>parsePixsoUrl('http://127.0.0.1/app/design/key'),/pixso/);
});

test('Pixso import exports visible frames as project-ready references',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-pixso-test-'));
 try{
  const png=await sharp({create:{width:375,height:812,channels:3,background:'#eee'}}).png().toBuffer();
  const calls=[],client={connect:async()=>{},frames:async page=>{calls.push(page);return [{pageId:page,pageName:'Новая концепция',id:'76:64095',name:'Платежи'}];},exportPng:async id=>{calls.push(id);return png;}};
  const result=await importPixso({url:'https://pixso.net/app/design/key?page-id=73%3A1',dir,client});
  assert.equal(result.count,1);assert.deepEqual(calls,['73:1','76:64095']);
  assert.equal(result.items[0].source,'pixso');assert.equal(result.items[0].width,375);
  assert.match(result.items[0].link,/item-id=76%3A64095/);
  assert.ok((await fs.stat(path.join(dir,result.items[0].filename))).size>0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
