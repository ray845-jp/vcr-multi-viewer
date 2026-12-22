export function createTransport(getPlayers, onChange, clock = Date.now) {
  let editing = false, desired = null;
  const pending = new Map(), seeking = new Map();
  function command(id, action) {
    const p = getPlayers()[id];
    if (!p) return;
    pending.set(id, { action, until: clock() + 2200 });
    try { p[action](); } catch {}
  }
  return {
    mode(value) {
      editing = value; desired = null; pending.clear(); seeking.clear();
      onChange(false);
    },
    group(action, source) {
      if (editing) return;
      desired = action;
      onChange(action === 'play');
      for (const id of Object.keys(getPlayers())) if (id !== source) command(id, action);
    },
    native(id, action) {
      if (editing || !getPlayers()[id]) return;
      if ((seeking.get(id) || 0) > clock()) return;
      const expected = pending.get(id);
      if (expected) {
        if (expected.action === action) { pending.delete(id); return; }
        if (expected.until > clock()) return;
        pending.delete(id);
      }
      if (desired === action || (desired === null && action === 'pause')) return;
      this.group(action, id);
    },
    ready(id) { if (!editing && desired === 'play') command(id, 'play'); },
    remove(id) { pending.delete(id); seeking.delete(id); },
    seek(id) { seeking.set(id, clock() + 1800); },
  };
}

export function captureOffsets(slots, players, masterId) {
  const times = {};
  for (const slot of slots.filter(s => s.url)) {
    const p = players[slot.id];
    if (!p) throw new Error('すべての動画の読み込み完了を待ってください。');
    const state = p.getState();
    if (state === 1 || state === 3) throw new Error('すべての動画を一時停止し、シーク完了後に登録してください。');
    const t = p.getTime();
    if (!Number.isFinite(t) || t < 0) throw new Error('再生位置を取得できません。');
    times[slot.id] = t;
  }
  if (!Number.isFinite(times[masterId])) throw new Error('基準動画を選択してください。');
  return { times, slots: slots.map(s => Number.isFinite(times[s.id]) ? {...s, offset: times[s.id] - times[masterId]} : s) };
}
