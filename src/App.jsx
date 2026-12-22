import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const STORE_KEY = 'vcr-multi-viewer-v1';
const blankSlot = () => ({ id: crypto.randomUUID(), url: '', title: '', offset: 0, muted: true, volume: 70 });

function parseArchive(input) {
  try {
    const u = new URL(input.trim());
    const host = u.hostname.replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') return { platform: 'youtube', id: u.pathname.slice(1).split('/')[0] };
    if (host.endsWith('youtube.com')) {
      const id = u.searchParams.get('v') || u.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1];
      if (id) return { platform: 'youtube', id };
    }
    if (host === 'twitch.tv' || host === 'www.twitch.tv') {
      const match = u.pathname.match(/\/videos\/(\d+)/);
      if (match) return { platform: 'twitch', id: match[1] };
    }
  } catch {}
  return null;
}

function loadScript(src, test) {
  if (test()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="' + src + '"]');
    if (existing) {
      const timer = setInterval(() => { if (test()) { clearInterval(timer); resolve(); } }, 100);
      setTimeout(() => { clearInterval(timer); reject(new Error('プレイヤーAPIを読み込めませんでした')); }, 15000);
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('プレイヤーAPIの読み込みに失敗しました'));
    document.head.appendChild(script);
  });
}

function ArchivePlayer({ slot, index, onReady, onTime, onError, audioActive, onShowChat }) {
  const hostRef = useRef(null);
  const playerRef = useRef(null);
  const parsed = useMemo(() => parseArchive(slot.url), [slot.url]);

  useEffect(() => {
    if (!parsed || !hostRef.current) return;
    let cancelled = false;
    const nodeId = 'player-' + slot.id;
    hostRef.current.innerHTML = '<div id="' + nodeId + '" class="player-mount"></div>';
    const setup = async () => {
      try {
        if (parsed.platform === 'youtube') {
          await loadScript('https://www.youtube.com/iframe_api', () => !!window.YT?.Player);
          if (cancelled) return;
          const player = new window.YT.Player(nodeId, {
            videoId: parsed.id,
            width: '100%',
            height: '100%',
            playerVars: { playsinline: 1, rel: 0, cc_load_policy: 0, origin: window.location.origin },
            events: {
              onReady: () => {
                playerRef.current = {
                  getTime: () => player.getCurrentTime(),
                  seek: s => player.seekTo(Math.max(0, s), true),
                  play: () => player.playVideo(),
                  pause: () => player.pauseVideo(),
                  getState: () => player.getPlayerState(),
                  mute: value => value ? player.mute() : player.unMute(),
                  setVolume: value => player.setVolume(value),
                };
                onReady(slot.id, playerRef.current);
                playerRef.current.mute(slot.muted); playerRef.current.setVolume(slot.volume ?? 70);
              },
              onError: e => onError(slot.id, 'YouTube再生エラー (' + e.data + ')'),
            },
          });
        } else {
          await loadScript('https://player.twitch.tv/js/embed/v1.js', () => !!window.Twitch?.Player);
          if (cancelled) return;
          const parent = window.location.hostname || 'localhost';
          const embed = new window.Twitch.Embed(nodeId, {
            width: '100%', height: '100%', video: parsed.id, autoplay: false,
            muted: true, parent: [parent],
          });
          embed.addEventListener(window.Twitch.Embed.VIDEO_READY, () => {
            const player = embed.getPlayer();
            playerRef.current = {
              getTime: () => player.getCurrentTime(),
              seek: s => player.seek(s),
              play: () => player.play(),
              pause: () => player.pause(),
              getState: () => player.isPaused() ? 2 : 1,
              mute: value => player.setMuted(value),
              setVolume: value => player.setVolume(value / 100),
            };
            onReady(slot.id, playerRef.current);
            playerRef.current.mute(slot.muted);
          });
        }
      } catch (e) { if (!cancelled) onError(slot.id, e.message || '読み込みエラー'); }
    };
    setup();
    return () => {
      cancelled = true;
      try { playerRef.current?.pause(); } catch {}
      playerRef.current = null;
      if (hostRef.current) hostRef.current.innerHTML = '';
    };
  }, [slot.url, slot.id, onReady, onError]);

  useEffect(() => {
    playerRef.current?.mute(slot.muted);
    playerRef.current?.setVolume?.(slot.volume ?? 70);
  }, [slot.muted, slot.volume]);

  return <div className="video-frame">
    <div className="player-host" ref={hostRef} />
    {!parsed && <div className="player-placeholder"><span>▶</span><b>アーカイブURLを追加してください</b><small>YouTube または Twitch のVOD URL</small></div>}
    <div className="video-overlay"><span>{'SYNC ' + (index + 1)}</span><span>{parsed?.platform?.toUpperCase() || 'EMPTY'}</span></div>
  </div>;
}

