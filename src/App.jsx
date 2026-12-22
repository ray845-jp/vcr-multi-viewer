import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { loadPlayerApi } from './playerApi.js';
import { blankSlot, readSession, writeSession } from './session.js';
import { parseChatReplay, messagesAt, loadChat, saveChat, deleteChat } from './chatReplay.js';

function parseArchive(input) {
  try {
    const u = new URL(input.trim());
    const host = u.hostname.replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') { const id = u.pathname.slice(1).split('/')[0]; if (/^[\w-]{11}$/.test(id)) return { platform: 'youtube', id }; }
    if (host === 'youtube.com' || host === 'music.youtube.com') {
      const id = u.searchParams.get('v') || u.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1];
      if (/^[\w-]{11}$/.test(id || '')) return { platform: 'youtube', id };
    }
    if (host === 'twitch.tv' || host === 'www.twitch.tv') {
      const match = u.pathname.match(/\/videos\/(\d+)/);
      if (match) return { platform: 'twitch', id: match[1] };
    }
  } catch {}
  return null;
}

function ArchivePlayer({ slot, startTime, onReady, onUnready, onError }) {
  const hostRef = useRef(null);
  const playerRef = useRef(null);
  const slotRef = useRef(slot);
  slotRef.current = slot;
  const initialTime = useRef(startTime);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const parsed = useMemo(() => parseArchive(slot.url), [slot.url]);

  useEffect(() => {
    if (!parsed || !hostRef.current) return;
    const host = hostRef.current;
    let cancelled = false, rawPlayer, readyTimer;
    let registered = false;
    setLoading(true);
    setError('');
    const mount = document.createElement('div');
    mount.className = 'player-mount';
    host.replaceChildren(mount);
    const start = Math.max(0, Math.floor(initialTime.current || 0));
    const fail = message => {
      if (cancelled) return;
      clearTimeout(readyTimer);
      setError(message);
      setLoading(false);
      if (registered) { onUnready(slot.id, playerRef.current); registered = false; }
      onError(slot.id, message);
    };
    const ready = api => {
      if (cancelled || registered) return;
      clearTimeout(readyTimer);
      playerRef.current = api;
      try {
        api.setVolume(slotRef.current.volume ?? 70);
        api.mute(slotRef.current.muted);
      } catch {}
      registered = true;
      setError('');
      setLoading(false);
      onReady(slot.id, api, start);
    };
    const setup = async () => {
      try {
        if (parsed.platform === 'youtube') {
          await loadPlayerApi('https://www.youtube.com/iframe_api', () => typeof window.YT?.Player === 'function', 'onYouTubeIframeAPIReady');
          if (cancelled) return;
          readyTimer = setTimeout(() => fail('YouTubeプレイヤーの準備がタイムアウトしました'), 25000);
          rawPlayer = new window.YT.Player(mount, {
            videoId: parsed.id,
            width: '100%', height: '100%',
            playerVars: { playsinline: 1, rel: 0, cc_load_policy: 0, origin: window.location.origin, start },
            events: {
              onReady: e => {
                if (cancelled) return;
                const p = e.target;
                ready({
                  getTime: () => p.getCurrentTime(), seek: s => p.seekTo(Math.max(0, s), true),
                  play: () => p.playVideo(), pause: () => p.pauseVideo(),
                  getState: () => p.getPlayerState(),
                  mute: value => value ? p.mute() : p.unMute(),
                  setVolume: value => p.setVolume(value),
                });
              },
              onError: e => fail('YouTube再生エラー (' + e.data + ')'),
            },
          });
        } else {
          await loadPlayerApi('https://player.twitch.tv/js/embed/v1.js', () => typeof window.Twitch?.Player === 'function');
          if (cancelled) return;
          readyTimer = setTimeout(() => fail('Twitchプレイヤーの準備がタイムアウトしました'), 25000);
          mount.id = 'player-' + slot.id;
          rawPlayer = new window.Twitch.Player(mount.id, {
            width: '100%', height: '100%', video: parsed.id, autoplay: false,
            muted: true, parent: [window.location.hostname || 'localhost'],
            time: toTwitchTime(start),
          });
          rawPlayer.addEventListener(window.Twitch.Player.READY, () => {
            if (cancelled) return;
            const p = rawPlayer;
            ready({
              getTime: () => p.getCurrentTime(), seek: s => p.seek(Math.max(0, s)),
              play: () => p.play(), pause: () => p.pause(),
              getState: () => p.isPaused() ? 2 : 1,
              mute: value => p.setMuted(value), setVolume: value => p.setVolume(value / 100),
            });
          });
        }
      } catch (e) { fail(e.message || '読み込みエラー'); }
    };
    setup();
    return () => {
      cancelled = true;
      clearTimeout(readyTimer);
      if (registered) onUnready(slot.id, playerRef.current);
      try { rawPlayer?.destroy?.(); } catch {}
      try { playerRef.current?.pause(); } catch {}
      playerRef.current = null;
      host.replaceChildren();
    };
  }, [parsed, slot.id, retry, onReady, onUnready, onError]);

  useEffect(() => {
    try {
      playerRef.current?.setVolume(slot.volume ?? 70);
      playerRef.current?.mute(slot.muted);
    } catch {}
  }, [slot.muted, slot.volume]);

  return <div className="video-frame">
    <div className="player-host" ref={hostRef} />
    {!parsed && <div className="player-placeholder"><b>アーカイブURLを追加してください</b></div>}
    {parsed && loading && <div className="player-loading">プレイヤーを読み込み中…</div>}
    {parsed && error && <div className="player-placeholder player-error"><b>{error}</b>
      <button onClick={() => { initialTime.current = startTime; setRetry(n => n + 1); }}>再読み込み</button>
      <a href={sourceURL(parsed, startTime)} target="_blank" rel="noreferrer">元動画を開く ↗</a>
    </div>}
  </div>;
}

