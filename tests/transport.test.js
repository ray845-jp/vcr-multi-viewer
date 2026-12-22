import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransport, captureOffsets } from '../src/transport.js';
test('native play and pause propagate to every ready player without echo',()=>{
 const calls=[]; const players=Object.fromEntries(['a','b','c'].map(id=>[id,{play:()=>calls.push(id+' play'),pause:()=>calls.push(id+' pause')}]));
 const sync=createTransport(()=>players,()=>{},()=>0);
 sync.native('a','play'); assert.deepEqual(calls,['b play','c play']);
 sync.native('b','play');sync.native('c','play');assert.equal(calls.length,2);
 sync.native('b','pause');assert.deepEqual(calls.slice(2),['a pause','c pause']);
 sync.mode(true);sync.native('a','play');assert.equal(calls.length,4);
 sync.mode(false);sync.group('play');assert.equal(calls.length,7);
 players.d={play:()=>calls.push('d play')};sync.ready('d');assert.equal(calls.at(-1),'d play');
});
test('calibration records offsets relative to master, including negative differences',()=>{
 const slots=['a','b','c'].map(id=>({id,url:id}));
 const players=Object.fromEntries([100,135,80].map((t,i)=>[slots[i].id,{getTime:()=>t,getState:()=>2}]));
 assert.deepEqual(captureOffsets(slots,players,'a').slots.map(s=>s.offset),[0,35,-20]);
 players.b.getState=()=>3;assert.throws(()=>captureOffsets(slots,players,'a'));
});
