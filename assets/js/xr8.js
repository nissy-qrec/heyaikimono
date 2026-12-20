// 8th Wall Distributed Engine Binary (with SLAM) integration.
//
// This module is only used by ar.html, where the canvas fills the whole
// viewport from the first paint (100dvw x 100dvh, never inside a card).
//
// Sizing rules that keep the camera feed full-bleed (the previous build
// showed the feed as a small landscape strip on black):
//   * Never call renderer.setSize() with CSS pixels and never override
//     pixelRectWidth/Height in updateCameraProjectionMatrix. The engine
//     owns the canvas backing store; a CSS-pixel override desyncs the
//     GlTextureRenderer viewport from the drawing buffer.
//   * Size the three.js renderer from the canvasWidth/canvasHeight the
//     engine reports in onStart / onCanvasSizeChange (GL canvas pixels),
//     with updateStyle=false so CSS stays 100dvw x 100dvh.
//   * On rotation/resize, re-pin the canvas CSS size to the new viewport
//     and let the engine fire onCanvasSizeChange to resync.
//
// License: binary-only license, free for commercial and noncommercial use
// as one component of a broader experience. The published npm/jsDelivr
// package already contains the copyright notice; we also surface it in
// index.html, ar.html, the credits section and CREDITS.md.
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

/** Pin the canvas to the full viewport (CSS only; engine owns the buffer). */
function pinCanvasToViewport(canvas) {
  canvas.style.position = 'fixed';
  canvas.style.inset = '0';
  canvas.style.width = '100dvw';
  canvas.style.height = '100dvh';
  canvas.style.display = 'block';
}

/**
 * Start a SLAM session rendering into the fullscreen `canvas`.
 * Callbacks: onStart({scene, camera, renderer}), onTracking(status, reason),
 * onError(error). Resolves with a session handle {stop, hitTest, hitTestAll,
 * recenter}. Rejects if the engine/camera is unavailable so callers can
 * fall back.
 */
export async function startXRSession(canvas, { onStart, onTracking, onError } = {}) {
  const XR8 = await loadEngine();
  if (!XR8?.XrController || !XR8?.Threejs || !XR8?.GlTextureRenderer) {
    throw new Error('engine-api-missing');
  }
  pinCanvasToViewport(canvas);

  let started = false;
  let stopped = false;
  let xrRenderer = null;
  let xrCamera = null;

  const syncRenderer = (canvasWidth, canvasHeight) => {
    if (!canvasWidth || !canvasHeight) return;
    if (xrRenderer?.setSize) xrRenderer.setSize(canvasWidth, canvasHeight, false);
    if (xrCamera) {
      xrCamera.aspect = canvasWidth / canvasHeight;
      xrCamera.updateProjectionMatrix?.();
    }
  };

  const onViewportChange = () => {
    // Rotation / browser-chrome show-hide: re-pin CSS to the new viewport.
    // The engine observes the canvas and fires onCanvasSizeChange, which
    // resyncs the renderer with the new backing-store size.
    pinCanvasToViewport(canvas);
  };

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
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('orientationchange', onViewportChange);
      try { XR8.stop(); } catch { /* already stopped */ }
      try { XR8.clearCameraPipelineModules(); } catch { /* older builds */ }
    },
    get started() { return started; },
  };

  const initModule = () => ({
    name: 'heyaikimono-init',
    onStart: ({ canvasWidth, canvasHeight }) => {
      started = true;
      const { scene, camera, renderer } = XR8.Threejs.xrScene();
      xrRenderer = renderer;
      xrCamera = camera;
      syncRenderer(canvasWidth, canvasHeight);
      // Origin/facing only: no pixelRect override (see header comment).
      // Camera starts at standing eye height; the floor is y=0.
      XR8.XrController.updateCameraProjectionMatrix({
        origin: { x: 0, y: 1.35, z: 0 },
        facing: { w: 1, x: 0, y: 0, z: 0 },
      });
      onStart?.({ scene, camera, renderer });
    },
    onCanvasSizeChange: ({ canvasWidth, canvasHeight }) => {
      syncRenderer(canvasWidth, canvasHeight);
    },
    onUpdate: ({ processCpuResult }) => {
      const reality = processCpuResult?.reality;
      if (reality?.trackingStatus) {
        onTracking?.(reality.trackingStatus, reality.trackingReason || '');
      }
    },
    onCameraStatusChange: ({ status }) => {
      if (status === 'failed' && !started) onError?.(new Error('camera-failed'));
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

  window.addEventListener('resize', onViewportChange);
  window.addEventListener('orientationchange', onViewportChange);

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
        // Opaque canvas: the camera feed is the background, never black
        // letterbox bars from a transparent clear.
        glContextConfig: { antialias: true, alpha: false },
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
