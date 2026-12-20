// Room understanding for the Web build.
//
// iPhone Safari has no WebXR/ARKit access from a web page, so the room is
// understood in three layers that all run on-device:
//   1. Image heuristics on a captured frame (horizontal edge bands, colour
//      and brightness) estimate the ceiling line and the floor boundary.
//   2. The user corrects those lines and paints obstacle rectangles.
//   3. The result is converted to a metric room map (metres) that the 3D
//      scene uses for spatial anchoring, obstacle avoidance and the
//      ceiling limit for the budgie.
//
// Room coordinates: x left(-)/right(+), y up from the floor, z toward the
// viewer(+)/into the room(-). The floor is y=0.

export const ROOM = {
  halfWidth: 1.35,      // metres from centre to each wall
  zNear: 0.7,          // floor edge closest to the viewer
  zFar: -2.4,          // back wall
  defaultCeiling: 2.4, // metres
  cameraHeight: 1.32,
  cameraZ: 1.95,
};

export function defaultRoomMap() {
  return {
    version: 1,
    scanned: false,
    ceilingLine: 0.16,   // image-space y of the ceiling/wall boundary
    floorLine: 0.58,     // image-space y of the wall/floor boundary
    ceilingHeight: ROOM.defaultCeiling,
    obstacles: [],       // image-space rects {x,y,w,h,label}
    light: { brightness: 0.72, warmth: 0.5 },
    scannedAt: 0,
  };
}

/** Image-space y (0 top .. 1 bottom) -> floor z in metres. */
export function imageYToFloorZ(y, map) {
  const horizon = Math.min(0.9, Math.max(0.2, map.floorLine));
  const t = (y - horizon) / Math.max(0.05, 1 - horizon); // 0 at back wall, 1 at viewer
  const clamped = Math.max(0, Math.min(1.15, t));
  return ROOM.zFar + clamped * (ROOM.zNear - ROOM.zFar);
}

export function imageXToRoomX(x, y, map) {
  // Perspective: the same image x is a smaller room x near the back wall.
  const z = imageYToFloorZ(y, map);
  const depthScale = 0.45 + 0.55 * ((z - ROOM.zFar) / (ROOM.zNear - ROOM.zFar));
  return (x - 0.5) * 2 * ROOM.halfWidth * depthScale;
}

/** Convert an image-space obstacle rect to a floor footprint in metres. */
export function obstacleFootprint(rect, map) {
  const bottomY = rect.y + rect.h;
  const cx = rect.x + rect.w / 2;
  const centerX = imageXToRoomX(cx, bottomY, map);
  const halfW = Math.max(0.14, (rect.w * ROOM.halfWidth) * (0.5 + 0.5 * bottomY));
  const zFront = imageYToFloorZ(bottomY, map);
  const zBack = Math.min(zFront - 0.12, imageYToFloorZ(rect.y + rect.h * 0.45, map));
  return {
    xMin: Math.max(-ROOM.halfWidth, centerX - halfW),
    xMax: Math.min(ROOM.halfWidth, centerX + halfW),
    zMin: Math.max(ROOM.zFar, zBack),
    zMax: Math.min(ROOM.zNear, zFront),
    label: rect.label || '障害物',
  };
}

export function roomFootprints(map) {
  return (map?.obstacles || []).map((rect) => obstacleFootprint(rect, map));
}

export function pointBlocked(x, z, footprints, margin = 0.22) {
  return footprints.some((f) =>
    x > f.xMin - margin && x < f.xMax + margin &&
    z > f.zMin - margin && z < f.zMax + margin);
}

// --- Pathfinding: small A* grid over the floor, avoiding obstacle footprints.
const GRID = { cols: 25, rows: 24 };
function cellCenter(col, row) {
  return {
    x: -ROOM.halfWidth + ((col + 0.5) / GRID.cols) * ROOM.halfWidth * 2,
    z: ROOM.zFar + ((row + 0.5) / GRID.rows) * (ROOM.zNear - ROOM.zFar),
  };
}
function nearestCell(x, z) {
  const col = Math.max(0, Math.min(GRID.cols - 1,
    Math.floor(((x + ROOM.halfWidth) / (ROOM.halfWidth * 2)) * GRID.cols)));
  const row = Math.max(0, Math.min(GRID.rows - 1,
    Math.floor(((z - ROOM.zFar) / (ROOM.zNear - ROOM.zFar)) * GRID.rows)));
  return { col, row };
}

