import { youtubeParts } from './chatEmoji.js';

// yt-dlp's .live_chat.json is newline-delimited JSON (one replay action per line).
const getText = value => typeof value === 'string' ? value : value?.simpleText ??
  value?.runs?.map(run => run.text ?? run.emoji?.shortcuts?.[0] ?? run.emoji?.emojiId ?? '').join('') ?? '';
export function parseChatReplay(text) {
  const messages = [];
  const seen = new Set();
  function read(entry) {
    if (Array.isArray(entry)) { entry.forEach(read); return; }
    const action = entry?.replayChatItemAction;
    if (!action) {
      if (Array.isArray(entry?.actions)) entry.actions.forEach(read);
      return;
    }
    const time = Number(action.videoOffsetTimeMsec) / 1000;
    if (!Number.isFinite(time)) return;
    for (const itemAction of action.actions ?? []) {
      const item = itemAction.addChatItemAction?.item;
      const data = item?.liveChatTextMessageRenderer ?? item?.liveChatPaidMessageRenderer ??
        item?.liveChatMembershipItemRenderer ?? item?.liveChatPaidStickerRenderer;
      if (!data || (data.id && seen.has(data.id))) continue;
      const author = getText(data.authorName);
      const body = getText(data.message) || getText(data.headerSubtext) ||
        getText(data.sticker?.accessibility?.accessibilityData?.label);
      const donation = getText(data.purchaseAmountText);
      if (!author || (!body && !donation)) continue;
      if (data.id) seen.add(data.id);
      const value = data.message || data.headerSubtext;
      const parts = youtubeParts(value);
      messages.push({ time, author, body, donation, ...(value?.runs?.some(r=>r.emoji) && parts.length ? {parts} : {}) });
    }
  }
  const source = text.replace(/^\uFEFF/, '').trim();
  try { read(JSON.parse(source)); }
  catch {
    for (const line of source.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { read(JSON.parse(line)); } catch {}
    }
  }
  if (!messages.length) throw new Error('チャットメッセージが見つかりません。yt-dlpの .live_chat.json を指定してください。');
  messages.sort((a, b) => a.time - b.time);
  messages[0].emojiVersion=1;
  return messages;
}
export function messagesAt(messages, time, limit = 120) {
  let low = 0, high = messages.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (messages[mid].time <= time) low = mid + 1;
    else high = mid;
  }
  return messages.slice(Math.max(0, low - limit), low);
}
function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('vcr-multi-viewer-chat', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('archives');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function transact(mode, operation) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('archives', mode);
      const req = operation(tx.objectStore('archives'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('チャット保存エラー'));
    });
  } finally { db.close(); }
}
export const loadChat = id => transact('readonly', store => store.get(id));
export const saveChat = (id, messages) => transact('readwrite', store => store.put(messages, id));
export const deleteChat = id => transact('readwrite', store => store.delete(id));
