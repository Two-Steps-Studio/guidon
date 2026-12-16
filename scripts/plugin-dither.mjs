// The site's dither background (src/components/Dither.tsx with the settings in
// src/components/layout/dither-background.tsx) as still PNGs for the editor
// plugins, which can't run the WebGL shader. One pixel per dither cell and
// transparent: each plugin draws it 3x larger (the site's pixelSize),
// nearest-neighbour, from the top-left, over its own background colour.
//   node scripts/plugin-dither.mjs
// writes plugins/shared/dither-{dark,light}.png and copies them where each
// plugin loads them (Unity gets them as base64 in GuidonDither.cs: a copied
// folder has no reliable asset path; Unreal gets the dark one pre-scaled).
import { copyFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 2560, H = 1440, CELL = 3; // pixelSize 3
const S = { scale: 1.2, freq: 2, amp: 0.3, levels: 3 /* colorNum 4 */, time: 6 * 0.05 /* a still frame */ };
const WAVES = { dark: [0x4d, 0x8d, 0xff], light: [0x1d, 0x4f, 0xd8] }; // BRAND_COLORS electricBlue / blue

const BAYER = [0,48,12,60,3,51,15,63,32,16,44,28,35,19,47,31,8,56,4,52,11,59,7,55,40,24,36,20,43,27,39,23,2,50,14,62,1,49,13,61,34,18,46,30,33,17,45,29,10,58,6,54,9,57,5,53,42,26,38,22,41,25,37,21].map((v) => v / 64);
const fract = (x) => x - Math.floor(x);
const mod289 = (x) => x - Math.floor(x / 289) * 289;
const permute = (x) => mod289((x * 34 + 1) * x);
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Classic Perlin noise, as cnoise() in the shader.
function cnoise(px, py) {
  const pi = [Math.floor(px), Math.floor(py), Math.floor(px) + 1, Math.floor(py) + 1].map(mod289);
  const pf = [fract(px), fract(py), fract(px) - 1, fract(py) - 1];
  const ix = [pi[0], pi[2], pi[0], pi[2]], iy = [pi[1], pi[1], pi[3], pi[3]];
  const fx = [pf[0], pf[2], pf[0], pf[2]], fy = [pf[1], pf[1], pf[3], pf[3]];
  const n = [0, 1, 2, 3].map((k) => {
    const i = permute(permute(ix[k]) + iy[k]);
    let gx = fract(i / 41) * 2 - 1; const gy = Math.abs(gx) - 0.5; gx -= Math.floor(gx + 0.5);
    const norm = 1.79284291400159 - 0.85373472095314 * (gx * gx + gy * gy);
    return norm * (gx * fx[k] + gy * fy[k]);
  });
  // n: 00, 10, 01, 11
  const fxy = [fade(pf[0]), fade(pf[1])];
  const nx0 = mix(n[0], n[1], fxy[0]), nx1 = mix(n[2], n[3], fxy[0]);
  return 2.3 * mix(nx0, nx1, fxy[1]);
}
function fbm(x, y) {
  let value = 0, a = 1;
  for (let i = 0; i < 4; i++) { value += a * Math.abs(cnoise(x, y)); x *= S.freq; y *= S.freq; a *= S.amp; }
  return value;
}

function render(wave) {
  const cw = Math.ceil(W / CELL), ch = Math.ceil(H / CELL);
  const alpha = new Uint8Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    let ux = (cx * CELL) / W - 0.5; const uy = (cy * CELL) / H - 0.5; ux *= W / H;
    const px = ux / S.scale, py = uy / S.scale;
    const f = Math.min(1, Math.max(0, fbm(px + fbm(px - S.time, py - S.time), py + fbm(px - S.time, py - S.time))));
    let v = f + (BAYER[(cy % 8) * 8 + (cx % 8)] - 0.25) / S.levels;
    v = Math.min(1, Math.max(0, v - mix(0.2, 0, smoothstep(0.45, 0.8, v))));
    alpha[cy * cw + cx] = Math.round((Math.floor(v * S.levels + 0.5) / S.levels) * 255);
  }
  // GL's y runs up, so flip to match the site.
  const pixel = (x, y) => [...wave, alpha[(ch - 1 - y) * cw + x]];
  return { pixel, width: cw, height: ch };
}

// RGBA PNG of `image` drawn `scale` times larger, nearest-neighbour.
function png({ pixel, width: w, height: h }, scale = 1) {
  const width = w * scale, height = h * scale;
  const raw = Buffer.alloc((width * 4 + 1) * height); // each row starts with filter byte 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    raw.set(pixel(Math.floor(x / scale), Math.floor(y / scale)), y * (width * 4 + 1) + 1 + x * 4);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const at = (path) => new URL(`../plugins/${path}`, import.meta.url);
const COPIES = ["vscode/media", "godot/addons/guidon", "jetbrains/src/main/resources/guidon"];
const base64 = {};
for (const [name, wave] of Object.entries(WAVES)) {
  const image = render(wave);
  const file = png(image);
  writeFileSync(at(`shared/dither-${name}.png`), file);
  for (const dir of COPIES) copyFileSync(at(`shared/dither-${name}.png`), at(`${dir}/dither-${name}.png`));
  base64[name] = file.toString("base64");
  // Slate filters brushes bilinearly, so Unreal (dark editor only) gets it already 3x.
  if (name === "dark") writeFileSync(at("unreal/Guidon/Resources/dither-dark.png"), png(image, CELL));
}
writeFileSync(at("unity/Guidon/Editor/GuidonDither.cs"), `// Generated by scripts/plugin-dither.mjs - do not edit.
namespace Guidon.Tasks.Editor
{
    /// <summary>The website's dither background, one pixel per cell (shown 3x, point-filtered). See GuidonStyles.StyleRoot.</summary>
    internal static class GuidonDither
    {
        public const int CellSize = ${CELL};
        public const string DarkPng = "${base64.dark}";
        public const string LightPng = "${base64.light}";
    }
}
`);
