import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic tileable 2D value noise (grid period = period) for organic stone/wood/moss relief */
function createTileableNoise(seed: number, period: number): (x: number, y: number) => number {
  const rng = mulberry32(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  const sample = (ix: number, iy: number): number => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    return grid[wy * period + wx];
  };

  return (x: number, y: number): number => {
    const fx = x * period;
    const fy = y * period;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const n00 = sample(x0, y0);
    const n10 = sample(x0 + 1, y0);
    const n01 = sample(x0, y0 + 1);
    const n11 = sample(x0 + 1, y0 + 1);
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sy;
  };
}

function fbmTileable(
  u: number,
  v: number,
  n1: (x: number, y: number) => number,
  n2: (x: number, y: number) => number,
  n3: (x: number, y: number) => number
): number {
  return n1(u, v) * 0.56 + n2(u, v) * 0.29 + n3(u, v) * 0.15;
}

/**
 * Generates a seamless tangent-space RGB Normal Map from a grayscale heightfield canvas via Sobel gradients.
 */
export function heightCanvasToNormalMap(
  heightCanvas: HTMLCanvasElement,
  strength = 2.6,
  wrapS: THREE.Wrapping = THREE.RepeatWrapping,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d', { willReadFrequently: true })!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const hAt = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;

      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  repeatX: number,
  repeatY: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

/**
 * Realistic Weathered Shrine Granite Flagstone Road PBR Set:
 * - Warm natural sandstone/granite slabs with beveled joints, mineral speckles, damp mortar,
 *   velvety crevice moss, subtle fallen autumn leaf stains, and crisp Sobel normal relief.
 */
export function createRoadFlagstonePBR(repeatX = 12, repeatY = 1.6): PBRTextureSet {
  const size = 512;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = size;
  colC.height = hgtC.height = rghC.height = size;

  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(91823);

  const n1 = createTileableNoise(101, 8);
  const n2 = createTileableNoise(202, 24);
  const n3 = createTileableNoise(303, 64);

  // Soft weathered earthy-moss mortar base (no stark black lines!)
  colCtx.fillStyle = '#534c42';
  colCtx.fillRect(0, 0, size, size);
  hgtCtx.fillStyle = '#323232';
  hgtCtx.fillRect(0, 0, size, size);
  rghCtx.fillStyle = '#e8e8e8';
  rghCtx.fillRect(0, 0, size, size);

  // Varied interlocking Japanese ishidatami granite slabs
  const rowHeights = [72, 60, 68, 56, 70, 62, 64, 60]; // sums to 512
  let yCursor = 0;

  for (let r = 0; r < rowHeights.length; r++) {
    const rowH = rowHeights[r];
    const y0 = yCursor;
    yCursor += rowH;
    const edgeFactor = r === 0 || r === rowHeights.length - 1 ? 1.0 : r === 1 || r === rowHeights.length - 2 ? 0.42 : 0.0;

    // Partition row width (512) cleanly into 4-5 varied interlocking slabs that wrap tileably
    const colWidths =
      r % 3 === 0
        ? [134, 108, 146, 124]
        : r % 3 === 1
          ? [102, 142, 118, 150]
          : [128, 96, 152, 136];
    let xCursor = ((r * 73) % 128) - 128;

    const drawSlab = (sx0: number, sw0: number, toneSeed: number) => {
      const gap = 2.0;
      const sx = sx0 + gap;
      const sy = y0 + gap;
      const sw = sw0 - gap * 2;
      const sh = rowH - gap * 2;

      const sRng = mulberry32(toneSeed);
      const tone = (sRng() - 0.5) * 28;
      const warm = (sRng() - 0.5) * 14;
      const coolSlate = sRng() > 0.65 ? -8 : 0;
      const baseR = Math.round(146 + tone + warm * 0.65 + coolSlate - edgeFactor * 18);
      const baseG = Math.round(138 + tone + warm * 0.25 + coolSlate * 0.4 - edgeFactor * 12);
      const baseB = Math.round(126 + tone - warm * 0.45 - edgeFactor * 16);

      const sg = colCtx.createLinearGradient(sx, sy, sx + sw, sy + sh);
      sg.addColorStop(0, `rgb(${baseR + 8}, ${baseG + 7}, ${baseB + 6})`);
      sg.addColorStop(0.55, `rgb(${baseR}, ${baseG}, ${baseB})`);
      sg.addColorStop(1, `rgb(${baseR - 11}, ${baseG - 10}, ${baseB - 9})`);
      colCtx.fillStyle = sg;
      colCtx.fillRect(sx, sy, sw, sh);

      // Soft hand-chiseled top/left highlight & subtle bottom bevel
      colCtx.strokeStyle = 'rgba(248, 240, 224, 0.16)';
      colCtx.lineWidth = 1.4;
      colCtx.strokeRect(sx + 1, sy + 1, sw - 2, sh - 2);

      // Height relief: smooth rounded granite camber
      const slabH = Math.round(168 + (sRng() - 0.5) * 30);
      hgtCtx.fillStyle = `rgb(${slabH - 34},${slabH - 34},${slabH - 34})`;
      hgtCtx.fillRect(sx - 0.5, sy - 0.5, sw + 1, sh + 1);
      hgtCtx.fillStyle = `rgb(${slabH},${slabH},${slabH})`;
      hgtCtx.fillRect(sx + 3, sy + 3, sw - 6, sh - 6);

      const slabRough = Math.round(176 + (sRng() - 0.5) * 46 - (1 - edgeFactor) * 14);
      rghCtx.fillStyle = `rgb(${slabRough},${slabRough},${slabRough})`;
      rghCtx.fillRect(sx, sy, sw, sh);

      // Subtle hairline crack on ~24% of stones
      if (sRng() < 0.24) {
        const cx1 = sx + sw * (0.2 + sRng() * 0.6);
        const cy1 = sy + 2;
        const cx2 = cx1 + (sRng() - 0.5) * 24;
        const cy2 = sy + sh * (0.45 + sRng() * 0.45);
        colCtx.strokeStyle = 'rgba(46, 40, 34, 0.36)';
        colCtx.lineWidth = 1.1;
        colCtx.beginPath();
        colCtx.moveTo(cx1, cy1);
        colCtx.lineTo(cx2, cy2);
        colCtx.stroke();

        hgtCtx.strokeStyle = 'rgb(74,74,74)';
        hgtCtx.lineWidth = 1.4;
        hgtCtx.beginPath();
        hgtCtx.moveTo(cx1, cy1);
        hgtCtx.lineTo(cx2, cy2);
        hgtCtx.stroke();
      }

      // Velvety crevice moss along outer road borders & occasional inner joints
      if (edgeFactor > 0.2 || sRng() < 0.22) {
        const mx = sx + sRng() * sw;
        const my = sRng() > 0.5 ? sy + 1 : sy + sh - 1;
        const mr = 7 + sRng() * (12 + edgeFactor * 12);
        const mg = colCtx.createRadialGradient(mx, my, 1, mx, my, mr);
        mg.addColorStop(0, 'rgba(64, 84, 46, 0.78)');
        mg.addColorStop(0.55, 'rgba(76, 92, 52, 0.38)');
        mg.addColorStop(1, 'rgba(76, 92, 52, 0)');
        colCtx.fillStyle = mg;
        colCtx.beginPath();
        colCtx.arc(mx, my, mr, 0, Math.PI * 2);
        colCtx.fill();

        rghCtx.fillStyle = 'rgba(236,236,236,0.55)';
        rghCtx.beginPath();
        rghCtx.arc(mx, my, mr * 0.85, 0, Math.PI * 2);
        rghCtx.fill();
      }
    };

    for (let c = 0; c < colWidths.length; c++) {
      const w = colWidths[c];
      const seed = r * 1009 + c * 97 + 41;
      drawSlab(xCursor, w, seed);
      if (xCursor < 0) drawSlab(xCursor + size, w, seed);
      if (xCursor + w > size) drawSlab(xCursor - size, w, seed);
      xCursor += w;
    }
  }

  // Sparse weathered fallen autumn maple leaf specks pressed into stone crevices
  for (let i = 0; i < 24; i++) {
    const lx = rng() * size;
    const ly = rng() * size;
    colCtx.fillStyle = rng() > 0.4 ? 'rgba(154, 42, 28, 0.55)' : 'rgba(176, 96, 36, 0.48)';
    colCtx.beginPath();
    colCtx.ellipse(lx, ly, 4.2, 2.2, rng() * Math.PI, 0, Math.PI * 2);
    colCtx.fill();
  }

  // Per-pixel natural granite mineral grain, damp sheen pockets & micro-height perturbation
  const colImg = colCtx.getImageData(0, 0, size, size);
  const hgtImg = hgtCtx.getImageData(0, 0, size, size);
  const rghImg = rghCtx.getImageData(0, 0, size, size);
  const cd = colImg.data;
  const hd = hgtImg.data;
  const rd = rghImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const borderDamp = Math.max(0, 1 - Math.min(v, 1 - v) / 0.14);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      const f = fbmTileable(u, v, n1, n2, n3);
      const grain = (n3(u * 2.0, v * 2.0) - 0.5) * 30;
      const dampPatch = f > 0.62 ? (f - 0.62) * 2.3 : 0;

      const mult = 1 - borderDamp * 0.22 - dampPatch * 0.15;
      cd[idx] = Math.max(0, Math.min(255, cd[idx] * mult + grain * 0.72));
      cd[idx + 1] = Math.max(0, Math.min(255, cd[idx + 1] * mult + grain * 0.70));
      cd[idx + 2] = Math.max(0, Math.min(255, cd[idx + 2] * mult + grain * 0.68));

      const hVal = Math.max(0, Math.min(255, hd[idx] + (f - 0.5) * 34 + grain * 0.45));
      hd[idx] = hd[idx + 1] = hd[idx + 2] = hVal;

      const rVal = Math.max(76, Math.min(248, rd[idx] - dampPatch * 100 - borderDamp * 45 + grain * 0.4));
      rd[idx] = rd[idx + 1] = rd[idx + 2] = rVal;
    }
  }
  colCtx.putImageData(colImg, 0, 0);
  hgtCtx.putImageData(hgtImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  return {
    map: finalizeTexture(colC, true, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    normalMap: heightCanvasToNormalMap(hgtC, 2.7, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
  };
}

/**
 * Realistic Weathered Hinoki/Cedar Wooden Shrine Bridge Planks PBR Set:
 * - Natural longitudinal cedar grain, knots, plank gaps, oxidized iron nail heads,
 *   river-mist damp edges, and normal-mapped wood fibers.
 */
export function createBridgePlankPBR(repeatX = 6): PBRTextureSet {
  const size = 512;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = size;
  colC.height = hgtC.height = rghC.height = size;

  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(31415);

  const n1 = createTileableNoise(411, 6);
  const n2 = createTileableNoise(412, 20);
  const n3 = createTileableNoise(413, 48);

  colCtx.fillStyle = '#241a12';
  colCtx.fillRect(0, 0, size, size);
  hgtCtx.fillStyle = '#121212';
  hgtCtx.fillRect(0, 0, size, size);
  rghCtx.fillStyle = '#ececec';
  rghCtx.fillRect(0, 0, size, size);

  const planks = 10;
  const pw = size / planks;

  for (let i = 0; i < planks; i++) {
    const x0 = i * pw;
    const tone = (rng() - 0.5) * 26;
    const r = Math.round(146 + tone);
    const g = Math.round(108 + tone * 0.8);
    const b = Math.round(74 + tone * 0.6);

    colCtx.fillStyle = `rgb(${r},${g},${b})`;
    colCtx.fillRect(x0 + 2.5, 0, pw - 5, size);

    const ph = Math.round(178 + (rng() - 0.5) * 28);
    hgtCtx.fillStyle = `rgb(${ph - 25},${ph - 25},${ph - 25})`;
    hgtCtx.fillRect(x0 + 1.5, 0, pw - 3, size);
    hgtCtx.fillStyle = `rgb(${ph},${ph},${ph})`;
    hgtCtx.fillRect(x0 + 4, 0, pw - 8, size);

    const pr = Math.round(168 + (rng() - 0.5) * 30);
    rghCtx.fillStyle = `rgb(${pr},${pr},${pr})`;
    rghCtx.fillRect(x0 + 2, 0, pw - 4, size);

    // Rich cedar grain streaks running lengthwise across bridge depth
    for (let k = 0; k < 28; k++) {
      const gx = x0 + 4 + rng() * (pw - 8);
      const dark = rng() > 0.35;
      colCtx.strokeStyle = dark ? 'rgba(54, 34, 18, 0.24)' : 'rgba(218, 182, 134, 0.16)';
      colCtx.lineWidth = 0.8 + rng() * 1.6;
      colCtx.beginPath();
      colCtx.moveTo(gx, 0);
      colCtx.bezierCurveTo(
        gx + (rng() - 0.5) * 7,
        size * 0.33,
        gx + (rng() - 0.5) * 7,
        size * 0.66,
        gx + (rng() - 0.5) * 4,
        size
      );
      colCtx.stroke();

      hgtCtx.strokeStyle = dark ? 'rgba(110,110,110,0.45)' : 'rgba(225,225,225,0.35)';
      hgtCtx.lineWidth = 1.1;
      hgtCtx.stroke();
    }

    // Occasional organic wood knot
    if (rng() < 0.45) {
      const kx = x0 + pw * (0.3 + rng() * 0.4);
      const ky = size * (0.18 + rng() * 0.64);
      colCtx.fillStyle = 'rgba(52, 32, 18, 0.55)';
      colCtx.beginPath();
      colCtx.ellipse(kx, ky, 4.5, 9.5, 0.1, 0, Math.PI * 2);
      colCtx.fill();
      hgtCtx.fillStyle = 'rgb(95,95,95)';
      hgtCtx.beginPath();
      hgtCtx.ellipse(kx, ky, 4, 8.5, 0.1, 0, Math.PI * 2);
      hgtCtx.fill();
    }

    // Recessed weathered iron nails near north & south stringers
    for (const ny of [30, size - 30]) {
      colCtx.fillStyle = '#2c2520';
      colCtx.beginPath();
      colCtx.arc(x0 + pw * 0.5, ny, 3.6, 0, Math.PI * 2);
      colCtx.fill();
      colCtx.fillStyle = 'rgba(130, 88, 56, 0.35)';
      colCtx.beginPath();
      colCtx.arc(x0 + pw * 0.5, ny, 6.5, 0, Math.PI * 2);
      colCtx.fill();
      hgtCtx.fillStyle = 'rgb(225,225,225)';
      hgtCtx.beginPath();
      hgtCtx.arc(x0 + pw * 0.5, ny, 3.2, 0, Math.PI * 2);
      hgtCtx.fill();
      rghCtx.fillStyle = 'rgb(88,88,88)';
      rghCtx.beginPath();
      rghCtx.arc(x0 + pw * 0.5, ny, 3.4, 0, Math.PI * 2);
      rghCtx.fill();
    }
  }

  // Add subtle river-mist moisture sheen near top/bottom bridge rails & fine grain
  const colImg = colCtx.getImageData(0, 0, size, size);
  const rghImg = rghCtx.getImageData(0, 0, size, size);
  const cd = colImg.data;
  const rd = rghImg.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const wetEdge = Math.max(0, 1 - Math.min(v, 1 - v) / 0.18);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      const f = fbmTileable(u * 2, v, n1, n2, n3);
      const dampMul = 1 - wetEdge * 0.28 - (f > 0.62 ? (f - 0.62) * 0.25 : 0);
      cd[idx] = Math.max(0, Math.min(255, cd[idx] * dampMul));
      cd[idx + 1] = Math.max(0, Math.min(255, cd[idx + 1] * dampMul + wetEdge * 6));
      cd[idx + 2] = Math.max(0, Math.min(255, cd[idx + 2] * dampMul));
      rd[idx] = rd[idx + 1] = rd[idx + 2] = Math.max(68, Math.min(245, rd[idx] - wetEdge * 72));
    }
  }
  colCtx.putImageData(colImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  return {
    map: finalizeTexture(colC, true, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, repeatX, 1),
    normalMap: heightCanvasToNormalMap(hgtC, 3.4, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, repeatX, 1),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, repeatX, 1),
  };
}

