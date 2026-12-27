# AI Prime Studio brand assets

OFFICIAL (canonical): `docs/brand/AI-Prime-Studio-Official-Logo-Master-v2.png` (moved out of `public/brand/` so the 2.2 MB 5016x5016 master is not copied into `dist/`).
Golden filmstrip play icon, 5016x5016 RGB PNG, unchanged Owner-supplied bytes. Never redraw, crop, stretch or recolour it.
Browser/PWA derivatives are generated from it by `node scripts/generate_icons.mjs`.

LEGACY / DEPRECATED:
- `legacy/AI-Prime-Studio-Official-Logo-Master-LEGACY-2026-12-21.webp` - removed from public build bundle.
- `../icons/logo-icon.svg` - old badge artwork, no longer used by the generator.
- `../icons/playstore-512.png` and Android launcher resources are untouched by the public web asset rollout.

UPDATED 2026-12-23 (phase 2), all derived from the unchanged master, black background, no crop/stretch/redraw:
- `../logo.png` (1024x1024 RGB PNG) and `../logo.jpg` (1024x1024 JPEG): now the official logo. Served by server.ts at /logo.png, /logo.jpg and /api/branding/logo.png (legacy payment/external embeds). URLs and routing unchanged.
- `AI-Prime-Studio-Payment-Logo-256.png` (256x256 RGB PNG, image/png): upload-ready file for a LATER Owner-approved payment Merchant Dashboard branding step. Not uploaded anywhere; no provider dashboard was touched, and the production payment provider is not finalized.
- In-app header (`src/components/Logo.tsx`) shows `../icons/icon-512.png` (optimized derivative), not the 2.3 MB master.
