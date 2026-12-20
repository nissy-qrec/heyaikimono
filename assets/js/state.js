export const SPECIES = {
  shiba: {
    id: 'shiba', label: '柴犬', sub: 'よく寄ってくる', model: 'assets/models/shiba.glb',
    targetHeight: 0.56, speed: 0.55, sheenColor: 0xffdfae, defaultName: 'むぎ',
    animations: { idle: ['Idle', 'Idle_2'], walk: ['Walk'], eat: ['Eating'], sleep: ['Idle_2_HeadLow', 'Idle'], call: ['Idle_2', 'Idle'], play: ['Gallop', 'Walk'], pet: ['Idle_2', 'Idle'] },
  },
  cat: {
    id: 'cat', label: '三毛猫', sub: '気まぐれ', model: 'assets/models/calico-cat.glb',
    targetHeight: 0.44, speed: 0.46, sheenColor: 0xfff0dd, defaultName: 'みけ',
    animations: { idle: ['Idle', 'Sit'], walk: ['Walk', 'Trot'], eat: ['Sit', 'Idle'], sleep: ['Sit', 'Idle'], call: ['Meow', 'Idle'], play: ['Run', 'Trot'], pet: ['Meow', 'Sit'] },
  },
  budgie: {
    id: 'budgie', label: 'セキセイインコ', sub: 'よく飛ぶ', model: 'assets/models/budgerigar.glb',
    targetHeight: 0.3, speed: 0.8, sheenColor: 0xd8f4c8, defaultName: 'そら',
    animations: { idle: ['Idle'], walk: ['Walk'], eat: ['Peck'], sleep: ['Idle'], call: ['Call', 'Idle'], play: ['Fly', 'Glide'], pet: ['Call', 'Idle'], fly: ['Fly'], glide: ['Glide'] },
  },
};

const KEY = 'heyaikimono-state-v1';
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

function freshPet(species) {
  return {
    name: SPECIES[species].defaultName,
    hunger: 82, energy: 86, affinity: 24, health: 100,
    bornAt: Date.now(), lastSeenAt: Date.now(), alive: true, petStreak: 0,
  };
}

export function defaultState() {
  return {
    version: 1,
    species: 'shiba',
    mode: 'gentle',
    sound: true,
    volume: 65,
    pets: { shiba: freshPet('shiba'), cat: freshPet('cat'), budgie: freshPet('budgie') },
    roomPhoto: '',
    roomMap: null,
    zones: {
      bed: { x: 0.22, y: 0.72 },
      food: { x: 0.76, y: 0.78 },
      perch: { x: 0.72, y: 0.34 },
    },
    diary: [{ at: Date.now(), text: '新しい暮らしが始まりました。' }],
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const base = defaultState();
    const merged = { ...base, ...parsed, zones: { ...base.zones, ...(parsed.zones || {}) } };
    for (const id of Object.keys(SPECIES)) merged.pets[id] = { ...base.pets[id], ...(parsed.pets?.[id] || {}) };
    if (!SPECIES[merged.species]) merged.species = 'shiba';
    return merged;
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage full: keep app usable */ }
}

export function resetState() {
  localStorage.removeItem(KEY);
  return defaultState();
}

export function currentPet(state) { return state.pets[state.species]; }

export function addDiary(state, text) {
  state.diary.unshift({ at: Date.now(), text });
  state.diary = state.diary.slice(0, 40);
}

/** Advance life based on elapsed real time. Returns diary-worthy events. */
export function advanceTime(state, now = Date.now()) {
  const events = [];
  for (const [id, pet] of Object.entries(state.pets)) {
    if (!pet.alive) continue;
    const hours = Math.max(0, (now - (pet.lastSeenAt || now)) / 3600000);
    if (hours < 0.01) { pet.lastSeenAt = now; continue; }
    const beforeHunger = pet.hunger;
    pet.hunger = clamp(pet.hunger - hours * 4.2);
    const hour = new Date(now).getHours();
    const sleepingHours = hour >= 22 || hour < 6;
    pet.energy = clamp(pet.energy + hours * (sleepingHours ? 5 : -1.6));
    if (pet.hunger <= 0) {
      pet.health = clamp(pet.health - hours * (state.mode === 'serious' ? 5 : 1.2));
      if (state.mode === 'gentle') pet.health = Math.max(18, pet.health);
    } else if (pet.hunger > 35) {
      pet.health = clamp(pet.health + hours * 1.5);
    }
    if (id === state.species && hours >= 1) {
      if (beforeHunger > 45 && pet.hunger <= 45) events.push(`${pet.name}はお腹が空いてきたようです。`);
      else if (sleepingHours) events.push(`${pet.name}は静かな部屋で眠っていました。`);
      else events.push(`${pet.name}は部屋の中を歩き回って過ごしていました。`);
    }
    if (state.mode === 'serious' && pet.health <= 0 && pet.alive) {
      pet.alive = false;
      events.push(`${pet.name}とのお別れがありました。思い出は日記に残ります。`);
    }
    pet.lastSeenAt = now;
  }
  return events;
}

export function statusSummary(state) {
  const pet = currentPet(state);
  if (!pet.alive) return `${pet.name}との思い出が残っています。最初から始めると、新しい子を迎えられます。`;
  if (pet.health < 35) return `${pet.name}はかなり弱っています。餌と休息が必要です。`;
  if (pet.hunger < 25) return `${pet.name}はお腹が空いています。`;
  if (pet.energy < 25) return `${pet.name}は眠そうです。`;
  if (pet.affinity > 75) return `${pet.name}はすっかりなついています。`;
  return `${pet.name}は元気に過ごしています。`;
}

export { clamp };
