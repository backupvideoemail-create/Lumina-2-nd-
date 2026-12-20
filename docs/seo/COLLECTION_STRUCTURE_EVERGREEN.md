# Evergreen video-collection SEO structure

Goal: add new templates and festivals without rewriting SEO pages. One site, one Template Manager, one catalog. No duplicate template system.

## Rules
- Hub page `/ai-video-templates.html` links to collection pages by *type* (face swap, dance/motion, cinematic/luxury, couple, object swap, seasonal). It never states a template count.
- Seasonal pages follow `/<festival>-<year>-ai-video-templates.html` (current: `new-year-2027-...`). Copy: workflow + ideas + FAQ, no template names/counts.
- New festival = copy the New Year page generator block (`/home/claude/gen/gen2.py` pattern: one `page(...)` call), add one sitemap URL and one hub link. Nothing else changes.
- Keep last year's seasonal page; update its year content before the next season instead of deleting the URL.
- Every collection page links up to the hub and across to Face Swap, Create Own and AI Avatar Studio.

## Seasonal calendar (add a page ~4-6 weeks before)
Republic Day (Jan), Holi (Mar), Eid (varies), Raksha Bandhan (Aug), Ganesh Chaturthi (Sep), Navratri/Dussehra (Oct), Diwali (Oct/Nov), Christmas / New Year (Dec). Confirm real demand in Google Trends (India) before each; trends are relative, not volume.

## Later (needs Primary Builder, outside this PR)
A dynamic `/collections/<slug>` route rendered from the existing Template Manager catalog plus sitemap generation from published collections. This touches `server.ts` / app code, so it is NOT done in PR #26.
