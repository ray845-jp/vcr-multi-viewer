import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotSession, readPresets, writePresets, restorePreset } from '../src/presets.js';
test('named snapshots preserve settings and use fresh player IDs without changing the archive URLs',()=>{
  let raw=null;
  const storage={getItem:()=>raw,setItem:(k,v)=>{raw=v}};
  const current={slots:[{id:'a',url:'https://youtu.be/abcdefghijk',offset:0,volume:80,muted:false},{id:'b',url:'https://www.twitch.tv/videos/1234',offset:-31,muted:true}],masterId:'a',chatSlotId:'b',chatVisible:false};
  const positions={a:1000,b:969};
  const session=snapshotSession(current,positions);
  writePresets(storage,[{id:'one',name:'VCR3日目',session}]);
  current.slots[0].offset=999;positions.a=0;
  const p=readPresets(storage)[0];let i=0;
  const loaded=restorePreset(p,()=> 'new'+(++i));
  assert.deepEqual(loaded.slots.map(s=>s.offset),[0,-31]);
  assert.deepEqual(loaded.slots.map(s=>s.url),current.slots.map(s=>s.url));
  assert.deepEqual(loaded.positions,{new1:1000,new2:969});
  assert.equal(loaded.masterId,'new1');assert.equal(loaded.chatSlotId,'new2');
  assert.equal(loaded.chatVisible,false);assert.equal(loaded.slots[0].volume,80);
  assert.equal(p.session.slots[0].id,'a');
});
test('empty views are rejected and a corrupt preset store cannot be read as an empty list',()=>{
 assert.throws(()=>snapshotSession({slots:[{url:''}]},{}));
 assert.throws(()=>readPresets({getItem:()=>'{invalid'}));
});