/**
 * Realistic Boss Sanctum Stone Courtyard PBR Set (Chapter V — Inner Sanctum of Kuro-Oru)
 */
export function createCourtyardFloorPBR(): PBRTextureSet {
  // 2:1 aspect canvas matches the 29 x 13.8 Boss Sanctum forecourt so stones & Enso stay perfectly circular!
  const w = 1024;
  const h = 512;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = w;
  colC.height = hgtC.height = rghC.height = h;

  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(48271);

  colCtx.fillStyle = '#4f483e';
  colCtx.fillRect(0, 0, w, h);
  hgtCtx.fillStyle = '#2c2c2c';
  hgtCtx.fillRect(0, 0, w, h);
  rghCtx.fillStyle = '#e0e0e0';
  rghCtx.fillRect(0, 0, w, h);

  const rows = 9;
  const rowH = h / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const cols = 15 + (r % 2);
    let xCursor = (r % 2) * -32;
    for (let c = 0; c <= cols; c++) {
      const sw = (w / cols) * (0.85 + rng() * 0.3);
      const shade = Math.round((rng() - 0.5) * 24);
      const warm = Math.round((rng() - 0.5) * 10);
      colCtx.fillStyle = `rgb(${144 + shade + warm}, ${136 + shade}, ${124 + shade - warm})`;
      colCtx.fillRect(xCursor + 2, y0 + 2, sw - 4, rowH - 4);

      colCtx.strokeStyle = 'rgba(246, 238, 222, 0.16)';
      colCtx.lineWidth = 1.2;
      colCtx.strokeRect(xCursor + 3, y0 + 3, sw - 6, rowH - 6);

      const hVal = Math.round(172 + (rng() - 0.5) * 28);
      hgtCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
      hgtCtx.fillRect(xCursor + 4, y0 + 4, sw - 8, rowH - 8);

      const rVal = Math.round(156 + (rng() - 0.5) * 44);
      rghCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rghCtx.fillRect(xCursor + 2, y0 + 2, sw - 4, rowH - 4);
      xCursor += sw;
    }
  }

  // Carved & inlaid weathered Enso circle perfectly circular in world space
  colCtx.save();
  colCtx.translate(w * 0.5, h * 0.5);
  hgtCtx.save();
  hgtCtx.translate(w * 0.5, h * 0.5);
  rghCtx.save();
  rghCtx.translate(w * 0.5, h * 0.5);

  const ensoR = h * 0.34;
  for (let b = 0; b < 18; b++) {
    const startA = -Math.PI * 0.72 + (rng() - 0.5) * 0.14;
    const endA = Math.PI * 1.18 + (rng() - 0.5) * 0.16;
    const radiusOff = (rng() - 0.5) * 12;
    const lw = 4 + rng() * 11;

    colCtx.strokeStyle =
      b % 4 === 0
        ? `rgba(148, 34, 24, ${0.16 + rng() * 0.12})`
        : `rgba(34, 28, 24, ${0.12 + rng() * 0.12})`;
    colCtx.lineWidth = lw;
    colCtx.lineCap = 'round';
    colCtx.beginPath();
    colCtx.arc(0, 0, ensoR + radiusOff, startA, endA);
    colCtx.stroke();

    hgtCtx.strokeStyle = 'rgba(110, 110, 110, 0.3)';
    hgtCtx.lineWidth = lw * 0.85;
    hgtCtx.beginPath();
    hgtCtx.arc(0, 0, ensoR + radiusOff, startA, endA);
    hgtCtx.stroke();

    rghCtx.strokeStyle = 'rgba(84, 84, 84, 0.38)';
    rghCtx.lineWidth = lw;
    rghCtx.beginPath();
    rghCtx.arc(0, 0, ensoR + radiusOff, startA, endA);
    rghCtx.stroke();
  }
  colCtx.restore();
  hgtCtx.restore();
  rghCtx.restore();

  // Warm ambient perimeter moss & weathering vignette
  const vig = colCtx.createRadialGradient(w * 0.5, h * 0.5, h * 0.25, w * 0.5, h * 0.5, w * 0.58);
  vig.addColorStop(0, 'rgba(255, 245, 224, 0.04)');
  vig.addColorStop(1, 'rgba(38, 44, 28, 0.38)');
  colCtx.fillStyle = vig;
  colCtx.fillRect(0, 0, w, h);

  for (let i = 0; i < 6500; i++) {
    const x = rng() * w;
    const y = rng() * h;
    colCtx.fillStyle = rng() > 0.5 ? 'rgba(36,30,24,0.12)' : 'rgba(250,244,230,0.10)';
    colCtx.fillRect(x, y, 2, 2);
  }

  return {
    map: finalizeTexture(colC, true, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
    normalMap: heightCanvasToNormalMap(hgtC, 2.5, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
    roughnessMap: finalizeTexture(rghC, false, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
  };
}

/** Realistic Seamless Weathered Woodland Moss, Grass & Autumn Leaf Litter PBR Set */
export function createMossyEarthPBR(repeatX = 6, repeatY = 3): PBRTextureSet {
  const size = 256;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = size;
  colC.height = hgtC.height = rghC.height = size;

  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(60412);
  const n1 = createTileableNoise(601, 4);
  const n2 = createTileableNoise(602, 14);
  const n3 = createTileableNoise(603, 42);

  const colImg = colCtx.createImageData(size, size);
  const hgtImg = hgtCtx.createImageData(size, size);
  const rghImg = rghCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const f = fbmTileable(u, v, n1, n2, n3);
      // Soft organic moss transition (no blotchy polka-dot tiling!)
      const moss = Math.max(0, Math.min(1, (f - 0.36) * 2.1));
      const idx = (y * size + x) * 4;

      const soilR = 76 + f * 34;
      const soilG = 68 + f * 30;
      const soilB = 50 + f * 22;
      const mossR = 62 + f * 28;
      const mossG = 82 + f * 34;
      const mossB = 45 + f * 18;

      colImg.data[idx] = Math.round(soilR * (1 - moss) + mossR * moss);
      colImg.data[idx + 1] = Math.round(soilG * (1 - moss) + mossG * moss);
      colImg.data[idx + 2] = Math.round(soilB * (1 - moss) + mossB * moss);
      colImg.data[idx + 3] = 255;

      const hv = Math.round(80 + f * 140);
      hgtImg.data[idx] = hgtImg.data[idx + 1] = hgtImg.data[idx + 2] = hv;
      hgtImg.data[idx + 3] = 255;

      const rv = Math.round(212 + (1 - f) * 38);
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rv;
      rghImg.data[idx + 3] = 255;
    }
  }
  colCtx.putImageData(colImg, 0, 0);
  hgtCtx.putImageData(hgtImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  // Fine woodland grass blades & pine needles across surface
  for (let i = 0; i < 950; i++) {
    const gx = rng() * size;
    const gy = rng() * size;
    const len = 3 + rng() * 6;
    const ang = -Math.PI * 0.5 + (rng() - 0.5) * 1.1;
    colCtx.strokeStyle =
      rng() > 0.45
        ? `rgba(${56 + Math.floor(rng() * 34)}, ${78 + Math.floor(rng() * 36)}, ${40 + Math.floor(rng() * 18)}, 0.48)`
        : 'rgba(116, 98, 62, 0.38)';
    colCtx.lineWidth = 1.0;
    colCtx.beginPath();
    colCtx.moveTo(gx, gy);
    colCtx.lineTo(gx + Math.cos(ang) * len, gy + Math.sin(ang) * len);
    colCtx.stroke();
  }

  // Natural mossy pebbles & sparse fallen autumn maple leaves
  for (let i = 0; i < 120; i++) {
    const px = rng() * size;
    const py = rng() * size;
    if (rng() < 0.55) {
      const pr = 1.4 + rng() * 2.6;
      colCtx.fillStyle = rng() > 0.5 ? 'rgba(118,110,98,0.65)' : 'rgba(64,58,50,0.62)';
      colCtx.beginPath();
      colCtx.ellipse(px, py, pr, pr * 0.72, rng() * Math.PI, 0, Math.PI * 2);
      colCtx.fill();
      hgtCtx.fillStyle = 'rgb(218,218,218)';
      hgtCtx.beginPath();
      hgtCtx.arc(px, py, pr, 0, Math.PI * 2);
      hgtCtx.fill();
    } else {
      colCtx.fillStyle = rng() > 0.45 ? 'rgba(164, 42, 28, 0.72)' : 'rgba(182, 102, 34, 0.65)';
      colCtx.beginPath();
      colCtx.ellipse(px, py, 2.8, 1.5, rng() * Math.PI, 0, Math.PI * 2);
      colCtx.fill();
    }
  }

  return {
    map: finalizeTexture(colC, true, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    normalMap: heightCanvasToNormalMap(hgtC, 2.6, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
  };
}

/** Fine-grained Seamless Carved Weathered Granite PBR Set (never stretches into brick stripes on curbs/plinths/lanterns!) */
export function createWeatheredGranitePBR(repeatX = 2, repeatY = 2): PBRTextureSet {
  const size = 256;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = size;
  colC.height = hgtC.height = rghC.height = size;

  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const n1 = createTileableNoise(711, 6);
  const n2 = createTileableNoise(712, 20);
  const n3 = createTileableNoise(713, 56);

  const colImg = colCtx.createImageData(size, size);
  const hgtImg = hgtCtx.createImageData(size, size);
  const rghImg = rghCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const f = fbmTileable(u, v, n1, n2, n3);
      const speck = (n3(u * 2, v * 2) - 0.5) * 32;
      const lichen = Math.max(0, (n1(u + 0.15, v + 0.4) - 0.68) * 2.4);
      const idx = (y * size + x) * 4;

      const base = 118 + f * 48 + speck * 0.7;
      colImg.data[idx] = Math.max(0, Math.min(255, Math.round(base * (1 - lichen * 0.35) + lichen * 58)));
      colImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round((base - 4) * (1 - lichen * 0.2) + lichen * 72)));
      colImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round((base - 12) * (1 - lichen * 0.45) + lichen * 42)));
      colImg.data[idx + 3] = 255;

      const hv = Math.max(0, Math.min(255, Math.round(95 + f * 120 + speck * 0.5)));
      hgtImg.data[idx] = hgtImg.data[idx + 1] = hgtImg.data[idx + 2] = hv;
      hgtImg.data[idx + 3] = 255;

      const rv = Math.max(115, Math.min(248, Math.round(188 + (1 - f) * 52)));
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rv;
      rghImg.data[idx + 3] = 255;
    }
  }
  colCtx.putImageData(colImg, 0, 0);
  hgtCtx.putImageData(hgtImg, 0, 0);
  rghCtx.putImageData(rghImg, 0, 0);

  return {
    map: finalizeTexture(colC, true, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    normalMap: heightCanvasToNormalMap(hgtC, 2.8, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
  };
}

/** Gnarled Tree Bark PBR Set (for Japanese Maples & Pines) */
export function createBarkPBR(): PBRTextureSet {
  const size = 256;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = size;
  colC.height = hgtC.height = rghC.height = size;
  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(5512);

  colCtx.fillStyle = '#47392e';
  colCtx.fillRect(0, 0, size, size);
  hgtCtx.fillStyle = '#808080';
  hgtCtx.fillRect(0, 0, size, size);
  rghCtx.fillStyle = '#dcdcdc';
  rghCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 120; i++) {
    const x = rng() * size;
    const w = 2 + rng() * 6;
    const dark = rng() > 0.45;
    colCtx.strokeStyle = dark ? 'rgba(30, 22, 16, 0.68)' : 'rgba(118, 102, 86, 0.35)';
    colCtx.lineWidth = w;
    colCtx.beginPath();
    colCtx.moveTo(x, 0);
    colCtx.bezierCurveTo(x + (rng() - 0.5) * 14, size * 0.35, x + (rng() - 0.5) * 14, size * 0.7, x, size);
    colCtx.stroke();

    hgtCtx.strokeStyle = dark ? 'rgba(35,35,35,0.7)' : 'rgba(220,220,220,0.6)';
    hgtCtx.lineWidth = w;
    hgtCtx.stroke();
  }

  // Subtle green lichen/moss flecks
  for (let i = 0; i < 24; i++) {
    colCtx.fillStyle = 'rgba(78, 96, 56, 0.38)';
    colCtx.beginPath();
    colCtx.ellipse(rng() * size, rng() * size, 4 + rng() * 8, 8 + rng() * 14, 0, 0, Math.PI * 2);
    colCtx.fill();
  }

  return {
    map: finalizeTexture(colC, true, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 2),
    normalMap: heightCanvasToNormalMap(hgtC, 3.8, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 2),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 2),
  };
}