export function findPath(from, to, footprints, margin = 0.2) {
  const start = nearestCell(from.x, from.z);
  let goal = nearestCell(to.x, to.z);
  const blocked = (col, row) => {
    const c = cellCenter(col, row);
    return pointBlocked(c.x, c.z, footprints, margin);
  };
  // If the goal sits inside an obstacle, walk to the nearest free cell.
  if (blocked(goal.col, goal.row)) {
    let best = null;
    for (let r = 0; r < GRID.rows; r += 1) for (let c = 0; c < GRID.cols; c += 1) {
      if (blocked(c, r)) continue;
      const d = (c - goal.col) ** 2 + (r - goal.row) ** 2;
      if (!best || d < best.d) best = { col: c, row: r, d };
    }
    if (best) goal = best;
  }
  const key = (c, r) => r * GRID.cols + c;
  const open = [{ ...start, g: 0, f: 0, parent: null }];
  const seen = new Map([[key(start.col, start.row), open[0]]]);
  const heuristic = (c, r) => Math.hypot(c - goal.col, r - goal.row);
  let guard = 0;
  while (open.length && guard < 4000) {
    guard += 1;
    open.sort((a, b) => a.f - b.f);
    const node = open.shift();
    if (node.col === goal.col && node.row === goal.row) {
      const path = [];
      let cur = node;
      while (cur) { path.unshift(cellCenter(cur.col, cur.row)); cur = cur.parent; }
      path.push({ x: to.x, z: to.z });
      // Drop near-duplicate waypoints so movement stays smooth.
      return path.filter((p, i) => i === 0 || Math.hypot(p.x - path[i - 1].x, p.z - path[i - 1].z) > 0.08);
    }
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const c = node.col + dc; const r = node.row + dr;
      if (c < 0 || r < 0 || c >= GRID.cols || r >= GRID.rows) continue;
      const isGoal = c === goal.col && r === goal.row;
      if (!isGoal && blocked(c, r)) continue;
      const g = node.g + Math.hypot(dc, dr);
      const existing = seen.get(key(c, r));
      if (existing && existing.g <= g) continue;
      const next = { col: c, row: r, g, f: g + heuristic(c, r), parent: node };
      seen.set(key(c, r), next);
      open.push(next);
    }
  }
  return [{ x: to.x, z: to.z }];
}

export function randomFreePoint(footprints, margin = 0.24) {
  for (let i = 0; i < 40; i += 1) {
    const x = (Math.random() * 2 - 1) * (ROOM.halfWidth - 0.25);
    const z = ROOM.zFar + 0.3 + Math.random() * (ROOM.zNear - ROOM.zFar - 0.55);
    if (!pointBlocked(x, z, footprints, margin)) return { x, y: 0, z };
  }
  return { x: 0, y: 0, z: 0.1 };
}

