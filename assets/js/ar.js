// AR-only page (ar.html).
//
// The canvas fills the phone screen from the first paint; there is no page
// layout around it to desync the XR backing store. Flow:
//   1. Load the animal (hidden) and start 8th Wall SLAM on the fullscreen
//      canvas.
//   2. One-button auto scan: the user moves the phone slowly, we sample
//      floor hit tests and place the room anchor ~2m ahead on the floor.
//      If the floor is not found in time, simple mode places it anyway —
//      never a dead end.
//   3. The animal appears at real size on the floor and lives autonomously.
//      Care buttons only; no tap-to-move, no speech bubbles, no payments.
//   4. If SLAM is unavailable, fall back to a fullscreen camera view with
//      DeviceOrientation (3DoF) so the animal is still in the room.
// Exit returns to index.html; state is shared via localStorage.

import { SPECIES, loadState, saveState, currentPet, addDiary, clamp } from './state.js';
import { PetScene } from './scene.js';
import { playCall, playEat } from './audio.js';
import { startXRSession } from './xr8.js';

const $ = (selector) => document.querySelector(selector);
const PLACE_DISTANCE = 2.0; // metres ahead of the camera at first sight
const SCAN_TIMEOUT_MS = 14000;

let state = loadState();
let xrSession = null;
let xrPlaced = false;
let autoScanTimer = null;
let trackingNormal = false;
let fallbackStream = null;
let lightTimer = null;

const els = {
  canvas: $('#xrCanvas'),
  mount: $('#sceneMount'),
  video: $('#fallbackVideo'),
  activity: $('#activityLabel'),
  loading: $('#loadingLabel'),
  modeLabel: $('#modeLabel'),
  realign: $('#realignButton'),
  scanGuide: $('#scanGuide'),
  scanTitle: $('#scanGuideTitle'),
  scanText: $('#scanGuideText'),
  scanArrow: $('#scanGuideArrow'),
  scanProgress: $('#scanProgress'),
  scanFill: $('#scanProgressFill'),
  errorPanel: $('#errorPanel'),
  errorText: $('#errorText'),
};

const scene = new PetScene(els.mount, {
  onActivity: (text) => { els.activity.textContent = text; },
  onArrive: (kind) => {
    if (kind === 'eat') playEat(state.species, audioOptions());
  },
});

function audioOptions() {
  return { enabled: state.sound, volume: state.volume / 100 };
}

function persist() { saveState(state); }

function renderChrome() {
  els.modeLabel.textContent = state.mode === 'serious' ? '本気モード' : 'やさしいモード';
  document.querySelectorAll('[data-species]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.species === state.species));
  });
}

async function loadCurrentSpecies() {
  els.loading.hidden = false;
  els.loading.textContent = `${SPECIES[state.species].label}を呼んでいます…`;
  try {
    await scene.loadSpecies(state.species);
    scene.setZones(state.zones);
    if (state.roomMap) scene.setRoomMap(state.roomMap);
    // Moderate, fixed room light: following the camera brightness too
    // eagerly blew the fur out to white on the real device.
    scene.setAmbientLight({ brightness: 0.55, warmth: 0.55 });
    scene.resetPetHome();
  } finally {
    els.loading.hidden = true;
  }
}

async function switchSpecies(id) {
  if (!SPECIES[id] || id === state.species) return;
  state.species = id;
  persist(); renderChrome();
  await loadCurrentSpecies();
  if (xrPlaced || fallbackStream) scene.setWorldVisible(true);
}

function care(action) {
  const pet = currentPet(state);
  if (!pet.alive) {
    els.activity.textContent = '新しい子を迎えるには、部屋ページで最初から始めてください。';
    return;
  }
  const result = scene.care(action, pet);
  if (action === 'feed' && result === 'ok') {
    pet.hunger = clamp(pet.hunger + 34);
    pet.health = clamp(pet.health + 4);
    pet.affinity = clamp(pet.affinity + 2);
    addDiary(state, `${pet.name}に餌をあげました。`);
  }
  if (action === 'call') {
    playCall(state.species, result === 'ok' ? 'happy' : 'call', audioOptions());
    if (result === 'ok') pet.affinity = clamp(pet.affinity + 1);
  }
  if (action === 'play' && result === 'ok') {
    pet.energy = clamp(pet.energy - 8);
    pet.hunger = clamp(pet.hunger - 4);
    pet.affinity = clamp(pet.affinity + 3);
    playCall(state.species, 'happy', audioOptions());
    addDiary(state, `${pet.name}と遊びました。`);
  }
  if (action === 'pet' && result === 'ok') {
    pet.affinity = clamp(pet.affinity + 2);
    playCall(state.species, 'pet', audioOptions());
  }
  pet.lastSeenAt = Date.now();
  persist();
}

