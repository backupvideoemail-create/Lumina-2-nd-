# Final SEO closeout (2026-12-21), base main 4599d4a0f71ec7bc0ef8d06a98074a936c19b478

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

## 3A. Soft 404 (diagnosis only, server.ts NOT edited)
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

Proposed minimal change (REQUIRES OWNER APPROVAL, not applied): in the production `app.get('*')`, lowercase and strip trailing slashes; if the path is `/` or one of the 7 SPA routes above, send index.html with 200; otherwise send index.html (or a small page) with status 404 and `X-Robots-Tag: noindex`. Keep static files, `/api` handling and assetlinks unchanged. Option: redirect `/face-swap-video` to `/face-swap-video.html` with 301 for the 17 known SEO slugs.
Regression matrix: API 200/404 JSON; the 8 SPA paths (incl. trailing slash and uppercase) 200; 17 SEO pages 200; assets (sw.js, manifest.webmanifest, /.well-known/assetlinks.json, google*.html, sitemap.xml, robots.txt, logo, og-image.jpg) 200 with correct type; unknown URLs 404; Android WebView and deep links open the app; any future SPA route added to the allowlist.

## 3B. Viewport
App-owned: index.html line 5 `width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover` (the only viewport tag in the repo). Host-injected: a second tag `user-scalable=no,width=device-width,initial-scale=1,maximum-scale=1` appears in the live HTML and nowhere in the repo, so the AI Studio host adds it. Lighthouse `meta-viewport` fails because of user-scalable=no.
Proposal (NOT applied, Home layout and app behaviour need Owner approval): change the app tag to `width=device-width, initial-scale=1, viewport-fit=cover`. The host tag would still block zoom, so the Owner should ask the Primary Builder/host how to remove it. The 17 SEO pages already use `width=device-width, initial-scale=1`.

## 3C. OG image (done in this PR)
New `public/og-image.jpg`, 1200x630, 59,450 bytes (progressive JPEG), built from logo.jpg (logo centred at 630x630 over a blurred, darkened copy of itself). logo.jpg (690,298 B) and logo.png untouched. index.html and the 16 generated pages now use og-image.jpg with width, height, alt and `twitter:card=summary_large_image`. Effective only after deployment; link-preview tools may cache the old image.

## 4. Search Console and GA4
- Search Console (Markifact connection `ai.prime.studio.pro@gmail.com`): property accessible, Performance report empty. No extra access required. Do not resubmit the sitemap or retry Request Indexing. When data appears, export Queries and Pages (India, 28 days) or give the same account read access.
- GA4: connection exists but no property is visible and the live Home HTML has no gtag. Measurement gap: no analytics at all. Next step (Owner): create the property himself, then supply the Measurement ID and explicit approval before any tag is added.
