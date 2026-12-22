// Wait for the actual API, not only the bootstrap script's load event.
const pending = new Map();
export function loadPlayerApi(src, test, readyCallback) {
  if (test()) return Promise.resolve();
  if (pending.has(src)) return pending.get(src);
  const promise = new Promise((resolve, reject) => {
    let script = [...document.scripts].find(s => s.src === src);
    let done = false, interval, timeout;
    const previous = readyCallback && window[readyCallback];
    const cleanup = () => {
      clearInterval(interval);
      clearTimeout(timeout);
      script?.removeEventListener('load', check);
      script?.removeEventListener('error', fail);
      if (readyCallback && window[readyCallback] === callback) {
        if (previous) window[readyCallback] = previous;
        else delete window[readyCallback];
      }
    };
    const finish = error => {
      if (done) return;
      done = true;
      cleanup();
      if (error) {
        script?.remove();
        reject(error);
      } else resolve();
    };
    const check = () => { if (test()) finish(); };
    const fail = () => finish(new Error('プレイヤーAPIの読み込みに失敗しました'));
    const callback = (...args) => {
      try { if (typeof previous === 'function') previous(...args); }
      finally { check(); }
    };
    if (readyCallback) window[readyCallback] = callback;
    if (!script) {
      script = document.createElement('script');
      script.src = src;
      script.async = true;
    }
    script.addEventListener('load', check);
    script.addEventListener('error', fail);
    interval = setInterval(check, 50);
    timeout = setTimeout(() => finish(new Error('プレイヤーAPIの準備がタイムアウトしました')), 20000);
    if (!script.isConnected) document.head.appendChild(script);
    check();
  });
  pending.set(src, promise);
  promise.then(() => pending.delete(src), () => pending.delete(src));
  return promise;
}