// --- Placement -------------------------------------------------------------
// The anchor (room centre) is placed about PLACE_DISTANCE metres ahead on
// the floor. Closer floor hits are pushed away along the camera-to-hit
// direction so the animal never starts giant and in the user's face.
function normalizePlacement(point) {
  const cam = scene.xrCamera;
  let { x, z } = point;
  if (cam) {
    const dx = x - cam.position.x;
    const dz = z - cam.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.01 && (dist < PLACE_DISTANCE - 0.15 || dist > 3.2)) {
      const target = dist < PLACE_DISTANCE - 0.15 ? PLACE_DISTANCE : 3.0;
      x = cam.position.x + (dx / dist) * target;
      z = cam.position.z + (dz / dist) * target;
    }
  }
  return { x, y: Math.max(-0.12, Math.min(0.2, point.y || 0)), z };
}

function placeAt(point, { simple = false } = {}) {
  scene.placeWorldAnchor(normalizePlacement(point), scene.facingYaw());
  scene.resetPetHome();
  scene.setWorldVisible(true);
  xrPlaced = true;
  els.scanGuide.hidden = true;
  els.realign.hidden = false;
  els.activity.textContent = simple
    ? '簡易モードで始めました。ずれていたら「位置を直す」を押してください'
    : '部屋の床に固定されました。歩いて近づけます';
  addDiary(state, simple ? 'ARで部屋に迎えました（簡易モード）。' : 'ARで部屋の床に固定しました。');
  persist();
}

function placeSimple() {
  placeAt(scene.pointInFront(PLACE_DISTANCE), { simple: true });
}

// --- Automatic floor scan --------------------------------------------------
function setScanGuide(title, text, arrow, percent) {
  els.scanTitle.textContent = title;
  els.scanText.textContent = text;
  els.scanArrow.textContent = arrow;
  els.scanFill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  els.scanProgress.setAttribute('aria-valuenow', String(Math.round(percent)));
}

function floorCandidates() {
  const cam = scene.xrCamera;
  const points = [];
  for (const x of [0.3, 0.5, 0.7]) {
    for (const y of [0.55, 0.7, 0.85]) {
      for (const hit of xrSession?.hitTestAll(x, y) || []) {
        const p = hit.position;
        // Floor sits near y=0 in SLAM space; reject walls and tabletops.
        if (p.y <= -0.45 || p.y >= 0.45) continue;
        if (cam) {
          const horizontal = Math.hypot(p.x - cam.position.x, p.z - cam.position.z);
          if (horizontal < 0.9 || horizontal > 3.6) continue;
        }
        points.push(p);
      }
    }
  }
  if (points.length < 2) return null;
  const minY = Math.min(...points.map((p) => p.y));
  const floor = points.filter((p) => p.y < minY + 0.16);
  if (floor.length < 2) return null;
  return {
    centroid: {
      x: floor.reduce((a, p) => a + p.x, 0) / floor.length,
      y: floor.reduce((a, p) => a + p.y, 0) / floor.length,
      z: floor.reduce((a, p) => a + p.z, 0) / floor.length,
    },
    count: floor.length,
  };
}

function beginAutoScan() {
  clearInterval(autoScanTimer);
  els.scanGuide.hidden = false;
  els.realign.hidden = true;
  const startedAt = Date.now();
  let stable = 0;
  let lastCentroid = null;
  setScanGuide('床を探しています', 'スマホをゆっくり左右に動かしてください', '↔', 8);
  autoScanTimer = setInterval(() => {
    if (!xrSession || xrPlaced) { clearInterval(autoScanTimer); return; }
    const elapsed = Date.now() - startedAt;
    const found = floorCandidates();
    if (found) {
      const c = found.centroid;
      const drift = lastCentroid
        ? Math.hypot(c.x - lastCentroid.x, c.y - lastCentroid.y, c.z - lastCentroid.z)
        : Infinity;
      stable = drift < 0.22 ? stable + 1 : 0;
      lastCentroid = c;
      if (stable >= 3) {
        clearInterval(autoScanTimer); autoScanTimer = null;
        setScanGuide('床が見つかりました', '生き物が現れます', '✓', 100);
        setTimeout(() => placeAt(c), 450);
        return;
      }
      setScanGuide('床が見えてきました', 'そのまま少しだけ動かしてください', '↔',
        Math.min(96, 34 + stable * 20 + found.count * 2));
    } else {
      stable = 0;
      const percent = Math.min(30, 8 + elapsed / 600);
      if (elapsed > 5000) {
        setScanGuide('床を探しています', '少し下を向けて、床が映るようにしてください', '↓', percent);
      } else {
        setScanGuide('床を探しています', 'スマホをゆっくり左右に動かしてください', '↔', percent);
      }
    }
    if (elapsed > SCAN_TIMEOUT_MS) {
      clearInterval(autoScanTimer); autoScanTimer = null;
      placeSimple();
    }
  }, 300);
}

