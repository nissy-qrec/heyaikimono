import { SPECIES, loadState, saveState, resetState, currentPet, addDiary, advanceTime, statusSummary, clamp } from './state.js';
import { PetScene } from './scene.js';
import { playCall, playEat } from './audio.js';
import { analyzeRoomImage, sampleLight, defaultRoomMap } from './room.js';
import { startXRSession } from './xr8.js';

const $ = (selector) => document.querySelector(selector);
let state = loadState();
let deferredInstall = null;
let cameraStream = null;
let selectedZone = 'bed';
let draftRoomMap = null;
let lightTimer = null;
let xrSession = null;
let xrPlaced = false;
let autoScanTimer = null;
let trackingNormal = false;

const els = {
  speciesGrid: $('#speciesGrid'), petName: $('#petName'), meters: $('#meters'),
  statusSummary: $('#statusSummary'), activity: $('#activityLabel'), loading: $('#loadingLabel'),
  clock: $('#clockLabel'), modeLabel: $('#modeLabel'), diary: $('#diaryList'),
  roomPhoto: $('#roomPhoto'), roomEditor: $('#roomEditor'), roomEditorImage: $('#roomEditorImage'),
  roomInput: $('#roomPhotoInput'), roomHint: $('#roomHint'), cameraVideo: $('#cameraVideo'),
  stopCamera: $('#stopCameraButton'), sound: $('#soundToggle'), volume: $('#volumeRange'),
  scanOverlay: $('#scanOverlay'), ceilingLine: $('#ceilingLine'), floorLine: $('#floorLine'),
  ceilingBand: $('#ceilingBand'), floorBand: $('#floorBand'), obstacleLayer: $('#obstacleLayer'),
  scanHint: $('#scanHint'), scanStatus: $('#scanStatus'), stage: $('#stage'),
  xrCanvas: $('#xrCanvas'), sceneMount: $('#sceneMount'),
  placementOverlay: $('#placementOverlay'), placementHint: $('#placementHint'),
  realignButton: $('#realignButton'), exitCamera: $('#exitCameraButton'),
  scanGuide: $('#scanGuide'), scanGuideTitle: $('#scanGuideTitle'),
  scanGuideText: $('#scanGuideText'), scanGuideArrow: $('#scanGuideArrow'),
  scanProgress: $('#scanProgress'), scanProgressFill: $('#scanProgressFill'),
};

const scene = new PetScene($('#sceneMount'), {
  onActivity: (text) => { els.activity.textContent = text; },
  onArrive: (kind) => {
    if (kind === 'eat') playEat(state.species, audioOptions());
  },
});

function audioOptions() {
  return { enabled: state.sound, volume: state.volume / 100 };
}

function persist() { saveState(state); }

function renderSpecies() {
  els.speciesGrid.innerHTML = '';
  for (const config of Object.values(SPECIES)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'species-card';
    button.setAttribute('aria-pressed', String(state.species === config.id));
    button.innerHTML = `<strong>${config.label}</strong><span>${config.sub}</span>`;
    button.addEventListener('click', () => switchSpecies(config.id));
    els.speciesGrid.appendChild(button);
  }
}

function renderMeters() {
  const pet = currentPet(state);
  const rows = [
    ['お腹', pet.hunger], ['元気', pet.energy], ['なつき', pet.affinity], ['体調', pet.health],
  ];
  els.meters.innerHTML = rows.map(([label, value]) => `
    <div class="meter"><span>${label}</span><div class="meter-track"><div class="meter-fill" style="width:${clamp(value)}%"></div></div><output>${clamp(value)}</output></div>
  `).join('');
  els.statusSummary.textContent = statusSummary(state);
  els.petName.value = pet.name;
  els.modeLabel.textContent = state.mode === 'serious' ? '本気モード' : 'やさしいモード';
  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.mode === state.mode));
  });
}

