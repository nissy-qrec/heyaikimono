let ctx = null;
let master = null;

function ensureContext(volume) {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  if (!ctx) {
    ctx = new AudioCtor();
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  master.gain.value = Math.max(0, Math.min(1, volume)) * 0.5;
  return ctx;
}

function tone({ from, to, at = 0, dur = 0.18, type = 'sine', gain = 0.5 }) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.025);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(env).connect(master);
  osc.start(t); osc.stop(t + dur + 0.03);
}

function noise({ at = 0, dur = 0.12, gain = 0.16, freq = 900 }) {
  const t = ctx.currentTime + at;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = ctx.createBufferSource(); src.buffer = buffer;
  const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = freq; filter.Q.value = 1.2;
  const env = ctx.createGain(); env.gain.value = gain;
  src.connect(filter).connect(env).connect(master);
  src.start(t);
}

/** Synthesized calls only — animals never speak human words. */
export function playCall(species, kind = 'call', { enabled = true, volume = 0.65 } = {}) {
  if (!enabled || volume <= 0) return;
  if (!ensureContext(volume)) return;
  const happy = kind === 'happy' || kind === 'pet' || kind === 'play';
  if (species === 'shiba') {
    tone({ from: happy ? 520 : 430, to: 240, dur: 0.16, type: 'triangle', gain: 0.55 });
    noise({ dur: 0.1, gain: 0.12, freq: 650 });
    if (happy) tone({ from: 580, to: 300, at: 0.18, dur: 0.13, type: 'triangle', gain: 0.42 });
  } else if (species === 'cat') {
    tone({ from: 680, to: happy ? 980 : 760, dur: 0.22, type: 'sine', gain: 0.38 });
    tone({ from: happy ? 980 : 760, to: 560, at: 0.2, dur: 0.28, type: 'sine', gain: 0.34 });
    if (kind === 'pet') for (let i = 0; i < 5; i++) tone({ from: 82, to: 74, at: 0.45 + i * 0.13, dur: 0.1, type: 'triangle', gain: 0.22 });
  } else {
    const base = happy ? 2600 : 2200;
    for (let i = 0; i < (happy ? 5 : 3); i++) {
      tone({ from: base + Math.random() * 700, to: base + 500 + Math.random() * 600, at: i * 0.11, dur: 0.075, type: 'sine', gain: 0.24 });
    }
  }
}

export function playEat(species, options) {
  if (!options.enabled || options.volume <= 0 || !ensureContext(options.volume)) return;
  for (let i = 0; i < 4; i++) noise({ at: i * 0.22, dur: 0.055, gain: species === 'budgie' ? 0.05 : 0.1, freq: species === 'budgie' ? 2600 : 1100 });
}
