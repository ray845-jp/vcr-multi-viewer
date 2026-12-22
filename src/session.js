export const STORE_KEY = 'vcr-multi-viewer-v1';
export const blankSlot = () => ({ id: crypto.randomUUID(), url: '', title: '', offset: 0, muted: true, volume: 70 });
export function readSession(storage) {
  try {
    const saved = JSON.parse((storage ?? globalThis.localStorage).getItem(STORE_KEY));
    if (Array.isArray(saved?.slots)) {
      const slots = saved.slots.filter(s => s && typeof s.url === 'string' && typeof s.id === 'string').slice(0, 9);
      const contains = id => slots.some(s => s.id === id);
      const positions = {};
      for (const s of slots) {
        const t = saved.positions?.[s.id];
        if (Number.isFinite(t) && t >= 0) positions[s.id] = t;
      }
      return { slots, masterId: contains(saved.masterId) ? saved.masterId : slots[0]?.id ?? null,
        chatSlotId: contains(saved.chatSlotId) ? saved.chatSlotId : slots[0]?.id ?? null,
        chatVisible: saved.chatVisible !== false, positions };
    }
  } catch {}
  return { slots: [blankSlot()], masterId: null, chatSlotId: null, chatVisible: true, positions: {} };
}
export function writeSession(storage, state) {
  storage.setItem(STORE_KEY, JSON.stringify(state));
}
