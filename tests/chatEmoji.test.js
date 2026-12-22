import test from 'node:test';
import assert from 'node:assert/strict';
import { youtubeParts, parseTwitchReplay, createShortcodeMap, replaceShortcodes, chatAuthor, safeEmoteURL } from '../src/chatEmoji.js';
test('standard emoji and YouTube name prefix',()=>{
 const map=createShortcodeMap([{unified:'1F62D',short_names:['sob'],name:'LOUDLY CRYING FACE'},{unified:'1F389',short_names:['tada'],name:'PARTY POPPER'}]);
 assert.equal(replaceShortcodes(':loudly_crying_face::party_popper:',map),'😭🎉');
 assert.equal(chatAuthor('@abc','youtube'),'abc');assert.equal(chatAuthor('@abc','twitch'),'@abc');
});
test('YouTube custom images and Unicode are retained',()=>{
 const parts=youtubeParts({runs:[{text:'hi'},{emoji:{emojiId:'😭',shortcuts:[':sob:']}},{emoji:{isCustomEmoji:true,shortcuts:[':ganbare:'],image:{thumbnails:[{url:'https://yt3.ggpht.com/abc'}]}}}]});
 assert.equal(parts[1].text,'😭');assert.equal(parts[2].src,'https://yt3.ggpht.com/abc');assert.equal(safeEmoteURL('https://evil.example/x'),'');
});
test('Twitch fragment IDs and legacy compatibility',()=>{
 const rows=parseTwitchReplay({comments:[{content_offset_seconds:1,commenter:{display_name:'abc'},message:{body:'Kappa',fragments:[{text:'Kappa',emoticon:{emoticon_id:'25'}}]}}]});
 assert.ok(rows[0].parts[0].src.includes('/25/'));assert.equal(rows[0].emojiVersion,1);
 const old=[{time:1,body:'hello'}];assert.equal(parseTwitchReplay(old),old);
});
