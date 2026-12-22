export function moveEarlier(slots,id) {
  const i=slots.findIndex(s=>s.id===id);
  if(i<1)return slots;
  const next=slots.slice();
  [next[i-1],next[i]]=[next[i],next[i-1]];
  return next;
}

export function isDefaultTitle(slot) {
  return !slot.titleManual && (!slot.title?.trim() || /^(YouTube|Twitch) archive$/i.test(slot.title.trim()));
}

export function displayName(raw) {
  if(typeof raw!=='string')return '';
  const name=raw.trim().replace(/\s+/g,' ');
  if(!name || name==='NA' || name==='None')return '';
  return name.slice(0,160);
}
