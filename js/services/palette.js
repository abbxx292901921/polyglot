// Character-tinted atmosphere ("Afterglow"). Derives two decorative accent
// tones per character: from the avatar's pixels when it is a local data URL
// (24x24 canvas sampled at idle, cached in an LRU), or deterministically from
// a hash of the character name when there is no avatar. Tints are decorative
// only; text always sits on theme-derived surfaces.

const LRU_MAX = 40;
const AVATAR_DATA_URL = /^data:image\/(?:png|jpe?g|webp|gif);base64,/i;

export function hashString(str) {
  let h = 2166136261;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hslToHex(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const k = (n) => (n + hue / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n) => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return { h, s: s * 100, l: l * 100 };
}

// Deterministic pair from a character name. Independent of locale and time.
export function paletteFromName(name) {
  const hash = hashString(String(name || "Polyglot").trim() || "Polyglot");
  const hueA = hash % 360;
  const spread = 32 + ((hash >>> 11) % 44);
  const hueB = (hueA + spread) % 360;
  const satA = 62 + ((hash >>> 17) % 16);
  const satB = 58 + ((hash >>> 21) % 18);
  const lightA = 56 + ((hash >>> 25) % 8);
  const lightB = 46 + ((hash >>> 3) % 10);
  return {
    a: hslToHex(hueA, satA, lightA),
    b: hslToHex(hueB, satB, lightB),
    source: "hash"
  };
}

// Average RGBA pixel data (already downsampled) into two usable tones.
// Returns null when the image has too few saturated pixels to say anything.
export function sampleAvatarPixels(rgba) {
  if (!rgba || rgba.length < 4) return null;
  let warm = { r: 0, g: 0, b: 0, n: 0 };
  let cool = { r: 0, g: 0, b: 0, n: 0 };
  let total = 0;
  let saturated = 0;
  let sum = { r: 0, g: 0, b: 0, n: 0 };
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a < 96) continue;
    total++;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    sum.r += r; sum.g += g; sum.b += b; sum.n++;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max - min < 26) continue; // neutral pixel: skip for hue averaging
    saturated++;
    const { h } = rgbToHsl(r, g, b);
    // Warm arc (reds/oranges/yellows) vs the cooler rest.
    const isWarm = h < 70 || h > 320;
    const bucket = isWarm ? warm : cool;
    bucket.r += r; bucket.g += g; bucket.b += b; bucket.n++;
  }
  if (!sum.n || saturated < Math.max(8, total * 0.06)) return null;
  if (warm.n < 3 || cool.n < 3) {
    // Single-hue artwork: build the complementary tone by rotating the hue.
    if (!sum.n) return null;
    const base = rgbToHsl(sum.r / sum.n, sum.g / sum.n, sum.b / sum.n);
    const a = hslToHex(base.h, Math.max(52, Math.min(84, base.s)), 60);
    const b = hslToHex(base.h + 42, Math.max(48, Math.min(78, base.s)), 50);
    return { a, b, source: "avatar" };
  }
  const avg = (bucket) => rgbToHsl(bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n);
  const h1 = avg(warm);
  const h2 = avg(cool);
  const a = hslToHex(h1.h, Math.max(52, Math.min(84, Math.max(h1.s, 46))), 60);
  const b = hslToHex(h2.h, Math.max(48, Math.min(78, Math.max(h2.s, 42))), 50);
  return { a, b, source: "avatar" };
}

export function canSampleAvatar(avatar) {
  return typeof avatar === "string" && AVATAR_DATA_URL.test(avatar);
}

export function avatarFingerprint(character) {
  const avatar = typeof character?.avatar === "string" ? character.avatar : "";
  const head = avatar.slice(0, 24);
  const tail = avatar.slice(-24);
  return `${character?.id ?? "x"}:${character?.name || ""}:${avatar.length}:${head}:${tail}`;
}

