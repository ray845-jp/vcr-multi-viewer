import test from 'node:test';
import assert from 'node:assert/strict';
import { readSession, writeSession, STORE_KEY } from '../src/session.js';
import { parseChatReplay, messagesAt } from '../src/chatReplay.js';
import { loadPlayerApi } from '../src/playerApi.js';

test('migrates previous URL and offset storage without losing registrations', () => {
  const slots = [{ id: 'twitch', url: 'https://www.twitch.tv/videos/1234', offset: 0 }, { id: 'youtube', url: 'https://youtu.be/abcdefghijk', offset: 11 }];
  let data = JSON.stringify({ slots, masterId: 'twitch' });
  const storage = { getItem: k => k === STORE_KEY ? data : null, setItem: (k, v) => { assert.equal(k, STORE_KEY); data = v; } };
  const restored = readSession(storage);
  assert.deepEqual(restored.slots, slots);
  assert.equal(restored.masterId, 'twitch');
  writeSession(storage, { ...restored, chatSlotId: 'youtube', chatVisible: false, positions: { twitch: 11529, youtube: 11540 } });
  const reloaded = readSession(storage);
  assert.equal(reloaded.chatSlotId, 'youtube');
  assert.equal(reloaded.chatVisible, false);
  assert.deepEqual(reloaded.positions, { twitch: 11529, youtube: 11540 });
  assert.deepEqual(reloaded.slots, slots);
});

function replayLine(time, id, text) {
  return JSON.stringify({ replayChatItemAction: { videoOffsetTimeMsec: String(time * 1000), actions: [
    { addChatItemAction: { item: { liveChatTextMessageRenderer: {
      id, authorName: { simpleText: 'viewer' }, message: { runs: [{ text }, { emoji: { shortcuts: [':wave:'] } }] }
    } } } }
  ] } });
}
test('parses yt-dlp JSONL and filters messages using the selected video timestamp', () => {
  const rows = parseChatReplay([replayLine(30, 'b', 'later'), replayLine(10, 'a', 'first'), replayLine(10, 'a', 'duplicate'), '{}'].join('\n'));
  assert.equal(rows.length, 2);
  assert.deepEqual(messagesAt(rows, 5), []);
  assert.equal(messagesAt(rows, 10)[0].body, 'first:wave:');
  assert.equal(messagesAt(rows, 30).length, 2);
  assert.equal(messagesAt(rows, 15).length, 1);
  assert.throws(() => parseChatReplay('{}'), /チャットメッセージ/);
});

test('concurrent YouTube players wait for real API readiness, not bootstrap load', async () => {
  let ready = false;
  let scriptCount = 0;
  let script;
  globalThis.window = {};
  globalThis.document = {
    scripts: [],
    createElement() {
      script = new EventTarget();
      script.remove = () => {};
      return script;
    },
    head: { appendChild(s) {
      scriptCount++;
      s.isConnected = true;
      document.scripts.push(s);
      setTimeout(() => s.dispatchEvent(new Event('load')), 5);
      setTimeout(() => { ready = true; window.onYouTubeIframeAPIReady(); }, 40);
    } },
  };
  try {
    const first = loadPlayerApi('https://www.youtube.com/iframe_api', () => ready, 'onYouTubeIframeAPIReady');
    const second = loadPlayerApi('https://www.youtube.com/iframe_api', () => ready, 'onYouTubeIframeAPIReady');
    assert.equal(first, second);
    await Promise.all([first, second]);
    assert.equal(ready, true);
    assert.equal(scriptCount, 1);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});