// --- Fallback: fullscreen camera + DeviceOrientation (3DoF) ----------------
async function startFallback() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera-unavailable');
  try {
    if (typeof DeviceOrientationEvent !== 'undefined'
      && typeof DeviceOrientationEvent.requestPermission === 'function') {
      await DeviceOrientationEvent.requestPermission();
    }
  } catch { /* orientation is an enhancement */ }
  fallbackStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
  els.video.srcObject = fallbackStream;
  els.video.hidden = false;
  els.canvas.hidden = true;
  els.mount.hidden = false;
  scene.setWorldVisible(true);
  scene.resetPetHome();
  scene.setSpatialMode(true);
  scene.resize();
  els.scanGuide.hidden = true;
  els.activity.textContent = '簡易ARで表示しています。スマホを動かすと見え方が変わります';
}

function showError(message) {
  els.loading.hidden = true;
  els.scanGuide.hidden = true;
  els.errorText.textContent = message;
  els.errorPanel.hidden = false;
}

// --- Boot ------------------------------------------------------------------
async function startAR() {
  els.errorPanel.hidden = true;
  els.activity.textContent = '空間認識を準備しています…';
  scene.setWorldVisible(false);
  try {
    xrSession = await startXRSession(els.canvas, {
      onStart: (ctx) => {
        scene.attachToXR(ctx);
        scene.setWorldVisible(false); // appears only once placed on the floor
        xrPlaced = false;
        trackingNormal = false;
        els.activity.textContent = '床を探しています';
        beginAutoScan();
      },
      onTracking: (status) => {
        const normal = !status || status === 'NORMAL';
        if (normal === trackingNormal) return;
        trackingNormal = normal;
        if (!xrPlaced) return;
        els.activity.textContent = normal
          ? '部屋の床に固定されています。歩いて近づけます'
          : '空間を認識中です。スマホをゆっくり動かしてください';
      },
    });
  } catch (error) {
    console.warn('8th Wall unavailable, falling back to 3DoF camera', error);
    xrSession = null;
    clearInterval(autoScanTimer); autoScanTimer = null;
    els.scanGuide.hidden = true;
    if (scene.xrActive) scene.detachFromXR();
    try {
      await startFallback();
    } catch {
      showError('カメラを使えませんでした。Safariの設定でカメラを許可して、もう一度お試しください。');
    }
  }
}

function bindEvents() {
  document.querySelectorAll('[data-care]').forEach((button) => {
    button.addEventListener('click', () => care(button.dataset.care));
  });
  document.querySelectorAll('[data-species]').forEach((button) => {
    button.addEventListener('click', () => switchSpecies(button.dataset.species));
  });
  $('#simpleModeButton').addEventListener('click', () => {
    clearInterval(autoScanTimer); autoScanTimer = null;
    if (xrSession && !xrPlaced) placeSimple();
  });
  els.realign.addEventListener('click', () => {
    if (!xrSession) return;
    xrPlaced = false;
    scene.setWorldVisible(false);
    els.activity.textContent = '床を探しています';
    beginAutoScan();
  });
  $('#retryButton').addEventListener('click', () => startAR());
  window.addEventListener('pagehide', () => {
    currentPet(state).lastSeenAt = Date.now();
    persist();
    clearInterval(autoScanTimer);
    clearInterval(lightTimer);
    xrSession?.stop();
    fallbackStream?.getTracks().forEach((track) => track.stop());
  });
  window.addEventListener('resize', () => scene.resize());
  window.addEventListener('orientationchange', () => {
    setTimeout(() => scene.resize(), 250);
  });
}

async function init() {
  renderChrome();
  bindEvents();
  await loadCurrentSpecies();
  window.setInterval(() => scene.maybeDecide(currentPet(state)), 1000);
  await startAR();
}

init();