// Sample a data-URL avatar through an offscreen 24x24 canvas. Returns a
// Promise<palette|null>; resolves null on decode errors (never throws).
export function sampleAvatarDataUrl(dataUrl, { doc = document } = {}) {
  return new Promise((resolve) => {
    if (!canSampleAvatar(dataUrl) || typeof Image !== "function") {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    try {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        try {
          const canvas = doc.createElement("canvas");
          canvas.width = 24;
          canvas.height = 24;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return finish(null);
          const w = img.naturalWidth || img.width || 24;
          const h = img.naturalHeight || img.height || 24;
          const side = Math.min(w, h);
          const sx = Math.max(0, (w - side) / 2);
          const sy = Math.max(0, (h - side) / 2);
          // Focus the upper-middle band where faces usually sit.
          ctx.drawImage(img, sx, sy, side, side, 0, 0, 24, 24);
          const px = ctx.getImageData(0, 0, 24, 24).data;
          finish(sampleAvatarPixels(px));
        } catch {
          finish(null);
        }
      };
      img.onerror = () => finish(null);
      img.src = dataUrl;
    } catch {
      finish(null);
    }
  });
}

function idle(fn, ms = 400) {
  try {
    if (typeof window.requestIdleCallback === "function") {
      return { kind: "ric", id: window.requestIdleCallback(fn, { timeout: ms }) };
    }
  } catch { /* fall through to timer */ }
  return { kind: "timer", id: setTimeout(fn, 60) };
}

function cancelIdle(handle) {
  if (!handle) return;
  try {
    if (handle.kind === "ric") window.cancelIdleCallback?.(handle.id);
    else clearTimeout(handle.id);
  } catch { /* noop */ }
}

export function createPaletteService({ sampler = sampleAvatarDataUrl } = {}) {
  const entries = new Map(); // fingerprint -> { a, b, source }
  const pending = new Map(); // fingerprint -> { idle, loads }
  const listeners = new Set();
  const max = LRU_MAX;

  function remember(key, palette) {
    if (entries.has(key)) entries.delete(key);
    entries.set(key, palette);
    while (entries.size > max) entries.delete(entries.keys().next().value);
  }

  function emit(character, key, palette) {
    for (const fn of [...listeners]) {
      try { fn({ character, key, palette }); } catch { /* subscriber errors never break palette */ }
    }
  }

  function scheduleExtraction(character, key) {
    if (pending.has(key)) return;
    const job = { handle: null, cancelled: false };
    pending.set(key, job);
    const run = async () => {
      if (job.cancelled) return;
      pending.delete(key);
      const pal = await sampler(character.avatar);
      if (job.cancelled) return;
      if (pal) {
        remember(key, pal);
        emit(character, key, pal);
      }
    };
    job.handle = idle(run);
  }

  // Immediate palette (cached or deterministic name hash). When the avatar
  // is a local data URL, pixel sampling is scheduled at idle so scrolling
  // and streaming never wait on canvas work.
  function paletteFor(character) {
    if (!character) return paletteFromName("Polyglot");
    const key = avatarFingerprint(character);
    if (entries.has(key)) {
      const hit = entries.get(key);
      entries.delete(key); entries.set(key, hit);
      return hit;
    }
    if (canSampleAvatar(character.avatar)) scheduleExtraction(character, key);
    return paletteFromName(character.name);
  }

  // Watch a character's tint: fires immediately with the best known palette
  // and again if idle pixel sampling resolves a new one. Returns cleanup.
  function watch(character, onChange) {
    if (!character) return () => {};
    const key = avatarFingerprint(character);
    if (entries.has(key)) {
      onChange(entries.get(key));
      return () => {};
    }
    onChange(paletteFromName(character.name));
    if (!canSampleAvatar(character.avatar)) return () => {};
    let active = true;
    const fn = (ev) => {
      if (!active || ev.key !== key) return;
      cleanup();
      onChange(ev.palette);
    };
    listeners.add(fn);
    scheduleExtraction(character, key);
    const cleanup = () => {
      active = false;
      listeners.delete(fn);
    };
    return cleanup;
  }

  function seed(character, palette) {
    remember(avatarFingerprint(character), palette);
    emit(character, avatarFingerprint(character), palette);
  }

  function clear() {
    for (const job of pending.values()) {
      job.cancelled = true;
      cancelIdle(job.handle);
    }
    pending.clear();
    entries.clear();
    listeners.clear();
  }

  return { paletteFor, watch, seed, clear, cacheSize: () => entries.size, _max: max };
}

export function applyTint(el, palette) {
  if (!el || !palette) return;
  el.style.setProperty("--tint-a", palette.a);
  el.style.setProperty("--tint-b", palette.b);
}
