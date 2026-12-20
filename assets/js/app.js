import { SPECIES, loadState, saveState, resetState, currentPet, addDiary, advanceTime, statusSummary, clamp } from './state.js';
import { PetScene } from './scene.js';
import { playCall, playEat } from './audio.js';

const $ = (selector) => document.querySelector(selector);
let state = loadState();
let deferredInstall = null;
let cameraStream = null;
let selectedZone = 'bed';

const els = {
  speciesGrid: $('#speciesGrid'), petName: $('#petName'), meters: $('#meters'),
  statusSummary: $('#statusSummary'), activity: $('#activityLabel'), loading: $('#loadingLabel'),
  clock: $('#clockLabel'), modeLabel: $('#modeLabel'), diary: $('#diaryList'),
  roomPhoto: $('#roomPhoto'), roomEditor: $('#roomEditor'), roomEditorImage: $('#roomEditorImage'),
  roomInput: $('#roomPhotoInput'), roomHint: $('#roomHint'), cameraVideo: $('#cameraVideo'),
  stopCamera: $('#stopCameraButton'), sound: $('#soundToggle'), volume: $('#volumeRange'),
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

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    els.activity.textContent = 'このブラウザではカメラを使えません。';
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } }, audio: false,
    });
    els.cameraVideo.srcObject = cameraStream;
    els.cameraVideo.hidden = false;
    els.roomPhoto.hidden = true;
    els.stopCamera.hidden = false;
    els.activity.textContent = 'カメラの向こうの部屋に、生き物が重なっています';
  } catch {
    els.activity.textContent = 'カメラを使えませんでした。許可設定を確認してください。';
  }
}

function stopCamera() {
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  els.cameraVideo.srcObject = null;
  els.cameraVideo.hidden = true;
  els.stopCamera.hidden = true;
  renderRoom();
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
      els.activity.textContent = '登録した部屋で暮らし始めました';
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
  $('#cameraButton').addEventListener('click', startCamera);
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
