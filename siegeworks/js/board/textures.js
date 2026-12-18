// Procedural textures painted on canvases, so the board needs no image files.
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function noiseOver(ctx, w, h, amt, R, scale = 1) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (R() - 0.5) * amt * scale;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function tex(c, repeat = [1, 1], srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const cache = {};

// coursed ashlar: rows of blocks with mortar
export function stoneTexture(tone = [168, 158, 140]) {
  const key = 'stone' + tone.join();
  if (cache[key]) return cache[key];
  const W = 512, H = 512;
  const [c, ctx] = canvas(W, H);
  const R = rng(7);
  ctx.fillStyle = `rgb(${tone[0] - 40},${tone[1] - 40},${tone[2] - 38})`;
  ctx.fillRect(0, 0, W, H);
  const rows = 8;
  const rh = H / rows;
  for (let r = 0; r < rows; r++) {
    let x = -R() * 60;
    while (x < W) {
      const bw = 50 + R() * 60;
      const v = (R() - 0.5) * 34;
      const warm = (R() - 0.5) * 10;
      ctx.fillStyle = `rgb(${tone[0] + v + warm},${tone[1] + v},${tone[2] + v - warm})`;
      const y = r * rh;
      ctx.fillRect(x + 2, y + 2, bw - 4, rh - 4);
      // weathering streak
      const g = ctx.createLinearGradient(0, y, 0, y + rh);
      g.addColorStop(0, 'rgba(255,255,255,0.06)');
      g.addColorStop(1, 'rgba(0,0,0,0.12)');
      ctx.fillStyle = g;
      ctx.fillRect(x + 2, y + 2, bw - 4, rh - 4);
      x += bw;
    }
  }
  noiseOver(ctx, W, H, 26, R);
  // moss at the bottom courses
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(${70 + R() * 30},${90 + R() * 30},${50},${0.08 + R() * 0.1})`;
    const y = H - Math.pow(R(), 2) * H * 0.4;
    ctx.beginPath();
    ctx.arc(R() * W, y, 2 + R() * 7, 0, Math.PI * 2);
    ctx.fill();
  }
  return (cache[key] = tex(c));
}

export function stoneBump() {
  if (cache.stoneBump) return cache.stoneBump;
  const W = 512, H = 512;
  const [c, ctx] = canvas(W, H);
  const R = rng(7);
  ctx.fillStyle = '#333';
  ctx.fillRect(0, 0, W, H);
  const rows = 8, rh = H / rows;
  for (let r = 0; r < rows; r++) {
    let x = -R() * 60;
    while (x < W) {
      const bw = 50 + R() * 60;
      const v = 170 + R() * 50;
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x + 3, r * rh + 3, bw - 6, rh - 6);
      x += bw;
    }
  }
  noiseOver(ctx, W, H, 40, R);
  return (cache.stoneBump = tex(c, [1, 1], false));
}

export function woodTexture() {
  if (cache.wood) return cache.wood;
  const W = 256, H = 256;
  const [c, ctx] = canvas(W, H);
  const R = rng(11);
  const planks = 6;
  for (let i = 0; i < planks; i++) {
    const v = (R() - 0.5) * 30;
    ctx.fillStyle = `rgb(${112 + v},${78 + v * 0.8},${48 + v * 0.6})`;
    ctx.fillRect(0, (i * H) / planks, W, H / planks);
    ctx.strokeStyle = 'rgba(30,18,8,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, (i * H) / planks);
    ctx.lineTo(W, (i * H) / planks);
    ctx.stroke();
    for (let g = 0; g < 14; g++) {
      ctx.strokeStyle = `rgba(40,24,12,${0.08 + R() * 0.12})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const y = (i * H) / planks + R() * (H / planks);
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(W * 0.3, y + (R() - 0.5) * 6, W * 0.6, y + (R() - 0.5) * 6, W, y + (R() - 0.5) * 4);
      ctx.stroke();
    }
  }
  noiseOver(ctx, W, H, 18, R);
  return (cache.wood = tex(c));
}

export function slateTexture() {
  if (cache.slate) return cache.slate;
  const W = 256, H = 256;
  const [c, ctx] = canvas(W, H);
  const R = rng(5);
  ctx.fillStyle = '#3d424b';
  ctx.fillRect(0, 0, W, H);
  const rows = 12, rh = H / rows;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * 10;
    for (let x = -off; x < W; x += 20) {
      const v = (R() - 0.5) * 24;
      ctx.fillStyle = `rgb(${66 + v},${72 + v},${84 + v})`;
      ctx.beginPath();
      ctx.moveTo(x + 1, r * rh);
      ctx.lineTo(x + 19, r * rh);
      ctx.lineTo(x + 19, r * rh + rh - 3);
      ctx.quadraticCurveTo(x + 10, r * rh + rh + 2, x + 1, r * rh + rh - 3);
      ctx.fill();
    }
  }
  noiseOver(ctx, W, H, 14, R);
  return (cache.slate = tex(c));
}

