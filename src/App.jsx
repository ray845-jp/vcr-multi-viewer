import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { LOCAL_PREFIX, localId, listLocalVideos, registerLocal, getLocalRecord, localPermission, localFile, localAccessChanged, localPan, disposeLocalPan } from './localLibrary.js';
import { createTransport, captureOffsets } from './transport.js';
import { snapshotSession, readPresets, writePresets, restorePreset } from './presets.js';
import { moveEarlier, isDefaultTitle, displayName } from './archiveControls.js';
import { loadPlayerApi } from './playerApi.js';
import { blankSlot, readSession, writeSession } from './session.js';
import emojiData from 'emoji-datasource/emoji.json';
import { safeEmoteURL, parseTwitchReplay, createShortcodeMap, replaceShortcodes, chatAuthor } from './chatEmoji.js';
import { parseChatReplay, messagesAt, loadChat, saveChat, deleteChat } from './chatReplay.js';

function parseArchive(input) {
  const lid=localId(input);
  if(lid)return {platform:'local',id:lid};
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

function SoundIcon({ muted }) {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H3v6h3l5 4z"/>
    {muted ? <path d="m16 9 5 6m0-6-5 6"/> : <path d="M15 9a4 4 0 0 1 0 6M18 5.5a9 9 0 0 1 0 13"/>}
  </svg>;
}
function PanControls({disabled,onNotice}) {
  const ref=useRef(null);
  const request=useRef(null);
  const frameRef=useRef(null);
  const [mode,setMode]=useState('both');
  const [busy,setBusy]=useState(false);
  const timer=useRef(null);
  const getFrame=()=>ref.current?.closest('.video-card')?.querySelector('.player-host iframe, video.local-video');

  useEffect(()=>{
    const receive=e=>{
      const req=request.current;
      if(!req || e.source!==req.frame.contentWindow || e.origin!==req.origin ||
        e.data?.type!=='vcr-audio-pan-result' || e.data?.token!==req.token)return;
      clearTimeout(timer.current);setBusy(false);
      if(e.data.ok){setMode(e.data.mode);if(e.data.mode!=='both')onNotice('音声振り分けを設定しました。聞こえない場合は両耳に戻すか動画を再読み込みしてください。');}
      else {if(e.data.mode==='both')setMode('both');onNotice(e.data.reason||'音声振り分けに対応していないプレイヤーです。');}
    };
    const refresh=setInterval(()=>{
      const frame=getFrame();
      if(frame!==frameRef.current){frameRef.current=frame;request.current=null;clearTimeout(timer.current);setMode('both');setBusy(false);}
    },500);
    window.addEventListener('message',receive);
    return ()=>{window.removeEventListener('message',receive);clearInterval(refresh);clearTimeout(timer.current);};
  },[onNotice]);
  const change=async next=>{
    const frame=getFrame();
    if(frame instanceof HTMLVideoElement){
      if(!frame.currentSrc || frame.readyState<1){onNotice('動画の読み込みが完了してから操作してください。');return;}
      const target=mode===next?'both':next;
      frameRef.current=frame;setBusy(true);
      try{await localPan(frame,target);if(getFrame()===frame)setMode(target);}
      catch(e){onNotice(e.message||'左右振り分けに失敗しました。');}
      finally{setBusy(false);}
      return;
    }
    let origin='';
    try{origin=new URL(frame?.src).origin;}catch{}
    if(!frame?.contentWindow || !['https://www.youtube.com','https://www.youtube-nocookie.com','https://player.twitch.tv'].includes(origin)){
      onNotice('動画の読み込みが完了してから操作してください。');return;
    }
    if(frame!==frameRef.current){frameRef.current=frame;setMode('both');}
    const target=mode===next?'both':next;
    const token=crypto.randomUUID();
    request.current={frame,origin,token};setBusy(true);
    frame.contentWindow.postMessage({type:'vcr-audio-pan',mode:target,token},origin);
    clearTimeout(timer.current);
    timer.current=setTimeout(()=>{setBusy(false);onNotice('左右振り分け用のChrome拡張機能が必要です。GitHubの audio-extension フォルダを読み込んでページを更新してください。');},2800);
  };
  return <span className="pan-controls" ref={ref} aria-label="左右の音声振り分け">
    <button className={'pan-button'+(mode==='left'?' pan-selected':'')} disabled={disabled||busy} aria-pressed={mode==='left'} title="左耳のみ（もう一度押すと両耳）" onClick={()=>change('left')}>L</button>
    <button className={'pan-button'+(mode==='right'?' pan-selected':'')} disabled={disabled||busy} aria-pressed={mode==='right'} title="右耳のみ（もう一度押すと両耳）" onClick={()=>change('right')}>R</button>
  </span>;
}
async function requestArchiveName(parsed, signal) {
  const endpoint='http://127.0.0.1:18765/metadata/'+parsed.platform+'/'+parsed.id;
  for(let i=0;i<60;i++) {
    if(signal.aborted)return '';
    const response=await fetch(endpoint,{signal,cache:'no-store'});
    if(!response.ok)return '';
    const result=await response.json();
    if(result.status==='ready')return displayName(result.name);
    if(result.status!=='loading')return '';
    await new Promise(resolve=>setTimeout(resolve,2000));
  }
  return '';
}
function ArchivePlayer({ slot, startTime, onReady, onUnready, onError, onTransport, onBlocked, onName }) {
  const hostRef = useRef(null);
  const playerRef = useRef(null);
  const slotRef = useRef(slot);
  slotRef.current = slot;
  const initialTime = useRef(startTime);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const parsed = useMemo(() => parseArchive(slot.url), [slot.url]);
  const needsName=isDefaultTitle(slot);
  useEffect(()=>{
    if(!parsed || !needsName)return;
    const controller=new AbortController();
    requestArchiveName(parsed,controller.signal).then(name=>{
      if(name && !controller.signal.aborted)onName(slot.id,slot.url,name);
    }).catch(()=>{});
    return ()=>controller.abort();
  },[parsed,needsName,slot.id,slot.url,onName]);

  useEffect(() => {
    if (!parsed || !hostRef.current) return;
    const host = hostRef.current;
    let cancelled = false, rawPlayer, readyTimer, nameTimer;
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
      const iframe = host.querySelector('iframe');
      if (iframe && !/(^|;)\s*autoplay(?:\s|;|$)/.test(iframe.getAttribute('allow') || '')) {
        iframe.setAttribute('allow', [iframe.getAttribute('allow'), 'autoplay'].filter(Boolean).join('; '));
      }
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
                let attempts=0;
                const readName=()=>{
                  if(cancelled || !isDefaultTitle(slotRef.current) || attempts++>=30){clearInterval(nameTimer);return;}
                  try {
                    const name=displayName(p.getVideoData?.()?.author);
                    if(name){onName(slot.id,slot.url,name);clearInterval(nameTimer);}
                  } catch {}
                };
                nameTimer=setInterval(readName,1000);
                readName();
                ready({
                  getTime: () => p.getCurrentTime(), seek: s => p.seekTo(Math.max(0, s), true),
                  play: () => p.playVideo(), pause: () => p.pauseVideo(),
                  getState: () => p.getPlayerState(),
                  mute: value => value ? p.mute() : p.unMute(),
                  setVolume: value => p.setVolume(value),
                });
              },
              onStateChange: e => {
                if (cancelled || !registered) return;
                if (e.data === 1) onTransport(slot.id, 'play');
                if (e.data === 2) onTransport(slot.id, 'pause');
              },
              onAutoplayBlocked: () => { if (!cancelled) onBlocked(slot.id); },
              onError: e => {
                const reason = [101,150].includes(e.data) ? '外部サイトへの埋め込みが許可されていません' : e.data===100 ? '非公開・削除済み、またはアクセス権が必要な動画です' : 'YouTube再生エラー ('+e.data+')';
                fail(reason);
              },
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
          const events = window.Twitch.Player;
          rawPlayer.addEventListener(events.PLAY, () => { if (!cancelled && registered) onTransport(slot.id, 'play'); });
          rawPlayer.addEventListener(events.PAUSE, () => { if (!cancelled && registered) onTransport(slot.id, 'pause'); });
          rawPlayer.addEventListener(events.PLAYBACK_BLOCKED, () => { if (!cancelled) onBlocked(slot.id); });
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
      clearTimeout(readyTimer); clearInterval(nameTimer);
      if (registered) onUnready(slot.id, playerRef.current);
      try { rawPlayer?.destroy?.(); } catch {}
      try { playerRef.current?.pause(); } catch {}
      playerRef.current = null;
      host.replaceChildren();
    };
  }, [parsed, slot.id, slot.url, retry, onReady, onUnready, onError, onTransport, onBlocked, onName]);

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
      <a href={sourceURL(parsed, startTime)} target="_blank" rel="noreferrer">公式サイトで視聴・ログイン ↗</a>
      <small>会員限定動画は加入済みアカウントで公式サイトにログインしてください。外部埋め込みが禁止されている場合は公式サイトでのみ視聴できます。</small>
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