function ChatReplay({ slot, currentTime }) {
  const parsed = slot ? parseArchive(slot.url) : null;
  if (!slot || !parsed) return <div className="chat-empty">表示するアーカイブを選択してください。</div>;
  if (parsed.platform === 'youtube') return <div className="chat-replay"><iframe title="YouTubeチャットリプレイ" src={'https://www.youtube.com/live_chat_replay?v=' + parsed.id + '&embed_domain=' + window.location.hostname} allow="autoplay; encrypted-media" /><p>チャットリプレイが有効なライブアーカイブのみ表示できます。動画とコメントの位置がずれる場合があります。</p></div>;
  return <div className="chat-empty"><b>Twitchの過去チャット</b><p>このVODのチャットリプレイを取得できるか確認しています。</p><p>現時点でTwitchは第三者向けの履歴取得APIを公開していません。TwitchDownloaderなどは非公開APIを利用していますが、GitHub Pages上のブラウザから安定して呼び出せる保証はありません。</p><a href={'https://www.twitch.tv/videos/' + parsed.id} target="_blank" rel="noreferrer">Twitch公式ページでチャットを確認 ↗</a></div>;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00:00';
  const n = Math.floor(seconds);
  return [Math.floor(n / 3600), Math.floor(n % 3600 / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':');
}
function parseTime(value) {
  const parts = value.split(':').map(Number);
  if (parts.some(v => !Number.isFinite(v) || v < 0)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

export default function App() {
  const [slots, setSlots] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem(STORE_KEY)); if (saved?.slots?.length) return saved.slots; } catch {}
    return [blankSlot()];
  });
  const [masterId, setMasterId] = useState(() => {
    try { return JSON.parse(localStorage.getItem(STORE_KEY))?.masterId || null; } catch { return null; }
  });
  const [urlInput, setUrlInput] = useState('');
  const [time, setTime] = useState(0);
  const [status, setStatus] = useState('URLを追加してアーカイブ視聴を開始できます');
  const [playersReady, setPlayersReady] = useState({});
  const [chatSlotId, setChatSlotId] = useState(null);
  const [chatVisible, setChatVisible] = useState(true);
  const [audioActiveIds, setAudioActiveIds] = useState([]);
  const players = useRef({});
  const syncBusy = useRef(false);
  const effectiveMaster = masterId && slots.some(s => s.id === masterId) ? masterId : slots[0]?.id;

  useEffect(() => { localStorage.setItem(STORE_KEY, JSON.stringify({ slots, masterId: effectiveMaster })); }, [slots, effectiveMaster, masterId]);

  const registerPlayer = useCallback((id, player) => {
    players.current[id] = player;
    setPlayersReady(prev => ({ ...prev, [id]: true }));
    setStatus('プレイヤーを読み込みました');
  }, []);
  const reportError = useCallback((id, message) => setStatus(message), []);
  const reportTime = useCallback(() => {}, []);

  const playerSamples = useRef({});
  useEffect(() => {
    playerSamples.current = {};
    const timer = setInterval(() => {
      const now = Date.now();
      const samples = playerSamples.current;
      const active = [];

      // Read every player, so any archive can become the temporary sync source.
      slots.forEach(slot => {
        const player = players.current[slot.id];
        if (!player) return;
        try {
          const current = player.getTime();
          const state = player.getState?.();
          if (!Number.isFinite(current)) return;
          active.push({ id: slot.id, current, state, offset: slot.offset || 0 });
        } catch {}
      });

      if (syncBusy.current) {
        active.forEach(item => { samples[item.id] = { time: item.current, state: item.state, at: now }; });
        return;
      }

      let source = null;
      let eventType = null;
      for (const item of active) {
        const previous = samples[item.id];
        if (previous) {
          const elapsed = (now - previous.at) / 1000;
          const expected = previous.time + (previous.state === 1 ? elapsed : 0);
          if (Math.abs(item.current - expected) > 1.8) {
            source = item;
            eventType = 'seek';
            break;
          }
          if (item.state !== undefined && previous.state !== undefined &&
              (item.state === 1 || item.state === 2) &&
              (previous.state === 1 || previous.state === 2) &&
              item.state !== previous.state) {
            source = item;
            eventType = item.state === 1 ? 'play' : 'pause';
            break;
          }
        }
      }

      // Refresh baselines before applying commands, including during the lock.
      active.forEach(item => { samples[item.id] = { time: item.current, state: item.state, at: now }; });
      if (source && eventType) {
        syncBusy.current = true;
        const sourceOffset = source.offset;
        const masterOffset = slots.find(s => s.id === effectiveMaster)?.offset || 0;
        if (eventType === 'seek') {
          const logicalTime = source.current - sourceOffset + masterOffset;
          setTime(Math.max(0, logicalTime));
        }
        active.forEach(item => {
          if (item.id === source.id) return;
          const player = players.current[item.id];
          if (!player) return;
          try {
            if (eventType === 'seek') {
              const target = source.current + item.offset - sourceOffset;
              if (target >= 0) player.seek(target);
            } else if (eventType === 'play') {
              player.play();
            } else {
              player.pause();
            }
          } catch {}
        });
        setTimeout(() => { syncBusy.current = false; }, 850);
      }

      setAudioActiveIds(active.filter(item => item.state === 1 && !slots.find(s => s.id === item.id)?.muted).map(item => item.id));
      const master = active.find(item => item.id === effectiveMaster);
      if (master && !source) {
        const masterOffset = slots.find(s => s.id === effectiveMaster)?.offset || 0;
        setTime(Math.max(0, master.current));
      }
    }, 300);
    return () => clearInterval(timer);
  }, [effectiveMaster, slots]);

  const updateSlot = (id, patch) => setSlots(prev => prev.map(s => s.id === id ? { ...s, ...patch } : s));
  const addArchive = () => {
    const parsed = parseArchive(urlInput);
    if (!parsed) { setStatus('URLを認識できません。YouTubeまたはTwitchのVOD URLを確認してください'); return; }
    if (slots.length >= 9) { setStatus('登録できるアーカイブは最大9件です'); return; }
    const empty = slots.find(s => !s.url);
    if (empty) {
      updateSlot(empty.id, { url: urlInput.trim(), title: parsed.platform === 'youtube' ? 'YouTube archive' : 'Twitch archive' });
    } else {
      const next = { ...blankSlot(), url: urlInput.trim(), title: parsed.platform === 'youtube' ? 'YouTube archive' : 'Twitch archive' };
      setSlots(prev => [...prev, next]);
    }
    setUrlInput('');
    setStatus('アーカイブを追加しました');
  };
  const removeSlot = id => {
    delete players.current[id];
    setSlots(prev => prev.filter(s => s.id !== id));
    setPlayersReady(prev => { const copy = { ...prev }; delete copy[id]; return copy; });
    if (masterId === id) setMasterId(null);
  };

  const seekAll = (masterSeconds) => {
    const masterOffset = slots.find(s => s.id === effectiveMaster)?.offset || 0;
    syncBusy.current = true;
    slots.forEach(s => {
      const p = players.current[s.id];
      if (!p) return;
      const target = masterSeconds + s.offset - masterOffset;
      if (target >= 0) { try { p.seek(target); } catch {} }
    });
    setTime(masterSeconds);
    setTimeout(() => { syncBusy.current = false; }, 900);
  };
  const setMaster = id => {
    const newOffset = slots.find(s => s.id === id)?.offset || 0;
    setSlots(prev => prev.map(s => ({ ...s, offset: s.offset - newOffset })));
    setMasterId(id);
    setStatus('マスターを切り替えました。同期関係は維持されます');
  };
  const alignSlot = id => {
    const master = players.current[effectiveMaster], target = players.current[id];
    if (!master || !target) { setStatus('両方のプレイヤーが読み込み完了してから同期してください'); return; }
    try {
      const delta = target.getTime() - master.getTime();
      const masterOffset = slots.find(s => s.id === effectiveMaster)?.offset || 0;
      updateSlot(id, { offset: delta + masterOffset });
      setStatus('現在の再生位置を同期基準として登録しました');
    } catch { setStatus('再生位置を取得できませんでした'); }
  };
  const adjustOffset = (id, amount) => updateSlot(id, { offset: (slots.find(s => s.id === id)?.offset || 0) + amount });
  const playAll = () => slots.forEach(s => { try { players.current[s.id]?.play(); } catch {} });
  const pauseAll = () => slots.forEach(s => { try { players.current[s.id]?.pause(); } catch {} });
  const layoutClass = slots.length <= 1 ? 'one' : slots.length === 2 ? 'two' : slots.length <= 4 ? 'four' : slots.length <= 6 ? 'six' : 'nine';

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark">V</div><div><h1>VCR MULTI VIEWER</h1><p>SYNCED ARCHIVE WORKSPACE</p></div></div>
      <div className="top-meta"><span className="live-dot" /> LOCAL AUTOSAVE <span className="count-pill">{slots.length} / 9</span></div>
    </header>
    <section className="toolbar">
      <div className="url-entry"><span className="url-icon">↗</span><input value={urlInput} onChange={e => setUrlInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && addArchive()} placeholder="YouTube / Twitch アーカイブURLを貼り付け" /><button onClick={addArchive}>＋ 追加</button></div>
      <div className="toolbar-hint">YouTube VOD・Twitch VOD に対応</div>
    </section>
    <section className="workspace">
      <div className="workspace-layout">
        <div className="video-area">
          <div className={'video-grid ' + layoutClass}>
            {slots.map((slot, index) => <article className={'video-card ' + (slot.id === effectiveMaster ? 'is-master' : '') + (audioActiveIds.includes(slot.id) ? ' audio-active' : '')} key={slot.id}>
              <ArchivePlayer slot={slot} index={index} onReady={registerPlayer} onTime={reportTime} onError={reportError} />
              <div className="card-controls">
                <input className="title-input" value={slot.title} onChange={e => updateSlot(slot.id, { title: e.target.value })} aria-label="配信者名" placeholder="配信者名 / メモ" />
                <div className="card-actions">
                  <button className={slot.muted ? '' : 'sound-on'} onClick={() => updateSlot(slot.id, { muted: !slot.muted })}>{slot.muted ? 'ミュート' : '音声ON'}</button>
                  <input className="volume-slider" aria-label="音量" type="range" min="0" max="100" value={slot.volume ?? 70} onChange={e => updateSlot(slot.id, { volume: Number(e.target.value), muted: Number(e.target.value) === 0 })} />
                  <span className="volume-value">{slot.volume ?? 70}%</span>
                  <button className="chat-toggle" onClick={() => { setChatSlotId(slot.id); setChatVisible(true); }}>コメント</button>
                  <button className="danger-quiet" onClick={() => removeSlot(slot.id)} aria-label="削除">×</button>
                </div>
                {slot.id !== effectiveMaster && <div className="offset-row"><span>OFFSET {slot.offset >= 0 ? '+' : '−'}{formatTime(Math.abs(slot.offset))}</span><button onClick={() => adjustOffset(slot.id, -10)}>−10秒</button><button onClick={() => adjustOffset(slot.id, 10)}>＋10秒</button><button onClick={() => alignSlot(slot.id)}>現在位置で同期</button></div>}
              </div>
            </article>)}
          </div>
          {slots.length < 9 && <button className="add-tile" onClick={() => document.querySelector('.url-entry input')?.focus()}><span>＋</span> アーカイブを追加</button>}
        </div>
        {chatVisible ? <aside className="chat-panel">
          <div className="chat-panel-head"><div><span className="eyebrow">CHAT REPLAY</span><h2>コメント欄</h2></div><button onClick={() => setChatVisible(false)}>閉じる</button></div>
          <select aria-label="コメントを表示するアーカイブ" value={slots.some(s => s.id === chatSlotId) ? chatSlotId : (slots[0]?.id || '')} onChange={e => setChatSlotId(e.target.value)}>
            {slots.map((slot, i) => <option key={slot.id} value={slot.id}>{i + 1}. {slot.title || 'アーカイブ ' + (i + 1)}</option>)}
          </select>
          <ChatReplay slot={slots.find(s => s.id === (slots.some(x => x.id === chatSlotId) ? chatSlotId : slots[0]?.id))} currentTime={time} />
        </aside> : <button className="show-chat-button" onClick={() => setChatVisible(true)}>コメント欄を表示</button>}
    </section>
    <section className="sync-dock">
      <div className="sync-heading"><div><span className="eyebrow">SYNC TIMELINE</span><h2>同期コントロール</h2></div><div className="master-indicator">● ALL PLAYER SYNC</div></div>
      <div className="timeline-row"><strong>{formatTime(time)}</strong><input aria-label="マスター再生位置（秒）" type="number" min="0" value={Math.floor(time)} onChange={e => seekAll(Math.max(0, Number(e.target.value) || 0))} /><button onClick={() => seekAll(Math.max(0, time - 10))}>−10秒</button><button onClick={() => seekAll(time + 10)}>＋10秒</button><button className="primary" onClick={playAll}>全画面再生</button><button onClick={pauseAll}>全画面停止</button></div>
      <div className="status-line"><span className="status-dot" />{status}<span className="status-spacer" />同期は手動で登録した時間差を基準にします</div>
    </section>
    <footer>VCR MULTI VIEWER <span>•</span> YouTube / Twitch VOD <span>•</span> Browser autosave</footer>
  </main>;
}
