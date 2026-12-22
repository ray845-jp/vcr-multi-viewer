export function safeEmoteURL(raw) {
  if(typeof raw!=='string')return '';
  const url=raw.startsWith('//')?'https:'+raw:raw;
  return /^https:\/\/(?:yt3\.ggpht\.com|yt3\.googleusercontent\.com|yt4\.ggpht\.com|www\.youtube\.com|www\.gstatic\.com|i\.ytimg\.com|s\.ytimg\.com|static-cdn\.jtvnw\.net)\/[^\s\\]*$/i.test(url)?url:'';
}

export function youtubeParts(value) {
  if(!Array.isArray(value?.runs))return [];
  return value.runs.map(run=>{
    const e=run.emoji;
    if(!e)return {text:run.text??''};
    const label=e.shortcuts?.[0]||e.image?.accessibility?.accessibilityData?.label||e.emojiId||'絵文字';
    const id=e.emojiId||'';
    if(!e.isCustomEmoji && /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(id))return {text:id};
    const urls=e.image?.thumbnails||[];
    const src=safeEmoteURL(urls.at(-1)?.url||urls[0]?.url||'');
    return src?{text:label,src}:{text:label};
  });
}

export function parseTwitchReplay(raw) {
  const source=typeof raw==='string'?JSON.parse(raw):raw;
  if(Array.isArray(source))return source;
  if(!Array.isArray(source?.comments))throw new Error('TwitchのチャットJSONを認識できません。');
  const rows=source.comments.map(c=>{
    const msg=c.message||{};
    const parts=Array.isArray(msg.fragments)?msg.fragments.map(f=>{
      const id=String(f.emoticon?.emoticon_id??'');
      const text=f.text||'';
      return /^[A-Za-z0-9_-]+$/.test(id)?{text,src:'https://static-cdn.jtvnw.net/emoticons/v2/'+id+'/default/dark/2.0'}:{text};
    }):[];
    return {time:Number(c.content_offset_seconds),author:c.commenter?.display_name||'',body:msg.body||parts.map(p=>p.text).join(''),donation:'',...(parts.some(p=>p.src)?{parts}:{})};
  }).filter(m=>Number.isFinite(m.time)).sort((a,b)=>a.time-b.time);
  if(rows.length)rows[0].emojiVersion=1;
  return rows;
}

export function createShortcodeMap(data) {
  const map=new Map();
  for(const e of data){
    try{
      const emoji=String.fromCodePoint(...e.unified.split('-').map(s=>parseInt(s,16)));
      for(const name of [...(e.short_names||[]),e.short_name,e.name])if(name)map.set(name.toLowerCase().replace(/[\s-]+/g,'_'),emoji);
    }catch{}
  }
  return map;
}

export function replaceShortcodes(text,map) {
  return String(text??'').replace(/:([a-zA-Z0-9_+-]+):/g,(all,name)=>map.get(name.toLowerCase())||all);
}

export function chatAuthor(author,platform) {
  return platform==='youtube'?String(author??'').replace(/^[@＠]+/,''):String(author??'');
}