function renderDiary() {
  els.diary.innerHTML = '';
  for (const entry of state.diary.slice(0, 14)) {
    const li = document.createElement('li');
    const time = document.createElement('time');
    const date = new Date(entry.at);
    time.dateTime = date.toISOString();
    time.textContent = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const text = document.createElement('span');
    text.textContent = entry.text;
    li.append(time, text);
    els.diary.appendChild(li);
  }
}

function renderRoom() {
  const hasPhoto = Boolean(state.roomPhoto);
  els.roomPhoto.hidden = !hasPhoto || Boolean(cameraStream);
  if (hasPhoto) {
    els.roomPhoto.src = state.roomPhoto;
    els.roomEditorImage.src = state.roomPhoto;
  }
  els.roomEditor.hidden = !hasPhoto;
  els.roomHint.textContent = hasPhoto
    ? 'マーカーを選んでから写真をタップすると、その場所へ移動します。'
    : '写真を選ぶと、場所の指定ができます。マーカーを選んでから写真をタップしてください。';
  document.querySelectorAll('.zone-marker').forEach((marker) => {
    const zone = state.zones[marker.dataset.zone];
    marker.style.left = `${zone.x * 100}%`;
    marker.style.top = `${zone.y * 100}%`;
    marker.classList.toggle('selected', marker.dataset.zone === selectedZone);
  });
  scene.setZones(state.zones);
  if (state.roomMap?.scanned) {
    els.scanStatus.textContent = `部屋を認識済み（障害物${state.roomMap.obstacles.length}か所）。生き物は障害物を避けて床を歩きます。`;
  } else {
    els.scanStatus.textContent = 'まだ部屋を認識していません。カメラか写真で認識してください。';
  }
}

function renderSettings() {
  els.sound.checked = state.sound;
  els.volume.value = state.volume;
}

function renderAll() {
  renderSpecies(); renderMeters(); renderDiary(); renderRoom(); renderSettings();
}

async function switchSpecies(id) {
  if (!SPECIES[id]) return;
  state.species = id;
  persist(); renderSpecies(); renderMeters();
  els.loading.hidden = false;
  els.loading.textContent = `${SPECIES[id].label}を呼んでいます…`;
  try {
    await scene.loadSpecies(id);
    scene.setZones(state.zones);
    if (!currentPet(state).alive) els.activity.textContent = `${currentPet(state).name}との思い出が残っています`;
  } catch (error) {
    console.error(error);
    els.activity.textContent = '3Dモデルを読み込めませんでした。通信環境を確認してください。';
  } finally {
    els.loading.hidden = true;
  }
}

function care(action) {
  const pet = currentPet(state);
  if (!pet.alive) {
    els.activity.textContent = '新しい子を迎えるには、最初から始めてください。';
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
  if (action === 'pet') {
    if (result === 'ok') {
      pet.affinity = clamp(pet.affinity + 2);
      playCall(state.species, 'pet', audioOptions());
    }
  }
  pet.lastSeenAt = Date.now();
  persist(); renderMeters(); renderDiary();
}

async function compressPhoto(file) {
  const bitmap = await createImageBitmap(file);
  const max = 1100;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.74);
}

// --- Fullscreen AR ---------------------------------------------------------
// One button -> the whole phone screen becomes AR. iPhone Safari has no
// element fullscreen API, so CSS pins the stage to the viewport instead
// (body.camera-mode); where requestFullscreen exists we also use it.
function enterCameraMode() {
  document.body.classList.add('camera-mode');
  els.exitCamera.hidden = false;
  try { els.stage.requestFullscreen?.().catch?.(() => {}); } catch { /* pseudo-fullscreen */ }
  requestAnimationFrame(() => scene.resize());
}

function exitCameraMode() {
  document.body.classList.remove('camera-mode');
  els.exitCamera.hidden = true;
  els.scanGuide.hidden = true;
  if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
  requestAnimationFrame(() => scene.resize());
}

async function startSimpleAR() {
  enterCameraMode();
  els.loading.hidden = false;
  els.loading.textContent = 'カメラを準備しています…';
  try {
    await requestOrientationPermission();
    await transitionToXR({ auto: true });
  } finally {
    els.loading.hidden = true;
  }
}

