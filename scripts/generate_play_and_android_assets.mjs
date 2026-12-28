/**
 * Generates Google Play Store and native Android launcher brand assets
 * directly from the untouched canonical master logo:
 *   docs/brand/AI-Prime-Studio-Official-Logo-Master-v2.png
 *
 * Rules:
 * - Never redraw, crop, stretch, or recolor the master artwork.
 * - Downscale in <= 2x steps via @resvg/resvg-js so edges stay sharp.
 * - Never fabricate or mock app UI screenshots inside the Feature Graphic.
 *
 * Outputs:
 *   public/icons/playstore-512.png
 *   android/app/src/main/res/drawable-nodpi/ic_launcher_foreground_logo.png
 *   android/app/src/main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png
 *   android/app/src/main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher_round.png
 *   play/listing/default/images/featureGraphic/feature-graphic.png (1024x500)
 */
import fs from 'fs';
import path from 'path';
import { Resvg } from '@resvg/resvg-js';

const rootDir = process.cwd();
const MASTER = path.join(rootDir, 'docs', 'brand', 'AI-Prime-Studio-Official-Logo-Master-v2.png');

if (!fs.existsSync(MASTER)) {
  throw new Error(`Official logo master missing: ${MASTER}`);
}

const masterBuf = fs.readFileSync(MASTER);
const MASTER_SIZE = masterBuf.readUInt32BE(16);
const MASTER_HEIGHT = masterBuf.readUInt32BE(20);
if (MASTER_SIZE !== MASTER_HEIGHT) {
  throw new Error(`Expected square master logo, got ${MASTER_SIZE}x${MASTER_HEIGHT}`);
}

function renderSvgPng(svg, width) {
  return Buffer.from(
    new Resvg(svg, {
      fitTo: { mode: 'width', value: width },
      font: { loadSystemFonts: true },
    })
      .render()
      .asPng()
  );
}

function scaleSquare(buf, target) {
  const b64 = buf.toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${target}" height="${target}" viewBox="0 0 ${target} ${target}"><rect width="${target}" height="${target}" fill="#000000"/><image x="0" y="0" width="${target}" height="${target}" xlink:href="data:image/png;base64,${b64}"/></svg>`;
  return renderSvgPng(svg, target);
}

const cache = new Map();
function logoAt(target) {
  if (cache.has(target)) return cache.get(target);
  let cur = masterBuf;
  let size = MASTER_SIZE;
  while (size > target) {
    const next = Math.max(target, Math.ceil(size / 2));
    cur = scaleSquare(cur, next);
    size = next;
  }
  cache.set(target, cur);
  return cur;
}

function writeOut(relPath, buf) {
  const out = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  console.log(`Generated ${relPath}: ${w}x${h} (${buf.length} bytes)`);
}

// 1. Google Play Store 512x512 Hi-Res Icon (opaque black background, untouched master)
writeOut('public/icons/playstore-512.png', logoAt(512));

// 2. Android adaptive icon foreground layer (108dp @ xxxhdpi = 432x432).
// Keep entire logo canvas comfortably inside Android's central 72dp (66%) safe zone.
{
  const canvasSize = 432;
  const inner = 312;
  const offset = (canvasSize - inner) / 2;
  const b64 = logoAt(inner).toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${canvasSize}" height="${canvasSize}" viewBox="0 0 ${canvasSize} ${canvasSize}"><image x="${offset}" y="${offset}" width="${inner}" height="${inner}" xlink:href="data:image/png;base64,${b64}"/></svg>`;
  writeOut('android/app/src/main/res/drawable-nodpi/ic_launcher_foreground_logo.png', renderSvgPng(svg, canvasSize));
}

// 3. Legacy & round Android launcher mipmap PNGs across all standard densities.
const densities = [
  { name: 'mdpi', px: 48 },
  { name: 'hdpi', px: 72 },
  { name: 'xhdpi', px: 96 },
  { name: 'xxhdpi', px: 144 },
  { name: 'xxxhdpi', px: 192 },
];

for (const { name, px } of densities) {
  writeOut(`android/app/src/main/res/mipmap-${name}/ic_launcher.png`, logoAt(px));

  const inner = Math.round(px * 0.88);
  const offset = (px - inner) / 2;
  const b64 = logoAt(inner).toString('base64');
  const r = px / 2;
  const roundSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}"><defs><clipPath id="c"><circle cx="${r}" cy="${r}" r="${r}"/></clipPath></defs><g clip-path="url(#c)"><rect width="${px}" height="${px}" fill="#000000"/><image x="${offset}" y="${offset}" width="${inner}" height="${inner}" xlink:href="data:image/png;base64,${b64}"/></g></svg>`;
  writeOut(`android/app/src/main/res/mipmap-${name}/ic_launcher_round.png`, renderSvgPng(roundSvg, px));
}

// 4. Google Play Feature Graphic (1024x500, brand banner with untouched master logo — zero fabricated UI)
{
  const W = 1024;
  const H = 500;
  const logoSize = 336;
  const logoX = 76;
  const logoY = Math.round((H - logoSize) / 2);
  const b64 = logoAt(logoSize).toString('base64');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="goldLine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#d4af37" stop-opacity="0"/>
      <stop offset="50%" stop-color="#f0d27a" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#d4af37" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="goldText" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#fae5a2"/>
      <stop offset="55%" stop-color="#d4af37"/>
      <stop offset="100%" stop-color="#9e7a1f"/>
    </linearGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="#000000"/>
  <rect x="20" y="20" width="${W - 40}" height="${H - 40}" rx="20" fill="none" stroke="#d4af37" stroke-opacity="0.28" stroke-width="1.5"/>

  <image x="${logoX}" y="${logoY}" width="${logoSize}" height="${logoSize}" xlink:href="data:image/png;base64,${b64}"/>

  <line x1="436" y1="118" x2="436" y2="382" stroke="#d4af37" stroke-opacity="0.28" stroke-width="1.5"/>

  <text x="480" y="208" font-family="DejaVu Sans, Liberation Sans, sans-serif" font-size="60" font-weight="700" letter-spacing="3" fill="url(#goldText)">AI PRIME</text>
  <text x="483" y="256" font-family="DejaVu Sans, Liberation Sans, sans-serif" font-size="24" font-weight="600" letter-spacing="13" fill="#e7e0cf">STUDIO</text>

  <line x1="480" y1="286" x2="900" y2="286" stroke="url(#goldLine)" stroke-width="1.5"/>

  <text x="482" y="328" font-family="DejaVu Sans, Liberation Sans, sans-serif" font-size="22" font-weight="500" fill="#d6d3d1">AI Avatar Videos  &#183;  Face Swap</text>
  <text x="482" y="362" font-family="DejaVu Sans, Liberation Sans, sans-serif" font-size="22" font-weight="400" fill="#a8a29e">Cinematic Photo &amp; Video Templates</text>
</svg>`;

  writeOut('play/listing/default/images/featureGraphic/feature-graphic.png', renderSvgPng(svg, W));
}
