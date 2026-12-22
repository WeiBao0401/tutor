// Work that outlives the screen that started it (an explanation streaming in, a paper being analysed).
// A job keeps its latest state in memory; screens subscribe while they are shown. The work itself saves its results
// to the store, so a screen that opens after the job finished just reads the store.
//   createJobs() -> { start(id, run, initialState) -> job, get(id) -> job | null, watch(id, fn) -> unwatch, stop(id),
//                     busy() -> boolean  (something is still running) }
//   run({ signal, update }) -> Promise      update(patch) merges into job.state and notifies watchers
//   job = { id, state, running, error, result }
export function createJobs() {
  const map = new Map();
  // keep the screen on while something is running: iOS suspends the page when the phone locks, and the stream dies
  let lock = null;
  const awake = async () => {
    try {
      if (map.size && !lock && globalThis.navigator && navigator.wakeLock && document.visibilityState === 'visible') {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { lock = null; });
      } else if (!map.size && lock) { const l = lock; lock = null; await l.release(); }
    } catch (e) { lock = null; }
  };
  if (globalThis.document) document.addEventListener('visibilitychange', () => { awake(); });
  const notify = job => { for (const fn of [...job.listeners]) { try { fn(job); } catch (e) { console.warn('job listener', e); } } };
  return {
    start(id, run, initial = {}) {
      const old = map.get(id);
      if (old && old.running) return old;
      const ctrl = new AbortController();
      const job = { id, state: { ...initial }, listeners: new Set(), running: true, error: null, result: null, stop: () => ctrl.abort() };
      map.set(id, job);
      awake();
      const update = patch => { Object.assign(job.state, patch); notify(job); };
      job.promise = Promise.resolve().then(() => run({ signal: ctrl.signal, update }))
        .then(r => { job.result = r; }, e => { job.error = e; })
        .finally(() => { job.running = false; if (map.get(id) === job) map.delete(id); awake(); notify(job); });
      return job;
    },
    get: id => map.get(id) || null,
    watch(id, fn) {
      const job = map.get(id);
      if (!job) return () => {};
      job.listeners.add(fn);
      return () => job.listeners.delete(fn);
    },
    stop(id) { const job = map.get(id); if (job) job.stop(); },
    busy: () => map.size > 0,   // a finished job leaves the map
  };
}