async function startCamera({ skipScan = false } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    els.activity.textContent = 'このブラウザではカメラを使えません。';
    return;
  }
  enterCameraMode();
  try {
    await requestOrientationPermission();
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    });
    els.cameraVideo.srcObject = cameraStream;
    els.cameraVideo.hidden = false;
    els.roomPhoto.hidden = true;
    els.stopCamera.hidden = false;
    els.activity.textContent = '部屋を認識しています…スマホを部屋に向けてください';
    if (skipScan) {
      scene.setSpatialMode(true);
      els.activity.textContent = '部屋に固定されました。スマホを動かすと見え方が変わります';
    }
    // Let exposure settle, then estimate ceiling / floor / obstacles.
    await new Promise((resolve) => setTimeout(resolve, 900));
    if (!skipScan && els.cameraVideo.videoWidth) {
      beginScan(
        analyzeRoomImage(els.cameraVideo, els.cameraVideo.videoWidth, els.cameraVideo.videoHeight),
        '部屋'
      );
    }
    // Keep scene lighting matched to the real room.
    clearInterval(lightTimer);
    lightTimer = setInterval(() => {
      const light = sampleLight(els.cameraVideo);
      if (light) scene.setAmbientLight(light);
    }, 1600);
  } catch {
    els.activity.textContent = 'カメラを使えませんでした。許可設定を確認してください。';
    exitCameraMode();
  }
}

function stopCamera() {
  clearInterval(lightTimer);
  clearInterval(autoScanTimer); autoScanTimer = null;
  exitCameraMode();
  if (xrSession) { xrSession.stop(); xrSession = null; }
  if (scene.xrActive) scene.detachFromXR();
  xrPlaced = false;
  els.xrCanvas.hidden = true;
  els.sceneMount.hidden = false;
  els.placementOverlay.hidden = true;
  els.realignButton.hidden = true;
  els.scanGuide.hidden = true;
  scene.setSpatialMode(false);
  els.scanOverlay.hidden = true;
  els.stage.classList.remove('scanning');
  draftRoomMap = null;
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  els.cameraVideo.srcObject = null;
  els.cameraVideo.hidden = true;
  els.stopCamera.hidden = true;
  renderRoom();
}


// --- Room scanning ---------------------------------------------------------
function renderScanOverlay() {
  if (!draftRoomMap) return;
  const m = draftRoomMap;
  els.ceilingLine.style.top = `${m.ceilingLine * 100}%`;
  els.floorLine.style.top = `${m.floorLine * 100}%`;
  els.ceilingBand.style.height = `${m.ceilingLine * 100}%`;
  els.floorBand.style.height = `${(1 - m.floorLine) * 100}%`;
  els.obstacleLayer.innerHTML = '';
  m.obstacles.forEach((rect, index) => {
    const div = document.createElement('div');
    div.className = 'obstacle-rect';
    div.style.left = `${rect.x * 100}%`;
    div.style.top = `${rect.y * 100}%`;
    div.style.width = `${rect.w * 100}%`;
    div.style.height = `${rect.h * 100}%`;
    div.innerHTML = `<span>${rect.label || '障害物'} ✕</span>`;
    div.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      m.obstacles.splice(index, 1);
      renderScanOverlay();
    });
    els.obstacleLayer.appendChild(div);
  });
}

function beginScan(analysis, sourceLabel) {
  draftRoomMap = {
    ...defaultRoomMap(),
    ...(state.roomMap || {}),
    ceilingLine: analysis.ceilingLine,
    floorLine: analysis.floorLine,
    obstacles: analysis.obstacles,
    light: analysis.light,
    scanned: false,
  };
  // Ceiling height estimate: a lower ceiling line in frame means a
  // taller-looking room; keep it in a believable range.
  draftRoomMap.ceilingHeight = Math.max(2.0, Math.min(2.9, 2.75 - analysis.ceilingLine * 1.1));
  els.scanOverlay.hidden = false;
  els.stage.classList.add('scanning');
  els.scanHint.textContent = `${sourceLabel}を認識しました。青い線を天井、橙の線を床の境界に合わせ、家具はなぞって囲んでください。囲みをタップすると消えます。`;
  renderScanOverlay();
}

