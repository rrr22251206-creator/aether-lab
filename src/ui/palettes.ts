import type { Palette, PaletteId, RGB } from '../types';

export const PALETTES: Record<PaletteId, Palette> = {
  plasma: {
    id: 'plasma',
    name: '霓虹离子',
    accent: '#22d3ee',
    background: '#050814',
    stops: [
      { r: 5, g: 8, b: 20 },
      { r: 29, g: 24, b: 96 },
      { r: 124, g: 58, b: 237 },
      { r: 236, g: 72, b: 153 },
      { r: 34, g: 211, b: 238 },
      { r: 240, g: 253, b: 255 },
    ],
    speciesColors: ['#22d3ee', '#a855f7', '#f43f5e', '#38bdf8', '#facc15', '#34d399'],
  },
  abyss: {
    id: 'abyss',
    name: '深海荧光',
    accent: '#34d399',
    background: '#030b12',
    stops: [
      { r: 3, g: 11, b: 18 },
      { r: 8, g: 47, b: 73 },
      { r: 6, g: 148, b: 162 },
      { r: 16, g: 185, b: 129 },
      { r: 134, g: 239, b: 172 },
      { r: 236, g: 254, b: 255 },
    ],
    speciesColors: ['#34d399', '#2dd4bf', '#38bdf8', '#818cf8', '#a3e635', '#f0abfc'],
  },
  solar: {
    id: 'solar',
    name: '日冕耀斑',
    accent: '#fb923c',
    background: '#0c0506',
    stops: [
      { r: 12, g: 5, b: 6 },
      { r: 88, g: 12, b: 28 },
      { r: 194, g: 38, b: 42 },
      { r: 249, g: 115, b: 22 },
      { r: 253, g: 224, b: 71 },
      { r: 255, g: 251, b: 235 },
    ],
    speciesColors: ['#fb923c', '#facc15', '#ef4444', '#f472b6', '#fde047', '#38bdf8'],
  },
  obsidian: {
    id: 'obsidian',
    name: '鎏金玄墨',
    accent: '#eab308',
    background: '#08080a',
    stops: [
      { r: 8, g: 8, b: 10 },
      { r: 34, g: 31, b: 46 },
      { r: 113, g: 84, b: 36 },
      { r: 217, g: 158, b: 48 },
      { r: 253, g: 224, b: 132 },
      { r: 255, g: 252, b: 240 },
    ],
    speciesColors: ['#facc15', '#e2e8f0', '#fb923c', '#94a3b8', '#fde68a', '#38bdf8'],
  },
};

export const PALETTE_LIST: Palette[] = [
  PALETTES.plasma,
  PALETTES.abyss,
  PALETTES.solar,
  PALETTES.obsidian,
];

/**
 * Sample a smooth RGB color along a palette gradient for t in [0, 1].
 */
export function samplePalette(palette: Palette, t: number): RGB {
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const stops = palette.stops;
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  return {
    r: (a.r + (b.r - a.r) * frac) | 0,
    g: (a.g + (b.g - a.g) * frac) | 0,
    b: (a.b + (b.b - a.b) * frac) | 0,
  };
}

/**
 * Build a 256-entry RGB lookup table (Uint8Array of length 256*3) for fast pixel shading.
 */
export function buildPaletteLUT(palette: Palette): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const c = samplePalette(palette, i / 255);
    lut[i * 3] = c.r;
    lut[i * 3 + 1] = c.g;
    lut[i * 3 + 2] = c.b;
  }
  return lut;
}
