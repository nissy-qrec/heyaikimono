import { SPECIES } from './state.js';

const BOUNDS = { x: 1.42, zMin: -0.72, zMax: 1.02 };

function zoneToWorld(zone, fallbackY = 0) {
  return {
    x: (zone.x - 0.5) * 3.5,
    y: fallbackY,
    z: (zone.y - 0.62) * 2.7,
  };
}

export class PetScene {
  constructor(mount, { onActivity = () => {}, onArrive = () => {} } = {}) {
    this.mount = mount;
    this.onActivity = onActivity;
    this.onArrive = onArrive;
    this.THREE = window.THREE;
    this.cache = new Map();
    this.current = null;
    this.mixer = null;
    this.actions = new Map();
    this.activeAction = null;
    this.target = null;
    this.pendingAction = null;
    this.behavior = 'idle';
    this.behaviorUntil = 0;
    this.nextDecision = 0;
    this.fly = null;
    this.zones = null;
    this.speciesId = null;
    this.lastFrameAt = performance.now();
    this.raycaster = new this.THREE.Raycaster();
    this.initRenderer();
    this.initRoom();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => this.frame());
  }

  initRenderer() {
    const THREE = this.THREE;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    if ('outputColorSpace' in this.renderer && THREE.SRGBColorSpace) this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.mount.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 0.8, 0.1, 30);
    this.camera.position.set(0, 1.62, 4.65);
    this.camera.lookAt(0, 0.34, -0.1);

    const hemi = new THREE.HemisphereLight(0xfff6e6, 0x8a6f4d, 1.55);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(2.8, 5.2, 3.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -4; sun.shadow.camera.right = 4;
    sun.shadow.camera.top = 4; sun.shadow.camera.bottom = -3;
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xdcefff, 0.55);
    fill.position.set(-3, 2.4, 4);
    this.scene.add(fill);
  }

  initRoom() {
    const THREE = this.THREE;
    this.roomGroup = new THREE.Group();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(7.5, 5.2),
      new THREE.ShadowMaterial({ opacity: 0.24 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.001;
    floor.receiveShadow = true;
    this.roomGroup.add(floor);

    // Soft contact shadow that follows the animal, reinforcing grounding.
    this.contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 32),
      new THREE.MeshBasicMaterial({ color: 0x2d2115, transparent: true, opacity: 0.22, depthWrite: false })
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = 0.012;
    this.roomGroup.add(this.contactShadow);

    // Food bowl and toy appear only through care actions.
    this.bowl = new THREE.Group();
    const bowlMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.13, 0.09, 28),
      new THREE.MeshStandardMaterial({ color: 0xb75d3c, roughness: 0.55 })
    );
    bowlMesh.position.y = 0.045; bowlMesh.castShadow = true;
    const foodMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.155, 0.155, 0.025, 28),
      new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.9 })
    );
    foodMesh.position.y = 0.095;
    this.bowl.add(bowlMesh, foodMesh);
    this.bowl.visible = false;
    this.roomGroup.add(this.bowl);

    this.toy = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 24, 18),
      new THREE.MeshStandardMaterial({ color: 0xd97742, roughness: 0.65 })
    );
    this.toy.position.y = 0.11;
    this.toy.castShadow = true;
    this.toy.visible = false;
    this.roomGroup.add(this.toy);

    // A simple perch gives the budgie a believable resting place.
    this.perch = new THREE.Group();
    const standMat = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.8 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.72, 12), standMat);
    post.position.y = 0.36; post.castShadow = true;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 12), standMat);
    bar.rotation.z = Math.PI / 2; bar.position.y = 0.73; bar.castShadow = true;
    this.perch.add(post, bar);
    this.perch.visible = false;
    this.roomGroup.add(this.perch);

    this.scene.add(this.roomGroup);
  }

  setZones(zones) {
    this.zones = zones;
    const food = zoneToWorld(zones.food);
    this.bowl.position.set(food.x, 0, food.z);
    const perch = zoneToWorld(zones.perch);
    this.perch.position.set(perch.x, 0, Math.min(perch.z, 0.35));
    this.perch.visible = this.speciesId === 'budgie';
  }

  resize() {
    const rect = this.mount.getBoundingClientRect();
    const width = Math.max(280, rect.width);
    const height = Math.max(320, rect.height);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  async loadSpecies(speciesId) {
    const THREE = this.THREE;
    const config = SPECIES[speciesId];
    this.speciesId = speciesId;
    if (this.current) this.scene.remove(this.current);
    this.current = null; this.mixer = null; this.actions.clear(); this.activeAction = null;
    this.target = null; this.fly = null; this.behavior = 'idle';
    this.perch.visible = speciesId === 'budgie';

    let entry = this.cache.get(speciesId);
    if (!entry) {
      const loader = new THREE.GLTFLoader();
      const gltf = await loader.loadAsync(config.model);
      entry = { scene: gltf.scene, animations: gltf.animations || [] };
      this.cache.set(speciesId, entry);
    }
    // Clone skinned scenes safely when SkeletonUtils is bundled; otherwise reuse cached scene.
    const root = entry.scene; // Reuse the skinned root; cloning can break some rigs.
    const model = this.prepareModel(root, config);
    this.current = model;
    this.scene.add(model);
    this.mixer = new THREE.AnimationMixer(root);
    for (const clip of entry.animations) {
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      this.actions.set(clip.name, action);
      const short = clip.name.split('|').pop();
      if (!this.actions.has(short)) this.actions.set(short, action);
    }
    const start = speciesId === 'budgie' && this.zones
      ? { ...zoneToWorld(this.zones.perch), y: 0.74 }
      : { x: -0.55, y: 0, z: 0.35 };
    model.position.set(start.x, start.y, start.z);
    model.rotation.y = speciesId === 'budgie' ? -0.35 : 0.75;
    this.playAnimation('idle');
    this.nextDecision = performance.now() + 1800;
    this.onActivity(`${config.label}が部屋の様子を見ています`);
    return entry.animations.map((a) => a.name);
  }

  prepareModel(model, config) {
    const THREE = this.THREE;
    model.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = false;
        node.frustumCulled = false;
        if (node.material) {
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          materials.forEach((m) => { if ('roughness' in m) m.roughness = Math.max(m.roughness ?? 0.7, 0.62); });
        }
      }
    });
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3(); box.getSize(size);
    const center = new THREE.Vector3(); box.getCenter(center);
    const scale = config.targetHeight / Math.max(size.y, 0.001);
    model.scale.setScalar(scale);
    // Center the mesh inside a wrapper so movement/rotation use the animal's
    // real center and its feet stay on the floor regardless of model origin.
    model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    const wrapper = new THREE.Group();
    wrapper.add(model);
    wrapper.userData.groundOffset = 0;
    wrapper.userData.baseScaleY = 1;
    return wrapper;
  }

  playAnimation(kind, { loop = true, fade = 0.28 } = {}) {
    if (!this.mixer || !this.speciesId) return false;
    const names = SPECIES[this.speciesId].animations[kind] || SPECIES[this.speciesId].animations.idle;
    const action = names.map((n) => this.actions.get(n)).find(Boolean);
    if (!action) return false;
    if (action === this.activeAction && action.isRunning()) return true;
    action.reset();
    action.setLoop(loop ? this.THREE.LoopRepeat : this.THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.fadeIn(fade).play();
    if (this.activeAction && this.activeAction !== action) this.activeAction.fadeOut(fade);
    this.activeAction = action;
    return true;
  }

  setBehavior(behavior, label, durationMs = 4200) {
    this.behavior = behavior;
    this.behaviorUntil = performance.now() + durationMs;
    if (label) this.onActivity(label);
  }

  moveTo(point, { animation = 'walk', arrive = null, label = null, speedScale = 1 } = {}) {
    if (!this.current) return;
    this.target = { ...point, speedScale };
    this.pendingAction = arrive;
    this.behavior = 'moving';
    this.playAnimation(animation);
    if (label) this.onActivity(label);
  }

  randomFloorPoint() {
    return {
      x: (Math.random() * 2 - 1) * BOUNDS.x,
      y: 0,
      z: BOUNDS.zMin + Math.random() * (BOUNDS.zMax - BOUNDS.zMin),
    };
  }

  decideAutonomous(pet) {
    if (!this.current || !pet.alive) return;
    const now = performance.now();
    const hour = new Date().getHours();
    const sleepy = pet.energy < 28 || hour >= 23 || hour < 6;
    const roll = Math.random();
    if (sleepy && roll < 0.62) {
      const bed = this.zones ? zoneToWorld(this.zones.bed) : { x: -1.25, y: 0, z: -0.35 };
      this.moveTo(bed, {
        label: `${pet.name}は寝床へ向かっています`,
        arrive: () => { this.playAnimation('sleep'); this.setBehavior('sleep', `${pet.name}は眠っています`, 9000); },
      });
      return;
    }
    if (this.speciesId === 'budgie' && roll < 0.42) { this.flyToPerch(pet); return; }
    if (roll < 0.48) {
      this.moveTo(this.randomFloorPoint(), {
        label: `${pet.name}は部屋の中を歩いています`,
        arrive: () => { this.playAnimation('idle'); this.setBehavior('idle', `${pet.name}は辺りを見回しています`, 3600); },
      });
    } else if (roll < 0.68) {
      this.playAnimation('idle');
      this.setBehavior('look', `${pet.name}は耳を澄ましています`, 4200);
      this.current.rotation.y += (Math.random() - 0.5) * 0.9;
    } else if (roll < 0.84) {
      this.moveTo({ x: (Math.random() - 0.5) * 1.2, y: 0, z: 1.05 }, {
        label: `${pet.name}が近づいてきました`,
        arrive: () => { this.playAnimation('idle'); this.setBehavior('idle', `${pet.name}はこちらを見ています`, 4200); },
      });
    } else {
      this.playAnimation(this.speciesId === 'cat' ? 'sleep' : 'idle');
      this.setBehavior('rest', `${pet.name}はくつろいでいます`, 6500);
    }
    this.nextDecision = now + 5200 + Math.random() * 5200;
  }

  flyToPerch(pet) {
    if (!this.current) return;
    const perch = this.zones ? zoneToWorld(this.zones.perch) : { x: 1.25, z: 0.1 };
    const from = this.current.position.clone();
    const to = new this.THREE.Vector3(perch.x, 0.74, Math.min(perch.z, 0.35));
    if (from.distanceTo(to) < 0.35) {
      const floor = this.randomFloorPoint();
      to.set(Math.max(-1.12, Math.min(1.12, floor.x)), 0, floor.z);
    }
    this.fly = { from, to, started: performance.now(), duration: 2300 };
    this.behavior = 'flying';
    this.playAnimation('fly');
    this.onActivity(`${pet.name}は羽ばたいています`);
  }

  care(action, pet) {
    if (!this.current || !pet.alive) return 'unavailable';
    const name = pet.name;
    if (action === 'feed') {
      this.bowl.visible = true;
      const food = this.zones ? zoneToWorld(this.zones.food) : { x: 1.15, y: 0, z: 0.55 };
      if (this.speciesId === 'budgie') {
        this.fly = { from: this.current.position.clone(), to: new this.THREE.Vector3(food.x, 0, food.z), started: performance.now(), duration: 1900, arrive: 'eat' };
        this.behavior = 'flying'; this.playAnimation('fly');
      } else {
        this.moveTo({ x: food.x - 0.34, y: 0, z: food.z }, {
          label: `${name}は餌の匂いに気づきました`,
          arrive: () => { this.faceToward(food.x, food.z); this.playAnimation('eat'); this.setBehavior('eat', `${name}は餌を食べています`, 5200); this.onArrive('eat'); },
        });
      }
      this.onActivity(`${name}は餌の匂いに気づきました`);
      return 'ok';
    }
    if (action === 'call') {
      const comes = Math.random() < 0.42 + pet.affinity / 180;
      this.playAnimation('call', { loop: false });
      if (!comes) {
        this.setBehavior('look', `${name}は耳だけこちらへ向けました`, 2600);
        return 'ignored';
      }
      if (this.speciesId === 'budgie') this.flyToPerch(pet);
      else this.moveTo({ x: 0, y: 0, z: 1.08 }, {
        label: `${name}が寄ってきました`,
        arrive: () => { this.faceToward(0, 3); this.playAnimation('idle'); this.setBehavior('idle', `${name}はこちらを見ています`, 4200); },
      });
      return 'ok';
    }
    if (action === 'play') {
      if (pet.energy < 14) { this.setBehavior('rest', `${name}は眠くて遊びに乗りません`, 3200); return 'ignored'; }
      const toyPoint = this.randomFloorPoint();
      this.toy.visible = true;
      this.toy.position.set(toyPoint.x, 0.11, toyPoint.z);
      if (this.speciesId === 'budgie') {
        this.fly = { from: this.current.position.clone(), to: new this.THREE.Vector3(toyPoint.x, 0.35, toyPoint.z), started: performance.now(), duration: 1800, arrive: 'play' };
        this.behavior = 'flying'; this.playAnimation('fly');
      } else {
        this.moveTo(toyPoint, {
          animation: 'play', speedScale: 1.75, label: `${name}はおもちゃを追いかけています`,
          arrive: () => { this.playAnimation('play'); this.setBehavior('play', `${name}は夢中で遊んでいます`, 4200); },
        });
      }
      return 'ok';
    }
    if (action === 'pet') {
      pet.petStreak = (pet.petStreak || 0) + 1;
      if (pet.petStreak >= 4) {
        pet.petStreak = 0;
        this.moveTo(this.randomFloorPoint(), {
          label: `${name}は少し離れました`,
          arrive: () => { this.playAnimation('idle'); this.setBehavior('idle', `${name}は自分の時間を過ごしています`, 4200); },
        });
        return 'too-much';
      }
      this.playAnimation('pet', { loop: this.speciesId !== 'cat' });
      this.setBehavior('pet', `${name}は気持ちよさそうです`, 3200);
      return 'ok';
    }
    return 'unavailable';
  }

  faceToward(x, z) {
    if (!this.current) return;
    this.current.rotation.y = Math.atan2(x - this.current.position.x, z - this.current.position.z);
  }

  updateMovement(dt) {
    if (!this.current) return;
    if (this.fly) {
      const t = Math.min(1, (performance.now() - this.fly.started) / this.fly.duration);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const pos = this.fly.from.clone().lerp(this.fly.to, eased);
      pos.y += Math.sin(t * Math.PI) * 0.72;
      const dx = this.fly.to.x - this.fly.from.x;
      const dz = this.fly.to.z - this.fly.from.z;
      if (Math.abs(dx) + Math.abs(dz) > 0.01) this.current.rotation.y = Math.atan2(dx, dz);
      this.current.position.copy(pos);
      if (t >= 1) {
        const arrive = this.fly.arrive;
        this.fly = null;
        this.current.position.copy(this.fly?.to || pos);
        if (arrive === 'eat') { this.playAnimation('eat'); this.setBehavior('eat', '餌をついばんでいます', 5200); this.onArrive('eat'); }
        else if (arrive === 'play') { this.playAnimation('call'); this.setBehavior('play', '楽しそうに羽ばたいています', 3600); }
        else { this.playAnimation('idle'); this.setBehavior('idle', '止まり木で羽を休めています', 5200); }
        this.nextDecision = performance.now() + 6000;
      }
      return;
    }
    if (!this.target) return;
    const pos = this.current.position;
    const dx = this.target.x - pos.x;
    const dz = this.target.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.045) {
      const arrive = this.pendingAction;
      this.target = null; this.pendingAction = null;
      this.nextDecision = performance.now() + 5600;
      if (arrive) arrive();
      return;
    }
    const speed = SPECIES[this.speciesId].speed * (this.target.speedScale || 1);
    const step = Math.min(dist, speed * dt);
    pos.x += (dx / dist) * step;
    pos.z += (dz / dist) * step;
    pos.y = 0;
    const desired = Math.atan2(dx, dz);
    let diff = desired - this.current.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.current.rotation.y += diff * Math.min(1, dt * 7);
  }

  frame() {
    const nowMs = performance.now();
    const dt = Math.min((nowMs - this.lastFrameAt) / 1000, 0.05);
    this.lastFrameAt = nowMs;
    if (this.mixer) this.mixer.update(dt);
    this.updateMovement(dt);
    if (this.current) {
      const p = this.current.position;
      this.contactShadow.position.set(p.x, 0.012, p.z);
      const heightFactor = Math.max(0.35, 1 - Math.max(0, p.y) * 0.42);
      const base = this.speciesId === 'budgie' ? 0.55 : this.speciesId === 'cat' ? 0.82 : 1;
      this.contactShadow.scale.set(base * heightFactor, base * 0.62 * heightFactor, 1);
      this.contactShadow.material.opacity = 0.24 * heightFactor;
      // Subtle breathing keeps even a resting animal alive.
      const breathe = 1 + Math.sin(performance.now() / 620) * 0.006;
      this.current.scale.y = breathe;
    }
    this.renderer.render(this.scene, this.camera);
  }

  maybeDecide(pet) {
    const now = performance.now();
    if (!this.current || this.target || this.fly) return;
    if (now < this.behaviorUntil || now < this.nextDecision) return;
    this.decideAutonomous(pet);
  }
}
