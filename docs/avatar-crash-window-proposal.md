# AI Avatar Mode A — Crash-Window Analysis & Read-Only Proposal (Window 1)

Status: **PROPOSAL ONLY — NOT IMPLEMENTED. Needs Owner approval before any Wallet change.**
Base: `main` @ `3318398ce544b09157b06ec7a6cca893687aea54`
Scope of evidence: isolated mock tests only (`scripts/verify_avatar_batch2.ts`, TEST 17). No live Firestore, no WaveSpeed, no real wallet.

## 1. Sequence under review (server.ts, `POST /api/ai-avatar/generate`)

```
claimOrJoinAvatarIdempotency  ->  reserveCredits(genId)  ->  addGenerationAsync  ->  bindAvatarIdempotencyGeneration  ->  provider POST  ->  save prediction id
```

`genId` is `gen_av_<Date.now()>_<random>`: **new for every leader attempt**.
`reserveCredits(..., refId)` is idempotent by `referenceId`, so a stable reference *would* make a re-reservation a no-op.

## 2. Result per crash window (process killed at that point)

| # | Crash point | Same-key retry result (tested) | Double reservation? | Second provider POST? | Status |
|---|-------------|--------------------------------|---------------------|-----------------------|--------|
| 1 | after `reserveCredits`, before `addGenerationAsync` | lease expires, new leader, **new genId, new reservation**, new job | **YES (observed: 2 reservation txs, +12 credits on retry)** | No (first POST never happened) | **OPEN GAP** |
| 2 | after Generation saved, before bind | dup-query by `(userId, idempotencyKey)` finds the saved Generation, returns it | No | No | Covered (test 17.3) |
| 3 | after bind, before provider POST | retry returns the bound Generation | No | No | Covered (test 17.2a) |
| 4 | after provider POST, before saving prediction id | same as 3 | No | No | Covered (test 17.2a) |

### Defect found and fixed in this PR (windows 2, 3, 4)
`advanceGenerationIfNeeded` auto-failed + **refunded** any `processing` job older than 5 minutes with no provider handle. For Avatar `DISPATCHING` jobs that is unsafe: in window 4 a paid provider job may exist, the customer was refunded, and the following same-key retry was allowed (`ALLOW_RETRY`) and sent a **second provider POST** (reproduced before the fix: `advanceStatus=failed refundStatus=refunded retry=200 submitPosts=1`).
Fix (server.ts only, Avatar `workflow === 'AVATAR_LIP_SYNC'` and `submissionState === 'DISPATCHING'` only; FaceSwap untouched): mark `SUBMISSION_UNKNOWN`, no refund, no resubmit; existing Admin `reconcile-unknown` flow decides. No Wallet function was changed.

## 3. Window 1 — why it is not fixed here

Closing it requires a stable, attempt-scoped Generation id / reservation reference that survives the leader's death, so a takeover leader re-uses the same reference (the existing `reserveCredits` idempotency then makes it a no-op). That means:
1. persisting the intended `genId` (and an attempt counter) on the idempotency lock **before** `reserveCredits` (lock schema + coordinator change), and
2. changing what a takeover leader does with a reservation that has no Generation (create the Generation for the existing reservation instead of reserving again).

This changes Wallet reservation ordering / authoritative reservation behaviour, which the task forbids doing without Owner approval. A simple "genId = hash(lockId)" is **not safe**: after a definitive failure + refund, a retry would reuse the same reference, `reserveCredits` would see the old transaction and "succeed" without deducting (free generation). An attempt counter is required.

## 4. Proposed design (for Owner/Manager review)

1. Add `attempt: number` and `plannedGenerationId: string` to `AiAvatarIdempotencyLock`.
2. In the same Firestore transaction that creates/takes over the lock, set `plannedGenerationId = gen_av_<hash(lockId)>_<attempt>` (attempt increments only after a definitive refunded failure).
3. Leader uses `plannedGenerationId` for `reserveCredits`, `addGenerationAsync` and the Generation id.
4. Takeover leader, before reserving: look for a reservation tx with that reference. If one exists and no Generation exists, create the Generation for it and continue (no new reservation). If a Generation exists, return it.
5. Provider POST stays single-shot; ambiguity stays `SUBMISSION_UNKNOWN`.
6. Tests: kill-after-reserve (window 1) must show exactly 1 reservation tx and at most 1 provider POST after takeover; refunded-failure retry must show a new attempt reference and a real deduction.

Cost: no new service, no new fixed cost. Risk: touches the lock schema and takeover path (high-value, protected area) — implement only after Owner approval, in a separate PR, with the Wallet owner reviewing.

## 5. Interim risk if window 1 is left open
Requires a process crash in the short interval between reservation and Generation save (two Firestore calls) **and** a same-key retry after the 90 s lease. Impact: customer is charged twice (one orphan reservation with no Generation). There is no provider double-POST and no revenue loss to the business. Recommended mitigation until fixed: Admin can detect it as a `generation` debit transaction whose `referenceId` has no Generation document.
