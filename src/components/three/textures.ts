import * as THREE from "three";

export interface RestaurantTextureSet {
  terrazzoColor: THREE.CanvasTexture;
  terrazzoRoughness: THREE.CanvasTexture;
  concreteColor: THREE.CanvasTexture;
  concreteRoughness: THREE.CanvasTexture;
  oakColor: THREE.CanvasTexture;
  oakRoughness: THREE.CanvasTexture;
  plasterColor: THREE.CanvasTexture;
  plasterRoughness: THREE.CanvasTexture;
}

let cachedTextures: RestaurantTextureSet | null = null;

/** Seeded deterministic PRNG for clean, repeatable architectural grain. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildTerrazzoTextures(): {
  color: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 512;
  const cCanvas = document.createElement("canvas");
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext("2d")!;

  const rCanvas = document.createElement("canvas");
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext("2d")!;

  // Warm off-white terrazzo base
  cCtx.fillStyle = "#F2EFE9";
  cCtx.fillRect(0, 0, size, size);

  // Smooth matte-honed stone roughness (~0.56)
  rCtx.fillStyle = "rgb(144, 144, 144)";
  rCtx.fillRect(0, 0, size, size);

  const rnd = mulberry32(4102);

  // Subtle mineral speckles
  const chips = ["#D6CEC2", "#C9BEB0", "#E4DDD2", "#B5ABA0", "#C5B49F", "#9AAEA6"];
  for (let i = 0; i < 420; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const rx = 1.5 + rnd() * 5.2;
    const ry = 1.2 + rnd() * 4.2;
    const rot = rnd() * Math.PI;
    cCtx.save();
    cCtx.translate(x, y);
    cCtx.rotate(rot);
    cCtx.fillStyle = chips[Math.floor(rnd() * chips.length)];
    cCtx.globalAlpha = 0.42 + rnd() * 0.35;
    cCtx.beginPath();
    cCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.restore();

    // Mineral flecks are slightly glossier than cement matrix
    rCtx.save();
    rCtx.translate(x, y);
    rCtx.rotate(rot);
    rCtx.fillStyle = "rgb(112, 112, 112)";
    rCtx.beginPath();
    rCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    rCtx.fill();
    rCtx.restore();
  }

  // Clean 2x2 architectural tile grout joints
  const step = size / 2;
  cCtx.strokeStyle = "rgba(155, 148, 138, 0.42)";
  cCtx.lineWidth = 3;
  rCtx.strokeStyle = "rgb(232, 232, 232)"; // rougher grout lines
  rCtx.lineWidth = 4;

  for (let i = 0; i <= 2; i++) {
    const p = i * step;
    cCtx.beginPath();
    cCtx.moveTo(p, 0);
    cCtx.lineTo(p, size);
    cCtx.stroke();
    cCtx.beginPath();
    cCtx.moveTo(0, p);
    cCtx.lineTo(size, p);
    cCtx.stroke();

    rCtx.beginPath();
    rCtx.moveTo(p, 0);
    rCtx.lineTo(p, size);
    rCtx.stroke();
    rCtx.beginPath();
    rCtx.moveTo(0, p);
    rCtx.lineTo(size, p);
    rCtx.stroke();
  }

  return {
    color: configureTexture(cCanvas, 6, 4.6, true),
    roughness: configureTexture(rCanvas, 6, 4.6, false),
  };
}

function buildConcreteTextures(): {
  color: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 512;
  const cCanvas = document.createElement("canvas");
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext("2d")!;

  const rCanvas = document.createElement("canvas");
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext("2d")!;

  cCtx.fillStyle = "#E6E4DF";
  cCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = "rgb(212, 212, 212)";
  rCtx.fillRect(0, 0, size, size);

  const rnd = mulberry32(9917);

  // Soft brushed concrete micro-grain
  for (let y = 0; y < size; y += 2) {
    const shade = Math.round(224 + (rnd() - 0.5) * 10);
    cCtx.fillStyle = `rgba(${shade}, ${shade - 2}, ${shade - 6}, 0.25)`;
    cCtx.fillRect(0, y, size, 2);

    const rShade = Math.round(205 + (rnd() - 0.5) * 24);
    rCtx.fillStyle = `rgb(${rShade}, ${rShade}, ${rShade})`;
    rCtx.fillRect(0, y, size, 2);
  }

  // Subtle aggregate speckles
  for (let i = 0; i < 650; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const v = rnd() > 0.5 ? "rgba(180,176,170,0.22)" : "rgba(248,247,244,0.24)";
    cCtx.fillStyle = v;
    cCtx.fillRect(x, y, 2, 2);
  }

  // Expansion joint grid (2x2 concrete slabs)
  cCtx.strokeStyle = "rgba(148, 144, 138, 0.5)";
  cCtx.lineWidth = 4;
  rCtx.strokeStyle = "rgb(245, 245, 245)";
  rCtx.lineWidth = 5;
  for (const p of [0, size / 2, size]) {
    cCtx.beginPath();
    cCtx.moveTo(p, 0);
    cCtx.lineTo(p, size);
    cCtx.stroke();
    cCtx.beginPath();
    cCtx.moveTo(0, p);
    cCtx.lineTo(size, p);
    cCtx.stroke();

    rCtx.beginPath();
    rCtx.moveTo(p, 0);
    rCtx.lineTo(p, size);
    rCtx.stroke();
    rCtx.beginPath();
    rCtx.moveTo(0, p);
    rCtx.lineTo(size, p);
    rCtx.stroke();
  }

  return {
    color: configureTexture(cCanvas, 6, 5, true),
    roughness: configureTexture(rCanvas, 6, 5, false),
  };
}

function buildOakTextures(): {
  color: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 512;
  const cCanvas = document.createElement("canvas");
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext("2d")!;

  const rCanvas = document.createElement("canvas");
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext("2d")!;

  // Natural white oak warm base
  cCtx.fillStyle = "#D6B083";
  cCtx.fillRect(0, 0, size, size);

  // Satin varnished wood (~0.52 roughness)
  rCtx.fillStyle = "rgb(138, 138, 138)";
  rCtx.fillRect(0, 0, size, size);

  const rnd = mulberry32(2026);

  // Plank subtle tone variation (4 horizontal planks)
  const plankH = size / 4;
  const plankTints = ["#D9B58A", "#CFA677", "#D7B285", "#CCA273"];
  for (let p = 0; p < 4; p++) {
    cCtx.fillStyle = plankTints[p];
    cCtx.fillRect(0, p * plankH, size, plankH);
  }

  // Organic wood grain fibers
  for (let i = 0; i < 240; i++) {
    const y0 = rnd() * size;
    const amp = 1.5 + rnd() * 3.5;
    const freq = 0.012 + rnd() * 0.018;
    const phase = rnd() * Math.PI * 2;
    const dark = rnd() > 0.35;

    cCtx.strokeStyle = dark ? "rgba(150, 108, 66, 0.24)" : "rgba(238, 214, 182, 0.2)";
    cCtx.lineWidth = 0.8 + rnd() * 1.8;
    cCtx.beginPath();
    for (let x = 0; x <= size; x += 16) {
      const y = y0 + Math.sin(x * freq + phase) * amp;
      if (x === 0) cCtx.moveTo(x, y);
      else cCtx.lineTo(x, y);
    }
    cCtx.stroke();

    // Darker grain pores are slightly rougher
    rCtx.strokeStyle = dark ? "rgb(176, 176, 176)" : "rgb(118, 118, 118)";
    rCtx.lineWidth = 1.2;
    rCtx.beginPath();
    for (let x = 0; x <= size; x += 16) {
      const y = y0 + Math.sin(x * freq + phase) * amp;
      if (x === 0) rCtx.moveTo(x, y);
      else rCtx.lineTo(x, y);
    }
    rCtx.stroke();
  }

  // Delicate plank seams
  cCtx.strokeStyle = "rgba(128, 92, 56, 0.28)";
  cCtx.lineWidth = 1.5;
  rCtx.strokeStyle = "rgb(200, 200, 200)";
  rCtx.lineWidth = 2;
  for (let p = 1; p < 4; p++) {
    const y = p * plankH;
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.lineTo(size, y);
    cCtx.stroke();

    rCtx.beginPath();
    rCtx.moveTo(0, y);
    rCtx.lineTo(size, y);
    rCtx.stroke();
  }

  return {
    color: configureTexture(cCanvas, 1.5, 1.5, true),
    roughness: configureTexture(rCanvas, 1.5, 1.5, false),
  };
}

function buildPlasterTextures(): {
  color: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const cCanvas = document.createElement("canvas");
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext("2d")!;

  const rCanvas = document.createElement("canvas");
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext("2d")!;

  cCtx.fillStyle = "#F5F2EC";
  cCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = "rgb(225, 225, 225)";
  rCtx.fillRect(0, 0, size, size);

  const rnd = mulberry32(7731);
  for (let i = 0; i < 420; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const rad = 6 + rnd() * 18;
    const g = cCtx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, rnd() > 0.5 ? "rgba(255,254,250,0.08)" : "rgba(218,212,202,0.07)");
    g.addColorStop(1, "rgba(245,242,236,0)");
    cCtx.fillStyle = g;
    cCtx.fillRect(x - rad, y - rad, rad * 2, rad * 2);

    const rv = Math.round(218 + (rnd() - 0.5) * 20);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.25)`;
    rCtx.fillRect(x, y, 8, 8);
  }

  return {
    color: configureTexture(cCanvas, 2.5, 1.5, true),
    roughness: configureTexture(rCanvas, 2.5, 1.5, false),
  };
}

/**
 * Lazy client-only procedural PBR texture factory & cache.
 * Guarded against SSR (`typeof document === 'undefined'`), never uses React hooks.
 */
export function getRestaurantTextures(): RestaurantTextureSet | null {
  if (typeof document === "undefined") return null;
  if (cachedTextures) return cachedTextures;

  const terrazzo = buildTerrazzoTextures();
  const concrete = buildConcreteTextures();
  const oak = buildOakTextures();
  const plaster = buildPlasterTextures();

  cachedTextures = {
    terrazzoColor: terrazzo.color,
    terrazzoRoughness: terrazzo.roughness,
    concreteColor: concrete.color,
    concreteRoughness: concrete.roughness,
    oakColor: oak.color,
    oakRoughness: oak.roughness,
    plasterColor: plaster.color,
    plasterRoughness: plaster.roughness,
  };
  return cachedTextures;
}
