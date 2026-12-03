import test from 'node:test';
import assert from 'node:assert/strict';
import {storyboardRows} from '../public/storyboard-model.js';

test('storyboard starts with every design and then shows implementation without a design',()=>{
 const project={referenceIds:['design-a','design-b'],frames:[{id:'capture-a',status:'confirmed',referenceId:'design-a'},{id:'capture-extra',status:'unmatched',referenceId:null}]};
 assert.deepEqual(storyboardRows(project),{designs:[{kind:'reference',referenceId:'design-a',frameId:'capture-a'},{kind:'reference',referenceId:'design-b',frameId:null}],extras:[{kind:'capture',frameId:'capture-extra'}]});
});

test('storyboard still shows designs before any implementation is available',()=>{
 assert.deepEqual(storyboardRows({referenceIds:['design-a'],frames:[]}),{designs:[{kind:'reference',referenceId:'design-a',frameId:null}],extras:[]});
});
