import test from 'node:test';
import assert from 'node:assert/strict';
import {assignPairs,textSimilarities} from '../lib/matching.mjs';

test('global assignment resolves competing screen candidates without reusing a capture',()=>{
 const matches=assignPairs(['design-a','design-b'],['capture-x','capture-y'],[
  {referenceId:'design-a',frameId:'capture-x',score:95,confident:true},
  {referenceId:'design-a',frameId:'capture-y',score:94,confident:true},
  {referenceId:'design-b',frameId:'capture-x',score:94,confident:true},
  {referenceId:'design-b',frameId:'capture-y',score:80,confident:true}
 ]);
 assert.deepEqual(matches.map(x=>[x.referenceId,x.frameId]).sort(),[['design-a','capture-y'],['design-b','capture-x']]);
});

test('screen text similarity rewards shared state labels across different characters',()=>{
 const texts=['РЭКС Выбери как я буду выглядеть добавь детали внешности','ЛЕОН Выбери как я буду выглядеть добавь детали внешности','ЛЕОН Настройки персонажа Оживить персонажа'];
 const scores=textSimilarities(texts);
 assert.ok(scores[0][1]>scores[0][2]);
 assert.ok(scores[0][1]<=1);
});