/** Ceramic Scalloped Japanese Kawara Roof Tile PBR Set */
export function createRoofTilePBR(repeatX = 4, repeatY = 2): PBRTextureSet {
  const size = 256;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = size;
  colC.height = hgtC.height = rghC.height = size;
  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(7171);

  colCtx.fillStyle = '#2c3036';
  colCtx.fillRect(0, 0, size, size);
  hgtCtx.fillStyle = '#303030';
  hgtCtx.fillRect(0, 0, size, size);
  rghCtx.fillStyle = '#7c7c7c';
  rghCtx.fillRect(0, 0, size, size);

  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      const y = r * rh;
      const v = Math.round((rng() - 0.5) * 14);
      const grad = colCtx.createLinearGradient(x, y, x + cw, y);
      grad.addColorStop(0, `rgb(${32 + v}, ${36 + v}, ${42 + v})`);
      grad.addColorStop(0.5, `rgb(${64 + v}, ${70 + v}, ${78 + v})`);
      grad.addColorStop(1, `rgb(${28 + v}, ${32 + v}, ${38 + v})`);
      colCtx.fillStyle = grad;
      colCtx.fillRect(x + 1, y + 1, cw - 2, rh - 2);

      // Horizontal tile overlap shadow
      colCtx.fillStyle = 'rgba(10,12,16,0.55)';
      colCtx.fillRect(x, y + rh - 4, cw, 4);

      const hg = hgtCtx.createLinearGradient(x, y, x + cw, y);
      hg.addColorStop(0, '#444');
      hg.addColorStop(0.5, '#eaeaea');
      hg.addColorStop(1, '#3a3a3a');
      hgtCtx.fillStyle = hg;
      hgtCtx.fillRect(x + 1, y + 2, cw - 2, rh - 5);

      const rv = Math.round(92 + (rng() - 0.5) * 32);
      rghCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rghCtx.fillRect(x + 1, y + 1, cw - 2, rh - 2);
    }
  }

  return {
    map: finalizeTexture(colC, true, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    normalMap: heightCanvasToNormalMap(hgtC, 3.6, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.RepeatWrapping, repeatX, repeatY),
  };
}

