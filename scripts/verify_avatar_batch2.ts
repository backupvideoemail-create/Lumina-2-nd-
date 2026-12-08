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
    priceDelayMs?: number;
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
    priceBehavior = { price: 0.12, discounted_price: 0.1, discount_rate: 0.1667, currency: 'USD', priceDelayMs: 0 };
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
      if (priceBehavior.priceDelayMs && priceBehavior.priceDelayMs > 0) {
        const delayMs = priceBehavior.priceDelayMs;
        priceBehavior.priceDelayMs = 0;
        await new Promise((r) => setTimeout(r, delayMs));
      }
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

    // Create a clean active profile for hardening tests (Tests 14-16)
    const hardProfRes = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        name: 'Hardening Profile',
        photoBase64: TINY_PNG_BASE64,
        photoConsentAccepted: true
      })
    }).then((r) => r.json());
    const hardProfileId = hardProfRes.profile.id;

    // -------------------------------------------------------------------------
    // 14A. Concurrent 5-Request Atomic Idempotency + SUBMISSION_UNKNOWN Burst
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 14A: Concurrent 5-Request Idempotency & SUBMISSION_UNKNOWN Concurrency ===');
    __setServerTestDeps({ resetRateLimits: true });
    resetMockWaveSpeedCounters();
    priceBehavior = { price: 0.1, discounted_price: 0.1, currency: 'USD' }; // 12 credits
    const balBefore5 = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    const conc5Res = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        fetch(`${baseUrl}/api/ai-avatar/generate`, {
          method: 'POST',
          headers: authA,
          body: JSON.stringify({
            profileId: hardProfileId,
            jobSessionId: 'job_conc_5',
            audioBase64: WAV_AUDIO_1,
            audioRightsAcknowledged: true,
            idempotencyKey: 'idem_conc_5_hardened'
          })
        }).then(async (r) => ({ status: r.status, body: await r.json() }))
      )
    );
    const balAfter5 = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    const conc5UniqueGenIds = new Set(conc5Res.map((r) => r.body?.generation?.id).filter(Boolean));
    const conc5Leaders = conc5Res.filter((r) => r.status === 200 && r.body?.deduplicated !== true).length;
    const conc5Followers = conc5Res.filter((r) => r.status === 200 && r.body?.deduplicated === true).length;
    const conc5AllGens = testDb
      .getGenerations()
      .filter((g: any) => g.userId === custA.user.id && g.idempotencyKey === 'idem_conc_5_hardened');
    console.log(
      `[CONCURRENT_5_TEST] statuses=${conc5Res.map((r) => r.status).join(',')} uniqueGens=${conc5UniqueGenIds.size} leaders=${conc5Leaders} followers=${conc5Followers} creditsDeducted=${balBefore5 - balAfter5} submitPosts=${wsCalls.submit}`
    );
    assert(
      conc5Res.every((r) => r.status === 200) &&
        conc5UniqueGenIds.size === 1 &&
        conc5AllGens.length === 1 &&
        conc5Leaders === 1 &&
        conc5Followers === 4 &&
        wsCalls.submit === 1 &&
        balBefore5 - balAfter5 === 12,
      `14A.1 5 simultaneous identical requests produce 1 Generation, 1 reservation (12 credits), 1 submit POST, 1 leader + 4 followers`
    );

    // Concurrent 3-request burst on SUBMISSION_UNKNOWN -> never resubmitted
    resetMockWaveSpeedCounters();
    submitBehavior = 'timeout';
    const balBeforeUnkBurst = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    const unkBurst = await Promise.all(
      [1, 2, 3].map(() =>
        fetch(`${baseUrl}/api/ai-avatar/generate`, {
          method: 'POST',
          headers: authA,
          body: JSON.stringify({
            profileId: hardProfileId,
            jobSessionId: 'job_unk_burst',
            audioBase64: WAV_AUDIO_1,
            audioRightsAcknowledged: true,
            idempotencyKey: 'idem_unk_burst_1'
          })
        }).then(async (r) => ({ status: r.status, body: await r.json() }))
      )
    );
    // Sequential retry after SUBMISSION_UNKNOWN must also NEVER resubmit
    const unkRetry = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_unk_burst',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_unk_burst_1'
      })
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const balAfterUnkBurst = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    const unkBurstIds = new Set([...unkBurst, unkRetry].map((r) => r.body?.generation?.id).filter(Boolean));
    assert(
      unkBurst.every((r) => r.status === 202 && r.body?.submissionUnknown === true) &&
        unkRetry.status === 202 &&
        unkRetry.body?.deduplicated === true &&
        unkBurstIds.size === 1 &&
        wsCalls.submit === 1 &&
        balBeforeUnkBurst - balAfterUnkBurst === 12,
      `14A.2 Concurrent burst + follow-up retry on SUBMISSION_UNKNOWN returns HTTP 202 with 1 submit POST and 0 blind retries`
    );

    // -------------------------------------------------------------------------
    // 14B. Pre-Submit Release, Definitive Failure Retry, Stale-Lease Takeover, No-Firestore Fail-Closed
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 14B: Pre-Submit Lock Release, Definitive Refund Retry, Stale Lease & No-Firestore ===');

    // Pre-submit 409 failure releases lock cleanly so subsequent retry with confirmedCreditCost=12 succeeds
    resetMockWaveSpeedCounters();
    priceBehavior = { price: 0.1, discounted_price: 0.1, currency: 'USD' };
    const preFailRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_presub_rel',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        confirmedCreditCost: 1,
        idempotencyKey: 'idem_presub_rel_1'
      })
    });
    const retryAfterPreFail = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_presub_rel',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        confirmedCreditCost: 12,
        idempotencyKey: 'idem_presub_rel_1'
      })
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    assert(
      preFailRes.status === 409 &&
        retryAfterPreFail.status === 200 &&
        Boolean(retryAfterPreFail.body?.generation?.id) &&
        wsCalls.submit === 1,
      '14B.1 Pre-submit 409 failure releases lock cleanly so subsequent corrected retry succeeds once'
    );

    // Definitive failure + verified refund -> retry with same key creates a fresh job cleanly
    resetMockWaveSpeedCounters();
    submitBehavior = 'rejected';
    const balBeforeDefFail = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    const defFailRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_deffail_retry',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_deffail_retry_1'
      })
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

    submitBehavior = 'ok';
    const defRetryRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_deffail_retry',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_deffail_retry_1'
      })
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const balAfterDefRetry = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    assert(
      defFailRes.status === 502 &&
        defFailRes.body?.generation?.status === 'failed' &&
        defFailRes.body?.generation?.refundStatus === 'refunded' &&
        defRetryRes.status === 200 &&
        defRetryRes.body?.generation?.id !== defFailRes.body?.generation?.id &&
        balBeforeDefFail - balAfterDefRetry === 12,
      '14B.2 Retry with same idempotencyKey succeeds ONLY after definitive terminal failure + verified refund'
    );

    // Stale-lease takeover before binding
    resetMockWaveSpeedCounters();
    priceBehavior = { price: 0.1, discounted_price: 0.1, currency: 'USD', priceDelayMs: 240 };
    __setServerTestDeps({ avatarIdempotencyLeaseMsOverride: 80 });
    const balBeforeStale = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    const staleLeaderP = fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_stale_1',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_stale_lease_takeover'
      })
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    await new Promise((r) => setTimeout(r, 35));
    const staleFollowerRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_stale_1',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_stale_lease_takeover'
      })
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const staleLeaderRes = await staleLeaderP;
    __setServerTestDeps({ avatarIdempotencyLeaseMsOverride: null });
    const balAfterStale = (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    assert(
      staleFollowerRes.status === 200 &&
        (staleLeaderRes.status === 200 || staleLeaderRes.status === 409) &&
        wsCalls.submit === 1 &&
        balBeforeStale - balAfterStale === 12,
      `14B.3 Stale pre-bind lease taken over safely with 1 submit POST & 12 credits deducted (follower=${staleFollowerRes.status}, stalledLeader=${staleLeaderRes.status})`
    );

    // Fail-closed in production mode when authoritative Firestore is unavailable
    __setServerTestDeps({ resetRateLimits: true });
    const noFsDb = new ProductionDatabase(
      path.resolve(process.cwd(), '.data', `verify_no_fs_${Date.now()}.json`),
      { firestoreOverride: null, persistToDisk: false }
    );
    await noFsDb.readyPromise;
    let directNoFsErrorCode = '';
    try {
      await noFsDb.claimOrJoinAvatarIdempotency({
        userId: custA.user.id,
        idempotencyKey: 'idem_no_fs_direct'
      });
    } catch (err: any) {
      directNoFsErrorCode = err?.code || err?.message || '';
    }

    let noFsHttpStatus = 0;
    let noFsCode = '';
    try {
      const dbWithNoFsCoordinator = Object.create(testDb);
      dbWithNoFsCoordinator.claimOrJoinAvatarIdempotency = noFsDb.claimOrJoinAvatarIdempotency.bind(noFsDb);
      __setServerTestDeps({ db: dbWithNoFsCoordinator });
      const noFsRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          profileId: hardProfileId,
          jobSessionId: 'job_no_fs',
          audioBase64: WAV_AUDIO_1,
          audioRightsAcknowledged: true,
          idempotencyKey: 'idem_no_fs_fail_closed'
        })
      });
      noFsHttpStatus = noFsRes.status;
      const noFsJson = await noFsRes.json();
      noFsCode = noFsJson.code || '';
    } finally {
      __setServerTestDeps({ db: testDb });
    }
    assert(
      directNoFsErrorCode === 'AUTHORITATIVE_DB_UNAVAILABLE' &&
        noFsHttpStatus === 503 &&
        noFsCode === 'AUTHORITATIVE_DB_UNAVAILABLE',
      `14B.4 Missing authoritative Firestore fails closed HTTP ${noFsHttpStatus} (${noFsCode}, direct=${directNoFsErrorCode}) instead of memory bypass`
    );

    // -------------------------------------------------------------------------
    // 15. Strict Private R2 Enforcement on ALL 6 Avatar saveMedia Call Sites
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 15: Strict Private R2 Enforcement (All 6 Avatar saveMedia Call Sites) ===');
    __setServerTestDeps({ resetRateLimits: true });
    resetMockWaveSpeedCounters();
    await testDb.creditWallet(custA.user.id, 100, 'Test credits R2 phase', 'ref_r2_topup', 'topup');
    // Pre-create a submitted Mode A job while R2 override is OFF so we can test final avatar_result R2 failure on GET /jobs/:id
    const jobForR2Test = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        profileId: hardProfileId,
        jobSessionId: 'job_r2_final_test',
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_r2_final_test'
      })
    }).then((r) => r.json());
    const genIdForR2Test = jobForR2Test.generation?.id;
    if (!genIdForR2Test) {
      throw new Error(`Expected jobForR2Test.generation.id, got: ${JSON.stringify(jobForR2Test)}`);
    }

    // Force requireR2=true on all Avatar paths (R2 s3Client is unconfigured in isolated test)
    __setServerTestDeps({ avatarRequireR2Override: true });
    let r2AuditChecks = { photoCreate: false, voiceCreate: false, photoReplace: false, voiceReplace: false, audioTrack: false, resultVideo: false };
    try {
      // 1) Profile Photo Create -> 503 PRIVATE_R2_REQUIRED
      const r2PhotoCreate = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ name: 'R2 Fail Photo', photoBase64: TINY_PNG_BASE64, photoConsentAccepted: true })
      });
      const r2PhotoCreateJson = await r2PhotoCreate.json();
      r2AuditChecks.photoCreate = r2PhotoCreate.status === 503 && r2PhotoCreateJson.code === 'PRIVATE_R2_REQUIRED';

      // 2) Optional Voice Sample Create -> allow 1st photo call through temporarily to hit real voice saveMedia requireR2 check!
      const prevWrappedSave = mediaStorage.saveMedia;
      let interceptedPhoto = false;
      (mediaStorage as any).saveMedia = async (buf: Buffer, cat: string, name: string, uid: string, isPub: boolean, opts?: any) => {
        if (!interceptedPhoto && cat === 'avatar_photo' && opts?.requireR2 === true) {
          interceptedPhoto = true;
          return { fileId: `tmp_r2_photo_probe_${Date.now()}`, publicUrl: '/api/media/tmp_probe' };
        }
        return await prevWrappedSave(buf, cat, name, uid, isPub, opts);
      };
      const r2VoiceCreate = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          name: 'R2 Fail Voice',
          photoBase64: TINY_PNG_BASE64,
          photoConsentAccepted: true,
          voiceSampleBase64: WAV_AUDIO_1,
          voiceSampleName: 'v.wav',
          voiceConsentAccepted: true
        })
      });
      const r2VoiceCreateJson = await r2VoiceCreate.json();
      (mediaStorage as any).saveMedia = prevWrappedSave;
      r2AuditChecks.voiceCreate =
        interceptedPhoto && r2VoiceCreate.status === 503 && r2VoiceCreateJson.code === 'PRIVATE_R2_REQUIRED';

      // 3) Profile Photo Replace -> 503 PRIVATE_R2_REQUIRED
      const r2PhotoReplace = await fetch(`${baseUrl}/api/ai-avatar/profiles/${hardProfileId}`, {
        method: 'PATCH',
        headers: authA,
        body: JSON.stringify({ photoBase64: TINY_PNG_B_BASE64, photoConsentAccepted: true })
      });
      const r2PhotoReplaceJson = await r2PhotoReplace.json();
      r2AuditChecks.photoReplace = r2PhotoReplace.status === 503 && r2PhotoReplaceJson.code === 'PRIVATE_R2_REQUIRED';

      // 4) Voice Sample Replace -> 503 PRIVATE_R2_REQUIRED
      const r2VoiceReplace = await fetch(`${baseUrl}/api/ai-avatar/profiles/${hardProfileId}`, {
        method: 'PATCH',
        headers: authA,
        body: JSON.stringify({ voiceSampleBase64: WAV_AUDIO_1, voiceSampleName: 'rep.wav', voiceConsentAccepted: true })
      });
      const r2VoiceReplaceJson = await r2VoiceReplace.json();
      r2AuditChecks.voiceReplace = r2VoiceReplace.status === 503 && r2VoiceReplaceJson.code === 'PRIVATE_R2_REQUIRED';

      // 5) Mode A Audio Track Upload (/quote with audioBase64) -> 503 PRIVATE_R2_REQUIRED
      const r2AudioQuote = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          profileId: hardProfileId,
          jobSessionId: 'job_r2_audio_fail',
          audioBase64: WAV_AUDIO_1,
          audioRightsAcknowledged: true
        })
      });
      const r2AudioQuoteJson = await r2AudioQuote.json();
      r2AuditChecks.audioTrack = r2AudioQuote.status === 503 && r2AudioQuoteJson.code === 'PRIVATE_R2_REQUIRED';

      // 6) Final Avatar Result Video (WaveSpeed returns completed -> saveMedia rejects R2 unavailable -> does NOT fall back to local disk!)
      pollCounterForGen = 1; // make next WaveSpeed poll return 'completed' directly
      await new Promise((r) => setTimeout(r, 1600));
      const r2JobPoll = await fetch(`${baseUrl}/api/ai-avatar/jobs/${genIdForR2Test}`, { headers: authA }).then((r) =>
        r.json()
      );
      r2AuditChecks.resultVideo = r2JobPoll.status === 'processing' && !r2JobPoll.resultMediaUrl;
    } finally {
      __setServerTestDeps({ avatarRequireR2Override: false });
    }
    assert(
      r2AuditChecks.photoCreate &&
        r2AuditChecks.voiceCreate &&
        r2AuditChecks.photoReplace &&
        r2AuditChecks.voiceReplace &&
        r2AuditChecks.audioTrack &&
        r2AuditChecks.resultVideo,
      `15.1 Strict Private R2 blocks local fallback on all 6 Avatar paths (${JSON.stringify(r2AuditChecks)})`
    );

    // -------------------------------------------------------------------------
    // 16. Truthful Provider Billing Labels & Financial Audit Segregation
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 16: Truthful Pre-Quote Receipts & Financial Audit Segregation ===');
    const { buildCustomerFinancialAuditReport } = await import('../src/services/audit/financialAuditService.ts');
    const completedAvatarGen = await testDb.getGenerationAuthoritative(liveGenId);
    const allCustAGens = testDb.getGenerations().filter((g) => g.userId === custA.user.id);
    const custAWallet = await testDb.getWalletAuthoritative(custA.user.id);
    const custATxs = testDb.getUserTransactions(custA.user.id);
    const custAUser = (await testDb.getUserAuthoritative(custA.user.id))!;
    const custAGrants = (testDb.raw.creditGrants || []).filter((g) => g.userId === custA.user.id);

    const auditReport = buildCustomerFinancialAuditReport({
      users: [custAUser],
      wallets: { [custA.user.id]: custAWallet },
      creditGrants: custAGrants,
      transactions: custATxs,
      generations: allCustAGens.filter((g) => g.id === liveGenId),
      payments: [],
      fxStatus: { rate: 85, source: 'TEST_LIVE_FX', fetchedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600_000).toISOString(), status: 'FRESH', isFresh: true, ttlMinutes: 60 },
      dataSourceLabel: 'VERIFY_AVATAR_BATCH2_HARDENING'
    });
    const auditedLiveLine = auditReport.generations.find((l) => l.generationId === liveGenId);
    assert(
      completedAvatarGen?.actualCostStatus === 'QUOTED_PRE_EXECUTION' &&
        completedAvatarGen?.reconciliationStatus === 'PENDING_PROVIDER_RECEIPT' &&
        completedAvatarGen?.pricingSnapshot?.actualCostBasis === 'provider_pre_quote' &&
        completedAvatarGen?.pricingSnapshot?.estimatedProviderCostUsd === 0.1 &&
        completedAvatarGen?.actualProviderCostUsd === undefined &&
        completedAvatarGen?.reconciledCostCredits === undefined &&
        auditReport.generationCostSummary.measuredReceiptCount === 0 &&
        auditReport.generationCostSummary.measuredProviderSpendUsd === 0 &&
        auditReport.generationCostSummary.actualCostNotRecordedCount === 1 &&
        auditReport.generationCostSummary.estimatedUnmeasuredTariffUsd === 0.1 &&
        auditedLiveLine?.costRecordStatus === 'ACTUAL COST NOT RECORDED' &&
        auditedLiveLine?.measuredProviderCostUsd === null &&
        auditedLiveLine?.estimatedTariffCostUsd === 0.1,
      `16.1 Mode A record uses QUOTED_PRE_EXECUTION / provider_pre_quote and Financial Audit reports measuredProviderSpendUsd=0, ACTUAL COST NOT RECORDED, estimatedTariffUsd=0.1`
    );

    // -------------------------------------------------------------------------
    // 17. Hardening: Mandatory Idempotency Key + Crash-Window Recovery
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 17: Mandatory Idempotency Key & Crash-Window Recovery ===');
    const postGenerate = async (body: any) => {
      const r = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify(body)
      });
      return { status: r.status, body: await r.json() };
    };
    const custABalance = async () => (await testDb.getWalletAuthoritative(custA.user.id)).balance;
    const custAGenCount = () => testDb.getGenerations().filter((g) => g.userId === custA.user.id).length;

    // 17.1 Missing / blank / empty / non-string key -> rejected BEFORE upload, pricing, reservation, submission
    __setServerTestDeps({ resetRateLimits: true });
    resetMockWaveSpeedCounters();
    const balBeforeNoKey = await custABalance();
    const gensBeforeNoKey = custAGenCount();
    const noKeyVariants: Array<[string, any]> = [
      ['missing', undefined],
      ['blank', '   '],
      ['empty', ''],
      ['non_string', 12345]
    ];
    const noKeyResults: Array<{ variant: string; status: number; code?: string }> = [];
    for (const [variant, keyVal] of noKeyVariants) {
      const body: any = {
        profileId: hardProfileId,
        jobSessionId: `job_nokey_${variant}`,
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true
      };
      if (keyVal !== undefined) body.idempotencyKey = keyVal;
      const r = await postGenerate(body);
      noKeyResults.push({ variant, status: r.status, code: r.body?.code });
    }
    console.log(
      `[NO_KEY_TEST] results=${JSON.stringify(noKeyResults)} uploadsTicket=${wsCalls.uploadsTicket} uploadPut=${wsCalls.uploadPut} price=${wsCalls.price} submit=${wsCalls.submit}`
    );
    assert(
      noKeyResults.every((r) => r.status === 400 && r.code === 'IDEMPOTENCY_KEY_REQUIRED') &&
        wsCalls.uploadsTicket === 0 &&
        wsCalls.uploadPut === 0 &&
        wsCalls.price === 0 &&
        wsCalls.submit === 0 &&
        (await custABalance()) === balBeforeNoKey &&
        custAGenCount() === gensBeforeNoKey,
      '17.1 Missing/blank/empty/non-string idempotencyKey -> 400 IDEMPOTENCY_KEY_REQUIRED with 0 uploads, 0 price calls, 0 reservations, 0 submissions, 0 generations'
    );

    // Helper: simulate a server process that DIED part-way through the leader sequence
    // reserveCredits -> addGenerationAsync -> bindAvatarIdempotencyGeneration -> provider POST
    const simulateCrashedLeader = async (
      key: string,
      stage: 'RESERVED_ONLY' | 'GEN_PERSISTED' | 'BOUND_DISPATCHING',
      ageMs: number
    ) => {
      const claim = await testDb.claimOrJoinAvatarIdempotency({
        userId: custA.user.id,
        idempotencyKey: key,
        leaseMs: 50
      });
      if (claim.outcome !== 'LEADER') throw new Error(`crash simulation expected LEADER, got ${claim.outcome}`);
      const crashGenId = `gen_av_crash_${stage.toLowerCase()}_${crypto.randomBytes(3).toString('hex')}`;
      const reserved = await testDb.reserveCredits(custA.user.id, 12, `Crash simulation ${stage}`, crashGenId);
      if (!reserved) throw new Error('crash simulation could not reserve credits');
      if (stage !== 'RESERVED_ONLY') {
        const createdAt = new Date(Date.now() - ageMs).toISOString();
        await testDb.addGenerationAsync({
          id: crashGenId,
          userId: custA.user.id,
          templateId: 'ai_avatar_lip_sync',
          templateTitle: 'Crash Simulation · Lip-Sync',
          templateType: 'video',
          aspectRatio: '9:16',
          status: 'processing',
          refundStatus: 'none',
          submissionState: 'DISPATCHING',
          creditCost: 12,
          chargeStatus: 'reserved',
          engine: 'AI_GENERATION',
          model: 'wavespeed-ai/infinitetalk-fast',
          workflow: 'AVATAR_LIP_SYNC',
          avatarMode: 'lip_sync',
          createdAt,
          isAiGenerated: true,
          idempotencyKey: key
        } as any);
      }
      if (stage === 'BOUND_DISPATCHING') {
        const bind = await testDb.bindAvatarIdempotencyGeneration({
          lockId: claim.lockId,
          lockToken: claim.lockToken,
          generationId: crashGenId
        });
        if (!bind.bound) throw new Error('crash simulation could not bind lock');
      }
      await new Promise((r) => setTimeout(r, 90)); // let the dead leader's lease expire
      return crashGenId;
    };
    const SIX_MIN_MS = 6 * 60 * 1000;
    const reservationsForRefs = (refs: string[]) =>
      testDb
        .getUserTransactions(custA.user.id)
        .filter((t) => t.type === 'generation' && t.amount < 0 && refs.includes(String(t.referenceId))).length;

    // 17.2 Crash AFTER binding but BEFORE provider POST / BEFORE saving prediction id (windows 3 & 4)
    __setServerTestDeps({ resetRateLimits: true });
    resetMockWaveSpeedCounters();
    const crashBoundId = await simulateCrashedLeader('idem_crash_bound_dispatching', 'BOUND_DISPATCHING', SIX_MIN_MS);
    const balAfterBoundCrash = await custABalance();
    const retryAfterBoundCrash = await postGenerate({
      profileId: hardProfileId,
      jobSessionId: 'job_crash_bound',
      audioBase64: WAV_AUDIO_1,
      audioRightsAcknowledged: true,
      idempotencyKey: 'idem_crash_bound_dispatching'
    });
    const countsAfterBoundRetry = {
      submit: wsCalls.submit,
      uploadsTicket: wsCalls.uploadsTicket,
      price: wsCalls.price
    };
    const advanceBoundRes = await fetch(`${baseUrl}/api/ai-avatar/jobs/${crashBoundId}`, { headers: authA }).then(
      async (r) => ({ status: r.status, body: await r.json() })
    );
    const afterAdvanceBoundGen = await testDb.getGenerationAuthoritative(crashBoundId);
    const retryAfterAdvanceRes = await postGenerate({
      profileId: hardProfileId,
      jobSessionId: 'job_crash_bound',
      audioBase64: WAV_AUDIO_1,
      audioRightsAcknowledged: true,
      idempotencyKey: 'idem_crash_bound_dispatching'
    });
    console.log(
      `[CRASH_BOUND_TEST] retry=${retryAfterBoundCrash.status} dedup=${retryAfterBoundCrash.body?.deduplicated} advanceStatus=${afterAdvanceBoundGen?.status} refundStatus=${afterAdvanceBoundGen?.refundStatus} retry2=${retryAfterAdvanceRes.status} submitPosts=${wsCalls.submit} uploads=${wsCalls.uploadsTicket} price=${wsCalls.price}`
    );
    assert(
      retryAfterBoundCrash.status === 200 &&
        retryAfterBoundCrash.body?.deduplicated === true &&
        retryAfterBoundCrash.body?.generation?.id === crashBoundId &&
        countsAfterBoundRetry.submit === 0 &&
        countsAfterBoundRetry.uploadsTicket === 0 &&
        countsAfterBoundRetry.price === 0 &&
        (await custABalance()) === balAfterBoundCrash &&
        reservationsForRefs([crashBoundId]) === 1,
      '17.2a Retry after crash (bound, pre-POST/pre-prediction-id) returns the SAME generation: 0 new reservations, 0 uploads, 0 price calls, 0 provider POSTs'
    );
    assert(
      advanceBoundRes.status === 200 &&
        afterAdvanceBoundGen?.status === 'submission_unknown' &&
        afterAdvanceBoundGen?.submissionState === 'SUBMISSION_UNKNOWN' &&
        afterAdvanceBoundGen?.refundStatus !== 'refunded' &&
        (await custABalance()) === balAfterBoundCrash &&
        retryAfterAdvanceRes.status === 202 &&
        retryAfterAdvanceRes.body?.submissionUnknown === true &&
        wsCalls.submit === 0,
      `17.2b Aged ambiguous DISPATCHING Avatar job becomes SUBMISSION_UNKNOWN: NO auto-refund, NO auto-resubmit, credits stay held for provider-history reconciliation (status=${afterAdvanceBoundGen?.status})`
    );

    // 17.3 Crash AFTER generation persisted but BEFORE lock binding (window 2)
    __setServerTestDeps({ resetRateLimits: true });
    resetMockWaveSpeedCounters();
    const crashPersistedId = await simulateCrashedLeader('idem_crash_gen_persisted', 'GEN_PERSISTED', SIX_MIN_MS);
    const balAfterPersistedCrash = await custABalance();
    const retryAfterPersistedCrash = await postGenerate({
      profileId: hardProfileId,
      jobSessionId: 'job_crash_persisted',
      audioBase64: WAV_AUDIO_1,
      audioRightsAcknowledged: true,
      idempotencyKey: 'idem_crash_gen_persisted'
    });
    await fetch(`${baseUrl}/api/ai-avatar/jobs/${crashPersistedId}`, { headers: authA }).then((r) => r.json());
    const afterAdvancePersistedGen = await testDb.getGenerationAuthoritative(crashPersistedId);
    const gensForPersistedKey = testDb
      .getGenerations()
      .filter((g) => g.userId === custA.user.id && (g as any).idempotencyKey === 'idem_crash_gen_persisted');
    assert(
      retryAfterPersistedCrash.status === 200 &&
        retryAfterPersistedCrash.body?.deduplicated === true &&
        retryAfterPersistedCrash.body?.generation?.id === crashPersistedId &&
        gensForPersistedKey.length === 1 &&
        wsCalls.submit === 0 &&
        (await custABalance()) === balAfterPersistedCrash &&
        afterAdvancePersistedGen?.status === 'submission_unknown' &&
        afterAdvancePersistedGen?.refundStatus !== 'refunded',
      '17.3 Retry after crash (generation persisted, lock unbound) reuses the SAME generation: 1 generation, 1 reservation, 0 provider POSTs, no premature refund'
    );

    // 17.4 Crash AFTER reservation but BEFORE generation persistence (window 1) -> OBSERVATION ONLY.
    // This window is NOT modified by this PR: closing it needs a stable attempt-scoped generation id /
    // reservation reference, i.e. a Wallet reservation-ordering change that requires Owner approval first.
    __setServerTestDeps({ resetRateLimits: true });
    resetMockWaveSpeedCounters();
    const orphanReservationId = await simulateCrashedLeader('idem_crash_reserved_only', 'RESERVED_ONLY', 0);
    const balBeforeWindow1Retry = await custABalance();
    const retryAfterReservedCrash = await postGenerate({
      profileId: hardProfileId,
      jobSessionId: 'job_crash_reserved',
      audioBase64: WAV_AUDIO_1,
      audioRightsAcknowledged: true,
      idempotencyKey: 'idem_crash_reserved_only'
    });
    const window1Gens = testDb
      .getGenerations()
      .filter((g) => g.userId === custA.user.id && (g as any).idempotencyKey === 'idem_crash_reserved_only');
    const window1Reservations = reservationsForRefs([orphanReservationId, ...window1Gens.map((g) => g.id)]);
    console.log(
      `[CRASH_WINDOW_1_OBSERVATION] retryStatus=${retryAfterReservedCrash.status} generations=${window1Gens.length} reservationTransactions=${window1Reservations} additionalCreditsDeductedOnRetry=${balBeforeWindow1Retry - (await custABalance())} providerPosts=${wsCalls.submit} -> ${window1Reservations > 1 ? 'KNOWN_GAP_OPEN (orphan reservation, needs Owner-approved proposal)' : 'NO_GAP_OBSERVED'}`
    );
    assert(
      wsCalls.submit <= 1,
      '17.4 Window-1 retry never produces more than ONE provider POST (reservation gap documented separately, see docs/avatar-crash-window-proposal.md)'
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
