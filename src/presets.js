export const KEY = "vcr-multi-viewer-presets-v1";

export function snapshotSession(session, positions) {
  const slots = session.slots.filter(s=>typeof s.url==='string' && s.url.trim()).slice(0,9).map(s=>({...s}));
  if (!slots.length) throw new Error('保存する動画を追加してください。');
  const contains = id=>slots.some(s=>s.id===id);
  return { slots, masterId:contains(session.masterId)?session.masterId:slots[0].id,
    chatSlotId:contains(session.chatSlotId)?session.chatSlotId:slots[0].id, chatVisible:session.chatVisible!==false,
    positions:Object.fromEntries(slots.map(s=>[s.id, Number.isFinite(positions[s.id])&&positions[s.id]>=0?positions[s.id]:0])) };
}

export function readPresets(storage) {
  const raw=storage.getItem(KEY);
  if(raw===null) return [];
  const value=JSON.parse(raw);
  if(!Array.isArray(value)||value.some(p=>!p||typeof p.id!=='string'||typeof p.name!=='string'||!Array.isArray(p.session?.slots)||!p.session.slots.length||p.session.slots.some(s=>!s||typeof s.id!=='string'||typeof s.url!=='string'||!s.url))) throw new Error('保存一覧のデータが不正です。');
  return value;
}

export function writePresets(storage, presets) {
  storage.setItem(KEY, JSON.stringify(presets));
}

export function restorePreset(preset, newId=()=>crypto.randomUUID()) {
  const saved=snapshotSession(preset.session,preset.session.positions||{});
  const ids=new Map(saved.slots.map(s=>[s.id,newId()]));
  return {slots:saved.slots.map(s=>({...s,id:ids.get(s.id)})),
    masterId:ids.get(saved.masterId),chatSlotId:ids.get(saved.chatSlotId),
    chatVisible:saved.chatVisible,positions:Object.fromEntries(Object.entries(saved.positions).map(([id,t])=>[ids.get(id),t]))};
}
