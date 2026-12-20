// 8th Wall Distributed Engine Binary (with SLAM) integration.
//
// The engine is lazy-loaded from jsDelivr only when the user starts the
// camera, so photo mode and the initial page stay light. It provides true
// 6DoF world tracking in iPhone Safari, where WebXR is unavailable.
//
// License: binary-only license, free for commercial and noncommercial use
// as one component of a broader experience. The published npm/jsDelivr
// package already contains the copyright notice; we also surface it in
// index.html, the credits section and CREDITS.md.
//   https://8thwall.org/docs/open-source/
//   https://github.com/8thwall/engine/blob/main/LICENSE

const ENGINE_URL = 'https://cdn.jsdelivr.net/npm/@8thwall/engine-binary@1/dist/xr.js';

let enginePromise = null;

export function loadEngine(timeoutMs = 30000) {
  if (window.XR8) return Promise.resolve(window.XR8);
  if (enginePromise) return enginePromise;
  enginePromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('engine-load-timeout')), timeoutMs);
    const done = () => { clearTimeout(timer); resolve(window.XR8); };
    window.addEventListener('xrloaded', done, { once: true });
    const script = document.createElement('script');
    script.src = ENGINE_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.preloadChunks = 'slam';
    script.onerror = () => {
      clearTimeout(timer);
      enginePromise = null;
      reject(new Error('engine-load-failed'));
    };
    document.head.appendChild(script);
  });
  return enginePromise;
}

/**
 * Start a SLAM session rendering into `canvas`.
 * Callbacks: onStart({scene, camera, renderer}), onTracking(status, reason),
 * onError(error). Resolves with a session handle {stop, hitTest, recenter}.
 * Rejects if the engine/camera is unavailable so callers can fall back.
 */
export async function startXRSession(canvas, { onStart, onTracking, onError } = {}) {
  const XR8 = await loadEngine();
  if (!XR8?.XrController || !XR8?.Threejs || !XR8?.GlTextureRenderer) {
    throw new Error('engine-api-missing');
  }

  let started = false;
  let stopped = false;

  const session = {
    hitTest(x, y) {
      return this.hitTestAll(x, y)[0] || null;
    },
    hitTestAll(x, y) {
      // Prefer estimated surfaces (floor-like planes); fall back to raw
      // feature points. Results carry {position, distance, type}.
      for (const types of [['ESTIMATED_SURFACE'], ['FEATURE_POINT']]) {
        try {
          const results = (XR8.XrController.hitTest(x, y, types) || [])
            .filter((r) => r?.position && Number.isFinite(r.position.y));
          if (results.length) return results;
        } catch { /* try the next type */ }
      }
      return [];
    },
    recenter() {
      try { XR8.XrController.recenter(); } catch { /* tracking restarts anyway */ }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (session.syncSize) {
        window.removeEventListener('resize', session.syncSize);
        window.removeEventListener('orientationchange', session.syncSize);
      }
      try { XR8.stop(); } catch { /* already stopped */ }
      try { XR8.clearCameraPipelineModules(); } catch { /* older builds */ }
    },
    get started() { return started; },
  };

  const initModule = () => ({
    name: 'heyaikimono-init',
    onStart: () => {
      started = true;
      const { scene, camera, renderer } = XR8.Threejs.xrScene();
      // The canvas must exactly fill the viewport: the engine renders the
      // camera feed into the canvas backing store, so any CSS/backing
      // mismatch shows the feed small in a corner (the reported bug).
      const syncSize = () => {
        const rect = canvas.getBoundingClientRect();
        const width = Math.max(1, Math.round(rect.width));
        const height = Math.max(1, Math.round(rect.height));
        XR8.XrController.updateCameraProjectionMatrix({
          cam: {
            pixelRectWidth: width,
            pixelRectHeight: height,
            nearClipPlane: 0.05,
            farClipPlane: 60,
          },
          origin: { x: 0, y: 1.35, z: 0 },
          facing: { w: 1, x: 0, y: 0, z: 0 },
        });
        if (renderer?.setSize) renderer.setSize(width, height, false);
        if (camera) { camera.aspect = width / height; camera.updateProjectionMatrix?.(); }
      };
      syncSize();
      requestAnimationFrame(syncSize);
      session.syncSize = syncSize;
      window.addEventListener('resize', syncSize);
      window.addEventListener('orientationchange', syncSize);
      onStart?.({ scene, camera, renderer });
    },
    onUpdate: ({ processCpuResult }) => {
      const reality = processCpuResult?.reality;
      if (reality?.trackingStatus) {
        onTracking?.(reality.trackingStatus, reality.trackingReason || '');
      }
    },
    onCameraStatusChange: ({ status }) => {
      if (status === 'failed' || status === 'hasStream') {
        if (status === 'failed' && !started) onError?.(new Error('camera-failed'));
      }
    },
    onException: (error) => {
      if (!started) onError?.(error instanceof Error ? error : new Error(String(error)));
    },
  });

  XR8.XrController.configure({
    disableWorldTracking: false,
    enableLighting: true,
    scale: 'absolute', // metres, ground plane at y=0
  });
  XR8.addCameraPipelineModules([
    XR8.GlTextureRenderer.pipelineModule(),
    XR8.Threejs.pipelineModule(),
    XR8.XrController.pipelineModule(),
    initModule(),
  ]);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!started) reject(new Error('xr-start-timeout'));
    }, 25000);
    const prevOnStart = onStart;
    onStart = (ctx) => { clearTimeout(timer); prevOnStart?.(ctx); resolve(); };
    const prevOnError = onError;
    onError = (error) => { clearTimeout(timer); prevOnError?.(error); if (!started) reject(error); };
    try {
      XR8.run({
        canvas,
        cameraConfig: { direction: XR8.XrConfig.camera().BACK },
        allowedDevices: XR8.XrConfig.device().MOBILE_AND_HEADSETS,
        glContextConfig: { antialias: true, alpha: true },
      });
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  }).catch((error) => {
    session.stop();
    throw error;
  });

  return session;
}