function confirmScan() {
  if (!draftRoomMap) return;
  draftRoomMap.scanned = true;
  draftRoomMap.scannedAt = Date.now();
  draftRoomMap.obstacles = draftRoomMap.obstacles.map(({ suggested, ...rect }) => rect);
  state.roomMap = draftRoomMap;
  draftRoomMap = null;
  els.scanOverlay.hidden = true;
  els.stage.classList.remove('scanning');
  scene.setRoomMap(state.roomMap);
  scene.setZones(state.zones);
  if (cameraStream) {
    transitionToXR();
  } else {
    els.activity.textContent = '認識した部屋で暮らし始めました';
  }
  addDiary(state, '部屋を認識しました。');
  persist(); renderRoom(); renderDiary();
}

// --- 8th Wall 6DoF AR ------------------------------------------------------
// After the room scan, hand the camera to the SLAM engine so the animal is
// anchored to the real floor: walking closer or around it changes the view
// correctly. Any failure falls back to the DeviceOrientation 3DoF camera.
async function transitionToXR({ auto = true } = {}) {
  els.loading.hidden = false;
  els.loading.textContent = '空間認識を準備しています…';
  clearInterval(lightTimer);
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  els.cameraVideo.srcObject = null;
  try {
    xrSession = await startXRSession(els.xrCanvas, {
      onStart: (ctx) => {
        scene.attachToXR(ctx);
        els.xrCanvas.hidden = false;
        els.sceneMount.hidden = true;
        els.cameraVideo.hidden = true;
        els.roomPhoto.hidden = true;
        els.stopCamera.hidden = false;
        xrPlaced = false;
        trackingNormal = false;
        if (auto) {
          els.placementOverlay.hidden = true;
          beginAutoScan();
        } else {
          els.placementOverlay.hidden = false;
        }
        els.realignButton.hidden = true;
        els.activity.textContent = '床を探しています';
      },
      onTracking: (status) => {
        const normal = !status || status === 'NORMAL';
        if (normal === trackingNormal) return;
        trackingNormal = normal;
        if (!xrPlaced) return;
        // The "recognising" message appears only while tracking is lost
        // and disappears as soon as it recovers.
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
    els.xrCanvas.hidden = true;
    els.sceneMount.hidden = false;
    els.placementOverlay.hidden = true;
    // Never a dead end: simple camera mode still shows the animal.
    await startCamera({ skipScan: true });
  } finally {
    els.loading.hidden = true;
  }
}

// --- Automatic floor scan --------------------------------------------------
// The user just moves the phone slowly. We sample hit tests over the lower
// half of the screen, keep the lowest consistent cluster (the floor, not a
// wall or table), show progress and guidance, and place the animal
// automatically once the floor estimate is stable. If that takes too long
// we place on an assumed floor in front of the user (simple mode).
function setScanGuide(title, text, arrow, percent) {
  els.scanGuideTitle.textContent = title;
  els.scanGuideText.textContent = text;
  els.scanGuideArrow.textContent = arrow;
  els.scanProgressFill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  els.scanProgress.setAttribute('aria-valuenow', String(Math.round(percent)));
}

function floorCandidates() {
  const points = [];
  for (const x of [0.3, 0.5, 0.7]) {
    for (const y of [0.55, 0.7, 0.85]) {
      for (const hit of xrSession?.hitTestAll(x, y) || []) {
        const p = hit.position;
        const distance = hit.distance ?? Math.hypot(p.x, p.y - 1.35, p.z);
        // Floor sits near y=0 in SLAM space; reject walls and tabletops.
        if (p.y > -0.45 && p.y < 0.45 && distance > 0.5 && distance < 4.5) {
          points.push(p);
        }
      }
    }
  }
  if (points.length < 2) return null;
  const minY = Math.min(...points.map((p) => p.y));
  const floor = points.filter((p) => p.y < minY + 0.16);
  if (floor.length < 2) return null;
  const centroid = {
    x: floor.reduce((a, p) => a + p.x, 0) / floor.length,
    y: floor.reduce((a, p) => a + p.y, 0) / floor.length,
    z: floor.reduce((a, p) => a + p.z, 0) / floor.length,
  };
  return { centroid, count: floor.length };
}

function beginAutoScan() {
  clearInterval(autoScanTimer);
  els.scanGuide.hidden = false;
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
      const percent = Math.min(96, 34 + stable * 20 + found.count * 2);
      if (stable >= 3) {
        clearInterval(autoScanTimer); autoScanTimer = null;
        setScanGuide('床が見つかりました', '生き物が現れます', '✓', 100);
        setTimeout(() => { els.scanGuide.hidden = true; placeAtHit({ position: c }); }, 450);
        return;
      }
      setScanGuide('床が見えてきました', 'そのまま少しだけ動かしてください', '↔', percent);
    } else {
      stable = 0;
      const percent = Math.min(30, 8 + elapsed / 600);
      if (elapsed > 5000) {
        setScanGuide('床を探しています', '少し下を向けて、床が映るようにしてください', '↓', percent);
      } else {
        setScanGuide('床を探しています', 'スマホをゆっくり左右に動かしてください', '↔', percent);
      }
    }
    if (elapsed > 14000) {
      // Simple mode: assume a floor in front of the user and start anyway.
      clearInterval(autoScanTimer); autoScanTimer = null;
      els.scanGuide.hidden = true;
      placeSimple();
    }
  }, 300);
}

