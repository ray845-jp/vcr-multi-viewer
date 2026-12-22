import test from 'node:test';
import assert from 'node:assert/strict';
import {moveEarlier,isDefaultTitle,displayName} from '../src/archiveControls.js';
test('move earlier preserves IDs, offsets and objects',()=>{
const a={id:'a',offset:0},b={id:'b',offset:10},c={id:'c',offset:-20};
const slots=[a,b,c];assert.deepEqual(moveEarlier(slots,'c'),[a,c,b]);assert.equal(moveEarlier(slots,'a'),slots);assert.deepEqual(slots,[a,b,c]);
});
test('automatic metadata does not replace manual names',()=>{
assert.equal(isDefaultTitle({title:'YouTube archive'}),true);
assert.equal(isDefaultTitle({title:'赤見かるび'}),false);
assert.equal(isDefaultTitle({title:'Twitch archive',titleManual:true}),false);
assert.equal(displayName(' ぺいんと '),'ぺいんと');
assert.equal(displayName('NA'),'');
});