/** Tactile Handmade Washi Paper Micro-Fiber Normal & Roughness Detail Maps */
let cachedWashiDetail: { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } | null = null;
export function getWashiPaperDetailMaps(): { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  if (cachedWashiDetail) return cachedWashiDetail;
  const size = 256;
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  hgtC.width = rghC.width = size;
  hgtC.height = rghC.height = size;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(19402);

  hgtCtx.fillStyle = '#808080';
  hgtCtx.fillRect(0, 0, size, size);
  rghCtx.fillStyle = '#b4b4b4';
  rghCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1800; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 4 + rng() * 14;
    const ang = rng() * Math.PI * 2;
    const bright = rng() > 0.5;
    hgtCtx.strokeStyle = bright ? 'rgba(215,215,215,0.28)' : 'rgba(55,55,55,0.26)';
    hgtCtx.lineWidth = 0.9;
    hgtCtx.beginPath();
    hgtCtx.moveTo(x, y);
    hgtCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    hgtCtx.stroke();

    rghCtx.strokeStyle = bright ? 'rgba(220,220,220,0.24)' : 'rgba(135,135,135,0.24)';
    rghCtx.lineWidth = 1.2;
    rghCtx.stroke();
  }

  cachedWashiDetail = {
    normalMap: heightCanvasToNormalMap(hgtC, 1.35, THREE.RepeatWrapping, THREE.RepeatWrapping, 3, 3),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.RepeatWrapping, 3, 3),
  };
  return cachedWashiDetail;
}