function placeSimple() {
  const point = scene.pointInFront(1.7);
  scene.placeWorldAnchor(point, scene.facingYaw());
  xrPlaced = true;
  els.placementOverlay.hidden = true;
  els.realignButton.hidden = false;
  els.activity.textContent = '簡易モードで始めました。ずれていたら「位置を直す」を押してください';
  addDiary(state, 'ARで部屋に迎えました（簡易モード）。');
  persist(); renderDiary();
}

function placeAtHit(hit) {
  const yaw = scene.facingYaw();
  if (hit?.position) {
    scene.placeWorldAnchor(
      { x: hit.position.x, y: Math.max(-0.12, Math.min(0.2, hit.position.y)), z: hit.position.z },
      yaw,
    );
  } else {
    // No surface estimate yet: keep the default anchor, just align facing.
    const current = scene.world.position;
    scene.placeWorldAnchor(
      { x: current.x, y: 0, z: current.z - 0.85 },
      yaw,
    );
  }
  xrPlaced = true;
  els.placementOverlay.hidden = true;
  els.scanGuide.hidden = true;
  els.realignButton.hidden = false;
  els.activity.textContent = '部屋の床に固定されました。歩いて近づけます';
  addDiary(state, 'ARで部屋の床に固定しました。');
  persist(); renderDiary();
}

function bindPlacementEvents() {
  $('#placeButton').addEventListener('click', () => {
    placeAtHit(xrSession?.hitTest(0.5, 0.58));
  });
  $('#alignButton').addEventListener('click', () => {
    const hit = xrSession?.hitTest(0.5, 0.58);
    if (hit?.position) {
      scene.placeWorldAnchor(
        { x: hit.position.x, y: Math.max(-0.25, Math.min(0.45, hit.position.y)), z: hit.position.z },
        scene.facingYaw(),
      );
    }
    els.placementHint.textContent = '向きを合わせました。床に丸を合わせて「ここに置く」を押してください。';
  });
  els.placementOverlay.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.placement-actions')) return;
    const rect = els.stage.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const hit = xrSession?.hitTest(x, y);
    if (hit?.position) placeAtHit(hit);
    else els.placementHint.textContent = '床を認識できませんでした。スマホをゆっくり動かして、もう一度タップしてください。';
  });
  els.realignButton.addEventListener('click', () => {
    xrPlaced = false;
    els.placementOverlay.hidden = false;
    els.realignButton.hidden = true;
    els.placementHint.textContent = '床に丸を合わせて「ここに置く」を押してください。床をタップしても置けます。';
  });
}

