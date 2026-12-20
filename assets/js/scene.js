import { SPECIES } from './state.js';
import {
  ROOM, defaultRoomMap, roomFootprints, findPath, randomFreePoint,
  imageXToRoomX, imageYToFloorZ, pointBlocked,
} from './room.js';

// The animal lives in room coordinates (metres, floor y=0). The virtual
// camera sits where the user stands; in camera mode its rotation follows
// the phone (DeviceOrientation), so the animal stays fixed in the room
// instead of sticking to the centre of the screen.

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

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
    this.path = [];
    this.pendingAction = null;
    this.behavior = 'idle';
    this.behaviorUntil = 0;
    this.nextDecision = 0;
    this.fly = null;
    this.zones = null;
    this.roomMap = defaultRoomMap();
    this.footprints = [];
    this.speciesId = null;
    this.lastFrameAt = performance.now();
    this.spatial = false;           // camera mode: orientation drives view
    this.xrActive = false;          // 8th Wall SLAM drives the camera (6DoF)
    this.xrCamera = null;
    this.viewerRoom = { x: 0, y: ROOM.cameraHeight, z: ROOM.cameraZ };
    this.orientation = null;        // latest deviceorientation reading
    this.orientationBase = null;    // calibration at scan completion
    this.viewYaw = 0;
    this.viewPitch = -0.36;
    this.targetYaw = 0;
    this.targetPitch = -0.36;
    this.ambient = { brightness: 0.72, warmth: 0.5 };
    // Procedural life: the realistic models are static single meshes, so
    // legs / head / tail / chest are deformed in the vertex shader by
    // body region (head is +z in all three models). Gait phase advances
    // with actual travel distance so feet do not slide.
    this.life = {
      uTime: { value: 0 },
      uGaitPhase: { value: 0 },
      uGaitAmp: { value: 0 },
      uHeadPitch: { value: 0 },
      uHeadYaw: { value: 0 },
      uTailAmp: { value: 0.4 },
      uBreath: { value: 0 },
      uFlap: { value: 0 },
      uMin: { value: new this.THREE.Vector3(-0.5, -0.9, -0.95) },
      uMax: { value: new this.THREE.Vector3(0.5, 0.9, 0.95) },
      uTailHigh: { value: 1 },
    };
    this.gaitPhase = 0;
    this.gaitAmp = 0;
    this.headPitch = 0;
    this.headYaw = 0;
    this.headYawTarget = 0;
    this.nextHeadTurn = 0;
    this.initRenderer();
    this.initRoom();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('deviceorientation', (event) => {
      if (event.alpha == null && event.beta == null) return;
      this.orientation = { alpha: event.alpha || 0, beta: event.beta || 0, gamma: event.gamma || 0 };
    });
    this.renderer.setAnimationLoop(() => this.frame());
  }

  initRenderer() {
    const THREE = this.THREE;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    if ('outputColorSpace' in this.renderer && THREE.SRGBColorSpace) {
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    this.mount.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    // Everything that lives in the room hangs off `world`, so the whole
    // room (animal, props, lights) can be re-parented into the 8th Wall
    // XR scene for 6DoF SLAM anchoring and back again for photo/3DoF.
    this.world = new THREE.Group();
    this.scene.add(this.world);
    // Image-based lighting gives PBR fur/feather materials believable
    // ambient reflections instead of flat game shading.
    if (THREE.PMREMGenerator && THREE.RoomEnvironment) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
      if ('environmentIntensity' in this.scene) this.scene.environmentIntensity = 0.32;
    }
    this.camera = new THREE.PerspectiveCamera(46, 0.8, 0.05, 40);
    this.camera.position.set(0, ROOM.cameraHeight, ROOM.cameraZ);

    this.hemi = new THREE.HemisphereLight(0xfff4e0, 0x8a6f4d, 0.55);
    this.world.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1dd, 1.7);
    this.sun.position.set(2.6, 4.6, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -4; this.sun.shadow.camera.right = 4;
    this.sun.shadow.camera.top = 4; this.sun.shadow.camera.bottom = -4;
    this.sun.shadow.camera.near = 0.5; this.sun.shadow.camera.far = 14;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 4;
    this.world.add(this.sun);
    this.sun.target.position.set(0, 0, -0.8);
    this.world.add(this.sun.target);
    this.fill = new THREE.DirectionalLight(0xdcefff, 0.32);
    this.fill.position.set(-3, 2.2, 3.4);
    this.world.add(this.fill);
    this.rim = new THREE.DirectionalLight(0xffffff, 0.45);
    this.rim.position.set(-1.5, 3.2, -3.5);
    this.world.add(this.rim);
  }

  initRoom() {
    const THREE = this.THREE;
    this.roomGroup = new THREE.Group();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM.halfWidth * 2 + 1.5, ROOM.zNear - ROOM.zFar + 1.5),
      new THREE.ShadowMaterial({ opacity: 0.42 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0.001, (ROOM.zNear + ROOM.zFar) / 2);
    floor.receiveShadow = true;
    this.roomGroup.add(floor);
    this.floorShadow = floor;

    // Soft radial contact shadow under the animal.
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d');
    const grad = sctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(24,16,8,0.85)');
    grad.addColorStop(0.55, 'rgba(24,16,8,0.38)');
    grad.addColorStop(1, 'rgba(24,16,8,0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 128, 128);
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.95),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(shadowCanvas),
        transparent: true, opacity: 0.62, depthWrite: false,
      })
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = 0.012;
    this.roomGroup.add(this.contactShadow);

    this.bowl = new THREE.Group();
    const bowlMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.115, 0.085, 32),
      new THREE.MeshStandardMaterial({ color: 0xa85438, roughness: 0.42, metalness: 0.05 })
    );
    bowlMesh.position.y = 0.043; bowlMesh.castShadow = true; bowlMesh.receiveShadow = true;
    const foodMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.028, 32),
      new THREE.MeshStandardMaterial({ color: 0x7c4f2a, roughness: 0.95 })
    );
    foodMesh.position.y = 0.088;
    this.bowl.add(bowlMesh, foodMesh);
    this.bowl.visible = false;
    this.roomGroup.add(this.bowl);

    this.toy = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 28, 20),
      new THREE.MeshStandardMaterial({ color: 0xd97742, roughness: 0.55 })
    );
    this.toy.position.y = 0.1;
    this.toy.castShadow = true;
    this.toy.visible = false;
    this.roomGroup.add(this.toy);

    this.perch = new THREE.Group();
    const standMat = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.82 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.032, 0.78, 14), standMat);
    post.position.y = 0.39; post.castShadow = true;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.58, 14), standMat);
    bar.rotation.z = Math.PI / 2; bar.position.y = 0.79; bar.castShadow = true;
    this.perch.add(post, bar);
    this.perch.visible = false;
    this.roomGroup.add(this.perch);
    this.world.add(this.roomGroup);
  }

  // --- Room map / spatial anchoring ---------------------------------------
  setRoomMap(map) {
    this.roomMap = { ...defaultRoomMap(), ...(map || {}) };
    this.footprints = roomFootprints(this.roomMap);
    if (this.roomMap.light) this.setAmbientLight(this.roomMap.light);
    this.placeZoneProps();
  }

  setZones(zones) {
    this.zones = zones;
    this.placeZoneProps();
  }

  zoneToRoom(zone, fallback) {
    if (!zone) return fallback;
    return {
      x: clamp(imageXToRoomX(zone.x, zone.y, this.roomMap), -ROOM.halfWidth + 0.2, ROOM.halfWidth - 0.2),
      y: 0,
      z: clamp(imageYToFloorZ(zone.y, this.roomMap), ROOM.zFar + 0.25, ROOM.zNear - 0.15),
    };
  }

  placeZoneProps() {
    if (!this.zones) return;
    const food = this.zoneToRoom(this.zones.food, { x: 1.05, z: 0.2 });
    this.bowl.position.set(food.x, 0, food.z);
    const perch = this.zoneToRoom(this.zones.perch, { x: 1.15, z: -0.5 });
    this.perch.position.set(perch.x, 0, perch.z);
    this.perch.visible = this.speciesId === 'budgie';
  }

  setSpatialMode(enabled) {
    this.spatial = Boolean(enabled);
    if (this.spatial) this.calibrateOrientation();
    else { this.targetYaw = 0; this.targetPitch = -0.36; }
  }

  // --- 8th Wall 6DoF (SLAM) anchoring --------------------------------------
  // The XR pipeline owns the camera and renderer; our room group is
  // re-parented into its scene at a floor anchor chosen by the user.
  // Room coordinates stay untouched, so obstacle avoidance, ceiling limit
  // and autonomous behaviour keep working in metres.
  attachToXR({ scene, camera, renderer }) {
    const THREE = this.THREE;
    this.xrActive = true;
    this.xrCamera = camera;
    this.xrRenderer = renderer || null;
    this.spatial = false;
    if (renderer) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.66 + (this.ambient.brightness ?? 0.72) * 0.3;
      if ('outputColorSpace' in renderer && THREE.SRGBColorSpace) {
        renderer.outputColorSpace = THREE.SRGBColorSpace;
      }
      if (THREE.PMREMGenerator && THREE.RoomEnvironment && !scene.environment) {
        try {
          const pmrem = new THREE.PMREMGenerator(renderer);
          scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
          if ('environmentIntensity' in scene) scene.environmentIntensity = 0.32;
        } catch { /* IBL is an enhancement; lights still carry the scene */ }
      }
    }
    // Default anchor: room origin on the floor, room extending away from
    // where the camera starts (viewer point aligns with the camera).
    this.world.position.set(0, 0, -ROOM.cameraZ);
    this.world.rotation.set(0, 0, 0);
    scene.add(this.world);
  }

  detachFromXR() {
    this.xrActive = false;
    this.xrCamera = null;
    this.xrRenderer = null;
    this.world.position.set(0, 0, 0);
    this.world.rotation.set(0, 0, 0);
    this.scene.add(this.world);
    this.viewerRoom = { x: 0, y: ROOM.cameraHeight, z: ROOM.cameraZ };
    this.resize();
  }

  /** Place the room floor anchor at an XR world point, facing `yaw`. */
  placeWorldAnchor(point, yaw) {
    // `point` is where the room centre (0,0,-0.85) should sit on the floor.
    const centre = new this.THREE.Vector3(0, 0, -0.85)
      .applyAxisAngle(new this.THREE.Vector3(0, 1, 0), yaw);
    this.world.rotation.set(0, yaw, 0);
    this.world.position.set(point.x - centre.x, point.y, point.z - centre.z);
  }

  /** Hide the whole room until the floor anchor is placed (AR scan). */
  setWorldVisible(visible) {
    this.world.visible = Boolean(visible);
  }

  /**
   * Put the animal at the room centre, facing the viewer, at real size.
   * Called right after the world anchor is placed ~2m ahead, so the first
   * sight is a believable animal on the floor — never a giant rear view
   * filling the screen.
   */
  resetPetHome() {
    if (!this.current) return;
    this.path = []; this.fly = null; this.pendingAction = null;
    if (this.speciesId === 'budgie') {
      const perch = this.zoneToRoom(this.zones?.perch, { x: 0.55, z: -0.85 });
      this.current.position.set(perch.x, 0.8, -0.85);
    } else {
      this.current.position.set(-0.18, 0, -0.85);
    }
    // Head is +z in model space; the viewer stands at +z in room space.
    this.current.rotation.set(0, 0.18, 0);
    this.behavior = 'idle';
    this.playAnimation('idle');
    this.nextDecision = performance.now() + 2600;
  }

  /** Floor point `distance` metres in front of the XR camera. */
  pointInFront(distance = 2.0) {
    if (!this.xrCamera) return { x: 0, y: 0, z: -distance };
    const pos = new this.THREE.Vector3();
    const dir = new this.THREE.Vector3();
    this.xrCamera.getWorldPosition(pos);
    this.xrCamera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() < 0.001) dir.set(0, 0, -1);
    dir.normalize();
    return { x: pos.x + dir.x * distance, y: 0, z: pos.z + dir.z * distance };
  }

  /** Yaw that makes the room extend along the camera's facing direction. */
  facingYaw() {
    if (!this.xrCamera) return this.world.rotation.y;
    const dir = new this.THREE.Vector3();
    this.xrCamera.getWorldDirection(dir);
    return Math.atan2(-dir.x, -dir.z);
  }

  updateViewerRoom() {
    if (!this.xrActive || !this.xrCamera) return;
    const pos = new this.THREE.Vector3();
    this.xrCamera.getWorldPosition(pos);
    const local = this.world.worldToLocal(pos.clone());
    this.viewerRoom = { x: local.x, y: local.y, z: local.z };
  }

  calibrateOrientation() {
    // The direction the phone faces when scanning finishes becomes
    // "into the room" (-z). Later movement rotates the view from there.
    this.orientationBase = this.orientation ? { ...this.orientation } : null;
    this.targetYaw = 0;
    this.targetPitch = -0.36;
  }

  updateView(dt) {
    if (this.spatial && this.orientation && this.orientationBase) {
      let dAlpha = this.orientation.alpha - this.orientationBase.alpha;
      while (dAlpha > 180) dAlpha -= 360;
      while (dAlpha < -180) dAlpha += 360;
      const dBeta = this.orientation.beta - this.orientationBase.beta;
      // Turning the phone right should pan the room left in view.
      this.targetYaw = clamp(this.THREE.MathUtils.degToRad(dAlpha), -1.25, 1.25);
      this.targetPitch = clamp(-0.36 + this.THREE.MathUtils.degToRad(dBeta) * 0.9, -1.05, 0.55);
    }
    const k = Math.min(1, dt * 7);
    this.viewYaw += (this.targetYaw - this.viewYaw) * k;
    this.viewPitch += (this.targetPitch - this.viewPitch) * k;
    const look = new this.THREE.Vector3(
      Math.sin(this.viewYaw) * Math.cos(this.viewPitch),
      Math.sin(this.viewPitch),
      -Math.cos(this.viewYaw) * Math.cos(this.viewPitch)
    );
    this.camera.position.set(0, ROOM.cameraHeight, ROOM.cameraZ);
    this.camera.lookAt(this.camera.position.clone().add(look));
  }

  /** Match scene lighting to the real room sampled from the camera. */
  setAmbientLight(light) {
    if (!light) return;
    this.ambient = light;
    const b = clamp(light.brightness ?? 0.72, 0.12, 1);
    const warmth = clamp(light.warmth ?? 0.5, 0, 1);
    const warm = new this.THREE.Color(0xffd9ae);
    const cool = new this.THREE.Color(0xdceaff);
    const tint = cool.clone().lerp(warm, warmth);
    this.hemi.color.copy(tint);
    this.hemi.intensity = 0.22 + b * 0.5;
    this.sun.color.copy(tint);
    this.sun.intensity = 0.5 + b * 1.55;
    this.fill.intensity = 0.12 + b * 0.28;
    this.rim.intensity = 0.16 + b * 0.36;
    this.renderer.toneMappingExposure = 0.66 + b * 0.3;
    if (this.xrRenderer) this.xrRenderer.toneMappingExposure = 0.66 + b * 0.3;
    if ('environmentIntensity' in this.scene) this.scene.environmentIntensity = 0.16 + b * 0.26;
    this.floorShadow.material.opacity = 0.3 + b * 0.18;
  }

  resize() {
    const rect = this.mount.getBoundingClientRect();
    const width = Math.max(280, rect.width);
    const height = Math.max(320, rect.height);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  // --- Model loading with realistic PBR treatment --------------------------
  async loadSpecies(speciesId) {
    const token = (this.loadToken = (this.loadToken || 0) + 1);
    const THREE = this.THREE;
    const config = SPECIES[speciesId];
    this.speciesId = speciesId;
    if (this.current) this.world.remove(this.current);
    this.current = null; this.mixer = null; this.actions.clear(); this.activeAction = null;
    this.path = []; this.fly = null; this.behavior = 'idle';
    this.perch.visible = speciesId === 'budgie';

    let entry = this.cache.get(speciesId);
    if (!entry) {
      const loader = new THREE.GLTFLoader();
      const gltf = await loader.loadAsync(config.model);
      entry = { scene: gltf.scene, animations: gltf.animations || [] };
      this.cache.set(speciesId, entry);
      // Warm the cache for the other animals during idle time.
      const others = Object.keys(SPECIES).filter((id) => id !== speciesId && !this.cache.has(id));
      const preload = () => others.forEach((id) => {
        new THREE.GLTFLoader().loadAsync(SPECIES[id].model)
          .then((g) => this.cache.set(id, { scene: g.scene, animations: g.animations || [] }))
          .catch(() => {});
      });
      if ('requestIdleCallback' in window) requestIdleCallback(preload, { timeout: 4000 });
      else setTimeout(preload, 2500);
    }
    if (token !== this.loadToken) return []; // a newer switch superseded this load
    const root = entry.scene;
    this.body = root;
    const model = this.prepareModel(root, config);
    this.bodyBaseY = root.position.y;
    this.bodyBaseScale = root.scale.y;
    this.current = model;
    this.world.add(model);
    this.mixer = new THREE.AnimationMixer(root);
    for (const clip of entry.animations) {
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      this.actions.set(clip.name, action);
      const short = clip.name.split('|').pop();
      if (!this.actions.has(short)) this.actions.set(short, action);
    }
    const start = speciesId === 'budgie'
      ? { ...this.zoneToRoom(this.zones?.perch, { x: 1.15, z: -0.5 }), y: 0.8 }
      : { x: -0.18, y: 0, z: -0.85 };
    model.position.set(start.x, start.y, start.z);
    model.rotation.y = speciesId === 'budgie' ? -0.25 : 0.3;
    this.playAnimation('idle');
    this.nextDecision = performance.now() + 1800;
    this.onActivity(`${config.label}が部屋の様子を見ています`);
    return entry.animations.map((a) => a.name);
  }

  prepareModel(model, config) {
    const THREE = this.THREE;
    model.traverse((node) => {
      if (!node.isMesh) return;
      node.castShadow = true;
      node.receiveShadow = false;
      node.frustumCulled = false;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      node.material = materials.map((m) => this.enhanceMaterial(m, config));
      if (!Array.isArray(node.material) || node.material.length === 1) {
        node.material = node.material[0] || materials[0];
      }
    });
    const box = new THREE.Box3().setFromObject(model);
    this.life.uMin.value.copy(box.min);
    this.life.uMax.value.copy(box.max);
    this.life.uTailHigh.value = config.id === 'budgie' ? 0 : 1;
    const size = new THREE.Vector3(); box.getSize(size);
    const center = new THREE.Vector3(); box.getCenter(center);
    const scale = config.targetHeight / Math.max(size.y, 0.001);
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    const wrapper = new THREE.Group();
    wrapper.add(model);
    return wrapper;
  }

  enhanceMaterial(material, config) {
    if (!material) return material;
    if (material.userData?.enhanced) return material;
    const THREE = this.THREE;
    const name = (material.name || '').toLowerCase();
    const isEye = /eye/.test(name);
    const isNoseBeak = /nose|beak|claw|pad/.test(name);
    const physical = new THREE.MeshPhysicalMaterial({
      map: material.map || null,
      normalMap: material.normalMap || null,
      normalScale: material.normalScale ? material.normalScale.clone() : undefined,
      roughnessMap: material.roughnessMap || null,
      aoMap: material.aoMap || null,
      color: material.color ? material.color.clone() : new THREE.Color(0xffffff),
      roughness: isEye ? 0.08 : isNoseBeak ? 0.38 : material.roughnessMap ? 0.94 : 0.88,
      metalness: 0,
      // Sheen fakes the soft rim light of real fur/feathers; a whisper of
      // clearcoat gives the moist gloss of nose, eyes and beak.
      sheen: isEye || isNoseBeak ? 0 : 0.55,
      sheenRoughness: 0.42,
      sheenColor: new THREE.Color(config.sheenColor || 0xffe6c4),
      envMapIntensity: isEye ? 1.1 : 0.42,
      clearcoat: isEye ? 0.7 : 0.03,
      clearcoatRoughness: 0.28,
    });
    if (physical.normalScale) physical.normalScale.multiplyScalar(1.3);
    this.attachLifeShader(physical);
    if (physical.map) {
      physical.map.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      if (THREE.SRGBColorSpace) physical.map.colorSpace = THREE.SRGBColorSpace;
    }
    physical.userData.enhanced = true;
    return physical;
  }

  attachLifeShader(material) {
    const life = this.life;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, life);
      shader.vertexShader = `
        uniform float uTime; uniform float uGaitPhase; uniform float uGaitAmp;
        uniform float uHeadPitch; uniform float uHeadYaw; uniform float uTailAmp;
        uniform float uBreath; uniform float uFlap; uniform float uTailHigh;
        uniform vec3 uMin; uniform vec3 uMax;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        {
          vec3 span = max(uMax - uMin, vec3(0.001));
          vec3 n = (position - uMin) / span; // 0..1 in model space, head +z
          float legMask = smoothstep(0.46, 0.16, n.y);
          float diag = sign(position.x) * sign(n.z - 0.5);
          float swing = sin(uGaitPhase + diag * 3.14159);
          transformed.z += swing * legMask * uGaitAmp * span.z * 0.085;
          transformed.y += max(0.0, cos(uGaitPhase + diag * 3.14159)) * legMask * uGaitAmp * span.y * 0.045;
          float headMask = smoothstep(0.66, 0.9, n.z) * smoothstep(0.4, 0.68, n.y);
          vec3 neck = vec3(0.0, uMin.y + span.y * 0.62, uMin.z + span.z * 0.7);
          vec3 hp = transformed - neck;
          float cp = cos(uHeadPitch * headMask); float sp = sin(uHeadPitch * headMask);
          hp = vec3(hp.x, hp.y * cp - hp.z * sp, hp.y * sp + hp.z * cp);
          float cy = cos(uHeadYaw * headMask); float sy = sin(uHeadYaw * headMask);
          hp = vec3(hp.x * cy + hp.z * sy, hp.y, -hp.x * sy + hp.z * cy);
          transformed = neck + hp;
          float tailBand = mix(smoothstep(0.55, 0.25, n.y), smoothstep(0.32, 0.58, n.y), uTailHigh);
          float tailMask = smoothstep(0.72, 0.96, 1.0 - n.z) * tailBand;
          transformed.x += sin(uTime * 3.1) * tailMask * uTailAmp * span.x * 0.16;
          transformed.y += sin(uTime * 3.1 + 1.2) * tailMask * uTailAmp * span.y * 0.03;
          float chestMask = smoothstep(0.45, 0.68, n.z) * smoothstep(0.92, 0.72, n.z)
            * smoothstep(0.3, 0.55, n.y) * smoothstep(0.85, 0.62, n.y);
          transformed.x *= 1.0 + uBreath * chestMask * 0.035;
          float wingMask = smoothstep(0.55, 0.95, abs(n.x - 0.5) * 2.0)
            * smoothstep(0.25, 0.5, n.y) * smoothstep(0.9, 0.65, n.y);
          transformed.y += abs(position.x) * uFlap * wingMask * 0.9;
        }
      `);
    };
    material.customProgramCacheKey = () => 'heyaikimono-life';
  }

  playAnimation(kind, { loop = true, fade = 0.3 } = {}) {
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

  /** Walk to a room point, routing around scanned obstacles. */
  moveTo(point, { animation = 'walk', arrive = null, label = null, speedScale = 1 } = {}) {
    if (!this.current) return;
    const from = this.current.position;
    const goal = {
      x: clamp(point.x, -ROOM.halfWidth + 0.18, ROOM.halfWidth - 0.18),
      z: clamp(point.z, ROOM.zFar + 0.2, ROOM.zNear - 0.1),
    };
    this.path = findPath({ x: from.x, z: from.z }, goal, this.footprints)
      .map((p) => ({ ...p, y: 0, speedScale }));
    this.pendingAction = arrive;
    this.behavior = 'moving';
    this.playAnimation(animation);
    if (label) this.onActivity(label);
  }

  randomFloorPoint() {
    return randomFreePoint(this.footprints);
  }

  decideAutonomous(pet) {
    if (!this.current || !pet.alive) return;
    const now = performance.now();
    const hour = new Date().getHours();
    const sleepy = pet.energy < 28 || hour >= 23 || hour < 6;
    const roll = Math.random();
    if (sleepy && roll < 0.62) {
      const bed = this.zoneToRoom(this.zones?.bed, { x: -1.25, z: -1.5 });
      const go = () => this.moveTo(bed, {
        label: `${pet.name}は寝床へ向かっています`,
        arrive: () => { this.playAnimation('sleep'); this.setBehavior('sleep', `${pet.name}は眠っています`, 9000); },
      });
      if (this.speciesId === 'budgie') this.flyTo({ ...bed, y: 0.8 }, pet, go);
      else go();
      return;
    }
    if (this.speciesId === 'budgie' && roll < 0.45) { this.flyToPerch(pet); return; }
    if (roll < 0.5) {
      this.moveTo(this.randomFloorPoint(), {
        label: `${pet.name}は部屋の中を歩いています`,
        arrive: () => { this.playAnimation('idle'); this.setBehavior('idle', `${pet.name}は辺りを見回しています`, 3600); },
      });
    } else if (roll < 0.7) {
      this.playAnimation('idle');
      this.setBehavior('look', `${pet.name}は耳を澄ましています`, 4200);
      this.current.rotation.y += (Math.random() - 0.5) * 0.9;
    } else if (roll < 0.86) {
      // Come toward the viewer, stopping at a believable distance.
      const near = { x: clamp(this.viewerRoom.x + (Math.random() - 0.5) * 1.1, -1.2, 1.2), y: 0, z: clamp(this.viewerRoom.z - 1.65, ROOM.zFar + 0.3, 0.45) };
      const point = pointBlocked(near.x, near.z, this.footprints, 0.2)
        ? this.randomFloorPoint() : near;
      this.moveTo(point, {
        label: `${pet.name}が近づいてきました`,
        arrive: () => { this.faceToward(this.viewerRoom.x, this.viewerRoom.z); this.playAnimation('idle'); this.setBehavior('idle', `${pet.name}はこちらを見ています`, 4200); },
      });
    } else {
      this.playAnimation(this.speciesId === 'cat' ? 'sleep' : 'idle');
      this.setBehavior('rest', `${pet.name}はくつろいでいます`, 6500);
    }
    this.nextDecision = now + 5200 + Math.random() * 5200;
  }

  ceilingLimit() {
    return Math.max(1.1, (this.roomMap.ceilingHeight || ROOM.defaultCeiling) - 0.35);
  }

  flyTo(to, pet, onDone = null) {
    if (!this.current) return;
    const from = this.current.position.clone();
    const dest = new this.THREE.Vector3(
      clamp(to.x, -ROOM.halfWidth + 0.15, ROOM.halfWidth - 0.15),
      clamp(to.y ?? 0.8, 0, this.ceilingLimit()),
      clamp(to.z, ROOM.zFar + 0.2, ROOM.zNear - 0.1)
    );
    // Arc height stays below the scanned ceiling.
    const arc = Math.min(0.55, Math.max(0.12, this.ceilingLimit() - Math.max(from.y, dest.y) - 0.1));
    this.fly = { from, to: dest, started: performance.now(), duration: 2200, arc, onDone };
    this.behavior = 'flying';
    this.playAnimation('fly');
    if (pet) this.onActivity(`${pet.name}は羽ばたいています`);
  }

  flyToPerch(pet) {
    if (!this.current) return;
    const perch = this.zoneToRoom(this.zones?.perch, { x: 1.15, z: -0.5 });
    const to = { x: perch.x, y: 0.8, z: perch.z };
    if (this.current.position.distanceTo(new this.THREE.Vector3(to.x, to.y, to.z)) < 0.4) {
      const floor = this.randomFloorPoint();
      to.x = floor.x; to.y = 0; to.z = floor.z;
    }
    this.flyTo(to, pet);
  }

  care(action, pet) {
    if (!this.current || !pet.alive) return 'unavailable';
    const name = pet.name;
    if (action === 'feed') {
      this.bowl.visible = true;
      const food = this.zoneToRoom(this.zones?.food, { x: 1.05, z: 0.2 });
      this.bowl.position.set(food.x, 0, food.z);
      if (this.speciesId === 'budgie') {
        this.flyTo({ x: food.x, y: 0, z: food.z }, pet, () => {
          this.playAnimation('eat');
          this.setBehavior('eat', `${name}は餌をついばんでいます`, 5200);
          this.onArrive('eat');
        });
      } else {
        this.moveTo({ x: food.x - 0.36, y: 0, z: food.z }, {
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
      else this.moveTo({ x: clamp(this.viewerRoom.x, -1.1, 1.1), y: 0, z: clamp(this.viewerRoom.z - 1.6, ROOM.zFar + 0.3, 0.4) }, {
        label: `${name}が寄ってきました`,
        arrive: () => { this.faceToward(this.viewerRoom.x, this.viewerRoom.z); this.playAnimation('idle'); this.setBehavior('idle', `${name}はこちらを見ています`, 4200); },
      });
      return 'ok';
    }
    if (action === 'play') {
      if (pet.energy < 14) { this.setBehavior('rest', `${name}は眠くて遊びに乗りません`, 3200); return 'ignored'; }
      const toyPoint = this.randomFloorPoint();
      this.toy.visible = true;
      this.toy.position.set(toyPoint.x, 0.1, toyPoint.z);
      if (this.speciesId === 'budgie') {
        this.flyTo({ x: toyPoint.x, y: 0.32, z: toyPoint.z }, pet, () => {
          this.playAnimation('call');
          this.setBehavior('play', `${name}は楽しそうに羽ばたいています`, 3600);
        });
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
      pos.y = Math.min(this.ceilingLimit(), pos.y + Math.sin(t * Math.PI) * this.fly.arc);
      const dx = this.fly.to.x - this.fly.from.x;
      const dz = this.fly.to.z - this.fly.from.z;
      if (Math.abs(dx) + Math.abs(dz) > 0.01) {
        const desired = Math.atan2(dx, dz);
        let diff = desired - this.current.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.current.rotation.y += diff * Math.min(1, dt * 5);
      }
      // Bank into the turn like a real bird.
      this.current.rotation.z = clamp(-Math.sin(t * Math.PI) * 0.18, -0.25, 0.25);
      this.current.position.copy(pos);
      if (t >= 1) {
        const done = this.fly.onDone;
        this.current.position.copy(this.fly.to);
        this.current.rotation.z = 0;
        this.fly = null;
        if (done) done();
        else { this.playAnimation('idle'); this.setBehavior('idle', '止まり木で羽を休めています', 5200); }
        this.nextDecision = performance.now() + 6000;
      }
      return;
    }
    if (!this.path.length) return;
    const target = this.path[0];
    const pos = this.current.position;
    const dx = target.x - pos.x;
    const dz = target.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) {
      this.path.shift();
      if (!this.path.length) {
        const arrive = this.pendingAction;
        this.pendingAction = null;
        this.nextDecision = performance.now() + 5600;
        if (arrive) arrive();
      }
      return;
    }
    const speed = SPECIES[this.speciesId].speed * (target.speedScale || 1);
    const step = Math.min(dist, speed * dt);
    pos.x += (dx / dist) * step;
    pos.z += (dz / dist) * step;
    pos.y = 0;
    const desired = Math.atan2(dx, dz);
    let diff = desired - this.current.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.current.rotation.y += diff * Math.min(1, dt * 6);
  }

  frame() {
    const nowMs = performance.now();
    const dt = Math.min((nowMs - this.lastFrameAt) / 1000, 0.05);
    this.lastFrameAt = nowMs;
    if (this.mixer) this.mixer.update(dt);
    const before = this.current ? this.current.position.clone() : null;
    this.updateMovement(dt);
    if (before && this.current) {
      const travelled = Math.hypot(
        this.current.position.x - before.x, this.current.position.z - before.z);
      // One gait cycle per stride length: feet plant instead of sliding.
      const stride = this.speciesId === 'cat' ? 0.34 : this.speciesId === 'budgie' ? 0.12 : 0.42;
      this.gaitPhase += (travelled / stride) * Math.PI * 2;
    }
    if (this.xrActive) this.updateViewerRoom();
    else this.updateView(dt);
    if (this.current) {
      const p = this.current.position;
      this.contactShadow.position.set(p.x, 0.012, p.z);
      const heightFactor = clamp(1 - Math.max(0, p.y) * 0.45, 0.3, 1);
      const base = this.speciesId === 'budgie' ? 0.5 : this.speciesId === 'cat' ? 0.85 : 1.05;
      const spread = base * (1 + Math.max(0, p.y) * 0.35);
      this.contactShadow.scale.set(spread, spread * 0.72, 1);
      this.contactShadow.material.opacity = 0.64 * heightFactor;
      const breathe = 1 + Math.sin(nowMs / 640) * 0.006;
      this.current.scale.y = breathe;
      this.applyBodyMotion(nowMs / 1000, dt);
    }
    if (!this.xrActive) this.renderer.render(this.scene, this.camera);
  }


  // The realistic CC0 models are static meshes (no skeleton), so life is
  // expressed through whole-body procedural motion: gait bounce and sway
  // while walking, head-down rhythm while eating, slow breathing and a
  // lowered posture while sleeping, banking and bobbing in flight.
  applyBodyMotion(t, dt) {
    if (!this.body) return;
    const moving = this.path.length > 0;
    const flying = Boolean(this.fly);
    let y = 0; let pitch = 0; let roll = 0; let squash = 1;
    if (flying) {
      const flap = Math.sin(t * 16);
      y = Math.abs(flap) * 0.035;
      roll = flap * 0.14;
      pitch = -0.22 + Math.sin(t * 8) * 0.05;
    } else if (moving) {
      const freq = this.speciesId === 'cat' ? 9.5 : 11;
      const phase = t * freq;
      y = Math.abs(Math.sin(phase)) * (this.speciesId === 'cat' ? 0.008 : 0.012);
      pitch = Math.sin(phase * 2) * 0.035;
      roll = Math.sin(phase) * 0.045;
      squash = 1 + Math.sin(phase * 2) * 0.012;
    } else if (this.behavior === 'eat') {
      pitch = 0.1 + Math.sin(t * 5.2) * 0.03;
      y = -0.012 + Math.abs(Math.sin(t * 5.2)) * 0.008;
    } else if (this.behavior === 'sleep' || this.behavior === 'rest') {
      squash = 0.9 + Math.sin(t * 1.6) * 0.012;
      pitch = 0.1;
      roll = Math.sin(t * 0.8) * 0.02;
    } else if (this.behavior === 'pet') {
      roll = Math.sin(t * 7) * 0.05;
      y = Math.abs(Math.sin(t * 7)) * 0.012;
      pitch = -0.06;
    } else {
      // Idle: breathing, weight shift, occasional look-around sway.
      squash = 1 + Math.sin(t * 2.1) * 0.008;
      roll = Math.sin(t * 0.7) * 0.018;
      pitch = Math.sin(t * 0.45) * 0.03;
      y = Math.sin(t * 2.1) * 0.004;
    }
    const k = Math.min(1, dt * 10);
    this.body.position.y += ((this.bodyBaseY + y) - this.body.position.y) * k;
    this.body.rotation.x += (pitch - this.body.rotation.x) * k;
    this.body.rotation.z += (roll - this.body.rotation.z) * k;
    this.body.scale.y = this.bodyBaseScale * squash;

    // Drive the vertex-shader life: legs, head, tail, chest, wings.
    const life = this.life;
    life.uTime.value = t;
    const gaitTarget = moving ? 1 : 0;
    this.gaitAmp += (gaitTarget - this.gaitAmp) * Math.min(1, dt * 6);
    life.uGaitAmp.value = this.gaitAmp;
    life.uGaitPhase.value = this.gaitPhase;
    const sleeping = this.behavior === 'sleep' || this.behavior === 'rest';
    life.uBreath.value = Math.sin(t * (sleeping ? 1.5 : 2.4)) * (sleeping ? 1 : 0.7);
    life.uTailAmp.value = this.behavior === 'pet' ? 1
      : this.behavior === 'eat' ? 0.55 : sleeping ? 0.08 : moving ? 0.35 : 0.45;
    life.uFlap.value = flying ? Math.sin(t * 15) * 0.85 : 0;
    // Head: down to eat, up to look at the viewer, wandering gaze at idle.
    let headPitchTarget = 0;
    if (this.behavior === 'eat') headPitchTarget = 0.85 + Math.sin(t * 5.2) * 0.14;
    else if (sleeping) headPitchTarget = 0.38;
    else if (this.behavior === 'pet') headPitchTarget = -0.18;
    else if (moving) headPitchTarget = 0.12;
    this.headPitch += (headPitchTarget - this.headPitch) * Math.min(1, dt * 5);
    life.uHeadPitch.value = this.headPitch;
    if (!moving && !flying && performance.now() > this.nextHeadTurn) {
      this.nextHeadTurn = performance.now() + 1800 + Math.random() * 3200;
      this.headYawTarget = (Math.random() - 0.5) * 0.85;
    }
    if (moving || flying) this.headYawTarget = 0;
    this.headYaw += (this.headYawTarget - this.headYaw) * Math.min(1, dt * 3.2);
    life.uHeadYaw.value = this.headYaw;
  }

  maybeDecide(pet) {
    const now = performance.now();
    if (!this.current || this.path.length || this.fly) return;
    if (now < this.behaviorUntil || now < this.nextDecision) return;
    this.decideAutonomous(pet);
  }
}