/** Hammered Forged Iron / Lacquer Armor Micro-Detail Normal & Roughness Maps */
let cachedMetalDetail: { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } | null = null;
export function getForgedMetalDetailMaps(): { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  if (cachedMetalDetail) return cachedMetalDetail;
  const size = 256;
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  hgtC.width = rghC.width = size;
  hgtC.height = rghC.height = size;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(82214);

  hgtCtx.fillStyle = '#848484';
  hgtCtx.fillRect(0, 0, size, size);
  rghCtx.fillStyle = '#787878';
  rghCtx.fillRect(0, 0, size, size);

  // Subtle hammered dimples
  for (let i = 0; i < 190; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 4 + rng() * 9;
    const g = hgtCtx.createRadialGradient(x, y, 0.5, x, y, r);
    g.addColorStop(0, 'rgba(65,65,65,0.45)');
    g.addColorStop(0.75, 'rgba(165,165,165,0.28)');
    g.addColorStop(1, 'rgba(128,128,128,0)');
    hgtCtx.fillStyle = g;
    hgtCtx.beginPath();
    hgtCtx.arc(x, y, r, 0, Math.PI * 2);
    hgtCtx.fill();

    rghCtx.fillStyle = rng() > 0.5 ? 'rgba(62,62,62,0.35)' : 'rgba(150,150,150,0.3)';
    rghCtx.beginPath();
    rghCtx.arc(x, y, r, 0, Math.PI * 2);
    rghCtx.fill();
  }

  // Fine forged steel brush scratches
  for (let i = 0; i < 240; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 8 + rng() * 24;
    const a = (rng() - 0.5) * 0.45;
    hgtCtx.strokeStyle = 'rgba(220,220,220,0.28)';
    hgtCtx.lineWidth = 0.8;
    hgtCtx.beginPath();
    hgtCtx.moveTo(x, y);
    hgtCtx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    hgtCtx.stroke();
  }

  cachedMetalDetail = {
    normalMap: heightCanvasToNormalMap(hgtC, 1.8, THREE.RepeatWrapping, THREE.RepeatWrapping, 2, 2),
    roughnessMap: finalizeTexture(rghC, false, THREE.RepeatWrapping, THREE.RepeatWrapping, 2, 2),
  };
  return cachedMetalDetail;
}