const emojiShortcodes=createShortcodeMap(emojiData);
function InlineEmote({part}) {
  const [failed,setFailed]=useState(false);
  const src=safeEmoteURL(part.src||'');
  return src && !failed ? <img className="chat-emote" src={src} alt={part.text} title={part.text} referrerPolicy="no-referrer" onError={()=>setFailed(true)} /> : <>{replaceShortcodes(part.text,emojiShortcodes)}</>;
}
function ChatBody({message}) {
  if(!message.parts?.length)return <>{replaceShortcodes(message.body,emojiShortcodes)}</>;
  return <>{message.parts.map((part,i)=>part.src?<InlineEmote key={i+'-'+part.src} part={part}/>:<React.Fragment key={i}>{replaceShortcodes(part.text,emojiShortcodes)}</React.Fragment>)}</>;
}
async function readCachedChat(parsed,signal) {
  const response=await fetch('http://127.0.0.1:18765/cached-chat/'+parsed.platform+'/'+parsed.id,{signal,cache:'no-store'});
  if(!response.ok)return null;
  const result=await response.json();
  return result.status==='ready'?(parsed.platform==='youtube'?parseChatReplay(result.raw):parseTwitchReplay(result.raw)):null;
}
async function autoChat(parsed, signal) {
  const url = 'http://127.0.0.1:18765/chat/' + parsed.platform + '/' + parsed.id;
  for (;;) {
    const response = await fetch(url, {signal, cache:'no-store'});
    if (!response.ok) throw new Error('補助ツール接続エラー');
    const result = await response.json();
    if (result.status === 'error') throw new Error(result.error);
    if (result.status === 'ready') return parsed.platform === 'youtube' ? parseChatReplay(result.raw) : parseTwitchReplay(result.raw);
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
        if(saved){
          setMessages(saved);
          if(!saved[0]?.emojiVersion){
            // Inspect existing disk cache only; never start a new download during migration.
            const upgraded=await readCachedChat(parsed,controller.signal).catch(()=>null);
            if(!controller.signal.aborted && upgraded?.[0]?.emojiVersion){
              setMessages(upgraded);
              await saveChat(cacheKey,upgraded).catch(()=>{});
            }
          }
        }else{
          const data=await autoChat(parsed,controller.signal);
          if(controller.signal.aborted)return;
          setMessages(data);
          await saveChat(cacheKey,data).catch(()=>{});
        }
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
      const data = parsed.platform === 'youtube' ? parseChatReplay(raw) : parseTwitchReplay(raw);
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
        <strong>{chatAuthor(m.author,parsed.platform)}</strong> {m.donation && <span className="chat-donation">{m.donation} </span>}<ChatBody message={m}/>
      </div>)}
    </div>}
  </div>;
}
function LocalArchivePlayer({slot,startTime,onReady,onUnready,onError,onTransport,onBlocked,onKeyboardSeek}) {
  const id=localId(slot.url);
  const videoRef=useRef(null), apiRef=useRef(null), startRef=useRef(startTime);
  startRef.current=startTime;
  const [record,setRecord]=useState(null),[src,setSrc]=useState(''),[error,setError]=useState('');
  const [needsPermission,setNeedsPermission]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let cancelled=false, objectURL='';
    setSrc('');setError('');setNeedsPermission(false);
    (async()=>{
      try{
        const rec=await getLocalRecord(id);
        if(cancelled)return;
        if(!rec)throw Error('登録情報がありません。ローカル動画から追加し直してください。');
        setRecord(rec);
        if(!await localPermission(rec)){if(!cancelled)setNeedsPermission(true);return;}
        const file=await localFile(rec);
        if(cancelled)return;
        objectURL=URL.createObjectURL(file);setSrc(objectURL);
      }catch(e){if(!cancelled)setError(e.message||'ファイルを開けません。');}
    })();
    return ()=>{cancelled=true;if(objectURL)URL.revokeObjectURL(objectURL);};
  },[id,attempt]);
  useEffect(()=>{
    const v=videoRef.current;
    if(!src || !v)return;
    let registered=false,waiting=false;
    const notifyPlay=()=>{if(registered)onTransport(slot.id,'play');};
    const notifyPause=()=>{if(registered&&!v.ended)onTransport(slot.id,'pause');};
    const onWait=()=>{waiting=true;},onPlaying=()=>{waiting=false;};
    const api={
      getTime:()=>v.currentTime,
      seek:t=>{if(Number.isFinite(t))v.currentTime=Math.min(Math.max(0,t),Number.isFinite(v.duration)?v.duration:Infinity);},
      play:()=>{v.play().catch(()=>onBlocked(slot.id));},
      pause:()=>v.pause(),
      getState:()=>v.seeking||(!v.paused&&waiting)?3:v.ended?0:v.paused?2:1,
      mute:b=>{v.muted=Boolean(b);},setVolume:n=>{v.volume=Math.max(0,Math.min(1,n/100));}
    };
    const ready=()=>{
      if(registered)return;
      const start=Math.min(Math.max(0,startRef.current||0),Number.isFinite(v.duration)?v.duration:Infinity);
      try{api.seek(start);}catch{}
      registered=true;apiRef.current=api;onReady(slot.id,api,start);
    };
    const fail=()=>{if(registered){onUnready(slot.id,api);registered=false;}setError('動画を再生できません。MP4（H.264/AAC）などブラウザ対応形式を確認してください。');onError(slot.id,'ローカル動画の再生エラー');};
    v.addEventListener('loadedmetadata',ready);v.addEventListener('play',notifyPlay);v.addEventListener('pause',notifyPause);
    v.addEventListener('waiting',onWait);v.addEventListener('playing',onPlaying);v.addEventListener('error',fail);
    if(v.readyState>=1)ready();
    return ()=>{
      registered=false;onUnready(slot.id,api);apiRef.current=null;
      v.removeEventListener('loadedmetadata',ready);v.removeEventListener('play',notifyPlay);v.removeEventListener('pause',notifyPause);
      v.removeEventListener('waiting',onWait);v.removeEventListener('playing',onPlaying);v.removeEventListener('error',fail);
      v.pause();disposeLocalPan(v);
    };
  },[src,slot.id,onReady,onUnready,onError,onTransport,onBlocked]);
  useEffect(()=>{
    const v=videoRef.current;if(v){v.muted=Boolean(slot.muted);v.volume=Math.max(0,Math.min(1,(slot.volume??70)/100));}
  },[src,slot.muted,slot.volume]);
  // Override native 5-second arrow shortcuts only on the hovered local video.
  useEffect(()=>{
    const onKeyDown=event=>{
      if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
      if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
      if(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;
      const v=videoRef.current;
      if(!v||!apiRef.current||v.readyState<1||!v.matches(':hover'))return;
      const duration=v.duration;
      if(!Number.isFinite(duration)||!Number.isFinite(v.currentTime))return;
      const target=Math.max(0,Math.min(duration,v.currentTime+(event.key==='ArrowLeft'?-10:10)));
      event.preventDefault();
      event.stopPropagation();
      if(target!==v.currentTime)onKeyboardSeek(slot.id,target);
    };
    window.addEventListener('keydown',onKeyDown,true);
    return ()=>window.removeEventListener('keydown',onKeyDown,true);
  },[slot.id,onKeyboardSeek]);
  const authorize=async()=>{
    try{
      if(await record.dir.requestPermission({mode:'read'})!=='granted')throw Error('読み取りが許可されませんでした。');
      setNeedsPermission(false);setAttempt(n=>n+1);localAccessChanged();
    }catch(e){setError(e.message||'読み取り許可に失敗しました。');}
  };
  return <div className="video-frame">
    {src && <video key={src} className="local-video" ref={videoRef} src={src} controls playsInline preload="metadata"
      tabIndex={0} onPointerEnter={e=>{
        // An embedded player can retain keyboard focus across frames.
        if(document.activeElement instanceof HTMLIFrameElement)e.currentTarget.focus({preventScroll:true});
      }} />}
    {!src && !error && !needsPermission && <div className="player-loading">ローカル動画を読み込み中…</div>}
    {(error||needsPermission) && <div className="player-placeholder player-error">
      <b>{error||'ローカル動画の読み取り許可が必要です。'}</b>
      {needsPermission?<button onClick={authorize}>フォルダのアクセスを許可</button>:<button onClick={()=>setAttempt(n=>n+1)}>再読み込み</button>}
    </div>}
  </div>;
}
function LocalChat({id,currentTime}) {
  const [messages,setMessages]=useState(null),[record,setRecord]=useState(null);
  const [error,setError]=useState(''),[needsPermission,setNeedsPermission]=useState(false),[attempt,setAttempt]=useState(0);
  const listRef=useRef(null);
  useEffect(()=>{
    const refresh=()=>setAttempt(n=>n+1);
    window.addEventListener('vcr-local-access',refresh);
    return ()=>window.removeEventListener('vcr-local-access',refresh);
  },[]);
  useEffect(()=>{
    let cancelled=false;
    setError('');setNeedsPermission(false);setMessages(null);
    (async()=>{
      try{
        const rec=await getLocalRecord(id);
        if(cancelled)return;
        if(!rec)throw Error('ローカル動画の登録情報がありません。');
        setRecord(rec);
        if(!await localPermission(rec)){if(!cancelled)setNeedsPermission(true);return;}
        const file=await localFile(rec,'chat');
        const rows=parseChatReplay(await file.text());
        if(!cancelled)setMessages(rows);
      }catch(e){if(!cancelled)setError(e.name==='NotFoundError'?'動画と同じ名前の .live_chat.json を同じフォルダに置いてください。':e.message||'コメントを読み込めません。');}
    })();
    return ()=>{cancelled=true;};
  },[id,attempt]);
  const visible=useMemo(()=>messagesAt(messages||[],currentTime),[messages,currentTime]);
  const last=visible.at(-1);
  useEffect(()=>{if(listRef.current)listRef.current.scrollTop=listRef.current.scrollHeight;},[last,messages]);
  const authorize=async()=>{
    try{if(await record.dir.requestPermission({mode:'read'})!=='granted')throw Error('読み取りが許可されませんでした。');localAccessChanged();}
    catch(e){setError(e.message);}
  };
  return <div className="chat-replay replay-local">
    <div className="chat-replay-tools"><p>ローカルコメント ｜ {messages?messages.length.toLocaleString()+' 件':needsPermission?'アクセス許可待ち':error?'未読み込み':'読み込み中…'} ｜ {formatTime(currentTime)}</p>
      {error&&<p role="alert">{error}</p>}
      <div className="chat-file-actions">{needsPermission?<button onClick={authorize}>フォルダのアクセスを許可</button>:<button onClick={()=>setAttempt(n=>n+1)}>コメントを再読み込み</button>}</div>
    </div>
    {messages&&<div className="chat-message-list" ref={listRef}>{visible.length===0?<p>この再生位置までにチャットはありません。</p>:visible.map((m,i)=><div className="chat-message" key={m.time+'-'+m.author+'-'+i}><strong>{chatAuthor(m.author,'youtube')}</strong> {m.donation&&<span className="chat-donation">{m.donation} </span>}<ChatBody message={m}/></div>)}</div>}
  </div>;
}

