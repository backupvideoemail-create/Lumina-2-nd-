# Video derivative pipeline (PR #38) — additive, non-destructive

Architecture: `poster.webp -> preview_480p.mp4 -> HLS master (480p/720p) + playback_720p.mp4 fallback -> private driving_source.mp4`.

* Generation REUSES the existing production renditioner (`videoTrimmer.ensurePublicStreamingRendition` / `ensurePublicHlsAsset`, FFmpeg/FFprobe via `ffmpegBinary`). New code: `src/services/video/videoDerivatives.ts` (probe, driving-source copy, persistence planner), `MediaStorageService.getDerivedObject/putDerivedObject` (R2 `derived/<fileId>/<name>` namespace only, private, no overwrite, no delete).
* Originals are never replaced or deleted. Customer/private media (private prefixes) is excluded and HLS for it returns 403.
* Persistence flags (all OFF by default, Owner action): `VIDEO_DERIVATIVES_R2_WRITE=true` (write-through after on-demand generation), `VIDEO_DERIVATIVES_R2_READ=true` (read persisted derivative before regenerating).
* Bulk tool: `npm run video:manifest -- --templates-json <read-only export> --out manifest.json` is DRY-RUN. A real backfill needs `VIDEO_DERIVATIVES_APPLY_APPROVED=OWNER_APPROVED` + configured R2 + `--apply`, run directly in the production environment (`npx tsx scripts/video_derivative_manifest.ts ... --apply`).

## Measured locally (synthetic sources, real FFmpeg/FFprobe; NOT production videos)

| Source | Probe | Original | Poster | Preview 480p | Playback 720p | HLS total | Driving copy |
|---|---|---|---|---|---|---|---|
| vdtest_landscape_1080p60.mp4 | h264 1920x1080@60 | 6.03 MB | 9.4 KB | 572 KB (9.5%) | 1233 KB | 1.89 MB | yes |
| vdtest_vertical_720p30.mp4 | h264 720x1280@30 | 1.93 MB | 23.8 KB | 592 KB (30.8%) | 1290 KB | 1.97 MB | reuse original |
| vdtest_yuv444_noaudio.mp4 | h264 1280x720@30 | 1.86 MB | 9.9 KB | 426 KB (22.9%) | 979 KB | 1.47 MB | yes |

Verified by `npm run test:video-derivatives` (52 checks): FFprobe inventory; preview long edge <= 854, H.264/yuv420p, <= 30 fps; 720p fallback <= 1280; duration preserved; originals byte-identical; HLS master lists 480p+720p; real-app HTTP 200/206 with `Content-Range` on 480p and 720p MP4; HLS master/variant/segment; poster WebP; private media blocked; slow network -> 480p, stable network -> 720p; dry-run writes nothing; apply is idempotent; Home autoplay/muted/loop code untouched.

## Not done / needs the Owner
* No production video inventory was possible from this sandbox (no Firestore/R2 access by design). Run the dry-run manifest against a read-only template export, review it, then decide on any apply.
* No R2 write, no Firestore migration, no deployment was performed.
* Real Android WebView HLS/MP4 playback is NOT TESTED here.