async function requestOrientationPermission() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined'
      && typeof DeviceOrientationEvent.requestPermission === 'function') {
      await DeviceOrientationEvent.requestPermission();
    }
  } catch { /* orientation is an enhancement; the room still works */ }
}

function bindScanEvents() {
  const dragLine = (element, key, min, max) => {
    element.addEventListener('pointerdown', (event) => {
      if (!draftRoomMap) return;
      event.preventDefault();
      event.stopPropagation();
      element.setPointerCapture(event.pointerId);
      const move = (ev) => {
        const rect = els.stage.getBoundingClientRect();
        draftRoomMap[key] = Math.max(min, Math.min(max, (ev.clientY - rect.top) / rect.height));
        if (draftRoomMap.floorLine - draftRoomMap.ceilingLine < 0.18) {
          if (key === 'floorLine') draftRoomMap.floorLine = draftRoomMap.ceilingLine + 0.18;
          else draftRoomMap.ceilingLine = draftRoomMap.floorLine - 0.18;
        }
        renderScanOverlay();
      };
      const up = () => {
        element.removeEventListener('pointermove', move);
        element.removeEventListener('pointerup', up);
      };
      element.addEventListener('pointermove', move);
      element.addEventListener('pointerup', up);
    });
  };
  dragLine(els.ceilingLine, 'ceilingLine', 0.02, 0.55);
  dragLine(els.floorLine, 'floorLine', 0.3, 0.92);

  // Paint an obstacle by dragging on empty scan area.
  let paintStart = null;
  let draftRect = null;
  els.scanOverlay.addEventListener('pointerdown', (event) => {
    if (!draftRoomMap || event.target.closest('.scan-actions, .scan-line, .obstacle-rect')) return;
    const rect = els.stage.getBoundingClientRect();
    paintStart = {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
    draftRect = document.createElement('div');
    draftRect.className = 'obstacle-rect draft';
    els.obstacleLayer.appendChild(draftRect);
  });
  els.scanOverlay.addEventListener('pointermove', (event) => {
    if (!paintStart || !draftRect) return;
    const rect = els.stage.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    draftRect.style.left = `${Math.min(paintStart.x, x) * 100}%`;
    draftRect.style.top = `${Math.min(paintStart.y, y) * 100}%`;
    draftRect.style.width = `${Math.abs(x - paintStart.x) * 100}%`;
    draftRect.style.height = `${Math.abs(y - paintStart.y) * 100}%`;
  });
  els.scanOverlay.addEventListener('pointerup', (event) => {
    if (!paintStart) return;
    const rect = els.stage.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const obstacle = {
      x: Math.min(paintStart.x, x), y: Math.min(paintStart.y, y),
      w: Math.abs(x - paintStart.x), h: Math.abs(y - paintStart.y),
      label: '家具',
    };
    paintStart = null;
    if (obstacle.w > 0.06 && obstacle.h > 0.05 && draftRoomMap) {
      draftRoomMap.obstacles.push(obstacle);
    }
    renderScanOverlay();
  });

  $('#confirmScanButton').addEventListener('click', confirmScan);
  $('#rescanButton').addEventListener('click', () => {
    if (cameraStream && els.cameraVideo.videoWidth) {
      beginScan(analyzeRoomImage(els.cameraVideo, els.cameraVideo.videoWidth, els.cameraVideo.videoHeight), '部屋');
    } else if (state.roomPhoto) {
      analyzePhoto();
    }
  });
}

async function analyzePhoto() {
  const img = new Image();
  img.src = state.roomPhoto;
  await img.decode().catch(() => {});
  if (img.naturalWidth) beginScan(analyzeRoomImage(img, img.naturalWidth, img.naturalHeight), '写真の部屋');
}

function bindEvents() {
  document.querySelectorAll('[data-care]').forEach((button) => {
    button.addEventListener('click', () => care(button.dataset.care));
  });
  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      state.mode = button.dataset.mode;
      addDiary(state, state.mode === 'serious' ? '本気モードにしました。' : 'やさしいモードにしました。');
      persist(); renderMeters(); renderDiary();
    });
  });
  els.petName.addEventListener('change', () => {
    const pet = currentPet(state);
    const name = els.petName.value.trim().slice(0, 12);
    if (name) {
      pet.name = name;
      addDiary(state, `${SPECIES[state.species].label}の名前は「${name}」になりました。`);
      persist(); renderMeters(); renderDiary();
    } else els.petName.value = pet.name;
  });
  els.roomInput.addEventListener('change', async () => {
    const file = els.roomInput.files?.[0];
    if (!file) return;
    try {
      state.roomPhoto = await compressPhoto(file);
      addDiary(state, '部屋の写真を登録しました。');
      persist(); renderRoom(); renderDiary();
      els.activity.textContent = '写真から部屋を認識しています…';
      await analyzePhoto();
    } catch {
      els.activity.textContent = '写真を読み込めませんでした。別の写真を選んでください。';
    } finally {
      els.roomInput.value = '';
    }
  });
  document.querySelectorAll('.zone-marker').forEach((marker) => {
    marker.addEventListener('click', (event) => {
      event.stopPropagation();
      selectedZone = marker.dataset.zone;
      renderRoom();
    });
  });
  els.roomEditor.addEventListener('click', (event) => {
    if (event.target.closest('.zone-marker')) return;
    const rect = els.roomEditor.getBoundingClientRect();
    state.zones[selectedZone] = {
      x: Math.max(0.05, Math.min(0.95, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0.08, Math.min(0.94, (event.clientY - rect.top) / rect.height)),
    };
    persist(); renderRoom();
  });
  $('#clearRoomButton').addEventListener('click', () => {
    state.roomPhoto = '';
    persist(); renderRoom();
  });
  $('#cameraButton').addEventListener('click', startSimpleAR);
  $('#arStartButton').addEventListener('click', startSimpleAR);
  $('#detailCameraButton').addEventListener('click', () => startCamera());
  els.exitCamera.addEventListener('click', stopCamera);
  $('#simpleModeButton').addEventListener('click', () => {
    clearInterval(autoScanTimer); autoScanTimer = null;
    els.scanGuide.hidden = true;
    if (xrSession && !xrPlaced) placeSimple();
  });
  els.stopCamera.addEventListener('click', stopCamera);
  els.sound.addEventListener('change', () => { state.sound = els.sound.checked; persist(); });
  els.volume.addEventListener('input', () => { state.volume = Number(els.volume.value); persist(); });
  $('#resetButton').addEventListener('click', async () => {
    if (!window.confirm('名前、日記、部屋写真を含む保存データを消して最初から始めますか？')) return;
    stopCamera();
    state = resetState();
    renderAll();
    await switchSpecies(state.species);
  });
  const dialog = $('#installDialog');
  $('#installButton').addEventListener('click', async () => {
    if (deferredInstall) {
      deferredInstall.prompt();
      await deferredInstall.userChoice.catch(() => null);
      deferredInstall = null;
    } else if (dialog.showModal) dialog.showModal();
  });
  $('#closeInstallDialog').addEventListener('click', () => dialog.close());
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstall = event;
  });
  window.addEventListener('pagehide', () => {
    currentPet(state).lastSeenAt = Date.now();
    persist();
    stopCamera();
  });
}

function tickClock() {
  const now = new Date();
  els.clock.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

async function init() {
  const events = advanceTime(state);
  events.forEach((text) => addDiary(state, text));
  persist();
  bindEvents();
  bindScanEvents();
  bindPlacementEvents();
  if (state.roomMap) scene.setRoomMap(state.roomMap);
  renderAll();
  tickClock();
  await switchSpecies(state.species);
  window.setInterval(() => {
    tickClock();
    scene.maybeDecide(currentPet(state));
  }, 1000);
  window.setInterval(() => {
    const lifeEvents = advanceTime(state);
    lifeEvents.forEach((text) => addDiary(state, text));
    persist(); renderMeters(); renderDiary();
  }, 60000);
}

init();
