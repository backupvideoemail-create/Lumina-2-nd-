# Security fix: internal Markdown files served publicly

Live check (2026-12-19): all three return HTTP 200 text/markdown from https://ai-prime-studio.ai.studio/
- /master_requirement_ledger.md (~88 KB)
- /remaining_delta_plan.md (~38 KB)
- /owner_status_tracker.md (~12 KB)

Findings (no content reproduced here): no API keys, Razorpay keys or private keys matched in a pattern scan. owner_status_tracker.md does disclose internal details: admin allowlist account names, architecture and file paths, commit hashes, protected-file hashes, a Firestore database identifier, and the list of externally blocked secrets by variable name. That is useful reconnaissance for an attacker and is not meant for customers.

Safe fix (Owner approval needed; deletes files from public/ only, copies at repo root stay):
    git rm public/master_requirement_ledger.md public/remaining_delta_plan.md public/owner_status_tracker.md
    # optional: keep a private copy under docs/internal/
    git mv owner_status_tracker.md docs/internal/ (if wanted)
Then add to .gitignore:  public/*.md
After deploy, verify each URL no longer returns the file (404 or the app shell, not text/markdown), and rotate nothing unless the Owner knows a secret was ever in those files. Also check git history if any secret was ever committed there.
Applied in this PR: the two root-duplicated files are removed from public/, owner_status_tracker.md is moved to docs/internal/, and public/*.md is gitignored. Verify live after deploy.
