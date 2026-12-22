(() => {
  'use strict';
  if (window.parent === window) return;
  const viewer = 'https://ray845-jp.github.io';
  try {
    if (new URL(document.referrer).origin !== viewer) return;
  } catch { return; }
  let ctx, graph, current = 'both', latest = null, serial = 0;
  const sources = new WeakMap();
  function reply(req, ok, reason = '') {
    window.parent.postMessage({type:'vcr-audio-pan-result', token:req.token, ok, mode:current, reason},viewer);
  }
  function media() {
    return [...document.querySelectorAll('video')].filter(v=>v.currentSrc && v.readyState >= 1)
      .sort((a,b)=>Number(a.paused)-Number(b.paused) || b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
  }
  // Do not attach a Web Audio source to an opaque cross-origin media URL.
  function supported(v) {
    try {
      const url = new URL(v.currentSrc);
      return url.origin === location.origin || (url.protocol === 'https:' && Boolean(v.crossOrigin));
    } catch { return false; }
  }
  async function resume() {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('動画内を一度クリックしてからL/Rを押してください。')),1200))]);
    }
    if (ctx.state !== 'running') throw new Error('動画内を一度クリックしてからL/Rを押してください。');
  }
  function connect(v, mode) {
    let g = sources.get(v);
    if (!g) {
      if (!supported(v) || v.mediaKeys) throw new Error('この動画は音声の左右振り分けに対応していません。通常音声を維持します。');
      const mono = ctx.createGain();
      mono.channelCount = 1;
      mono.channelCountMode = 'explicit';
      mono.channelInterpretation = 'speakers';
      const pan = ctx.createStereoPanner();
      mono.connect(pan);
      pan.connect(ctx.destination);
      const source = ctx.createMediaElementSource(v);
      g = {video:v,source,mono,pan};
      sources.set(v,g);
    }
    if (graph && graph !== g) {
      graph.source.disconnect();
      graph.source.connect(ctx.destination);
    }
    graph = g;
    g.source.disconnect();
    if (mode === 'both') g.source.connect(ctx.destination);
    else {
      g.pan.pan.value = mode === 'left' ? -1 : 1;
      g.source.connect(g.mono);
    }
    current = mode;
  }
  async function apply(req) {
    const version=++serial;
    try {
      if (req.mode==='both') {
        if (graph && ctx?.state==='running') connect(graph.video,'both');
        else if (graph) { graph.source.disconnect();graph.source.connect(ctx.destination);current='both'; }
        else current='both';
        if (version===serial) reply(req,true);
        return;
      }
      const v=media();
      if(!v) throw new Error('動画を一度再生してからL/Rを押してください。');
      if(!supported(v)||v.mediaKeys) throw new Error('この動画の音声はブラウザの制限により振り分けできません。');
      await resume();
      if(version!==serial)return;
      connect(v,req.mode);
      reply(req,true);
    } catch(e) {
      if(version===serial)reply(req,false,e.message||'音声振り分けに失敗しました。');
    }
  }
  window.addEventListener('message', e=>{
    const d=e.data;
    if(e.source!==window.parent || e.origin!==viewer || d?.type!=='vcr-audio-pan' ||
       !['both','left','right'].includes(d.mode) || typeof d.token!=='string')return;
    latest=d;apply(d);
  });
  document.addEventListener('pointerdown',()=>{
    if(ctx && ctx.state==='suspended')ctx.resume().catch(()=>{});
  },true);
  document.addEventListener('playing', e=>{
    if(current!=='both' && latest && e.target instanceof HTMLVideoElement && e.target!==graph?.video)apply({...latest,mode:current});
  },true);
})();