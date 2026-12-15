/**
 * Generates tonal, art-directed placeholder imagery. Used for static editorial slots
 * (auth, about) and by the mock seed data. Replace with real photography in production:
 * product/collection images come from the API (`images[].url`), never from here.
 */
const palettes: [string, string, string][] = [
  ['#1b1b1b', '#3a3a3a', '#8a8a8a'],
  ['#d8d5cf', '#b9b5ad', '#f2f0ec'],
  ['#2a2a2c', '#555559', '#a9a9ad'],
  ['#e6e3de', '#c9c5be', '#fafaf8'],
  ['#0f0f10', '#262628', '#6e6e72'],
  ['#9b9893', '#6f6c68', '#d4d1cc'],
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function placeholderImage(seed: string, ratio: 'portrait' | 'landscape' = 'portrait', variant = 0): string {
  const h = hash(seed + variant);
  const [a, b, c] = palettes[h % palettes.length];
  const w = ratio === 'portrait' ? 900 : 1600;
  const ht = ratio === 'portrait' ? 1200 : 1000;
  const cx = 20 + (h % 60);
  const cy = 15 + ((h >> 3) % 40);
  const dark = ['#1b1b1b', '#2a2a2c', '#0f0f10', '#9b9893'].includes(a);
  const ink = dark ? '#f4f2ee' : '#111';
  const shape = variant % 3;
  const figure =
    shape === 0
      ? `<path d="M${w * 0.5} ${ht * 0.18} q${w * 0.1} 0 ${w * 0.1} ${ht * 0.07} t-${w * 0.1} ${ht * 0.07} t-${w * 0.1} -${ht * 0.07} t${w * 0.1} -${ht * 0.07}z M${w * 0.32} ${ht * 0.98} L${w * 0.36} ${ht * 0.38} Q${w * 0.5} ${ht * 0.3} ${w * 0.64} ${ht * 0.38} L${w * 0.68} ${ht * 0.98}z" fill="${ink}" opacity="0.1"/>`
      : shape === 1
        ? `<circle cx="${w * 0.5}" cy="${ht * 0.46}" r="${w * 0.27}" fill="${ink}" opacity="0.07"/><rect x="${w * 0.3}" y="${ht * 0.3}" width="${w * 0.4}" height="${ht * 0.55}" fill="${ink}" opacity="0.07"/>`
        : `<path d="M0 ${ht * 0.75} Q${w * 0.5} ${ht * 0.5} ${w} ${ht * 0.7} V${ht} H0z" fill="${ink}" opacity="0.09"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${ht}" viewBox="0 0 ${w} ${ht}">
<defs>
<radialGradient id="g" cx="${cx}%" cy="${cy}%" r="95%"><stop offset="0" stop-color="${c}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></radialGradient>
<filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 .55 0"/></filter>
</defs>
<rect width="100%" height="100%" fill="url(#g)"/>${figure}
<rect width="100%" height="100%" filter="url(#n)" opacity=".28"/>
</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