/** Alpha-cutout Autumn Japanese Maple (Momiji) Leaf Cluster Texture for realistic multi-plane foliage */
export function createMapleFoliageTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = mulberry32(44091);

  ctx.clearRect(0, 0, size, size);

  const drawMapleLeaf = (cx: number, cy: number, r: number, rot: number, color: string, veinColor: string) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.beginPath();
    const lobes = 5;
    for (let i = 0; i < lobes; i++) {
      const aMid = -Math.PI * 0.85 + (i / (lobes - 1)) * Math.PI * 1.7;
      const lobeLen = r * (i === 2 ? 1.15 : i === 1 || i === 3 ? 0.96 : 0.72);
      const aL = aMid - 0.24;
      const aR = aMid + 0.24;
      if (i === 0) ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(Math.cos(aL) * lobeLen * 0.55, Math.sin(aL) * lobeLen * 0.55, Math.cos(aMid) * lobeLen, Math.sin(aMid) * lobeLen);
      ctx.quadraticCurveTo(Math.cos(aR) * lobeLen * 0.55, Math.sin(aR) * lobeLen * 0.55, Math.cos(aR + 0.14) * r * 0.24, Math.sin(aR + 0.14) * r * 0.24);
    }
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = veinColor;
    ctx.lineWidth = 1.1;
    for (let i = 0; i < lobes; i++) {
      const aMid = -Math.PI * 0.85 + (i / (lobes - 1)) * Math.PI * 1.7;
      const lobeLen = r * (i === 2 ? 0.9 : 0.72);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(aMid) * lobeLen, Math.sin(aMid) * lobeLen);
      ctx.stroke();
    }
    ctx.restore();
  };

  // Delicate dark twigs holding the sprig
  ctx.strokeStyle = '#33241b';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.9);
  ctx.quadraticCurveTo(size * 0.48, size * 0.52, size * 0.34, size * 0.24);
  ctx.moveTo(size * 0.49, size * 0.62);
  ctx.quadraticCurveTo(size * 0.62, size * 0.44, size * 0.72, size * 0.28);
  ctx.stroke();

  const palette = ['#8f1d18', '#b8281e', '#d63b22', '#e06226', '#721614', '#c9321c'];
  for (let i = 0; i < 38; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * size * 0.36;
    const lx = size * 0.5 + Math.cos(ang) * dist;
    const ly = size * 0.48 + Math.sin(ang) * dist * 0.88;
    const r = 16 + rng() * 20;
    const col = palette[Math.floor(rng() * palette.length)];
    drawMapleLeaf(lx, ly, r, rng() * Math.PI * 2, col, 'rgba(42, 10, 8, 0.42)');
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Alpha-cutout Japanese Bamboo Leaf Spray Texture */
export function createBambooLeafTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = mulberry32(99104);

  ctx.clearRect(0, 0, size, size);
  const greens = ['#2f4729', '#3d5c33', '#4e703f', '#263a21', '#5f8048'];

  for (let i = 0; i < 42; i++) {
    const cx = size * (0.2 + rng() * 0.6);
    const cy = size * (0.2 + rng() * 0.6);
    const len = 34 + rng() * 36;
    const wid = 6 + rng() * 4.5;
    const ang = -0.7 + rng() * 1.4 + (rng() > 0.5 ? Math.PI : 0);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.fillStyle = greens[Math.floor(rng() * greens.length)];
    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.quadraticCurveTo(0, -wid, len * 0.5, 0);
    ctx.quadraticCurveTo(0, wid, -len * 0.5, 0);
    ctx.fill();
    ctx.strokeStyle = 'rgba(20, 32, 16, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-len * 0.45, 0);
    ctx.lineTo(len * 0.45, 0);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Weathered Shrine Ofuda Calligraphy Scroll Texture for the Procedural Talisman Spirit */
export function createOfudaParchmentTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rng = mulberry32(28812);

  // Aged parchment gradient with charred edges
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#c8b288');
  grad.addColorStop(0.15, '#e8d7b5');
  grad.addColorStop(0.82, '#e2cea6');
  grad.addColorStop(1, '#9e845c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Paper fibers & ink aging stains
  for (let i = 0; i < 600; i++) {
    ctx.strokeStyle = rng() > 0.5 ? 'rgba(84,64,42,0.12)' : 'rgba(255,250,238,0.16)';
    ctx.lineWidth = 1;
    const x = rng() * w;
    const y = rng() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 14, y + (rng() - 0.5) * 14);
    ctx.stroke();
  }

  // Crimson temple border frame
  ctx.strokeStyle = '#a8221a';
  ctx.lineWidth = 8;
  ctx.strokeRect(18, 22, w - 36, h - 44);
  ctx.lineWidth = 2.5;
  ctx.strokeRect(28, 32, w - 56, h - 64);

  // Crimson sacred hanko seal at top
  ctx.fillStyle = 'rgba(204, 38, 28, 0.85)';
  ctx.fillRect(w * 0.5 - 28, 56, 56, 56);
  ctx.strokeStyle = '#efe0c2';
  ctx.lineWidth = 3;
  ctx.strokeRect(w * 0.5 - 20, 64, 40, 40);

  // Bold vertical sumi-e curse calligraphy strokes
  ctx.strokeStyle = '#181311';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const glyphsY = [155, 225, 295, 365, 425];
  for (const gy of glyphsY) {
    ctx.lineWidth = 11 + rng() * 5;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - 42, gy - 12);
    ctx.lineTo(w * 0.5 + 42, gy - 6);
    ctx.stroke();
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 + (rng() - 0.5) * 14, gy - 26);
    ctx.quadraticCurveTo(w * 0.5 - 12, gy + 4, w * 0.5 + 10, gy + 28);
    ctx.stroke();
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - 30, gy + 14);
    ctx.lineTo(w * 0.5 + 34, gy + 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Realistic Cracked Flagstone Slab PBR Set for Crumbling Floor Tiles */
export function createCrackedTilePBR(): PBRTextureSet {
  const size = 256;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = size;
  colC.height = hgtC.height = rghC.height = size;
  const colCtx = colC.getContext('2d', { willReadFrequently: true })!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d', { willReadFrequently: true })!;
  const rng = mulberry32(31907);

  colCtx.fillStyle = '#a89a84';
  colCtx.fillRect(0, 0, size, size);
  hgtCtx.fillStyle = '#b4b4b4';
  hgtCtx.fillRect(0, 0, size, size);
  rghCtx.fillStyle = '#c8c8c8';
  rghCtx.fillRect(0, 0, size, size);

  // Subtle weathered stone noise
  for (let i = 0; i < 1600; i++) {
    const x = rng() * size;
    const y = rng() * size;
    colCtx.fillStyle = rng() > 0.5 ? 'rgba(54,46,38,0.14)' : 'rgba(245,235,216,0.12)';
    colCtx.fillRect(x, y, 2.5, 2.5);
  }

  // Dramatic radiating fracture cracks
  const drawCrack = (sx: number, sy: number, ang: number, steps: number, w: number) => {
    let x = sx;
    let y = sy;
    let a = ang;
    colCtx.strokeStyle = '#1b1411';
    colCtx.lineWidth = w;
    hgtCtx.strokeStyle = '#0d0d0d';
    hgtCtx.lineWidth = w + 1.5;
    colCtx.beginPath();
    hgtCtx.beginPath();
    colCtx.moveTo(x, y);
    hgtCtx.moveTo(x, y);
    for (let s = 0; s < steps; s++) {
      a += (rng() - 0.5) * 0.65;
      x += Math.cos(a) * 18;
      y += Math.sin(a) * 18;
      colCtx.lineTo(x, y);
      hgtCtx.lineTo(x, y);
    }
    colCtx.stroke();
    hgtCtx.stroke();
  };

  for (let i = 0; i < 6; i++) {
    drawCrack(size * 0.5, size * 0.5, (i / 6) * Math.PI * 2 + rng() * 0.35, 7, 3.2);
  }

  // Border framing shadow
  colCtx.strokeStyle = '#2d251e';
  colCtx.lineWidth = 8;
  colCtx.strokeRect(4, 4, size - 8, size - 8);
  hgtCtx.strokeStyle = '#242424';
  hgtCtx.lineWidth = 8;
  hgtCtx.strokeRect(4, 4, size - 8, size - 8);

  return {
    map: finalizeTexture(colC, true, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
    normalMap: heightCanvasToNormalMap(hgtC, 4.0, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
    roughnessMap: finalizeTexture(rghC, false, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
  };
}

/** Alpha-cutout Japanese Woodland Shrub & Fern Foliage Cluster for lush hillside embankments */
export function createWoodlandShrubTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = mulberry32(82107);

  ctx.clearRect(0, 0, size, size);
  const greens = ['#2b4024', '#39522d', '#4b6335', '#5a6e38', '#23351d', '#734a2c', '#993a24'];

  // Radiating leafy twigs & fern fronds
  for (let i = 0; i < 62; i++) {
    const ang = -Math.PI * 0.92 + rng() * Math.PI * 0.84;
    const dist = 16 + rng() * 88;
    const cx = size * 0.5 + Math.cos(ang) * dist * 0.95;
    const cy = size * 0.86 + Math.sin(ang) * dist * 0.82;
    const len = 24 + rng() * 34;
    const wid = 8 + rng() * 9;
    const rot = ang + (rng() - 0.5) * 0.65;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    const col = greens[rng() < 0.86 ? Math.floor(rng() * 5) : 5 + Math.floor(rng() * 2)];
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(-len * 0.45, 0);
    ctx.quadraticCurveTo(0, -wid, len * 0.55, 0);
    ctx.quadraticCurveTo(0, wid, -len * 0.45, 0);
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 26, 12, 0.32)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-len * 0.4, 0);
    ctx.lineTo(len * 0.48, 0);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Alpha-cutout Japanese Cedar (Sugi) Evergreen Conifer Spray for background mountain shrine forest */
export function createCedarFoliageTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = mulberry32(74519);

  ctx.clearRect(0, 0, size, size);
  const tones = ['#1f3122', '#283e2a', '#324c32', '#1a291c', '#3c5738'];

  // Layered evergreen cedar needle boughs
  for (let i = 0; i < 75; i++) {
    const cx = size * (0.18 + rng() * 0.64);
    const cy = size * (0.18 + rng() * 0.64);
    const len = 24 + rng() * 36;
    const wid = 6 + rng() * 6;
    const ang = -0.9 + rng() * 1.8;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.fillStyle = tones[Math.floor(rng() * tones.length)];
    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.lineTo(0, -wid);
    ctx.lineTo(len * 0.5, 0);
    ctx.lineTo(0, wid);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft Feathered Radial Warm Amber Glow Texture (for water lantern reflections & spirit auras) */
let cachedWarmGlowTex: THREE.CanvasTexture | null = null;
export function getSoftWarmGlowTexture(): THREE.CanvasTexture {
  if (cachedWarmGlowTex) return cachedWarmGlowTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 2, size * 0.5, size * 0.5, size * 0.48);
  g.addColorStop(0, 'rgba(255, 224, 152, 0.85)');
  g.addColorStop(0.32, 'rgba(255, 168, 76, 0.44)');
  g.addColorStop(0.68, 'rgba(235, 118, 46, 0.12)');
  g.addColorStop(1, 'rgba(220, 96, 36, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  cachedWarmGlowTex = new THREE.CanvasTexture(c);
  cachedWarmGlowTex.colorSpace = THREE.SRGBColorSpace;
  return cachedWarmGlowTex;
}

/** Soft Radial Contact Shadow Texture (replaces hard cartoon circle discs!) */
let cachedShadowTex: THREE.CanvasTexture | null = null;
export function getSoftContactShadowTexture(): THREE.CanvasTexture {
  if (cachedShadowTex) return cachedShadowTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 4, size * 0.5, size * 0.5, size * 0.48);
  g.addColorStop(0, 'rgba(14, 10, 8, 0.72)');
  g.addColorStop(0.45, 'rgba(18, 13, 10, 0.42)');
  g.addColorStop(0.78, 'rgba(20, 15, 11, 0.12)');
  g.addColorStop(1, 'rgba(20, 15, 11, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  cachedShadowTex = new THREE.CanvasTexture(c);
  cachedShadowTex.colorSpace = THREE.SRGBColorSpace;
  return cachedShadowTex;
}

/** Warm glowing weathered shoji screen lattice texture for temple facades */
export function createShojiTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const g = ctx.createRadialGradient(w * 0.5, h * 0.52, 16, w * 0.5, h * 0.52, w * 0.68);
  g.addColorStop(0, '#fff3d2');
  g.addColorStop(0.55, '#f0d29c');
  g.addColorStop(1, '#c99c62');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#241a13';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  ctx.lineWidth = 3.5;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo((w / 4) * i, 0);
    ctx.lineTo((w / 4) * i, h);
    ctx.stroke();
  }
  for (let j = 1; j < 5; j++) {
    ctx.beginPath();
    ctx.moveTo(0, (h / 5) * j);
    ctx.lineTo(w, (h / 5) * j);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Woven Crimson Silk Temple Banner Texture with aged gold Enso crest */
export function createBannerTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rng = mulberry32(4141);

  ctx.fillStyle = '#992119';
  ctx.fillRect(0, 0, w, h);

  // Subtle woven silk vertical & horizontal sheen
  for (let y = 0; y < h; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(255,215,170,0.045)' : 'rgba(18,8,6,0.06)';
    ctx.fillRect(0, y, w, 1.5);
  }
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = 'rgba(20, 8, 6, 0.08)';
    ctx.fillRect(rng() * w, rng() * h, 2, 10);
  }

  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(18,6,4,0.38)');
  g.addColorStop(0.5, 'rgba(255,220,180,0.12)');
  g.addColorStop(1, 'rgba(18,6,4,0.38)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Gilded woven Enso emblem
  ctx.strokeStyle = '#e5c685';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.42, 30, -1.9, 3.8);
  ctx.stroke();

  ctx.strokeStyle = '#d4aa5e';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export type InkDecalVariant = 'sumi' | 'crimson' | 'slash';

let cachedInkDecals: Record<InkDecalVariant, THREE.CanvasTexture> | null = null;

/**
 * Procedural Japanese Sumi-e Ink & Crimson Seal Splatter Ground Decal Textures:
 * Leaves painterly brushed ink marks on flagstones & cedar bridge planks after kills, Snaps, slams & Ultimates.
 */
export function getInkSplatterTextures(): Record<InkDecalVariant, THREE.CanvasTexture> {
  if (cachedInkDecals) return cachedInkDecals;

  const makeDecal = (variant: InkDecalVariant, seed: number): THREE.CanvasTexture => {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const rng = mulberry32(seed);
    ctx.clearRect(0, 0, size, size);

    const cx = size * 0.5;
    const cy = size * 0.5;
    const baseRgb = variant === 'crimson' ? '152, 22, 18' : '18, 15, 14';
    const edgeRgb = variant === 'crimson' ? '205, 38, 28' : '32, 28, 25';

    if (variant === 'slash') {
      // Sweeping sumi-e calligraphy brush slash smear with dry-brush bristle streaks
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.22);
      for (let b = -6; b <= 6; b++) {
        const yOff = b * 4.5 + (rng() - 0.5) * 3.0;
        const len = 104 - Math.abs(b) * 8 + rng() * 14;
        const w = Math.max(1.5, 7.5 - Math.abs(b) * 0.85);
        const g = ctx.createLinearGradient(-len, yOff, len, yOff);
        g.addColorStop(0, `rgba(${baseRgb}, 0)`);
        g.addColorStop(0.2, `rgba(${baseRgb}, ${0.58 - Math.abs(b) * 0.05})`);
        g.addColorStop(0.55, `rgba(${baseRgb}, ${0.82 - Math.abs(b) * 0.06})`);
        g.addColorStop(0.88, `rgba(${edgeRgb}, 0.28)`);
        g.addColorStop(1, `rgba(${baseRgb}, 0)`);
        ctx.strokeStyle = g;
        ctx.lineWidth = w;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-len, yOff + (rng() - 0.5) * 5);
        ctx.quadraticCurveTo(0, yOff - 10 + (rng() - 0.5) * 6, len, yOff + 6);
        ctx.stroke();
      }
      // Satellite fling droplets along the slash direction
      for (let i = 0; i < 34; i++) {
        const dx = (rng() - 0.5) * 200;
        const dy = (rng() - 0.5) * 95;
        const r = 1.6 + rng() * 5.2;
        ctx.fillStyle = `rgba(${rng() > 0.25 ? baseRgb : '175, 28, 22'}, ${0.35 + rng() * 0.45})`;
        ctx.beginPath();
        ctx.ellipse(dx, dy, r * 1.4, r * 0.8, (rng() - 0.5) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else {
      // Soft wet-ink bleed halo
      const bleed = ctx.createRadialGradient(cx, cy, 8, cx, cy, 88);
      bleed.addColorStop(0, `rgba(${baseRgb}, 0.72)`);
      bleed.addColorStop(0.42, `rgba(${baseRgb}, 0.45)`);
      bleed.addColorStop(0.76, `rgba(${edgeRgb}, 0.14)`);
      bleed.addColorStop(1, `rgba(${baseRgb}, 0)`);
      ctx.fillStyle = bleed;
      ctx.fillRect(0, 0, size, size);

      // Irregular multi-lobe sumi-e core blotch
      for (let k = 0; k < 14; k++) {
        const ang = (k / 14) * Math.PI * 2 + rng() * 0.4;
        const distR = 8 + rng() * 34;
        const rad = 14 + rng() * 24;
        ctx.fillStyle = `rgba(${baseRgb}, ${0.42 + rng() * 0.36})`;
        ctx.beginPath();
        ctx.ellipse(
          cx + Math.cos(ang) * distR,
          cy + Math.sin(ang) * distR,
          rad * (0.85 + rng() * 0.5),
          rad * (0.65 + rng() * 0.45),
          ang,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      // Radiating calligraphy brush fling streaks
      const streakCount = variant === 'crimson' ? 22 : 18;
      for (let s = 0; s < streakCount; s++) {
        const ang = rng() * Math.PI * 2;
        const r0 = 18 + rng() * 18;
        const r1 = 56 + rng() * 62;
        ctx.strokeStyle = `rgba(${s % 4 === 0 ? edgeRgb : baseRgb}, ${0.45 + rng() * 0.35})`;
        ctx.lineWidth = 2.2 + rng() * 6.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.stroke();
      }

      // Crisp micro ink splatter droplets around periphery
      for (let d = 0; d < 46; d++) {
        const ang = rng() * Math.PI * 2;
        const rr = 38 + rng() * 84;
        const dr = 1.4 + rng() * 5.2;
        ctx.fillStyle = `rgba(${d % 6 === 0 && variant === 'sumi' ? '162, 26, 20' : baseRgb}, ${0.4 + rng() * 0.48})`;
        ctx.beginPath();
        ctx.ellipse(
          cx + Math.cos(ang) * rr,
          cy + Math.sin(ang) * rr,
          dr * (1 + rng() * 0.6),
          dr * 0.78,
          ang,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      // Optional broken Enso brushstroke ring inside crimson seal decal
      if (variant === 'crimson') {
        ctx.strokeStyle = 'rgba(218, 42, 30, 0.55)';
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, 62, -2.1, 3.2);
        ctx.stroke();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  };

  cachedInkDecals = {
    sumi: makeDecal('sumi', 90121),
    crimson: makeDecal('crimson', 90457),
    slash: makeDecal('slash', 90883),
  };
  return cachedInkDecals;
}

/** Legacy compatibility exports (re-exported for any callers) */
export function createRoadFlagstoneTexture(repeatX = 12, repeatY = 1.6): THREE.CanvasTexture {
  return createRoadFlagstonePBR(repeatX, repeatY).map;
}
export function createBridgePlankTexture(repeatX = 6): THREE.CanvasTexture {
  return createBridgePlankPBR(repeatX).map;
}
export function createCourtyardFloorTexture(): THREE.CanvasTexture {
  return createCourtyardFloorPBR().map;
}
export function createToonGradientMap(): THREE.DataTexture {
  const colors = new Uint8Array([108, 100, 94, 255, 188, 180, 170, 255, 255, 252, 245, 255]);
  const tex = new THREE.DataTexture(colors, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
