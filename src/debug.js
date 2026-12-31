// index.html?timer replaces requestAnimationFrame, for testing in hidden or locked windows, where browsers slow it to
// one frame a second (and setTimeout too, hence the message channel). Burns a CPU core: not for normal use.
if (/[?&]timer/.test(location.search)) {
  const ch = new MessageChannel(); let queue = [], next = 0;
  ch.port1.onmessage = () => {
    const now = performance.now();
    if (now >= next) { next = Math.max(next + 1000 / 60, now - 50); const run = queue; queue = []; for (const cb of run) cb(now); }
    if (queue.length) ch.port2.postMessage(0);
  };
  window.requestAnimationFrame = (cb) => { queue.push(cb); if (queue.length === 1) ch.port2.postMessage(0); return 0; };
}
