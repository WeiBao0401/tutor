// The microphone between two uses. An iPhone Home Screen app asks “允许使用麦克风” again whenever the last
// microphone stream was stopped, so the stream is not stopped when a dictation ends: it is kept KEEP_MS and handed
// to the next one, which then starts at once and without the question. It really stops after KEEP_MS without use,
// when the app goes to the background, or when its track is no longer live. Nothing is recorded while it is kept:
// no audio graph is attached to it, so no sample is read.
//   micGetter(getUserMedia) -> getUserMedia that hands out the kept stream when there is one
//   releaseMic(stream)      in place of stopping the tracks
//   dropMic()               stop it now
//   micKept()               whether a live stream is being kept
// While a stream is live, navigator.audioSession (Safari) is 'play-and-record'; back to 'auto' when it is dropped.
// No-ops where navigator.audioSession does not exist (other browsers, Node tests).
const session = () => { try { return (globalThis.navigator && globalThis.navigator.audioSession) || null; } catch (e) { return null; } };
function sessionType(type) {
  const s = session();
  try { if (s && s.type !== type) s.type = type; } catch (e) { /* not settable here */ }
}
export const forRecording = () => sessionType('play-and-record');
export const forIdle = () => sessionType('auto');

export const KEEP_MS = 600000;
let kept = null, keptTimer = null;
const isLive = s => { try { return !!s && typeof s.getAudioTracks === 'function' && s.getAudioTracks().some(t => t.readyState === 'live' && !t.muted); } catch (e) { return false; } };
const stopAll = s => { try { for (const t of (s && s.getTracks ? s.getTracks() : [])) t.stop(); } catch (e) { /* gone */ } };

export const micKept = () => isLive(kept);

export function dropMic() {
  clearTimeout(keptTimer); keptTimer = null;
  const s = kept; kept = null;
  if (s) { stopAll(s); forIdle(); }
}

// in place of stopping the tracks: keeps the kept stream a while, stops any other right away
export function releaseMic(stream) {
  if (!stream) return;
  if (stream === kept && isLive(stream)) {
    clearTimeout(keptTimer);
    keptTimer = setTimeout(dropMic, KEEP_MS);
    if (keptTimer && keptTimer.unref) keptTimer.unref();
    return;
  }
  if (stream === kept) kept = null;
  stopAll(stream);
  if (!kept) setTimeout(forIdle, 0);
}

try {
  const d = globalThis.document;
  if (d && d.addEventListener) d.addEventListener('visibilitychange', () => { if (d.hidden) dropMic(); });
  if (globalThis.addEventListener) globalThis.addEventListener('pagehide', dropMic);
} catch (e) { /* no page here */ }

// getUserMedia with the session switched first; the kept stream when it is still live; one retry after a short wait
// when iOS still reports the microphone busy
export function micGetter(raw) {
  if (!raw) return null;
  return async constraints => {
    if (kept && isLive(kept)) { clearTimeout(keptTimer); keptTimer = null; forRecording(); return kept; }
    if (kept) dropMic();
    forRecording();
    let s;
    try { s = await raw(constraints); } catch (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) { forIdle(); throw e; }
      await new Promise(r => setTimeout(r, 250));
      forRecording();
      try { s = await raw(constraints); } catch (e2) { forIdle(); throw e2; }
    }
    if (isLive(s)) kept = s;
    return s;
  };
}
