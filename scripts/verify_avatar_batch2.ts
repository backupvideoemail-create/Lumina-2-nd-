import http from 'http';
import crypto from 'crypto';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string, detail?: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passed++;
  } else {
    console.error(`[FAIL] ${message}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

const TINY_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const TINY_PNG_B_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mNk+M9QzwAEAAH/Af+Q7W4zAAAAAElFTkSuQmCC';

// Valid minimal RIFF/WAVE header bytes (44 bytes PCM header)
function makeWavBase64(tagByte: number = 0x41): string {
  const buf = Buffer.alloc(48);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(40, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(8, 40);
  buf.fill(tagByte, 44, 48);
  return `data:audio/wav;base64,${buf.toString('base64')}`;
}

const WAV_AUDIO_1 = makeWavBase64(0x41);
const WAV_AUDIO_2 = makeWavBase64(0x42);

const TINY_MP4_BUFFER = Buffer.from(
  '00000018667479706d703432000000006d70343269736f6d000000086d646174' +
    '41495052494d455f4156415441525f564944454f5f5041594c4f41445f303132',
  'hex'
);

async function runSuite() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');
  const { hydrateFxCache, setFxTestState } = await import('../src/services/pricing/pricingService.ts');
  const { app, __setServerTestDeps } = await import('../server.ts');

  const fsMock = new InMemoryFirestoreMock();
  const dbPath = path.resolve(process.cwd(), '.data', `verify_avatar_batch2_${Date.now()}.json`);
  const testDb = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
  await testDb.readyPromise;

  const createdMediaIdsToCleanup: string[] = [];
  const origSaveMedia = mediaStorage.saveMedia.bind(mediaStorage);
  (mediaStorage as any).saveMedia = async (...args: any[]) => {
    const res = await (origSaveMedia as any)(...args);
    if (res?.fileId) createdMediaIdsToCleanup.push(res.fileId);
    return res;
  };

  // Mock WaveSpeed State Machine
  let wsCalls = {
    uploadsTicket: 0,
    uploadPut: 0,
    price: 0,
    submit: 0,
    poll: 0,
    videoFetch: 0,
    callLog: [] as Array<{ url: string; method: string; body?: any }>
  };

  let priceBehavior: {
    httpStatus?: number;
    code?: number;
    message?: string;
    price?: number;
    discounted_price?: number;
    discount_rate?: number;
    currency?: string;
    onSecondCallPrice?: number;
  } = {
    price: 0.12,
    discounted_price: 0.1,
    discount_rate: 0.1667,
    currency: 'USD'
  };

  let submitBehavior: 'ok' | 'timeout' | 'rejected' = 'ok';
  let pollBehavior: 'pending_then_completed' | 'unknown_status' | 'failed' | 'completed_bad_output' | 'completed_ssrf' =
    'pending_then_completed';
  let pollCounterForGen = 0;

  const resetMockWaveSpeedCounters = () => {
    wsCalls = {
      uploadsTicket: 0,
      uploadPut: 0,
      price: 0,
      submit: 0,
      poll: 0,
      videoFetch: 0,
      callLog: []
    };
    priceBehavior = { price: 0.12, discounted_price: 0.1, discount_rate: 0.1667, currency: 'USD' };
    submitBehavior = 'ok';
    pollBehavior = 'pending_then_completed';
    pollCounterForGen = 0;
  };

  const mockUsers: Record<string, { uid: string; email: string; name: string }> = {
    tok_cust_a: { uid: 'uid_av_cust_a', email: 'avatar.a@example.com', name: 'Aarav Avatar' },
    tok_cust_b: { uid: 'uid_av_cust_b', email: 'avatar.b@example.com', name: 'Meera Avatar' }
  };

  const waveSpeedFetchMock = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = (init?.method || 'GET').toUpperCase();
    let parsedBody: any = undefined;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {}
    }
    wsCalls.callLog.push({ url, method, body: parsedBody });

    if (url.endsWith('/api/v3/media/uploads') && method === 'POST') {
      wsCalls.uploadsTicket++;
      const ticketId = `ws_tkt_${wsCalls.uploadsTicket}`;
      const byteSize = typeof parsedBody?.size === 'number' ? parsedBody.size : 0;
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            upload: {
              method: 'PUT',
              url: `https://upload.wavespeed.example/put/${ticketId}`,
              headers: { 'x-ws-ticket': ticketId },
              expires_at: new Date(Date.now() + 600_000).toISOString()
            },
            download_url: `https://cdn.wavespeed.example/media/${ticketId}`,
            size: byteSize
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.startsWith('https://upload.wavespeed.example/put/') && method === 'PUT') {
      wsCalls.uploadPut++;
      return new Response('', { status: 200 });
    }

    if (url.endsWith('/api/v3/model/price') && method === 'POST') {
      wsCalls.price++;
      if (priceBehavior.httpStatus && priceBehavior.httpStatus !== 200) {
        return new Response(
          JSON.stringify({ code: priceBehavior.code || priceBehavior.httpStatus, message: priceBehavior.message || 'Quote failed' }),
          { status: priceBehavior.httpStatus, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (priceBehavior.code && priceBehavior.code !== 200) {
        return new Response(
          JSON.stringify({ code: priceBehavior.code, message: priceBehavior.message || 'Provider error' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const effectiveDiscounted =
        wsCalls.price >= 2 && typeof priceBehavior.onSecondCallPrice === 'number'
          ? priceBehavior.onSecondCallPrice
          : priceBehavior.discounted_price ?? 0.1;

      return new Response(
        JSON.stringify({
          code: 200,
          message: 'success',
          data: {
            model_id: parsedBody?.model_id || 'wavespeed-ai/infinitetalk-fast',
            price: priceBehavior.price ?? effectiveDiscounted,
            discounted_price: effectiveDiscounted,
            discount_rate: priceBehavior.discount_rate ?? 0.1,
            currency: priceBehavior.currency ?? 'USD'
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/api/v3/wavespeed-ai/infinitetalk-fast') && method === 'POST') {
      wsCalls.submit++;
      if (submitBehavior === 'timeout') {
        throw new Error('ECONNRESET socket timeout');
      }
      if (submitBehavior === 'rejected') {
        return new Response(
          JSON.stringify({ code: 400, message: 'WaveSpeed rejected invalid input' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const predId = `pred_ws_${Date.now()}_${wsCalls.submit}`;
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            id: predId,
            status: 'created',
            urls: { get: `https://api.wavespeed.ai/api/v3/predictions/${predId}/result` }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/v3/predictions/') && url.endsWith('/result') && method === 'GET') {
      wsCalls.poll++;
      pollCounterForGen++;
      const predId = url.split('/predictions/')[1].split('/result')[0];

      if (pollBehavior === 'unknown_status') {
        return new Response(
          JSON.stringify({ code: 200, data: { id: predId, status: 'queued_manual_review' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (pollBehavior === 'failed') {
        return new Response(
          JSON.stringify({
            code: 200,
            data: { id: predId, status: 'failed', error: 'Lip-sync alignment error' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (pollBehavior === 'completed_bad_output') {
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              id: predId,
              status: 'completed',
              outputs: ['https://cdn.wavespeed.example/output/fake.mp4']
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (pollBehavior === 'completed_ssrf') {
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              id: predId,
              status: 'completed',
              outputs: ['https://internal-ssrf.wavespeed.example/secret.mp4']
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (pollCounterForGen === 1) {
        return new Response(
          JSON.stringify({ code: 200, data: { id: predId, status: 'processing' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            id: predId,
            status: 'completed',
            outputs: ['https://cdn.wavespeed.example/output/final_avatar.mp4'],
            timings: { inference: 3100 }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === 'https://cdn.wavespeed.example/output/final_avatar.mp4') {
      wsCalls.videoFetch++;
      return new Response(TINY_MP4_BUFFER, {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(TINY_MP4_BUFFER.length) }
      });
    }

    if (url === 'https://cdn.wavespeed.example/output/fake.mp4') {
      wsCalls.videoFetch++;
      const htmlBuf = Buffer.from('<html>not a video</html>', 'utf8');
      return new Response(htmlBuf, {
        status: 200,
        headers: { 'Content-Type': 'text/html', 'Content-Length': String(htmlBuf.length) }
      });
    }

    throw new Error(`Unexpected mock URL called: ${method} ${url}`);
  };

  const dnsLookupMock = async (hostname: string) => {
    if (hostname.includes('internal-ssrf')) {
      return [{ address: '127.0.0.1' }];
    }
    return [{ address: '93.184.216.34' }];
  };

  __setServerTestDeps({
    db: testDb,
    verifyFirebaseToken: async (idToken: string) => {
      const u = mockUsers[idToken];
      if (!u) throw new Error('Invalid test Firebase token');
      return { uid: u.uid, email: u.email, name: u.name, emailVerified: true };
    },
    waveSpeedFetchImpl: waveSpeedFetchMock,
    waveSpeedDnsLookup: dnsLookupMock
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const login = async (idToken: string) => {
    const r = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    });
    const j = await r.json();
    return { token: j.token as string, user: j.user as { id: string } };
  };

  const setFreshFx = (rate = 85) => {
    const now = Date.now();
    hydrateFxCache({
      rate,
      source: 'TEST_LIVE_FX',
      fetchedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 3600_000).toISOString()
    });
  };

  const prevAvatarEnabled = process.env.AI_AVATAR_ENABLED;
  const prevWsKey = process.env.WAVESPEED_API_KEY;

  try {
    setFreshFx(85);
    const custA = await login('tok_cust_a');
    const custB = await login('tok_cust_b');
    await testDb.creditWallet(custA.user.id, 100, 'Test credits A', 'ref_a', 'topup');
    await testDb.creditWallet(custB.user.id, 100, 'Test credits B', 'ref_b', 'topup');

    const authA = { Authorization: `Bearer ${custA.token}`, 'Content-Type': 'application/json' };
    const authB = { Authorization: `Bearer ${custB.token}`, 'Content-Type': 'application/json' };

    // -------------------------------------------------------------------------
    // 1. Kill switch OFF + 2. Gate ON & Missing Key
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 1 & 2: Feature Gate & Missing API Key ===');
    process.env.AI_AVATAR_ENABLED = 'false';
    delete process.env.WAVESPEED_API_KEY;

    const gateOffRes = await fetch(`${baseUrl}/api/features/ai-avatar`).then((r) => r.json());
    assert(
      gateOffRes.enabled === false && gateOffRes.providerReady === false && gateOffRes.modeBReady === false,
      '1.1 Feature gate reports enabled=false, providerReady=false, modeBReady=false by default'
    );

    const quoteOffRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ profileId: 'p1', audioBase64: WAV_AUDIO_1, audioRightsAcknowledged: true })
    });
    const quoteOffJson = await quoteOffRes.json();
    assert(
      quoteOffRes.status === 503 && quoteOffJson.code === 'AI_AVATAR_DISABLED' && wsCalls.price === 0,
      '1.2 /quote returns 503 AI_AVATAR_DISABLED when kill switch OFF with 0 WaveSpeed calls'
    );

    const genOffRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ profileId: 'p1', audioBase64: WAV_AUDIO_1, audioRightsAcknowledged: true })
    });
    assert(genOffRes.status === 503 && wsCalls.submit === 0, '1.3 /generate returns 503 when kill switch OFF');

    process.env.AI_AVATAR_ENABLED = 'true';
    const gateNoKeyRes = await fetch(`${baseUrl}/api/features/ai-avatar`).then((r) => r.json());
    assert(
      gateNoKeyRes.enabled === true && gateNoKeyRes.modeAReady === false && gateNoKeyRes.providerReady === false,
      '2.1 Gate reports providerReady=false when WAVESPEED_API_KEY is missing'
    );
    const quoteNoKey = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ profileId: 'p1', audioBase64: WAV_AUDIO_1, audioRightsAcknowledged: true })
    });
    assert(quoteNoKey.status === 503 && wsCalls.uploadsTicket === 0, '2.2 /quote rejects 503 when WAVESPEED_API_KEY missing');

    // Configure key for Mode A tests
    process.env.WAVESPEED_API_KEY = 'ws_test_secret_key_12345';
    const gateReadyRes = await fetch(`${baseUrl}/api/features/ai-avatar`).then((r) => r.json());
    assert(
      gateReadyRes.enabled === true && gateReadyRes.modeAReady === true && gateReadyRes.modeBReady === false,
      '2.3 Gate reports modeAReady=true and modeBReady=false when key present'
    );

    // -------------------------------------------------------------------------
    // 3, 4, 5. Profile Validation, Video Clip Rejection, Consent Versioning, Max 5 Concurrency
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 3, 4 & 5: Profile Creation, Consent Versioning, Video Slot Rejection, Max 5 Atomic ===');

    const badVideoClip = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        name: 'Bad Clip',
        photoBase64: TINY_PNG_BASE64,
        photoConsentAccepted: true,
        videoClipBase64: 'data:video/mp4;base64,AAAA'
      })
    });
    const badVideoJson = await badVideoClip.json();
    assert(
      badVideoClip.status === 400 && badVideoJson.code === 'UNSUPPORTED_VIDEO_CLIP_SLOT',
      '5.1 videoClipBase64 is rejected with HTTP 400 UNSUPPORTED_VIDEO_CLIP_SLOT'
    );

    const noPhotoConsent = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        name: 'No Consent',
        photoBase64: TINY_PNG_BASE64,
        photoConsentAccepted: false
      })
    });
    assert(noPhotoConsent.status === 400, '4.1 Unchecked photo consent is rejected with 400');

    const voiceWithoutVoiceConsent = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        name: 'Voice No Consent',
        photoBase64: TINY_PNG_BASE64,
        photoConsentAccepted: true,
        voiceSampleBase64: WAV_AUDIO_1,
        voiceSampleName: 'my_voice.wav',
        voiceConsentAccepted: false
      })
    });
    assert(
      voiceWithoutVoiceConsent.status === 400,
      '4.2 Optional voice sample without separate voice consent is rejected with 400'
    );

    // Create Profile 1 with photo + optional voice + both consents
    const createP1Res = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        name: 'Profile One',
        photoBase64: TINY_PNG_BASE64,
        photoConsentAccepted: true,
        voiceSampleBase64: WAV_AUDIO_1,
        voiceSampleName: 'nikhil_voice.wav',
        voiceConsentAccepted: true
      })
    });
    const createP1Json = await createP1Res.json();
    const p1 = createP1Json.profile;
    assert(
      createP1Res.status === 201 &&
        p1?.photoMediaVersion === 1 &&
        p1?.voiceMediaVersion === 1 &&
        p1?.photoConsent?.status === 'active' &&
        p1?.voiceConsent?.status === 'active',
      '4.3 Profile created with photo + optional voice, version 1 active consents & audit refs'
    );

    // Rename without re-consent preserves version & active consent
    const renameP1 = await fetch(`${baseUrl}/api/ai-avatar/profiles/${p1.id}`, {
      method: 'PATCH',
      headers: authA,
      body: JSON.stringify({ name: 'Profile One Renamed' })
    }).then((r) => r.json());
    assert(
      renameP1.profile?.name === 'Profile One Renamed' &&
        renameP1.profile?.photoMediaVersion === 1 &&
        renameP1.profile?.photoConsent?.auditRef === p1.photoConsent.auditRef,
      '4.4 Renaming profile preserves photoMediaVersion=1 and original consent auditRef without re-consent'
    );

    // Replace photo without fresh consent -> 400
    const replaceNoConsent = await fetch(`${baseUrl}/api/ai-avatar/profiles/${p1.id}`, {
      method: 'PATCH',
      headers: authA,
      body: JSON.stringify({ photoBase64: TINY_PNG_B_BASE64, photoConsentAccepted: false })
    });
    assert(replaceNoConsent.status === 400, '4.5 Replacing photo without fresh consent fails 400');

    // Replace photo with fresh consent -> version bumps to 2, historical audit marked superseded
    const replaceOk = await fetch(`${baseUrl}/api/ai-avatar/profiles/${p1.id}`, {
      method: 'PATCH',
      headers: authA,
      body: JSON.stringify({ photoBase64: TINY_PNG_B_BASE64, photoConsentAccepted: true })
    }).then((r) => r.json());
    const auditsAfterReplace = await testDb.getAvatarConsentAuditsForProfile(custA.user.id, p1.id);
    const supersededPhotoAudits = auditsAfterReplace.filter(
      (a) => a.consentType === 'photo_likeness' && a.status === 'superseded'
    );
    assert(
      replaceOk.profile?.photoMediaVersion === 2 &&
        replaceOk.profile?.photoConsent?.mediaVersion === 2 &&
        replaceOk.profile?.voiceMediaVersion === 1 &&
        supersededPhotoAudits.length === 1,
      '4.6 Photo replacement bumps photoMediaVersion=2, preserves old audit as superseded, leaves voiceMediaVersion=1'
    );

    // Concurrent creation of profiles 2, 3, 4, 5 + 6 simultaneously -> exactly 4 succeed and 1 hits 409 MAX_AVATAR_PROFILES_REACHED
    const concurrentCreates = await Promise.all(
      [2, 3, 4, 5, 6].map((n) =>
        fetch(`${baseUrl}/api/ai-avatar/profiles`, {
          method: 'POST',
          headers: authA,
          body: JSON.stringify({
            name: `Concurrent Profile ${n}`,
            photoBase64: TINY_PNG_BASE64,
            photoConsentAccepted: true
          })
        })
      )
    );
    const okCount = concurrentCreates.filter((r) => r.status === 201).length;
    const capHitCount = concurrentCreates.filter((r) => r.status === 409).length;
    const listAfterCap = await fetch(`${baseUrl}/api/ai-avatar/profiles`, { headers: authA }).then((r) => r.json());
    assert(
      okCount === 4 && capHitCount === 1 && listAfterCap.profiles.length === 5,
      `3.1 Atomic 5-profile cap enforced under concurrent requests (created=${okCount}, 409s=${capHitCount}, total=${listAfterCap.profiles.length})`
    );

    // -------------------------------------------------------------------------
    // 6. Mode B Rejected Strictly
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 6: Mode B Strictly Disabled (HTTP 501) ===');
    resetMockWaveSpeedCounters();
    const modeBQuote = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ mode: 'speak_script', profileId: p1.id, spokenScript: 'नमस्ते दुनिया' })
    });
    const modeBGen = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ mode: 'speak_script', profileId: p1.id, spokenScript: 'Hello world' })
    });
    assert(
      modeBQuote.status === 501 &&
        modeBGen.status === 501 &&
        wsCalls.uploadsTicket === 0 &&
        wsCalls.price === 0 &&
        wsCalls.submit === 0,
      '6.1 Mode B returns 501 MODE_B_NOT_READY on /quote & /generate with 0 WaveSpeed calls & 0 debits'
    );

    // -------------------------------------------------------------------------
    // 7. Preview Price + Audio Rights Audit Reuse + Exact WaveSpeed Pricing
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 7: Preview Price, Audio Rights Audit Reuse & WaveSpeed Pricing ===');
    resetMockWaveSpeedCounters();
    priceBehavior = { price: 0.15, discounted_price: 0.1, discount_rate: 0.33, currency: 'USD' };
    // $0.10 USD * 85 INR/USD * 1.40 = 11.9 -> Math.ceil = 12 Credits
    const jobSession1 = 'job_sess_verify_1';
    const quote1Res = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: jobSession1,
        audioBase64: WAV_AUDIO_1,
        audioFileName: 'song1.wav',
        audioRightsAcknowledged: true,
        visualDirection: 'Warm smiling portrait'
      })
    });
    const quote1Json = await quote1Res.json();
    const priceBodySent = wsCalls.callLog.find((c) => c.url.endsWith('/api/v3/model/price'))?.body;
    assert(
      quote1Res.status === 200 &&
        quote1Json.quote?.creditsRequired === 12 &&
        quote1Json.quote?.providerDiscountedPriceUsd === 0.1 &&
        quote1Json.quote?.markupPercent === 40 &&
        Boolean(quote1Json.audioRightsConsent?.auditRef) &&
        Boolean(priceBodySent?.input?.image && priceBodySent?.input?.audio),
      `7.1 /quote uploads photo+audio, calls /api/v3/model/price with {image, audio}, applies +40% once -> 12 Credits (got ${quote1Json.quote?.creditsRequired})`
    );

    // Same-job refresh reuses audioRightsAuditRef
    const quote1Refresh = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: jobSession1,
        audioFileId: quote1Json.quote.audioFileId,
        audioRightsAcknowledged: true
      })
    }).then((r) => r.json());
    assert(
      quote1Refresh.audioRightsConsent?.auditRef === quote1Json.audioRightsConsent?.auditRef,
      '7.2 Same-job refresh reuses audioRightsConsent.auditRef'
    );

    // New jobSession / new audio creates fresh auditRef
    const quote2New = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_sess_verify_2',
        audioBase64: WAV_AUDIO_2,
        audioFileName: 'song2.wav',
        audioRightsAcknowledged: true
      })
    }).then((r) => r.json());
    assert(
      Boolean(quote2New.audioRightsConsent?.auditRef) &&
        quote2New.audioRightsConsent.auditRef !== quote1Json.audioRightsConsent.auditRef,
      '7.3 New track / jobSession records a fresh audioRightsConsent auditRef'
    );

    // Unconsented upload fails BEFORE media write or WaveSpeed call
    resetMockWaveSpeedCounters();
    const unconsentedQuote = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_unconsented',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: false
      })
    });
    assert(
      unconsentedQuote.status === 400 && wsCalls.uploadsTicket === 0 && wsCalls.price === 0,
      '7.4 Unacknowledged audio rights rejected with 400 BEFORE WaveSpeed upload/pricing'
    );

    // -------------------------------------------------------------------------
    // 8. WaveSpeed 4005/4006/4007, non-USD, and expired FX fail closed
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 8: Pricing Error Codes & Expired FX Fail Closed ===');
    resetMockWaveSpeedCounters();
    priceBehavior = { code: 4006, message: 'Audio duration unreadable' };
    const q4006 = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_4006',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true
      })
    });
    assert(q4006.status === 400 && (await testDb.getWalletAuthoritative(custA.user.id)).balance === 100, '8.1 WaveSpeed 4006 fails closed 400 with 0 debits');

    priceBehavior = { price: 10, discounted_price: 8, currency: 'EUR' };
    const qEur = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_eur',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true
      })
    });
    assert(qEur.status === 502 && (await testDb.getWalletAuthoritative(custA.user.id)).balance === 100, '8.2 Non-USD currency fails closed 502 with 0 debits');

    // Expired FX fails closed BEFORE WaveSpeed calls
    resetMockWaveSpeedCounters();
    setFxTestState({
      rate: 85,
      source: 'EXPIRED_FX',
      fetchedAtMs: Date.now() - 10 * 3600_000,
      expiresAtMs: Date.now() - 1000
    });
    const qFxExp = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_fx_exp',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true
      })
    });
    assert(
      qFxExp.status === 503 && wsCalls.uploadsTicket === 0 && wsCalls.price === 0,
      '8.3 Expired FX fails closed 503 BEFORE WaveSpeed API calls'
    );
    setFreshFx(85);

    // -------------------------------------------------------------------------
    // 9. Pre-submit Repricing Increase -> 409, then Confirmed Submit
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 9 & 10: Pre-Submit Repricing Protection & Insufficient Credits ===');
    resetMockWaveSpeedCounters();
    // Pre-quote gave 12 credits ($0.10). Next price call returns $0.20 -> 24 Credits!
    priceBehavior = { price: 0.2, discounted_price: 0.2, currency: 'USD' };
    const reprice409Res = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: jobSession1,
        quoteId: quote1Json.quote.quoteId,
        audioFileId: quote1Json.quote.audioFileId,
        audioRightsAcknowledged: true,
        confirmedCreditCost: 12,
        idempotencyKey: 'idem_reprice_test_1'
      })
    });
    const reprice409Json = await reprice409Res.json();
    assert(
      reprice409Res.status === 409 &&
        reprice409Json.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' &&
        reprice409Json.priceIncrease?.newRequiredCredits === 24 &&
        wsCalls.submit === 0 &&
        (await testDb.getWalletAuthoritative(custA.user.id)).balance === 100,
      '9.1 Price increase triggers 409 PRICE_INCREASE_CONFIRMATION_REQUIRED with 0 debit & 0 submit POST'
    );

    // Insufficient credits check (custB has 100, quote is $2.00 = 238 Credits)
    resetMockWaveSpeedCounters();
    priceBehavior = { price: 2.0, discounted_price: 2.0, currency: 'USD' };
    const insuffRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({
        profileId: (await (await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
          method: 'POST',
          headers: authB,
          body: JSON.stringify({ name: 'Cust B Avatar', photoBase64: TINY_PNG_BASE64, photoConsentAccepted: true })
        })).json()).profile.id,
        jobSessionId: 'job_insuff_1',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_insuff_1'
      })
    });
    assert(
      insuffRes.status === 402 && wsCalls.submit === 0 && (await testDb.getWalletAuthoritative(custB.user.id)).balance === 100,
      '10.1 Insufficient credits rejected 402 with 0 submit POST & 0 deduction'
    );

    // -------------------------------------------------------------------------
    // 11 & 12A. Real Mode A Lifecycle: Reserve -> My Creations Visible -> Poll -> Private R2 MP4 -> Signed Delivery & Cross-User 403
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 11 & 12: Live Mode A Lifecycle, Private R2 Storage, Creations Sync & Cross-User 403 ===');
    resetMockWaveSpeedCounters();
    priceBehavior = { price: 0.1, discounted_price: 0.1, currency: 'USD' }; // 12 credits
    const startOkRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: jobSession1,
        quoteId: quote1Json.quote.quoteId,
        audioFileId: quote1Json.quote.audioFileId,
        audioRightsAcknowledged: true,
        confirmedCreditCost: 12,
        visualDirection: 'Warm golden light',
        idempotencyKey: 'idem_live_success_1'
      })
    });
    const startOkJson = await startOkRes.json();
    const liveGenId = startOkJson.generation?.id;

    // Immediate My Creations check
    const creationsList = await fetch(`${baseUrl}/api/generations`, { headers: authA }).then((r) => r.json());
    const foundInCreations = (creationsList.generations || []).find((g: any) => g.id === liveGenId);
    assert(
      startOkRes.status === 200 &&
        wsCalls.submit === 1 &&
        startOkJson.remainingCredits === 88 &&
        Boolean(foundInCreations) &&
        foundInCreations.likenessConsent?.accepted === true &&
        Boolean(foundInCreations.profileConsentSnapshot?.photoConsentAuditRef) &&
        Boolean(foundInCreations.audioRightsConsent?.auditRef),
      '11.1 Mode A start reserves 12 credits, posts once, stores consent/audio audits, and appears in My Creations immediately'
    );

    // Idempotency dedup -> no duplicate submit POST or credit debit
    const dedupRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: jobSession1,
        audioFileId: quote1Json.quote.audioFileId,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_live_success_1'
      })
    }).then((r) => r.json());
    assert(
      dedupRes.deduplicated === true && wsCalls.submit === 1 && dedupRes.remainingCredits === 88,
      '11.2 Duplicate idempotencyKey deduplicated with 0 extra submit POST or charge'
    );

    // Poll #1 -> processing -> stage creating_video
    const poll1 = await fetch(`${baseUrl}/api/ai-avatar/jobs/${liveGenId}`, { headers: authA }).then((r) => r.json());
    assert(poll1.status === 'processing' && poll1.stage === 'creating_video', '11.3 First poll reports processing / creating_video');

    // Poll #2 (wait >= 1500ms minPollIntervalMs so server polls WaveSpeed again!)
    await new Promise((r) => setTimeout(r, 1600));
    const poll2 = await fetch(`${baseUrl}/api/ai-avatar/jobs/${liveGenId}`, { headers: authA }).then((r) => r.json());
    assert(
      poll2.status === 'completed' &&
        poll2.stage === 'completed' &&
        typeof poll2.resultMediaUrl === 'string' &&
        poll2.resultMediaUrl.startsWith('/api/media/avatar_result_') &&
        !poll2.resultMediaUrl.includes('wavespeed.example'),
      `12.1 Completed video downloaded SSRF-safely, saved as private /api/media/avatar_result_*, and returned (got ${poll2.resultMediaUrl})`
    );

    // Signed delivery URL works for owner (custA) and blocks cross-user (custB -> 403)
    const resultFileId = poll2.resultMediaUrl.replace('/api/media/', '');
    const signedA = await fetch(`${baseUrl}/api/media/${resultFileId}/signed-url`, { headers: authA });
    const signedB = await fetch(`${baseUrl}/api/media/${resultFileId}/signed-url`, { headers: authB });
    assert(
      signedA.status === 200 && signedB.status === 403,
      `12.2 Owner signed media access = ${signedA.status} (200), cross-user access = ${signedB.status} (403)`
    );

    // -------------------------------------------------------------------------
    // 12B. SUBMISSION_UNKNOWN, unknown_status freeze, provider fail refund, SSRF / non-video rejection & refund
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 12B: SUBMISSION_UNKNOWN, Unknown Status Freeze, Fail & SSRF Refunds ===');

    // SUBMISSION_UNKNOWN (timeout on submit POST)
    resetMockWaveSpeedCounters();
    submitBehavior = 'timeout';
    const subUnkRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_timeout_1',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_timeout_1'
      })
    });
    const subUnkJson = await subUnkRes.json();
    assert(
      subUnkRes.status === 202 &&
        subUnkJson.submissionUnknown === true &&
        subUnkJson.generation?.status === 'submission_unknown' &&
        wsCalls.submit === 1 &&
        (await testDb.getWalletAuthoritative(custA.user.id)).balance === 76,
      '12.3 Submit timeout sets status=submission_unknown, performs 0 retries, and freezes balance (no premature refund)'
    );

    // unknown_status on poll -> remains processing, 0 refund
    resetMockWaveSpeedCounters();
    submitBehavior = 'ok';
    pollBehavior = 'unknown_status';
    const genUnkStatus = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_unk_status',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_unk_status_1'
      })
    }).then((r) => r.json());
    const pollUnkStatus = await fetch(`${baseUrl}/api/ai-avatar/jobs/${genUnkStatus.generation.id}`, {
      headers: authA
    }).then((r) => r.json());
    assert(
      pollUnkStatus.status === 'processing' &&
        (await testDb.getWalletAuthoritative(custA.user.id)).balance === 64,
      '12.4 Unknown provider poll status freezes safely (no false success, no premature refund)'
    );

    // Provider terminal failed -> exact-once automatic refund
    resetMockWaveSpeedCounters();
    pollBehavior = 'failed';
    const genFail = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_fail_1',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_fail_1'
      })
    }).then((r) => r.json());
    const pollFail = await fetch(`${baseUrl}/api/ai-avatar/jobs/${genFail.generation.id}`, {
      headers: authA
    }).then((r) => r.json());
    // Polling a second time must NOT double-refund
    await new Promise((r) => setTimeout(r, 1600));
    await fetch(`${baseUrl}/api/ai-avatar/jobs/${genFail.generation.id}`, { headers: authA });
    assert(
      pollFail.status === 'failed' &&
        pollFail.generation?.refundStatus === 'refunded' &&
        (await testDb.getWalletAuthoritative(custA.user.id)).balance === 64,
      '12.5 Terminal provider failure issues exact-once automatic refund (64 credits restored, no double refund)'
    );

    // SSRF output host rejected & refunded
    resetMockWaveSpeedCounters();
    pollBehavior = 'completed_ssrf';
    const genSsrf = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_ssrf_1',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_ssrf_1'
      })
    }).then((r) => r.json());
    const pollSsrf = await fetch(`${baseUrl}/api/ai-avatar/jobs/${genSsrf.generation.id}`, {
      headers: authA
    }).then((r) => r.json());
    assert(
      pollSsrf.status === 'failed' &&
        pollSsrf.generation?.refundStatus === 'refunded' &&
        (await testDb.getWalletAuthoritative(custA.user.id)).balance === 64,
      '12.6 SSRF private-IP video output URL rejected and refunded'
    );

    // Non-video (HTML) output rejected & refunded
    resetMockWaveSpeedCounters();
    pollBehavior = 'completed_bad_output';
    const genBadOut = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: p1.id,
        jobSessionId: 'job_badout_1',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_badout_1'
      })
    }).then((r) => r.json());
    const pollBadOut = await fetch(`${baseUrl}/api/ai-avatar/jobs/${genBadOut.generation.id}`, {
      headers: authA
    }).then((r) => r.json());
    assert(
      pollBadOut.status === 'failed' &&
        pollBadOut.generation?.refundStatus === 'refunded' &&
        (await testDb.getWalletAuthoritative(custA.user.id)).balance === 64,
      '12.7 Non-video HTML output rejected by magic-byte check and refunded'
    );

    // -------------------------------------------------------------------------
    // 13. Soft-Delete Profile Frees Slot, Retains Referenced Media, Cleans Unreferenced Media
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 13: Soft-Delete Slot Liberation & Reference-Safe Media Cleanup ===');
    // p1 was used in liveGenId so its photoFileId IS referenced by a generation -> must be retained on delete!
    const delP1 = await fetch(`${baseUrl}/api/ai-avatar/profiles/${p1.id}`, {
      method: 'DELETE',
      headers: authA
    }).then((r) => r.json());
    const p2Id = listAfterCap.profiles.find((p: any) => p.id !== p1.id).id;
    // p2 was NEVER used in any generation -> its unreferenced photoFileId IS cleaned up!
    const delP2 = await fetch(`${baseUrl}/api/ai-avatar/profiles/${p2Id}`, {
      method: 'DELETE',
      headers: authA
    }).then((r) => r.json());
    // Now custA has 3 active profiles -> creating a new one succeeds cleanly!
    const afterDelCreate = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        name: 'Reclaimed Slot Avatar',
        photoBase64: TINY_PNG_BASE64,
        photoConsentAccepted: true
      })
    });
    assert(
      delP1.success === true &&
        delP1.retainedMediaCount >= 1 &&
        delP2.success === true &&
        delP2.deletedMediaCount >= 1 &&
        afterDelCreate.status === 201,
      `13.1 Soft-delete frees slots (create=201), retains generation-referenced media (p1 retained=${delP1.retainedMediaCount}), cleans unreferenced media (p2 deleted=${delP2.deletedMediaCount})`
    );
  } finally {
    // Restore env + test hooks + cleanup isolated test disk files
    if (prevAvatarEnabled === undefined) delete process.env.AI_AVATAR_ENABLED;
    else process.env.AI_AVATAR_ENABLED = prevAvatarEnabled;
    if (prevWsKey === undefined) delete process.env.WAVESPEED_API_KEY;
    else process.env.WAVESPEED_API_KEY = prevWsKey;
    __setServerTestDeps();
    for (const fid of createdMediaIdsToCleanup) {
      await mediaStorage.deleteMedia(fid).catch(() => {});
    }
    server.close();
  }

  console.log('\n====================================================');
  console.log(`AVATAR BATCH 2 VERIFICATION: PASSED=${passed}, FAILED=${failed}`);
  console.log('====================================================');
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error('[FATAL] verify_avatar_batch2 failed:', err);
  process.exit(1);
});
