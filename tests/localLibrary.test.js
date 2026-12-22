import test from 'node:test';
import assert from 'node:assert/strict';
import { localId, sidecars, isVideoFile, listLocalVideos } from '../src/localLibrary.js';
import { snapshotSession, restorePreset } from '../src/presets.js';
test('local video and matching chat share the filename stem',()=>{
 assert.deepEqual(sidecars('ぺいんと [abc].mp4'),{stem:'ぺいんと [abc]',chat:'ぺいんと [abc].live_chat.json',info:'ぺいんと [abc].info.json'});
 assert.equal(isVideoFile('video.webm'),true);
 assert.equal(isVideoFile('video.f137.mp4'),false);
 assert.equal(isVideoFile('video.mp4.part'),false);
});
test('list matches only explicit folder files',async()=>{
 const dir={async *entries(){yield ['a.mp4',{kind:'file'}];yield ['a.live_chat.json',{kind:'file'}];yield ['b.mp4',{kind:'directory'}];yield ['c.webm',{kind:'file'}];}};
 assert.deepEqual(await listLocalVideos(dir),[{filename:'a.mp4',hasChat:true},{filename:'c.webm',hasChat:false}]);
});
test('preset restore retains local archive identity independent of slot identity',()=>{
 const url='vcr-local:12345678-1234-1234-1234-123456789abc';
 const snapshot=snapshotSession({slots:[{id:'old',url,offset:0}],masterId:'old'},{old:100});
 const restored=restorePreset({session:snapshot},()=> 'new');
 assert.equal(restored.slots[0].url,url);
 assert.equal(localId(url),'12345678-1234-1234-1234-123456789abc');
 assert.equal(restored.positions.new,100);
});
