import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {exportData,importData} from '../scripts/data-transfer.mjs';

test('workspace archive restores project data without OAuth credentials',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'sverka-transfer-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source'),target=path.join(root,'target'),archive=path.join(root,'backup.tar.gz');
 await fs.mkdir(path.join(source,'assets'),{recursive:true});await fs.mkdir(path.join(source,'oauth'));await fs.writeFile(path.join(source,'state.json'),'state');await fs.writeFile(path.join(source,'studio.json'),'projects');await fs.writeFile(path.join(source,'assets','screen.png'),'image');await fs.writeFile(path.join(source,'oauth','connections.enc'),'private-token');
 await exportData({dataDir:source,archive});
 await importData({dataDir:target,archive});
 assert.equal(await fs.readFile(path.join(target,'studio.json'),'utf8'),'projects');
 assert.equal(await fs.readFile(path.join(target,'assets','screen.png'),'utf8'),'image');
 await assert.rejects(fs.stat(path.join(target,'oauth')),{code:'ENOENT'});
 await assert.rejects(importData({dataDir:target,archive}),/уже есть studio.json|уже есть state.json/);
});
