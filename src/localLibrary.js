// Read-only file handles live in this browser's IndexedDB; no file bytes are uploaded.
export const LOCAL_PREFIX = 'vcr-local:';
export function localId(url) {
  return /^vcr-local:([0-9a-f-]{36})$/i.exec(url || '')?.[1] || null;
}
export function sidecars(filename) {
  const stem=filename.replace(/\.[^.]+$/, '');
  return {chat:stem+'.live_chat.json',info:stem+'.info.json',stem};
}
export function isVideoFile(name) {
  return /\.(mp4|webm|m4v|mov|ogv)$/i.test(name) && !/\.f\d+\.[^.]+$/i.test(name);
}
async function dbAction(mode, action) {
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('vcr-local-library-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('files',{keyPath:'id'});
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('files',mode);
      const req=action(tx.objectStore('files'));
      tx.oncomplete=()=>resolve(req.result);
      tx.onerror=tx.onabort=()=>reject(tx.error || req.error);
    });
  } finally {db.close();}
}
export const getLocalRecord=id=>dbAction('readonly',store=>store.get(id));
const getAll=()=>dbAction('readonly',store=>store.getAll());
const put=record=>dbAction('readwrite',store=>store.put(record));
export async function listLocalVideos(dir) {
  const names=[];
  for await(const [name,handle] of dir.entries())if(handle.kind==='file')names.push(name);
  const set=new Set(names);
  return names.filter(isVideoFile).sort((a,b)=>a.localeCompare(b,'ja',{numeric:true})).map(filename=>({
    filename,hasChat:set.has(sidecars(filename).chat)
  }));
}
export async function registerLocal(dir,filename) {
  if(!isVideoFile(filename))throw Error('対応していない動画形式です。');
  await dir.getFileHandle(filename);
  let old;
  for(const record of await getAll()){
    if(record.filename===filename && await dir.isSameEntry(record.dir).catch(()=>false)){old=record;break;}
  }
  const {stem,info}=sidecars(filename);
  let title=stem;
  try{
    const file=await (await dir.getFileHandle(info)).getFile();
    const data=JSON.parse(await file.text());
    title=String(data.uploader || data.channel || data.title || stem).slice(0,160);
  }catch{}
  const record={id:old?.id||crypto.randomUUID(),dir,filename,title};
  await put(record);
  return record;
}
export async function localPermission(record) {
  if(!record)throw Error('ローカル動画の登録情報がありません。フォルダから追加し直してください。');
  return await record.dir.queryPermission({mode:'read'})==='granted';
}
export async function localFile(record,kind='video') {
  if(!await localPermission(record))throw Error('ローカルフォルダの読み取り許可が必要です。');
  const name=kind==='chat'?sidecars(record.filename).chat:record.filename;
  return await (await record.dir.getFileHandle(name)).getFile();
}
export const localAccessChanged=()=>window.dispatchEvent(new Event('vcr-local-access'));
const graphs=new WeakMap();
let audioContext;
export async function localPan(video,mode) {
  let g=graphs.get(video);
  if(!g && mode==='both')return;
  if(!g){
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC)throw Error('このブラウザは音声振り分けに対応していません。');
    audioContext ||= new AC();
    await audioContext.resume();
    if(audioContext.state!=='running')throw Error('音声処理を開始できません。');
    const mono=audioContext.createGain(), pan=audioContext.createStereoPanner();
    mono.channelCount=1;mono.channelCountMode='explicit';mono.channelInterpretation='speakers';
    mono.connect(pan);pan.connect(audioContext.destination);
    const source=audioContext.createMediaElementSource(video);
    g={source,mono,pan};graphs.set(video,g);
  }
  if(audioContext.state!=='running')await audioContext.resume();
  g.source.disconnect();
  if(mode==='both')g.source.connect(audioContext.destination);
  else{g.pan.pan.value=mode==='left'?-1:1;g.source.connect(g.mono);}
}
export function disposeLocalPan(video) {
  const g=graphs.get(video);
  if(g){g.source.disconnect();g.mono.disconnect();g.pan.disconnect();graphs.delete(video);}
}
