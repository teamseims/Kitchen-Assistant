// Alarm sounds (Web Audio), spoken messages (speech synthesis) and keeping the screen on.
// iPadOS only allows sound after a tap, so unlock() runs on the first touch.

let ctx = null;

export const audioReady = () => !!ctx && ctx.state === 'running';

export async function unlock() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!ctx) ctx = new AC();
    // Everything here must start synchronously inside the tap, before any await.
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    primeSpeech();
    if (ctx.state !== 'running') await ctx.resume();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function tone(freq, start, dur, vol, type = 'square') {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(vol, start + 0.01);
  g.gain.setValueAtTime(vol, start + dur - 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(start);
  o.stop(start + dur + 0.02);
}

// Four short beeps, like a digital watch. Called once a second while an alarm rings.
export function alarmBeep() {
  if (!audioReady()) return false;
  const t = ctx.currentTime + 0.02;
  for (let i = 0; i < 4; i++) tone(2093, t + i * 0.13, 0.08, 0.22);
  return true;
}

// Soft two-tone chime when a step should start.
export function chime() {
  if (!audioReady()) return false;
  const t = ctx.currentTime + 0.02;
  tone(784, t, 0.35, 0.25, 'sine');
  tone(1175, t + 0.32, 0.5, 0.25, 'sine');
  return true;
}

let voice = null;
function pickVoice() {
  try {
    const vs = speechSynthesis.getVoices();
    voice = vs.find((v) => /^da(-|_|$)/i.test(v.lang)) || null;
  } catch {
    voice = null;
  }
}
if (typeof speechSynthesis !== 'undefined') {
  pickVoice();
  try {
    speechSynthesis.addEventListener('voiceschanged', pickVoice);
  } catch {
    /* older Safari */
  }
}

function primeSpeech() {
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch {
    /* no speech support */
  }
}

export function say(text) {
  try {
    if (typeof speechSynthesis === 'undefined') return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'da-DK';
    if (voice) u.voice = voice;
    u.rate = 1;
    speechSynthesis.speak(u);
  } catch {
    /* ignore */
  }
}

let lock = null;
export async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      if (!lock) {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => {
          lock = null;
        });
      }
    } else if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch {
    lock = null;
  }
  return !!lock;
}

export const awake = () => !!lock;
export const wakeSupported = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;
