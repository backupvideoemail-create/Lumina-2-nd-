/**
 * Browser / PWA / link-preview brand assets.
 *
 * SOURCE OF TRUTH: public/brand/AI-Prime-Studio-Official-Logo-Master-v2.png
 * (Owner-approved golden filmstrip play icon, no upper outer line).
 *
 * This script never redraws the logo. It only resizes the unchanged master PNG
 * (aspect ratio preserved, no crop, no stretch, no recolour) onto an opaque black
 * canvas. Downscaling is done in steps of at most 2x so small sizes stay sharp.
 *
 * Generated (all written under public/, plus the root favicon.ico copy):
 *   icons/icon-192.png, icons/icon-512.png        purpose "any"
 *   icons/icon-maskable-512.png                   purpose "maskable" (logo inside the safe zone)
 *   icons/apple-touch-icon.png                    180x180
 *   favicon.ico (+ ./favicon.ico)                 16/32/48 PNG-in-ICO
 *   og-image.jpg                                  1200x630 JPEG (needs python3 + Pillow, skipped otherwise)
 *
 * NOT generated here on purpose: icons/playstore-512.png and any Android native icons.
 * The previous SVG-based pipeline (icons/logo-icon.svg) is LEGACY and is no longer read.
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { Resvg } from '@resvg/resvg-js';

const rootDir = process.cwd();
const publicDir = path.join(rootDir, 'public');
const iconsDir = path.join(publicDir, 'icons');
const MASTER = path.join(rootDir, 'docs', 'brand', 'AI-Prime-Studio-Official-Logo-Master-v2.png');
fs.mkdirSync(iconsDir, { recursive: true });

if (!fs.existsSync(MASTER)) {
  throw new Error(`Official logo master missing: ${MASTER}`);
}
const masterBuf = fs.readFileSync(MASTER);
const MASTER_SIZE = masterBuf.readUInt32BE(16); // IHDR width (master is square)

function resvgPng(svg, size) {
  return Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng());
}

function scaleSquare(buf, size, target) {
  const b64 = buf.toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${target}" height="${target}" viewBox="0 0 ${target} ${target}"><rect width="${target}" height="${target}" fill="#000000"/><image x="0" y="0" width="${target}" height="${target}" xlink:href="data:image/png;base64,${b64}"/></svg>`;
  return resvgPng(svg, target);
}

const cache = new Map();
/** Square RGBA PNG of the master at `target` px, using <=2x steps. */
function logoAt(target) {
  if (cache.has(target)) return cache.get(target);
  let cur = masterBuf;
  let size = MASTER_SIZE;
  while (size > target) {
    const next = Math.max(target, Math.ceil(size / 2));
    cur = scaleSquare(cur, size, next);
    size = next;
  }
  cache.set(target, cur);
  return cur;
}

function write(rel, buf) {
  const out = path.join(publicDir, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  console.log(`Generated public/${rel}: ${buf.length} bytes`);
}

// 1. "any" PWA icons + Apple touch icon: the whole master, uniformly scaled (no crop).
write('icons/icon-192.png', logoAt(192));
write('icons/icon-512.png', logoAt(512));
write('icons/apple-touch-icon.png', logoAt(180));

// 2. Maskable icon: 512x512 opaque black, master scaled to 480 (93.75%) and centred.
// The furthest artwork pixel sits at 41.9% of the master width from its centre, i.e. 39.2% of 512,
// inside the 40% radius maskable safe zone.
{
  const inner = 480;
  const offset = (512 - inner) / 2;
  const b64 = logoAt(inner).toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" fill="#000000"/><image x="${offset}" y="${offset}" width="${inner}" height="${inner}" xlink:href="data:image/png;base64,${b64}"/></svg>`;
  write('icons/icon-maskable-512.png', resvgPng(svg, 512));
}

// 3. favicon.ico: 16/32/48 PNG payloads in an ICO container.
{
  const sizes = [16, 32, 48];
  const images = sizes.map((s) => logoAt(s));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(s, 0);
    e.writeUInt8(s, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(images[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += images[i].length;
    return e;
  });
  const ico = Buffer.concat([header, ...entries, ...images]);
  write('favicon.ico', ico);
  fs.writeFileSync(path.join(rootDir, 'favicon.ico'), ico);
  console.log(`Generated favicon.ico (repo root copy): ${ico.length} bytes`);
}

// 4. Open Graph / Twitter image: 1200x630 JPEG, solid black canvas, master centred at 630x630.
try {
  const py = `
import sys
from PIL import Image
m = Image.open(sys.argv[1]).convert('RGB')
logo = m.resize((630, 630), Image.LANCZOS)
canvas = Image.new('RGB', (1200, 630), (0, 0, 0))
canvas.paste(logo, (285, 0))
canvas.save(sys.argv[2], 'JPEG', quality=90, optimize=True, subsampling=0)
`;
  execFileSync('python3', ['-I', '-c', py, MASTER, path.join(publicDir, 'og-image.jpg')], { stdio: 'inherit' });
  console.log(`Generated public/og-image.jpg: ${fs.statSync(path.join(publicDir, 'og-image.jpg')).size} bytes`);
} catch (err) {
  console.warn('og-image.jpg NOT regenerated (python3 + Pillow required):', err.message);
}