const toTwitchTime = s => {
  const t = Math.max(0, Math.floor(s || 0));
  return Math.floor(t / 3600) + 'h' + Math.floor(t % 3600 / 60) + 'm' + (t % 60) + 's';
};
function sourceURL(parsed, seconds) {
  const t = Math.max(0, Math.floor(seconds || 0));
  return parsed.platform === 'youtube'
    ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(parsed.id) + '&t=' + t + 's'
    : 'https://www.twitch.tv/videos/' + encodeURIComponent(parsed.id) + '?t=' + toTwitchTime(t);
}

async function autoChat(parsed, signal) {
  const url = 'http://127.0.0.1:18765/chat/' + parsed.platform + '/' + parsed.id;
  for (;;) {
    const response = await fetch(url, {signal, cache:'no-store'});
    if (!response.ok) throw new Error('補助ツール接続エラー');
    const result = await response.json();
    if (result.status === 'error') throw new Error(result.error);
    if (result.status === 'ready') return parsed.platform === 'youtube' ? parseChatReplay(result.raw) : JSON.parse(result.raw);
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (signal.aborted) throw new Error('cancelled');
  }
}
function YouTubeChat({ parsed, currentTime }) {
  const cacheKey = parsed.platform === 'youtube' ? parsed.id : 'twitch-' + parsed.id;
  const [attempt, setAttempt] = useState(0);
  const [messages, setMessages] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const listRef = useRef(null);
  const fileRef = useRef(null);
  const command = 'yt-dlp.exe --skip-download --write-subs --sub-langs live_chat -o "' + parsed.id + '.%(ext)s" "https://www.youtube.com/watch?v=' + parsed.id + '"';
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    (async () => {
      try {
        const saved = await loadChat(cacheKey).catch(() => null);
        if (controller.signal.aborted) return;
        const data = saved || await autoChat(parsed, controller.signal);
        if (controller.signal.aborted) return;
        setMessages(data);
        if (!saved) await saveChat(cacheKey, data).catch(() => {});
      } catch (e) {
        if (!controller.signal.aborted) setError('自動取得できませんでした。補助ツールの起動・ブラウザのローカルネットワーク許可を確認してください。 ' + e.message);
      } finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [cacheKey, attempt]);
  const visible = useMemo(() => messagesAt(messages || [], currentTime), [messages, currentTime]);
  const last = visible.at(-1);
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [last, messages]);
  async function importFile(file) {
    if (!file) return;
    setLoading(true); setError('');
    try {
      const raw = await file.text();
      const data = parsed.platform === 'youtube' ? parseChatReplay(raw) : JSON.parse(raw).comments.map(c => ({time:Number(c.content_offset_seconds),author:c.commenter?.display_name || '',body:c.message?.body || ''})).sort((a,b)=>a.time-b.time);
      setMessages(data);
      try { await saveChat(cacheKey, data); }
      catch { setError('表示は可能ですが、ブラウザへの保存に失敗しました。更新後は再取り込みしてください。'); }
    } catch (e) { setError(e.message || 'ファイルを読み込めませんでした。'); }
    finally { setLoading(false); if (fileRef.current) fileRef.current.value = ''; }
  }
  return <div className="chat-replay replay-local">
    <div className="chat-replay-tools">
      <a href={sourceURL(parsed, currentTime)} target="_blank" rel="noreferrer">元サイトで現在位置のチャットを開く ↗</a>
      <input ref={fileRef} type="file" accept=".json,.jsonl" hidden onChange={e => importFile(e.target.files?.[0])} />
      <div className="chat-file-actions"><button disabled={loading} onClick={() => setAttempt(n=>n+1)}>自動取得を再試行</button>
        <button disabled={loading} onClick={() => fileRef.current?.click()}>{messages ? '再取り込み' : 'チャットJSONを取り込む'}</button>
        {messages && <button disabled={loading} onClick={async () => {
          try { await deleteChat(cacheKey); setMessages(null); setError(''); }
          catch { setError('保存済みチャットを削除できませんでした。'); }
        }}>削除</button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {loading && <p>コメント取得中…（長時間の配信は時間がかかります）</p>}
      {messages ? <p>{messages.length.toLocaleString()} 件　｜　{formatTime(currentTime)}</p> : !loading && <>
        <p>補助ツールを起動すると自動取得します。手動JSON取り込みも利用できます。</p>
      </>}
    </div>
    {messages && <div className="chat-message-list" ref={listRef} aria-label="再生位置のチャット">
      {visible.length === 0 ? <p>この再生位置までにチャットはありません。</p> : visible.map((m, i) => <div className="chat-message" key={m.time + '-' + m.author + '-' + i}>
        <time>{formatTime(m.time)}</time> <strong>{m.author}</strong> {m.donation && <span className="chat-donation">{m.donation} </span>}{m.body}
      </div>)}
    </div>}
  </div>;
}
function ChatReplay({ slot, currentTime }) {
  const parsed = slot ? parseArchive(slot.url) : null;
  if (!parsed) return <div className="chat-empty">表示するアーカイブを選択してください。</div>;
  return <YouTubeChat key={parsed.platform+'-'+parsed.id} parsed={parsed} currentTime={currentTime} />;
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
  const [initial] = useState(() => readSession());
  const [slots, setSlots] = useState(initial.slots);
  const [masterId, setMasterId] = useState(initial.masterId);
  const [urlInput, setUrlInput] = useState('');
  const [time, setTime] = useState(initial.positions[initial.masterId] || 0);
  const [status, setStatus] = useState('URLを追加してアーカイブ視聴を開始できます');
  const [chatSlotId, setChatSlotId] = useState(initial.chatSlotId);
  const [chatVisible, setChatVisible] = useState(initial.chatVisible);
  const [menuOpen, setMenuOpen] = useState(false);
  const [audioActiveIds, setAudioActiveIds] = useState([]);
  const [positions, setPositions] = useState(initial.positions);
  const positionRef = useRef({ ...initial.positions });
  const startupRef = useRef({});
  const players = useRef({});
  const syncBusy = useRef(false);
  const effectiveMaster = masterId && slots.some(s => s.id === masterId) ? masterId : slots[0]?.id;
  const effectiveChat = slots.some(s => s.id === chatSlotId) ? chatSlotId : slots[0]?.id;
  const sessionRef = useRef(null);
  const storageErrorRef = useRef(false);
  sessionRef.current = { slots, masterId: effectiveMaster, chatSlotId: effectiveChat, chatVisible };
  const persist = useCallback(() => {
    try {
      writeSession(localStorage, { ...sessionRef.current, positions: positionRef.current });
      storageErrorRef.current = false;
    } catch {
      if (!storageErrorRef.current) setStatus('ブラウザへの保存に失敗しました。ストレージの設定を確認してください。');
      storageErrorRef.current = true;
    }
  }, []);
  useEffect(persist, [slots, effectiveMaster, effectiveChat, chatVisible, persist]);
  useEffect(() => {
    const saveOnHide = () => {
      if (document.visibilityState === 'hidden') persist();
    };
    window.addEventListener('pagehide', persist);
    document.addEventListener('visibilitychange', saveOnHide);
    return () => {
      window.removeEventListener('pagehide', persist);
      document.removeEventListener('visibilitychange', saveOnHide);
    };
  }, [persist]);

  const registerPlayer = useCallback((id, player, start) => {
    players.current[id] = player;
    startupRef.current[id] = { start, until: Date.now() + 4000 };
    setStatus('プレイヤーを読み込みました');
  }, []);
  const unregisterPlayer = useCallback((id, player) => {
    if (players.current[id] === player) {
      delete players.current[id];
      delete startupRef.current[id];
    }
  }, []);
  const reportError = useCallback((id, message) => setStatus(message), []);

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
          if (!Number.isFinite(current) || current < 0) return;
          const startup = startupRef.current[slot.id];
          if (startup) {
            // Do not treat a delayed restore or an uninitialized zero as a user seek.
            if (Math.abs(current - startup.start) <= 2 || state === 1 && now >= startup.until) {
              delete startupRef.current[slot.id];
              delete samples[slot.id];
            } else if (now < startup.until || (current === 0 && state !== 1)) {
              return;
            } else {
              delete startupRef.current[slot.id];
              delete samples[slot.id];
            }
          }
          active.push({ id: slot.id, current, state, offset: slot.offset || 0 });
        } catch {}
      });

      // Keep the last real position of every loaded archive, even while paused.
      const nextPositions = { ...positionRef.current };
      let changed = false;
      active.forEach(item => {
        const sec = Math.floor(item.current);
        if (nextPositions[item.id] !== sec) { nextPositions[item.id] = sec; changed = true; }
      });
      if (changed && !syncBusy.current) {
        positionRef.current = nextPositions;
        setPositions(nextPositions);
        persist();
      }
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
              (previous.state === 1 || previous.state === 2 || previous.state === 5 || previous.state === -1) &&
              (item.state === 1 ? previous.state !== 1 : previous.state === 1)) {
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
              if (target >= 0) {
                player.seek(target);
                positionRef.current[item.id] = Math.floor(target);
              }
            } else if (eventType === 'play') {
              player.play();
            } else {
              player.pause();
            }
          } catch {}
        });
        if (eventType === 'seek') {
          setPositions({ ...positionRef.current });
          persist();
        }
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
  }, [effectiveMaster, slots, persist]);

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
    delete startupRef.current[id];
    delete positionRef.current[id];
    setPositions({ ...positionRef.current });
    if (masterId === id) setMasterId(null);
  };

  const seekAll = (masterSeconds) => {
    const masterOffset = slots.find(s => s.id === effectiveMaster)?.offset || 0;
    syncBusy.current = true;
    slots.forEach(s => {
      const p = players.current[s.id];
      if (!p) return;
      const target = masterSeconds + s.offset - masterOffset;
      if (target >= 0) { try { p.seek(target); positionRef.current[s.id] = Math.floor(target); } catch {} }
    });
    setPositions({ ...positionRef.current });
    persist();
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
      <div className="top-meta"><span className="count-pill">{slots.length} / 9</span><button className="menu-button" onClick={() => setMenuOpen(v => !v)}>☰ メニュー</button></div>
    </header>
    {menuOpen && <div className="settings-menu"><div className="settings-head"><strong>同期設定</strong><button onClick={() => setMenuOpen(false)}>閉じる ×</button></div><p>最初に各動画の同じ場面を表示し、「現在位置を基準に登録」を押してください。以降は自動でシーク・再生を同期します。</p><label>基準動画 <select value={effectiveMaster || ""} onChange={e => setMaster(e.target.value)}>{slots.map((s,i) => <option key={s.id} value={s.id}>{i+1}. {s.title || "アーカイブ"}</option>)}</select></label><div className="settings-slots">{slots.filter(s => s.id !== effectiveMaster).map((s,i) => <div className="settings-slot" key={s.id}><span>{s.title || "アーカイブ " + (i+1)}<small> 差分 {s.offset >= 0 ? "+" : "−"}{formatTime(Math.abs(s.offset || 0))}</small></span><button onClick={() => adjustOffset(s.id,-10)}>−10秒</button><button onClick={() => adjustOffset(s.id,10)}>＋10秒</button><button onClick={() => alignSlot(s.id)}>現在位置を基準に登録</button></div>)}</div><div className="settings-footer"><button onClick={playAll}>すべて再生</button><button onClick={pauseAll}>すべて停止</button><button onClick={() => seekAll(time)}>現在時刻に揃える</button><span>{status}</span></div></div>}
    <section className="toolbar">
      <div className="url-entry"><span className="url-icon">↗</span><input value={urlInput} onChange={e => setUrlInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && addArchive()} placeholder="YouTube / Twitch アーカイブURLを貼り付け" /><button onClick={addArchive}>＋ 追加</button></div>
      <div className="toolbar-hint">YouTube VOD・Twitch VOD に対応</div>
    </section>
    <section className="workspace">
      <div className={'workspace-layout' + (chatVisible ? '' : ' chat-closed')}>
        <div className="video-area">
          <div className={'video-grid ' + layoutClass}>
            {slots.map((slot, index) => <article className={'video-card ' + (audioActiveIds.includes(slot.id) ? 'audio-active' : '')} key={slot.id}>
              <ArchivePlayer slot={slot} startTime={positions[slot.id] || 0} onReady={registerPlayer} onUnready={unregisterPlayer} onError={reportError} />
              <div className="card-controls">
                <input className="title-input" value={slot.title} onChange={e => updateSlot(slot.id, { title: e.target.value })} aria-label="配信者名" placeholder="配信者名 / メモ" />
                <div className="card-actions">
                  {parseArchive(slot.url) && <a className="source-link" href={sourceURL(parseArchive(slot.url), positions[slot.id])} target="_blank" rel="noreferrer" title={slot.url} aria-label="元の動画を開く">↗</a>}
                  <button className={slot.muted ? '' : 'sound-on'} onClick={() => updateSlot(slot.id, { muted: !slot.muted })}>{slot.muted ? 'ミュート' : '音声ON'}</button>
                  <input className="volume-slider" aria-label="音量" type="range" min="0" max="100" value={slot.volume ?? 70} onChange={e => updateSlot(slot.id, { volume: Number(e.target.value), muted: Number(e.target.value) === 0 })} />
                  <span className="volume-value">{slot.volume ?? 70}%</span>
                  <button className="chat-toggle" onClick={() => { setChatSlotId(slot.id); setChatVisible(true); }}>コメント</button>
                  <button className="danger-quiet" onClick={() => removeSlot(slot.id)} aria-label="削除">×</button>
                </div>

              </div>
            </article>)}
          </div>

        </div>
        {chatVisible ? <aside className="chat-panel">
          <div className="chat-panel-head"><div><span className="eyebrow">CHAT REPLAY</span><h2>コメント欄</h2></div><button onClick={() => setChatVisible(false)}>閉じる</button></div>
          <select aria-label="コメントを表示するアーカイブ" value={effectiveChat || ''} onChange={e => setChatSlotId(e.target.value)}>
            {slots.map((slot, i) => <option key={slot.id} value={slot.id}>{i + 1}. {slot.title || 'アーカイブ ' + (i + 1)}</option>)}
          </select>
          <ChatReplay slot={slots.find(s => s.id === effectiveChat)} currentTime={positions[effectiveChat] || 0} />
        </aside> : <button className="show-chat-button" onClick={() => setChatVisible(true)}>コメント欄を表示</button>}
      </div>
    </section>

  </main>;
}
