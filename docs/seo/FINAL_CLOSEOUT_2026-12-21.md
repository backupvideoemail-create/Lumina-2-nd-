# Final SEO closeout (2026-12-21, updated 2026-12-22)
History: first audit on main 4599d4a. The branch has since been merged with main 62b0809, 374145777 and c0e1df132d06c107c11bd6c9076091ecf56dd9dd (Cashfree PR #27). Where the first sections below say a change was only proposed, the Addendum at the end states what was actually implemented; the Addendum is authoritative.

LIVE = tested against https://ai-prime-studio.ai.studio/ on 2026-12-21 (Firecrawl with maxAge 0, PageSpeed Insights). LOCAL = static build served on localhost. NOT TESTED is stated explicitly.

## 1. Live crawl, 17 sitemap URLs (LIVE)
All 17 returned HTTP 200 with no redirect, self-canonical, robots `index, follow, max-image-preview:large`, one H1, unique title and description, valid JSON-LD. All internal links resolve to a sitemap page. Footer on every legal page links Privacy, Terms, Refund and Account deletion (checked in live raw HTML of /legal/refund-policy.html). The extra `/delete-account` link is an SPA route. Home is a JS-rendered SPA, so its link list is empty in a static crawl.
**Deployment gap:** live /faq.html still shows the pre-PR #28 H3 questions and the old etag. PR #28 is merged but NOT deployed. Live OG still points to logo.jpg.

## 2. Lighthouse Mobile
- LIVE (PSI, Lighthouse 13.8.0, 2026-12-21): Home / = Performance 57, Accessibility 90, Best Practices 77, SEO 100 (FCP 4.8 s, LCP 16.9 s, TBT 48 ms, CLS 0.013). /face-swap-video.html = 100/100/100/100 (LCP 0.8 s).
- LOCAL (static build): face-swap-video, ai-avatar-studio, ai-video-templates, ai-object-swap-video, ai-motion-transfer-video, new-year-2027 = 100/100/100/100. faq = 100 after the PR #28 heading fix.
- LOCAL 360/375/390 px: no horizontal overflow, one H1, 16 px body text on the pages checked.
- NOT TESTED live: the other 15 pages in Lighthouse; Android WebView.
- Home finding (not touched, payment area): the head loads `https://checkout.razorpay.com/v1/checkout.js` synchronously (index.html), a render-blocking third-party script; plus 2.7 MB total weight and unused CSS. Recommendation for the Primary Builder: load the checkout script only when payment starts; investigate the LCP element.

## 3A. Soft 404 (original diagnosis; implemented later, see Addendum A)
Live evidence:
| Request | Result |
|---|---|
| /this-page-does-not-exist-seo-check | 200, Home HTML (soft 404) |
| /face-swap-video (no .html) | 200, Home HTML |
| /privacy (known SPA route) | 200, Home HTML, client shows policy modal |
| /face-swap-video.html | 200, real SEO page |
| /api/templates | 200 JSON |
| /api/this-does-not-exist | 404 JSON `API_NOT_FOUND` |

Cause: production branch of server.ts serves `express.static(dist)` then `app.get('*')` returns `dist/index.html` with 200 for every non-file, non-API path. `src/App.tsx` recognises only /privacy, /privacy-policy, /terms, /terms-of-service, /refund, /refund-policy, /delete-account; anything else renders Home. `/api` already has a JSON 404 handler.

Original proposal (Owner-approved afterwards and implemented, see Addendum A): in the production `app.get('*')`, lowercase and strip trailing slashes; if the path is `/` or one of the 7 SPA routes above, send index.html with 200; otherwise send index.html (or a small page) with status 404 and `X-Robots-Tag: noindex`. Keep static files, `/api` handling and assetlinks unchanged. Option: redirect `/face-swap-video` to `/face-swap-video.html` with 301 for the 17 known SEO slugs.
Regression matrix: API 200/404 JSON; the 8 SPA paths (incl. trailing slash and uppercase) 200; 17 SEO pages 200; assets (sw.js, manifest.webmanifest, /.well-known/assetlinks.json, google*.html, sitemap.xml, robots.txt, logo, og-image.jpg) 200 with correct type; unknown URLs 404; Android WebView and deep links open the app; any future SPA route added to the allowlist.

## 3B. Viewport
App-owned: index.html line 5 `width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover` (the only viewport tag in the repo). Host-injected: a second tag `user-scalable=no,width=device-width,initial-scale=1,maximum-scale=1` appears in the live HTML and nowhere in the repo, so the AI Studio host adds it. Lighthouse `meta-viewport` fails because of user-scalable=no.
Proposal (NOT applied, Home layout and app behaviour need Owner approval): change the app tag to `width=device-width, initial-scale=1, viewport-fit=cover`. The host tag would still block zoom, so the Owner should ask the Primary Builder/host how to remove it. The 17 SEO pages already use `width=device-width, initial-scale=1`.

## 3C. OG image (superseded by Addendum B)
The first OG image was built from logo.jpg and has been REPLACED by an image built from the official logo master (Addendum B). logo.jpg and logo.png are untouched. index.html and the 16 generated pages now use og-image.jpg with width, height, alt and `twitter:card=summary_large_image`. Effective only after deployment; link-preview tools may cache the old image.

## 4. Search Console and GA4 (original findings)
- Search Console (Markifact connection `ai.prime.studio.pro@gmail.com`): property accessible, Performance report empty on 2026-12-21. No extra access required. Do not resubmit the sitemap or retry Request Indexing. When data appears, export Queries and Pages (India, 28 days).
- GA4: no property was configured when first checked. The Owner has since created one; the code is deferred, see Addendum C.

---
# Addendum (Owner-approved implementation; branch merged with main c0e1df132d06c107c11bd6c9076091ecf56dd9dd)

## A. Soft 404: IMPLEMENTED (server.ts production fallback only; Cashfree and Razorpay code from main untouched)
After merging the Cashfree PR #27 into this branch, `git diff origin/main -- server.ts` contains only the production `app.get('*')` fallback hunk below.
Change: `app.get('*')` now sends index.html with 200 only for `/`, `/privacy`, `/privacy-policy`, `/terms`, `/terms-of-service`, `/refund`, `/refund-policy`, `/delete-account` (case and trailing slash normalised). An extensionless path such as `/face-swap-video` gets a 301 to `/face-swap-video.html` only when `dist/<slug>.html` exists (also `/legal/<slug>`). Everything else still shows the Home UI but returns 404 with `X-Robots-Tag: noindex`. `/api` handling, static files and the dev (Vite) branch are unchanged.
Regression run (LOCAL, `NODE_ENV=production` server on port 3099 against a fresh `vite build`, 2026-12-21):
- Home and the 7 SPA/legal routes, plus `/PRIVACY` and `/privacy/`: 200 and Home UI.
- 17 sitemap URLs: all 200. Assets: sw.js (javascript), manifest.webmanifest, robots.txt, sitemap.xml, both google*.html, og-image.jpg, logo.jpg, favicon.ico, brand logo webp: 200 with correct content types.
- Unknown `/this-page-does-not-exist-seo-check`, `/xyz/abc`, `/Face-Swap-Video`, `/missing.html`, `/assets/missing.js`: 404, `X-Robots-Tag: noindex`, Home UI.
- `/face-swap-video`, `/face-swap-video/`, `/faq`, `/legal/refund-policy`: 301 to the exact .html page.
- `/api/templates` 200 JSON; `/api/this-does-not-exist` 404 JSON `API_NOT_FOUND` (unchanged).
- `/.well-known/assetlinks.json`: 404 locally because `public/.well-known/assetlinks.json` is not in the repo (existing handler, not changed by this PR). NOT TESTED on production: confirm the file is served there before the Play release.
- NOT TESTED: Android WebView/TWA deep links, live deployment. Note `/assets/<missing>` and other genuine-unknown paths now return 404 instead of 200.

## B. Canonical logo
Master: `public/brand/AI-Prime-Studio-Official-Logo-Master.webp`, WebP 1536x1536, 53,600 bytes, SHA-256 `09973443f799f47d821039f4248710a3a67f96c2a95a94d2294a97b9dae47ee4` (verified identical before and after the copy). `public/og-image.jpg`: 1200x630, 70,418 bytes, built only by uniform contain-fit scaling (630x630, centred) on a black canvas: no redraw, crop, stretch, text or effects. The previous OG image built from logo.jpg is replaced; logo.jpg and logo.png are untouched. OG/Twitter references already point to og-image.jpg (1200x630, `summary_large_image`). Other app logo placements not changed.

## C. GA4: DEFERRED (not in this PR)
The Owner created the property (ID recorded privately in the SEO Status Notion page for a later approved task). A tag was implemented and then REMOVED from this PR: no gtag, GTM or analytics script exists in index.html or any of the 17 SEO/legal pages, and the public privacy summary makes no analytics statement. Reason: the in-app Privacy Policy has no Analytics disclosure and there is no consent-choice UI. LegalModal.tsx is not edited here. Before any future analytics task: update the in-app policy, add a consent choice, keep Enhanced Measurement "Form interactions" and "Page changes based on browser history events" off, send no personal data, and approve deployment separately. The SEO validator again fails any page containing gtag or googletagmanager. Live tracking is NOT active.

## D. Social drafts and stills
`docs/seo/social/SOCIAL_DRAFTS.md` updated in place (Medium x2, LinkedIn x3, Reddit x2, media table with alt text and crop notes). 8 privacy-cropped stills in `docs/seo/social/media/` from the Owner's recording (576x1280 source, 2x upscaled to 1152 wide; admin banners, credit amounts, balances, status bar and account details removed). The raw recording is not committed. A native HD recording is needed for sharper images. All DRAFT / UNPUBLISHED.


## Addendum 2026-12-25 — FACE-SAFE publication (PR from `main` @ `27d2ca2`)
Public safety content now reflects FACE-SAFE v1.0 (six implemented controls, LIVE-MATCH pending). Live post-deploy audit (17 URLs, OG, manifest, routing/404, Lighthouse, Search Console) is still pending an Owner deploy. Google policy pages and Search guidance were re-read on 2026-12-25 (stored copies); see `docs/PLAY_READINESS_AUDIT_2026-12-07.md` section 9.