export function thatchTexture() {
  if (cache.thatch) return cache.thatch;
  const W = 256, H = 256;
  const [c, ctx] = canvas(W, H);
  const R = rng(9);
  ctx.fillStyle = '#7a6338';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    const x = R() * W, y = R() * H;
    const v = R();
    ctx.strokeStyle = `rgba(${150 + v * 60},${120 + v * 50},${60 + v * 30},0.5)`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (R() - 0.5) * 3, y + 8 + R() * 10);
    ctx.stroke();
  }
  return (cache.thatch = tex(c));
}

export function canvasCloth(color = '#d9ccb0') {
  const key = 'cloth' + color;
  if (cache[key]) return cache[key];
  const W = 128, H = 128;
  const [c, ctx] = canvas(W, H);
  const R = rng(3);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 2) {
    ctx.fillStyle = `rgba(0,0,0,${0.03 + R() * 0.03})`;
    ctx.fillRect(0, y, W, 1);
  }
  noiseOver(ctx, W, H, 16, R);
  // grime toward the bottom
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0.6, 'rgba(60,45,30,0)');
  g.addColorStop(1, 'rgba(60,45,30,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  return (cache[key] = tex(c));
}

export function plasterTexture() {
  if (cache.plaster) return cache.plaster;
  const W = 256, H = 256;
  const [c, ctx] = canvas(W, H);
  const R = rng(21);
  ctx.fillStyle = '#d6ccb6';
  ctx.fillRect(0, 0, W, H);
  noiseOver(ctx, W, H, 22, R);
  ctx.strokeStyle = '#4a3423';
  ctx.lineWidth = 9;
  ctx.strokeRect(0, 0, W, H);
  ctx.beginPath();
  ctx.moveTo(W / 2, 0);
  ctx.lineTo(W / 2, H);
  ctx.moveTo(0, H * 0.55);
  ctx.lineTo(W, H * 0.55);
  ctx.moveTo(0, 0);
  ctx.lineTo(W / 2, H * 0.55);
  ctx.stroke();
  return (cache.plaster = tex(c));
}

// heraldic banners: defender = woad field, white tower; attacker = pitch field, ember raven
export function bannerTexture(side) {
  const key = 'banner' + side;
  if (cache[key]) return cache[key];
  const W = 128, H = 256;
  const [c, ctx] = canvas(W, H);
  if (side === 'def') {
    ctx.fillStyle = '#2c4a86';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#e9e2d0';
    ctx.fillRect(40, 70, 48, 90);
    for (let i = 0; i < 3; i++) ctx.fillRect(40 + i * 18, 58, 12, 14);
    ctx.fillStyle = '#2c4a86';
    ctx.beginPath();
    ctx.arc(64, 160, 12, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(52, 148, 24, 14);
    ctx.fillStyle = '#d9a43b';
    ctx.fillRect(0, 0, W, 8);
  } else {
    ctx.fillStyle = '#1f1914';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#e2742e';
    ctx.beginPath();
    // a stylised raven, wings spread
    ctx.moveTo(64, 70);
    ctx.lineTo(14, 110);
    ctx.lineTo(40, 112);
    ctx.lineTo(20, 140);
    ctx.lineTo(56, 124);
    ctx.lineTo(58, 175);
    ctx.lineTo(64, 168);
    ctx.lineTo(70, 175);
    ctx.lineTo(72, 124);
    ctx.lineTo(108, 140);
    ctx.lineTo(88, 112);
    ctx.lineTo(114, 110);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(64, 72, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c9a24d';
    ctx.fillRect(0, 0, W, 8);
  }
  // swallowtail cut at the bottom
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.moveTo(30, H);
  ctx.lineTo(64, H - 40);
  ctx.lineTo(98, H);
  ctx.fill();
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return (cache[key] = t);
}

export function softSprite() {
  if (cache.soft) return cache.soft;
  const [c, ctx] = canvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return (cache.soft = t);
}

export function smokeSprite() {
  if (cache.smoke) return cache.smoke;
  const [c, ctx] = canvas(128, 128);
  const R = rng(13);
  for (let i = 0; i < 30; i++) {
    const x = 64 + (R() - 0.5) * 50, y = 64 + (R() - 0.5) * 50, r = 14 + R() * 26;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c);
  return (cache.smoke = t);
}