function ChatReplay({ slot, currentTime }) {
  const parsed = slot ? parseArchive(slot.url) : null;
  if (!parsed) return <div className="chat-empty">表示するアーカイブを選択してください。</div>;
  if(parsed.platform==='local')return <LocalChat key={parsed.id} id={parsed.id} currentTime={currentTime}/>;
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
  const [upperChatId,setUpperChatId]=useState(()=>{try{return localStorage.getItem('vcr-upper-chat')||'';}catch{return '';}});
  const [chatToolsOpen,setChatToolsOpen]=useState({});
  useEffect(()=>{try{localStorage.setItem('vcr-upper-chat',upperChatId);}catch{}},[upperChatId]);
  const [chatVisible, setChatVisible] = useState(initial.chatVisible);
  const [menuOpen, setMenuOpen] = useState(false);
  const [manageOpen,setManageOpen]=useState(false);
  const [localFolder,setLocalFolder]=useState(null);
  const [localFiles,setLocalFiles]=useState([]);
  const [localBusy,setLocalBusy]=useState(false);
  const [removeConfirm,setRemoveConfirm]=useState(null);
  const onName=useCallback((id,url,name)=>{
    setSlots(prev=>{
      const target=prev.find(s=>s.id===id && s.url===url);
      if(!target || !isDefaultTitle(target))return prev;
      return prev.map(s=>s.id===id?{...s,title:name}:s);
    });
  },[]);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [presetStore] = useState(() => {
    try { return {items:readPresets(localStorage), error:''}; }
    catch { return {items:[],error:'保存一覧を読み込めません。ブラウザのストレージを確認してください。'}; }
  });
  const [presets, setPresets] = useState(presetStore.items);
  const [presetName, setPresetName] = useState('');
  const [presetNotice, setPresetNotice] = useState(presetStore.error);
  const [confirmPreset, setConfirmPreset] = useState(null);
  const [audioActiveIds, setAudioActiveIds] = useState([]);
  const [positions, setPositions] = useState(initial.positions);
  const positionRef = useRef({ ...initial.positions });
  const startupRef = useRef({});
  const players = useRef({});
  const syncBusy = useRef(0);
  const [calibrating, setCalibrating] = useState(false);
  const calibrationRef = useRef(false);
  const [, setGroupPlaying] = useState(false);
  const [notice, setNotice] = useState('');
  const transportRef = useRef(null);
  if (!transportRef.current) transportRef.current = createTransport(() => players.current, setGroupPlaying);
  const playerSamples = useRef({});
  const onTransport = useCallback((id, action) => transportRef.current.native(id, action), []);
  const onBlocked = useCallback(() => setNotice('ブラウザが一部の再生を制限しました。上部の「全動画再生」を押してください。'), []);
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
    transportRef.current.ready(id);
    setStatus('プレイヤーを読み込みました');
  }, []);
  const unregisterPlayer = useCallback((id, player) => {
    if (players.current[id] === player) {
      delete players.current[id];
      delete startupRef.current[id];
      transportRef.current.remove(id);
    }
  }, []);
  const reportError = useCallback((id, message) => setStatus(message), []);

  // Explicit keyboard seeks bypass the polling lock so successive presses
  // keep all loaded archives in sync, while calibration remains independent.
  const onKeyboardSeek = useCallback((id, target) => {
    const { slots: currentSlots, masterId: currentMaster } = sessionRef.current;
    const source = currentSlots.find(s => s.id === id);
    if (!source || !players.current[id] || !Number.isFinite(target)) return;
    const editing = calibrationRef.current;
    const sourceOffset = source.offset || 0;
    if (!editing) syncBusy.current = Date.now() + 1800;
    for (const s of currentSlots) {
      if (editing && s.id !== id) continue;
      const p = players.current[s.id];
      if (!p) continue;
      const next = s.id === id ? target : target + (s.offset || 0) - sourceOffset;
      if (next < 0) continue;
      try {
        transportRef.current.seek(s.id);
        p.seek(next);
        delete startupRef.current[s.id];
        delete playerSamples.current[s.id];
        positionRef.current[s.id] = Math.floor(next);
      } catch {}
    }
    setPositions({ ...positionRef.current });
    persist();
    if (!editing || currentMaster === id) {
      const masterOffset = currentSlots.find(s => s.id === currentMaster)?.offset || 0;
      setTime(Math.max(0, target - sourceOffset + masterOffset));
    }
  }, [persist]);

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
      if (changed && (calibrationRef.current || now >= syncBusy.current)) {
        positionRef.current = nextPositions;
        setPositions(nextPositions);
        persist();
      }
      setAudioActiveIds(active.filter(item => item.state === 1 && slots.some(s => s.id === item.id && !s.muted && (s.volume ?? 70) > 0)).map(item => item.id));
      if (calibrationRef.current || now < syncBusy.current) {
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
        }
      }

      // Refresh baselines before applying commands, including during the lock.
      active.forEach(item => { samples[item.id] = { time: item.current, state: item.state, at: now }; });
      if (source && eventType) {
        syncBusy.current = Date.now() + 1800;
        const sourceOffset = source.offset;
        const masterOffset = slots.find(s => s.id === effectiveMaster)?.offset || 0;
        if (eventType === 'seek') {
          const logicalTime = source.current - sourceOffset + masterOffset;
          setTime(Math.max(0, logicalTime));
        }
        slots.forEach(item => {
          if (item.id === source.id) return;
          const player = players.current[item.id];
          if (!player) return;
          try {
            if (eventType === 'seek') {
              const target = source.current + (item.offset || 0) - sourceOffset;
              if (target >= 0) {
                transportRef.current.seek(item.id);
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

      }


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
    if (calibrationRef.current) return;
    const parsed = parseArchive(urlInput);
    if (!parsed || parsed.platform==='local') { setStatus('URLを認識できません。YouTubeまたはTwitchのVOD URLを確認してください'); return; }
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
  const chooseLocalFolder=async()=>{
    if(calibrationRef.current||localBusy)return;
    if(!window.showDirectoryPicker){setNotice('ローカル動画はデスクトップ版ChromeまたはEdgeで利用してください。');return;}
    try{
      const dir=await window.showDirectoryPicker({mode:'read'});
      setLocalBusy(true);
      const files=await listLocalVideos(dir);
      setLocalFolder(dir);setLocalFiles(files);
      setMenuOpen(false);setPresetsOpen(false);setManageOpen(false);
    }catch(e){if(e.name!=='AbortError')setNotice(e.message||'フォルダを開けません。');}
    finally{setLocalBusy(false);}
  };
  const addLocal=async filename=>{
    if(calibrationRef.current||localBusy||!localFolder)return;
    if(sessionRef.current.slots.filter(s=>s.url).length>=9){setNotice('登録できるアーカイブは最大9件です。');return;}
    setLocalBusy(true);
    try{
      const rec=await registerLocal(localFolder,filename);
      if(calibrationRef.current)return;
      const next={...blankSlot(),url:LOCAL_PREFIX+rec.id,title:rec.title};
      setSlots(prev=>{
        if(prev.filter(s=>s.url).length>=9)return prev;
        const empty=prev.find(s=>!s.url);
        return empty?prev.map(s=>s.id===empty.id?next:s):[...prev,next];
      });
      setLocalFolder(null);setLocalFiles([]);setNotice('ローカル動画を追加しました。');
    }catch(e){setNotice(e.message||'ローカル動画を追加できません。');}
    finally{setLocalBusy(false);}
  };
  const removeSlot = id => {
    if(calibrationRef.current)return;
    const oldPlayer=players.current[id];
    delete players.current[id];
    try{oldPlayer?.pause();}catch{}
    transportRef.current.remove(id);
    setSlots(prev => prev.filter(s => s.id !== id));
    delete startupRef.current[id];
    delete positionRef.current[id];
    setPositions({ ...positionRef.current });
    if (masterId === id) setMasterId(null);
    setRemoveConfirm(null);
  };

  const seekAll = (masterSeconds) => {
    const masterOffset = slots.find(s => s.id === effectiveMaster)?.offset || 0;
    syncBusy.current = Date.now() + 1800;
    slots.forEach(s => {
      const p = players.current[s.id];
      if (!p) return;
      const target = masterSeconds + s.offset - masterOffset;
      if (target >= 0) { try { transportRef.current.seek(s.id); p.seek(target); positionRef.current[s.id] = Math.floor(target); } catch {} }
    });
    setPositions({ ...positionRef.current });
    persist();
    setTime(masterSeconds);

  };
  const setMaster = id => {
    const newOffset = slots.find(s => s.id === id)?.offset || 0;
    setSlots(prev => prev.map(s => ({ ...s, offset: s.offset - newOffset })));
    setMasterId(id);
    setStatus('マスターを切り替えました。同期関係は維持されます');
  };
  const playAll = () => { setNotice(''); transportRef.current.group('play'); };
  const pauseAll = () => { setNotice(''); transportRef.current.group('pause'); };
  const beginCalibration = () => {
    if (slots.filter(s => s.url).length < 2) { setNotice('同期設定には動画が2本以上必要です。'); return; }
    calibrationRef.current = true;
    transportRef.current.mode(true);
    syncBusy.current = 0;
    playerSamples.current = {};
    Object.values(players.current).forEach(p => { try { p.pause(); } catch {} });
    setCalibrating(true); setMenuOpen(false); setManageOpen(false); setPresetsOpen(false); setLocalFolder(null);
    setNotice('基準動画に合わせて各動画のシークバーを個別に調整し、全動画を停止して「同期中・完了」を押してください。');
  };
  const finishCalibration = () => {
    try {
      const result = captureOffsets(slots, players.current, effectiveMaster);
      positionRef.current = Object.fromEntries(Object.entries(result.times).map(([id,t])=>[id,Math.floor(t)]));
      setPositions({...positionRef.current});
      setTime(result.times[effectiveMaster]);
      playerSamples.current = {};
      setSlots(result.slots);
      calibrationRef.current = false; transportRef.current.mode(false); setCalibrating(false);
      setNotice('同期位置を保存しました。以降はすべての動画が連動します。');
    } catch(e) { setNotice(e.message || '同期位置を取得できませんでした。'); }
  };
  const cancelCalibration = () => {
    calibrationRef.current = false; transportRef.current.mode(false); setCalibrating(false);
    playerSamples.current = {};
    Object.values(players.current).forEach(p => { try { p.pause(); } catch {} });
    const p = players.current[effectiveMaster];
    try { if (p) seekAll(p.getTime()); } catch {}
    setNotice('同期設定を取り消しました。以前の時間差を維持します。');
  };
  const commitPresets = next => {
    if (presetStore.error) throw new Error(presetStore.error);
    writePresets(localStorage, next);
    setPresets(next);
  };
  const savePreset = () => {
    if (calibrationRef.current) return;
    const name = presetName.trim();
    if (!name) { setPresetNotice('保存名を入力してください。'); return; }
    if (presets.some(p => p.name === name)) { setPresetNotice('同じ名前が存在します。一覧の「上書き」を使用してください。'); return; }
    try {
      const session = snapshotSession(sessionRef.current, positionRef.current);
      commitPresets([{id:crypto.randomUUID(),name,session,updatedAt:Date.now()}, ...presets]);
      setPresetName(''); setConfirmPreset(null); setPresetNotice('「'+name+'」を保存しました。');
    } catch(e) { setPresetNotice(e.message || '保存に失敗しました。'); }
  };
  const changePreset = (preset, action) => {
    if (calibrationRef.current) return;
    if (confirmPreset?.id !== preset.id || confirmPreset?.action !== action) { setConfirmPreset({id:preset.id,action}); return; }
    try {
      if (action === 'delete') {
        commitPresets(presets.filter(p=>p.id!==preset.id));
        setPresetNotice('「'+preset.name+'」を一覧から削除しました。コメントの保存データは維持しています。');
      } else {
        const session = snapshotSession(sessionRef.current, positionRef.current);
        commitPresets(presets.map(p=>p.id===preset.id?{...p,session,updatedAt:Date.now()}:p));
        setPresetNotice('「'+preset.name+'」を上書きしました。');
      }
      setConfirmPreset(null);
    } catch(e) { setPresetNotice(e.message || '保存に失敗しました。'); }
  };
  const loadPreset = preset => {
    if (calibrationRef.current) return;
    try {
      const restored = restorePreset(preset);
      // Commit storage first. Never destroy the current view if storage rejects the restore.
      writeSession(localStorage, restored);
      transportRef.current.mode(true);
      const previousPlayers = players.current;
      players.current = {}; startupRef.current = {}; playerSamples.current = {};
      Object.values(previousPlayers).forEach(p=>{try{p.pause();}catch{}});
      syncBusy.current = 0;
      positionRef.current = {...restored.positions};
      sessionRef.current = {slots:restored.slots,masterId:restored.masterId,chatSlotId:restored.chatSlotId,chatVisible:restored.chatVisible};
      setSlots(restored.slots); setMasterId(restored.masterId);
      setChatSlotId(restored.chatSlotId); setChatVisible(restored.chatVisible);
      setPositions({...restored.positions}); setTime(restored.positions[restored.masterId]||0);
      setAudioActiveIds([]); setUrlInput('');
      transportRef.current.mode(false);
      setPresetsOpen(false); setMenuOpen(false); setManageOpen(false); setRemoveConfirm(null); setConfirmPreset(null);
      setNotice('「'+preset.name+'」を呼び出しました。');
    } catch(e) { setPresetNotice(e.message || '呼び出しに失敗しました。'); }
  };
  const layoutClass = slots.length <= 1 ? 'one' : slots.length === 2 ? 'two' : slots.length <= 4 ? 'four' : slots.length <= 6 ? 'six' : 'nine';

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark">V</div><div><h1>VCR MULTI VIEWER</h1><p>SYNCED ARCHIVE WORKSPACE</p></div></div>
      <div className="top-meta">{calibrating ? <><button className="calibration-active" onClick={finishCalibration}>● 同期中・完了</button><button className="menu-button" onClick={cancelCalibration}>取消</button></> : <><button className="group-play" onClick={playAll} title="すべての動画を再生">▶ 全動画再生</button><button className="menu-button" onClick={pauseAll} title="すべての動画を一時停止">Ⅱ 停止</button></>}<span className="count-pill">{slots.length} / 9</span><button className="menu-button" disabled={calibrating} onClick={()=>{setMenuOpen(false);setPresetsOpen(false);setManageOpen(v=>!v);setRemoveConfirm(null);}}>動画管理</button><button className="menu-button" disabled={calibrating} onClick={() => {setManageOpen(false);setMenuOpen(false);setPresetsOpen(v=>!v);setConfirmPreset(null);}}>保存一覧</button><button className="menu-button" onClick={() => {setManageOpen(false);setPresetsOpen(false);setMenuOpen(v => !v);}}>☰ メニュー</button></div>
    </header>
    {localFolder && <div className="settings-menu local-menu">
      <div className="settings-head"><strong>ローカル動画を追加</strong><button disabled={localBusy} onClick={()=>{setLocalFolder(null);setLocalFiles([]);}}>閉じる ×</button></div>
      <p>{localFolder.name} 内の動画を選んでください。同名の .live_chat.json は自動で読み込みます。</p>
      <div className="preset-list">{localFiles.length===0&&<p>対応する動画が見つかりません（MP4 / WebM / M4V / MOV / OGV）。</p>}
      {localFiles.map(f=><div key={f.filename} className="preset-item"><div className="preset-summary"><strong>{f.filename}</strong><small>{f.hasChat?'コメントあり':'コメントなし'}</small></div><button disabled={localBusy||calibrating} className="primary" onClick={()=>addLocal(f.filename)}>追加</button></div>)}</div>
    </div>}
    {manageOpen && <div className="settings-menu manage-menu">
      <div className="settings-head"><strong>動画管理</strong><button onClick={()=>{setManageOpen(false);setRemoveConfirm(null);}}>閉じる ×</button></div>
      <p>削除すると現在の画面から動画を取り除きます。保存一覧・取得済みコメントは削除されません。</p>
      <div className="preset-list">
        {slots.filter(s=>s.url).length===0 && <p>動画がありません。</p>}
        {slots.filter(s=>s.url).map(s=><div className="preset-item" key={s.id}>
          <div className="preset-summary"><strong>{slots.findIndex(x=>x.id===s.id)+1}. {s.title || 'アーカイブ'}</strong><small>{localId(s.url)?'ローカル動画':parseArchive(s.url)?.platform==='youtube'?'YouTube':'Twitch'}</small></div>
          {removeConfirm===s.id ? <div className="preset-actions"><button className="remove-confirm" onClick={()=>removeSlot(s.id)}>削除を確定</button><button onClick={()=>setRemoveConfirm(null)}>取消</button></div> : <button onClick={()=>setRemoveConfirm(s.id)}>動画を閉じる</button>}
        </div>)}
      </div>
      <p>会員限定動画：加入済みのアカウントで公式サイトにログインし、必要ならこのサイトのサードパーティCookieを許可して再読み込みしてください。埋め込み制限は解除できません。</p>
      <div className="account-links"><a href="https://www.youtube.com/" target="_blank" rel="noreferrer">YouTubeを開く ↗</a><a href="https://www.twitch.tv/" target="_blank" rel="noreferrer">Twitchを開く ↗</a></div>
    </div>}
    {presetsOpen && <div className="settings-menu presets-menu">
      <div className="settings-head"><strong>アーカイブ保存一覧</strong><button onClick={()=>{setPresetsOpen(false);setConfirmPreset(null);}}>閉じる ×</button></div>
      <form className="preset-create" onSubmit={e=>{e.preventDefault();savePreset();}}>
        <input aria-label="保存名" maxLength={80} placeholder="例：VCR3日目" value={presetName} onChange={e=>setPresetName(e.target.value)} />
        <button className="primary" type="submit" disabled={!!presetStore.error}>現在の一覧を保存</button>
      </form>
      <p>動画の順番・再生位置・同期設定・音量をまとめて保存します。呼び出すと現在の画面が切り替わります。変更を残すには保存または上書きしてください。</p>
      {presetNotice && <p className="preset-notice" role="status">{presetNotice}</p>}
      <div className="preset-list">
        {presets.length===0 && <p>保存済みの一覧はありません。</p>}
        {presets.map(p=><div className="preset-item" key={p.id}>
          <div className="preset-summary"><strong>{p.name}</strong><small>{p.session.slots.length}画面　{p.updatedAt?new Date(p.updatedAt).toLocaleString('ja-JP'):''}</small></div>
          <div className="preset-actions">
            <button className="primary" onClick={()=>loadPreset(p)}>呼び出す</button>
            <button onClick={()=>changePreset(p,'overwrite')}>{confirmPreset?.id===p.id && confirmPreset?.action==='overwrite'?'上書き確定':'上書き'}</button>
            <button className="preset-delete" onClick={()=>changePreset(p,'delete')}>{confirmPreset?.id===p.id && confirmPreset?.action==='delete'?'削除確定':'削除'}</button>
            {confirmPreset?.id===p.id && <button onClick={()=>setConfirmPreset(null)}>取消</button>}
          </div>
        </div>)}
      </div>
      <p>取得済みコメントは動画IDごとに共有されます。一覧の削除でコメントデータは削除されません。</p>
    </div>}
    {menuOpen && <div className="settings-menu">
      <div className="settings-head"><strong>同期設定</strong><button onClick={() => setMenuOpen(false)}>閉じる ×</button></div>
      <p>基準動画を選択して同期設定を開始すると、各動画のシークバーを独立して調整できます。同じ場面に合わせたら画面上部の「同期中・完了」で全動画の時間差を一括保存します。</p>
      <label>基準動画 <select disabled={calibrating} value={effectiveMaster || ''} onChange={e=>setMaster(e.target.value)}>{slots.filter(s=>s.url).map((s,i)=><option key={s.id} value={s.id}>{i+1}. {s.title || 'アーカイブ'}</option>)}</select></label>
      <div className="settings-footer"><button className="primary" disabled={calibrating} onClick={beginCalibration}>同期設定を開始</button><span>{status}</span></div>
    </div>}
    {notice && <div className={'sync-notice'+(calibrating?' editing':'')} role="status"><span>{notice}</span>{!calibrating && <button onClick={()=>setNotice('')} aria-label="通知を閉じる">×</button>}</div>}
    <section className="toolbar">
      <div className="url-entry"><span className="url-icon">↗</span><input value={urlInput} onChange={e => setUrlInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && addArchive()} placeholder="YouTube / Twitch アーカイブURLを貼り付け" /><button disabled={calibrating} onClick={addArchive}>＋ 追加</button></div>
      <button className="local-add-button" disabled={calibrating||localBusy} onClick={chooseLocalFolder}>＋ ローカル動画</button>
      <div className="toolbar-hint">YouTube VOD・Twitch VOD・ローカル動画に対応</div>
    </section>
    <section className="workspace">
      <div className={'workspace-layout' + (chatVisible ? '' : ' chat-closed')}>
        <div className="video-area">
          <div className={'video-grid ' + layoutClass}>
            {[...slots].sort((a,b)=>a.id.localeCompare(b.id)).map(slot => <article className={'video-card ' + (audioActiveIds.includes(slot.id) ? 'audio-active' : '')} key={slot.id} style={{order:slots.findIndex(s=>s.id===slot.id)}}>
              {localId(slot.url)?<LocalArchivePlayer slot={slot} startTime={positions[slot.id] || 0} onReady={registerPlayer} onUnready={unregisterPlayer} onError={reportError} onTransport={onTransport} onBlocked={onBlocked} onKeyboardSeek={onKeyboardSeek}/>:<ArchivePlayer slot={slot} startTime={positions[slot.id] || 0} onReady={registerPlayer} onUnready={unregisterPlayer} onError={reportError} onTransport={onTransport} onBlocked={onBlocked} onName={onName} />}
              <div className="card-controls">
                {calibrating && <span className={'calibration-label'+(slot.id===effectiveMaster?' reference':'')}>{slot.id===effectiveMaster?'基準':'調整'}</span>}
                <button className="move-earlier" disabled={slots[0]?.id===slot.id || calibrating} title="ひとつ前へ移動" aria-label={(slot.title || '動画')+'をひとつ前へ移動'} onClick={()=>setSlots(prev=>moveEarlier(prev,slot.id))}>←</button>
                <input className="title-input" value={slot.title} onChange={e => updateSlot(slot.id, { title: e.target.value, titleManual: true })} aria-label="配信者名" placeholder="配信者名 / メモ" />
                <div className="card-actions">
                  {localId(slot.url)&&<span className="local-label" title="PC内の動画">LOCAL</span>}
                  {parseArchive(slot.url) && !localId(slot.url) && <a className="source-link" href={sourceURL(parseArchive(slot.url), positions[slot.id])} target="_blank" rel="noreferrer" title="公式サイトで現在位置から視聴（ログイン・会員限定動画にも）" aria-label="公式サイトで視聴">↗</a>}
                  <button className={'sound-icon '+(slot.muted?'':'sound-on')} title={slot.muted?'ミュート解除':'ミュート'} aria-label={slot.muted?'ミュート解除':'ミュート'} aria-pressed={!slot.muted} onClick={() => updateSlot(slot.id, { muted: !slot.muted })}><SoundIcon muted={slot.muted}/></button>
                  <PanControls disabled={!slot.url} onNotice={setNotice} />
                  <input className="volume-slider" aria-label="音量" type="range" min="0" max="100" value={slot.volume ?? 70} onChange={e => updateSlot(slot.id, { volume: Number(e.target.value), muted: Number(e.target.value) === 0 })} />
                  <span className="volume-value">{slot.volume ?? 70}%</span>
                  <button className={'chat-toggle' + (chatVisible && effectiveChat === slot.id && slot.url ? ' chat-selected' : '')} aria-pressed={Boolean(chatVisible && effectiveChat === slot.id && slot.url)} disabled={!slot.url} onClick={() => { setChatSlotId(slot.id); setChatVisible(true); }}>コメント</button>

                </div>

              </div>
            </article>)}
          </div>

        </div>
        {chatVisible ? <div className="dual-chat">
          {[{key:'upper',id:upperChatId},{key:'lower',id:effectiveChat}].map(panel=><aside key={panel.key} className={'chat-panel compact-chat '+(chatToolsOpen[panel.key]?'tools-open':'')}>
            <div className="chat-panel-head">
              {panel.key==='upper'?<select aria-label="右上のコメント欄" value={slots.some(s=>s.id===upperChatId&&s.url)?upperChatId:''} onChange={e=>setUpperChatId(e.target.value)}>
                <option value="">コメント欄（上）を選択</option>
                {slots.filter(s=>s.url).map(s=><option key={s.id} value={s.id}>{slots.indexOf(s)+1}. {s.title||'アーカイブ'}</option>)}
              </select>:<h2>{slots.find(s=>s.id===effectiveChat)?.title||'コメント欄（下）'}</h2>}
              <button title="コメント取得設定" aria-expanded={!!chatToolsOpen[panel.key]} onClick={()=>setChatToolsOpen(v=>({...v,[panel.key]:!v[panel.key]}))}>⚙</button>
              {panel.key==='upper'&&<button onClick={()=>setChatVisible(false)}>閉じる</button>}
            </div>
            <ChatReplay slot={slots.find(s=>s.id===panel.id)} currentTime={positions[panel.id]||0}/>
          </aside>)}
        </div> : <button className="show-chat-button" onClick={() => setChatVisible(true)}>コメント欄を表示</button>}
      </div>
    </section>

  </main>;
}