// --- Image heuristics -------------------------------------------------------
// Works on any drawable source (video frame or photo). Returns estimated
// ceiling/floor lines, suggested obstacle rects and ambient light colour.
export function analyzeRoomImage(source, sourceWidth, sourceHeight) {
  const W = 96; const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  // Centre-crop to the stage aspect so lines match what the user sees.
  const targetAspect = 0.8;
  const srcAspect = sourceWidth / sourceHeight;
  let sx = 0; let sy = 0; let sw = sourceWidth; let sh = sourceHeight;
  if (srcAspect > targetAspect) { sw = sourceHeight * targetAspect; sx = (sourceWidth - sw) / 2; }
  else { sh = sourceWidth / targetAspect; sy = (sourceHeight - sh) / 2; }
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;
  const lum = new Float32Array(W * H);
  let rSum = 0; let gSum = 0; let bSum = 0;
  for (let i = 0; i < W * H; i += 1) {
    const r = data[i * 4]; const g = data[i * 4 + 1]; const b = data[i * 4 + 2];
    lum[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    rSum += r; gSum += g; bSum += b;
  }
  // Horizontal edge strength per row: a ceiling or floor boundary shows up
  // as a long horizontal luminance step.
  const rowEdge = new Float32Array(H);
  const rowVar = new Float32Array(H);
  for (let y = 1; y < H - 1; y += 1) {
    let edge = 0; let mean = 0;
    for (let x = 0; x < W; x += 1) {
      edge += Math.abs(lum[(y + 1) * W + x] - lum[(y - 1) * W + x]);
      mean += lum[y * W + x];
    }
    mean /= W;
    let variance = 0;
    for (let x = 0; x < W; x += 1) variance += (lum[y * W + x] - mean) ** 2;
    rowEdge[y] = edge / W;
    rowVar[y] = Math.sqrt(variance / W);
  }
  const smooth = (arr) => arr.map((_, i) => {
    let s = 0; let n = 0;
    for (let k = -2; k <= 2; k += 1) { const j = i + k; if (j >= 0 && j < arr.length) { s += arr[j]; n += 1; } }
    return s / n;
  });
  const edgeS = smooth(rowEdge);
  const varS = smooth(rowVar);
  const bestRow = (from, to, score) => {
    let best = from; let bestScore = -Infinity;
    for (let y = from; y <= to; y += 1) { const s = score(y); if (s > bestScore) { bestScore = s; best = y; } }
    return best;
  };
  // Ceiling: strongest horizontal edge in the top third.
  const ceilingRow = bestRow(Math.round(H * 0.04), Math.round(H * 0.34),
    (y) => edgeS[y] * 1.6 + varS[y] * 0.4);
  // Floor: strongest edge in the lower-middle, biased toward where the
  // texture below becomes floor-like (lower variance than the wall band).
  const floorRow = bestRow(Math.round(H * 0.38), Math.round(H * 0.82),
    (y) => edgeS[y] * 1.8 + Math.max(0, varS[y - 4] - varS[y + 4]) * 0.8);

  // Suggested obstacles: blocks with dense vertical edges between the
  // ceiling and floor bands (furniture silhouettes), merged into rects.
  const cols = 8; const rows = 10;
  const cellW = W / cols; const cellH = H / rows;
  const dense = [];
  for (let r = 0; r < rows; r += 1) {
    dense.push([]);
    for (let c = 0; c < cols; c += 1) {
      let e = 0; let n = 0;
      for (let y = Math.floor(r * cellH) + 1; y < (r + 1) * cellH - 1; y += 1) {
        for (let x = Math.floor(c * cellW) + 1; x < (c + 1) * cellW - 1; x += 1) {
          e += Math.abs(lum[y * W + x + 1] - lum[y * W + x - 1]);
          n += 1;
        }
      }
      const cy = (r + 0.5) / rows;
      const inBand = cy > ceilingRow / H + 0.04 && cy < floorRow / H + 0.22;
      dense[r].push(inBand && e / Math.max(1, n) > 0.055);
    }
  }
  const visited = dense.map((row) => row.map(() => false));
  const obstacles = [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    if (!dense[r][c] || visited[r][c]) continue;
    let minC = c; let maxC = c; let minR = r; let maxR = r;
    const queue = [[c, r]]; visited[r][c] = true;
    while (queue.length) {
      const [cc, rr] = queue.pop();
      minC = Math.min(minC, cc); maxC = Math.max(maxC, cc);
      minR = Math.min(minR, rr); maxR = Math.max(maxR, rr);
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = cc + dc; const nr = rr + dr;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        if (!dense[nr][nc] || visited[nr][nc]) continue;
        visited[nr][nc] = true; queue.push([nc, nr]);
      }
    }
    const w = (maxC - minC + 1) / cols; const h = (maxR - minR + 1) / rows;
    if (w >= 0.12 && h >= 0.1 && w < 0.92) {
      obstacles.push({
        x: minC / cols, y: minR / rows, w, h,
        label: '家具', suggested: true,
      });
    }
  }

  const brightness = (rSum + gSum + bSum) / (3 * W * H * 255);
  const warmth = Math.max(0, Math.min(1, 0.5 + ((rSum - bSum) / Math.max(1, rSum + bSum)) * 1.4));
  return {
    ceilingLine: Math.max(0.03, Math.min(0.4, ceilingRow / H)),
    floorLine: Math.max(0.35, Math.min(0.85, floorRow / H)),
    obstacles: obstacles.slice(0, 5),
    light: { brightness, warmth },
  };
}

/** Sample ambient light from a live video frame (cheap, small canvas). */
export function sampleLight(video) {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const canvas = sampleLight.canvas || (sampleLight.canvas = document.createElement('canvas'));
  canvas.width = 24; canvas.height = 32;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, 24, 32);
  const data = ctx.getImageData(0, 0, 24, 32).data;
  let r = 0; let g = 0; let b = 0; const n = 24 * 32;
  for (let i = 0; i < n; i += 1) { r += data[i * 4]; g += data[i * 4 + 1]; b += data[i * 4 + 2]; }
  r /= n; g /= n; b /= n;
  return {
    brightness: (0.299 * r + 0.587 * g + 0.114 * b) / 255,
    warmth: Math.max(0, Math.min(1, 0.5 + ((r - b) / Math.max(1, r + b)) * 1.4)),
    rgb: [r / 255, g / 255, b / 255],
  };
}
