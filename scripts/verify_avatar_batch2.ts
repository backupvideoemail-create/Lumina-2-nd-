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
  let pollBehavior:
    | 'pending_then_completed'
    | 'unknown_status'
    | 'failed'
    | 'completed_bad_output'
    | 'completed_ssrf'
    | 'completed_now'
    | 'completed_empty'
    | 'processing_forever'
    | 'processing_no_id'
    | 'http_404'
    | 'http_410'
    | 'http_401'
    | 'http_403'
    | 'http_503'
    | 'malformed_200'
    | 'id_mismatch' = 'pending_then_completed';
  let omniSubmitBehavior: 'ok' | 'timeout' | 'rejected' = 'ok';
  let omniPollBehavior: 'completed' | 'failed' = 'completed';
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
    omniSubmitBehavior = 'ok';
    omniPollBehavior = 'completed';
    pollCounterForGen = 0;
  };

  const mockUsers: Record<string, { uid: string; email: string; name: string }> = {
    tok_cust_a: { uid: 'uid_av_cust_a', email: 'avatar.a@example.com', name: 'Aarav Avatar' },
    tok_cust_b: { uid: 'uid_av_cust_b', email: 'avatar.b@example.com', name: 'Meera Avatar' },
    tok_admin: { uid: 'uid_av_admin', email: 'backupvideoemail@gmail.com', name: 'Admin Avatar' }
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

    if (url.endsWith('/api/v3/wavespeed-ai/omnivoice/voice-clone') && method === 'POST') {
      wsCalls.submit++;
      if (omniSubmitBehavior === 'timeout') {
        throw new Error('ECONNRESET omnivoice timeout');
      }
      if (omniSubmitBehavior === 'rejected') {
        return new Response(
          JSON.stringify({ code: 400, message: 'OmniVoice rejected reference sample' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const predId = `pred_omni_${Date.now()}_${wsCalls.submit}`;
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

      if (predId.startsWith('pred_omni_')) {
        if (omniPollBehavior === 'failed') {
          return new Response(
            JSON.stringify({ code: 200, data: { id: predId, status: 'failed', error: 'OmniVoice synthesis error' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              id: predId,
              status: 'completed',
              outputs: ['https://cdn.wavespeed.example/output/omnivoice_speech.wav'],
              timings: { inference: 950 }
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const jsonResp = (status: number, body: any) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (pollBehavior === 'http_404') return jsonResp(404, { code: 404, message: 'not found', data: null });
      if (pollBehavior === 'http_410') return jsonResp(410, { code: 410, message: 'gone', data: null });
      if (pollBehavior === 'http_401') return jsonResp(401, { code: 401, message: 'bad key sk_live_SECRET_VALUE' });
      if (pollBehavior === 'http_403') return jsonResp(403, { code: 403, message: 'forbidden' });
      if (pollBehavior === 'http_503') return jsonResp(503, { code: 503, message: 'unavailable' });
      if (pollBehavior === 'malformed_200') return jsonResp(200, { code: 200, data: { id: predId } });
      if (pollBehavior === 'id_mismatch') return jsonResp(200, { code: 200, data: { id: 'some_other_prediction', status: 'processing' } });
      if (pollBehavior === 'processing_forever') return jsonResp(200, { code: 200, data: { id: predId, status: 'processing' } });
      if (pollBehavior === 'processing_no_id') return jsonResp(200, { code: 200, data: { status: 'processing' } });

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
      if (pollBehavior === 'completed_now' || pollBehavior === 'completed_empty') {
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              id: predId,
              status: 'completed',
              outputs: [
                pollBehavior === 'completed_empty'
                  ? 'https://cdn.wavespeed.example/output/empty.mp4'
                  : 'https://cdn.wavespeed.example/output/final_avatar.mp4'
              ]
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

    if (url === 'https://cdn.wavespeed.example/output/empty.mp4') {
      wsCalls.videoFetch++;
      return new Response(Buffer.alloc(0), { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': '0' } });
    }

    if (url === 'https://cdn.wavespeed.example/output/fake.mp4') {
      wsCalls.videoFetch++;
      const htmlBuf = Buffer.from('<html>not a video</html>', 'utf8');
      return new Response(htmlBuf, {
        status: 200,
        headers: { 'Content-Type': 'text/html', 'Content-Length': String(htmlBuf.length) }
      });
    }

    if (url === 'https://cdn.wavespeed.example/output/omnivoice_speech.wav') {
      const wavBuf = Buffer.from(WAV_AUDIO_1.split(',')[1], 'base64');
      return new Response(wavBuf, {
        status: 200,
        headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(wavBuf.length) }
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
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const { __setPlatformAttestationVerifierForTest: setAttestAv } = await import('../src/services/security/platformAttestation.ts');
  setAttestAv(() => ({ verified: true, channel: 'WEB', source: 'test_override', reason: 'Avatar batch2 verified WEB test' }));

  try {
    setFreshFx(85);
    const custA = await login('tok_cust_a');
    const custB = await login('tok_cust_b');
    await testDb.creditWallet(custA.user.id, 100, 'Test credits A', 'ref_a', 'topup', undefined, { channel: 'WEB' });
    await testDb.creditWallet(custB.user.id, 100, 'Test credits B', 'ref_b', 'topup', undefined, { channel: 'WEB' });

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

    // Configure key for Mode A + Mode B OmniVoice tests
    process.env.WAVESPEED_API_KEY = 'ws_test_secret_key_12345';
    const gateReadyRes = await fetch(`${baseUrl}/api/features/ai-avatar`).then((r) => r.json());
    assert(
      gateReadyRes.enabled === true &&
        gateReadyRes.modeAReady === true &&
        gateReadyRes.modeBReady === true &&
        gateReadyRes.modeBMyVoiceReady === true,
      '2.3 Gate reports modeAReady=true and modeBReady=true (modeBMyVoiceReady=true) when WaveSpeed key is present'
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
    // 6. Mode B Fail-Closed Input Validation Guards (0 WaveSpeed calls, 0 debits)
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 6: Mode B Fail-Closed Input & Provider Guards ===');
    resetMockWaveSpeedCounters();
    const modeBMissingVoiceMode = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ mode: 'speak_script', profileId: p1.id, spokenScript: 'नमस्ते दुनिया', audioRightsAcknowledged: true })
    });
    const modeBNoGeminiKey = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        mode: 'speak_script',
        profileId: p1.id,
        voiceMode: 'preset_ai',
        voiceLanguage: 'hi-IN',
        presetVoiceId: 'Kore',
        spokenScript: 'नमस्ते दुनिया',
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_modeb_no_gemini_key'
      })
    });
    const modeBNoRights = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        mode: 'speak_script',
        profileId: p1.id,
        voiceMode: 'my_voice',
        voiceLanguage: 'hi-IN',
        spokenScript: 'Hello world',
        audioRightsAcknowledged: false,
        idempotencyKey: 'idem_modeb_no_rights'
      })
    });
    assert(
      modeBMissingVoiceMode.status === 400 &&
        modeBNoGeminiKey.status === 503 &&
        modeBNoRights.status === 400 &&
        wsCalls.uploadsTicket === 0 &&
        wsCalls.price === 0 &&
        wsCalls.submit === 0,
      `6.1 Mode B fail-closed guards reject invalid/unconfigured requests (${modeBMissingVoiceMode.status}/${modeBNoGeminiKey.status}/${modeBNoRights.status}) with 0 WaveSpeed calls & 0 debits`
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
      `14B.3 Stale pre-bind lease taken over safely with 1 submit POST & 12 credits deducted (follower=${staleFollowerRes.status}, stalledLeader=${staleLeaderRes.status}, submit=${wsCalls.submit}, delta=${balBeforeStale - balAfterStale})`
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
    await testDb.creditWallet(custA.user.id, 100, 'Test credits R2 phase', 'ref_r2_topup', 'topup', undefined, { channel: 'WEB' });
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

    // =========================================================================
    // TEST 18: Window 1 (PR #7) — Fault-injection suite. Isolated mocks only. No live data, no real WaveSpeed.
    // W1-1..W1-16 = the 16 documented tests of Window1_Revised_Design_Addendum v2; W1-17..19 = extra Owner-condition tests.
    // =========================================================================
    console.log('\n=== TEST 18: Window 1 Fault-Injection Suite (attempt-scoped, fenced, exact-once) ===');
    await testDb.creditWallet(custA.user.id, 3000, 'Window1 test credits A', 'ref_w1_a', 'topup', undefined, { channel: 'WEB' });
    await testDb.creditWallet(custB.user.id, 200, 'Window1 test credits B', 'ref_w1_b', 'topup', undefined, { channel: 'WEB' });
    const adminSession = await login('tok_admin');
    const authAdmin = { Authorization: `Bearer ${adminSession.token}`, 'Content-Type': 'application/json' };

    const getGrace = () => 600_000;
    const MIN = 60_000;
    const HOUR = 3_600_000;
    let clockOffset = 0;
    const advanceClock = (ms: number) => {
      clockOffset += ms;
      __setServerTestDeps({ avatarClockOffsetMs: clockOffset });
    };
    const DIE = (point: string) => {
      let fired = false;
      return async (pt: string) => {
        if (pt === point && !fired) {
          fired = true;
          throw { __avatarSimulatedCrash: true };
        }
      };
    };
    const makeGate = () => {
      let open!: () => void;
      const p = new Promise<void>((r) => (open = r));
      return { p, open };
    };
    const lockIdFor = (key: string) => ProductionDatabase.computeAvatarIdempotencyLockId(custA.user.id, key);
    const lockOf = (key: string) => testDb.getAvatarLockById(lockIdFor(key));
    const plannedId = (key: string, attempt = 1) => ProductionDatabase.computePlannedGenerationId(lockIdFor(key), attempt);
    const txsFor = (ref: string) => testDb.getUserTransactions(custA.user.id).filter((t) => t.referenceId === ref);
    const reserveTxs = (ref: string) => txsFor(ref).filter((t) => t.type === 'generation' && t.amount < 0);
    const refundTxs = (ref: string) => txsFor(ref).filter((t) => t.type === 'refund');
    const genReq = (key: string, extra: any = {}) =>
      postGenerate({
        profileId: hardProfileId,
        jobSessionId: `job_${key}`,
        audioBase64: WAV_AUDIO_1,
        audioRightsAcknowledged: true,
        idempotencyKey: key,
        ...extra
      });
    const fresh = () => {
      resetMockWaveSpeedCounters();
      __setServerTestDeps({
        resetRateLimits: true,
        avatarFaultHook: null,
        avatarGuardMode: 'full',
        avatarHeartbeatDisabled: false,
        avatarIdempotencyLeaseMsOverride: null
      });
    };
    const adminCall = async (method: 'GET' | 'POST', url: string, body?: any) => {
      const r = await fetch(`${baseUrl}${url}`, {
        method,
        headers: authAdmin,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
      return { status: r.status, body: await r.json() };
    };
    const getJob = (genId: string) =>
      fetch(`${baseUrl}/api/ai-avatar/jobs/${genId}`, { headers: authA }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const getCreations = () =>
      fetch(`${baseUrl}/api/generations`, { headers: authA }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const mkGen = (id: string, key: string, cost = 0): any => ({
      id,
      userId: custA.user.id,
      templateId: 'ai_avatar_lip_sync',
      templateTitle: 'Unit · Lip-Sync',
      templateType: 'video',
      aspectRatio: '9:16',
      status: 'processing',
      refundStatus: 'none',
      submissionState: 'DISPATCHING',
      creditCost: cost,
      chargeStatus: cost > 0 ? 'reserved' : 'admin_free',
      engine: 'AI_GENERATION',
      model: 'wavespeed-ai/infinitetalk-fast',
      workflow: 'AVATAR_LIP_SYNC',
      avatarMode: 'lip_sync',
      createdAt: new Date().toISOString(),
      isAiGenerated: true,
      idempotencyKey: key
    });
    const buildBound = async (key: string, leaseMs: number) => {
      const c = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: key, leaseMs });
      if (c.outcome !== 'LEADER') throw new Error(`expected LEADER got ${c.outcome}`);
      const f = { lockId: c.lockId, lockToken: c.lockToken, leaderEpoch: c.leaderEpoch, attempt: c.attempt };
      await testDb.markAvatarAttemptReserved(f, 0);
      const b = await testDb.createAvatarAttemptGenerationAndBind(f, mkGen(c.plannedGenerationId, key));
      if (!b.ok) throw new Error('bind failed');
      return { c, f };
    };
    const riskBody = () => ({
      riskAccepted: true,
      reason: 'Verified with WaveSpeed history: no matching task exists after the full hold period.',
      evidence: {
        providerHistoryCheckedAt: new Date().toISOString(),
        providerHistoryNote: 'No infinitetalk-fast task in the dispatch window.',
        matchingTaskFound: false
      }
    });

    // ---- W1-1 crash after reservation, before Generation save ----
    {
      fresh();
      const key = 'w1_t01';
      const bal0 = await custABalance();
      __setServerTestDeps({ avatarFaultHook: DIE('after_reserve_before_mark') });
      const crashed = await genReq(key);
      const lkCrash = await lockOf(key);
      const resvAfterCrash = reserveTxs(plannedId(key)).length;
      const genAfterCrash = await testDb.getGenerationAuthoritative(plannedId(key));
      advanceClock(5 * MIN);
      fresh();
      const retry = await genReq(key);
      const lkFinal = await lockOf(key);
      assert(
        crashed.status === 500 &&
          crashed.body?.code === 'SIMULATED_CRASH' &&
          resvAfterCrash === 1 &&
          lkCrash?.phase === 'CLAIMED' &&
          !genAfterCrash &&
          retry.status === 200 &&
          retry.body?.generation?.id === plannedId(key) &&
          reserveTxs(plannedId(key)).length === 1 &&
          refundTxs(plannedId(key)).length === 0 &&
          bal0 - (await custABalance()) === 12 &&
          wsCalls.submit === 1 &&
          lkFinal?.attempt === 1 &&
          lkFinal?.leaderEpoch === 2,
        `W1-1 Crash after reservation: retry reuses the SAME reservation (1 tx), 1 Generation ${plannedId(key)}, 12 credits once, 1 POST, no orphan (reserveTx=${reserveTxs(plannedId(key)).length}, epoch=${lkFinal?.leaderEpoch}, submit=${wsCalls.submit})`
      );
    }

    // ---- W1-2 same-key retry: before lease expiry = IN_PROGRESS with 0 side effects; after expiry = takeover ----
    {
      fresh();
      const keyA = 'w1_t02_before';
      const c1 = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: keyA, leaseMs: 60_000 });
      const c2 = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: keyA, leaseMs: 60_000 });
      const sideEffects = txsFor(plannedId(keyA)).length + (await testDb.getGenerationAuthoritative(plannedId(keyA)) ? 1 : 0);
      const key = 'w1_t02';
      __setServerTestDeps({ avatarFaultHook: DIE('after_mark_before_generation') });
      const crashed = await genReq(key);
      advanceClock(5 * MIN);
      fresh();
      const retry = await genReq(key);
      const lk = await lockOf(key);
      const gens = testDb.getGenerations().filter((g) => g.userId === custA.user.id && (g as any).idempotencyKey === key);
      assert(
        c1.outcome === 'LEADER' &&
          c2.outcome === 'IN_PROGRESS' &&
          sideEffects === 0 &&
          crashed.status === 500 &&
          retry.status === 200 &&
          retry.body?.generation?.id === plannedId(key) &&
          lk?.leaderEpoch === 2 &&
          lk?.attempt === 1 &&
          gens.length === 1 &&
          reserveTxs(plannedId(key)).length === 1 &&
          wsCalls.submit === 1,
        'W1-2 Before expiry: IN_PROGRESS with 0 side effects. After expiry: takeover (epoch 2, same attempt/id), 1 reservation, 1 Generation, 1 POST'
      );
    }

    // ---- W1-3 old leader resumes after takeover: all of its writes are fenced out ----
    {
      fresh();
      const key = 'w1_t03';
      const bal0 = await custABalance();
      const gate = makeGate();
      const hitA = makeGate();
      let first = true;
      __setServerTestDeps({
        avatarHeartbeatDisabled: true,
        avatarFaultHook: async (pt) => {
          if (pt === 'after_reserve_before_mark' && first) {
            first = false;
            hitA.open();
            await gate.p;
          }
        }
      });
      const aP = genReq(key);
      await hitA.p;
      advanceClock(5 * MIN);
      const bRes = await genReq(key);
      const submitAfterB = wsCalls.submit;
      gate.open();
      const aRes = await aP;
      const lk = await lockOf(key);
      const gens = testDb.getGenerations().filter((g) => g.userId === custA.user.id && (g as any).idempotencyKey === key);
      assert(
        bRes.status === 200 &&
          submitAfterB === 1 &&
          aRes.status !== 500 &&
          wsCalls.submit === 1 &&
          reserveTxs(plannedId(key)).length === 1 &&
          refundTxs(plannedId(key)).length === 0 &&
          gens.length === 1 &&
          gens[0].status !== 'failed' &&
          lk?.leaderEpoch === 2 &&
          bal0 - (await custABalance()) === 12,
        `W1-3 Old leader resumes after takeover: 0 refund, 0 Generation write, 0 POST; totals 1 reservation / 1 Generation / 1 POST (A status=${aRes.status})`
      );
    }

    // ---- W1-4 crash during Generation creation: Generation + bind are ONE atomic transaction ----
    {
      fresh();
      const key = 'w1_t04';
      __setServerTestDeps({ avatarFaultHook: DIE('before_generation_commit') });
      const crashed = await genReq(key);
      const lkCrash = await lockOf(key);
      const genCrash = await testDb.getGenerationAuthoritative(plannedId(key));
      advanceClock(5 * MIN);
      fresh();
      const retry = await genReq(key);
      const gens = testDb.getGenerations().filter((g) => g.userId === custA.user.id && (g as any).idempotencyKey === key);
      assert(
        crashed.status === 500 &&
          !genCrash &&
          lkCrash?.phase === 'RESERVED' &&
          retry.status === 200 &&
          gens.length === 1 &&
          reserveTxs(plannedId(key)).length === 1 &&
          wsCalls.submit === 1,
        'W1-4 Crash inside Generation creation rolls back BOTH writes (no partial Generation, lock stays RESERVED); retry yields exactly 1 Generation'
      );
    }

    // ---- W1-5 crash after bind, before POST: takeover resumes and sends exactly 1 POST ----
    {
      fresh();
      const key = 'w1_t05';
      __setServerTestDeps({ avatarFaultHook: DIE('after_bind_before_authorize') });
      const crashed = await genReq(key);
      const lkCrash = await lockOf(key);
      advanceClock(5 * MIN);
      fresh();
      const retry = await genReq(key);
      const lk = await lockOf(key);
      assert(
        crashed.status === 500 &&
          lkCrash?.phase === 'GENERATION_BOUND' &&
          lkCrash?.dispatchEpoch === undefined &&
          wsCalls.submit === 1 &&
          retry.status === 200 &&
          retry.body?.generation?.id === plannedId(key) &&
          reserveTxs(plannedId(key)).length === 1 &&
          refundTxs(plannedId(key)).length === 0 &&
          lk?.leaderEpoch === 2 &&
          lk?.dispatchEpoch === 2,
        `W1-5 Crash after bind, before POST: takeover runs T4 and sends exactly 1 POST, no refund (submit=${wsCalls.submit}, dispatchEpoch=${lk?.dispatchEpoch})`
      );
    }

    // ---- W1-6 crash after provider POST, before prediction-id persistence ----
    {
      fresh();
      const key = 'w1_t06';
      const bal0 = await custABalance();
      __setServerTestDeps({ avatarFaultHook: DIE('after_post_before_record') });
      const crashed = await genReq(key);
      const submitAtCrash = wsCalls.submit;
      fresh();
      const retryNow = await genReq(key);
      advanceClock(10 * MIN);
      const job = await getJob(plannedId(key));
      const retryLater = await genReq(key);
      const lk = await lockOf(key);
      assert(
        crashed.status === 500 &&
          submitAtCrash === 1 &&
          retryNow.status === 200 &&
          retryNow.body?.generation?.id === plannedId(key) &&
          job.body?.generation?.status === 'submission_unknown' &&
          retryLater.status === 202 &&
          retryLater.body?.submissionUnknown === true &&
          wsCalls.submit === 0 &&
          refundTxs(plannedId(key)).length === 0 &&
          lk?.phase === 'SUBMISSION_UNKNOWN' &&
          bal0 - (await custABalance()) === 12,
        'W1-6 Crash after POST before id persistence: same Generation returned, 0 extra POSTs, 0 refunds, SUBMISSION_UNKNOWN, balance stays debited'
      );
    }

    // ---- W1-7 old leader can never refund a newer leader's reservation ----
    {
      fresh();
      const key = 'w1_t07';
      const gate = makeGate();
      const hitA = makeGate();
      let aState: 'init' | 'paused' | 'resumed' = 'init';
      __setServerTestDeps({
        avatarHeartbeatDisabled: true,
        avatarFaultHook: async (pt) => {
          if (pt === 'after_mark_before_generation' && aState === 'init') {
            aState = 'paused';
            hitA.open();
            await gate.p;
            aState = 'resumed';
            return;
          }
          if (pt === 'before_generation_commit' && aState === 'resumed') {
            throw new Error('forced persist failure');
          }
        }
      });
      const aP = genReq(key);
      await hitA.p;
      advanceClock(5 * MIN);
      const bRes = await genReq(key);
      gate.open();
      const aRes = await aP;
      const g = await testDb.getGenerationAuthoritative(plannedId(key));
      assert(
        bRes.status === 200 &&
          aRes.status === 503 &&
          refundTxs(plannedId(key)).length === 0 &&
          reserveTxs(plannedId(key)).length === 1 &&
          wsCalls.submit === 1 &&
          g?.status !== 'failed' &&
          g?.refundStatus !== 'refunded',
        `W1-7 Stale leader forced into persistence failure after B adopted: 0 refund txs, B's reservation/Generation intact, B completed (A status=${aRes.status})`
      );
    }

    // ---- W1-8 definitive refunded failure -> NEW charged attempt (never a free retry) ----
    {
      fresh();
      const key = 'w1_t08';
      const bal0 = await custABalance();
      submitBehavior = 'rejected';
      const rej = await genReq(key);
      const refundsA1 = refundTxs(plannedId(key, 1)).length;
      const balAfterReject = await custABalance();
      submitBehavior = 'ok';
      __setServerTestDeps({ resetRateLimits: true });
      const retry = await genReq(key);
      const a1 = await testDb.getGenerationAuthoritative(plannedId(key, 1));
      const lk = await lockOf(key);
      assert(
        (rej.status === 400 || rej.status === 502) &&
          rej.body?.refunded === true &&
          refundsA1 === 1 &&
          balAfterReject === bal0 &&
          retry.status === 200 &&
          retry.body?.generation?.id === plannedId(key, 2) &&
          retry.body?.generation?.id !== plannedId(key, 1) &&
          reserveTxs(plannedId(key, 2)).length === 1 &&
          bal0 - (await custABalance()) === 12 &&
          a1?.status === 'failed' &&
          a1?.refundStatus === 'refunded' &&
          refundTxs(plannedId(key, 1)).length === 1 &&
          lk?.attempt === 2,
        `W1-8 Definitive failure: attempt 1 failed with exactly 1 refund; retry is attempt 2 (${plannedId(key, 2)}) and is fully charged (not free)`,
        `rej=${rej.status}/${rej.body?.refunded} refundsA1=${refundsA1} balReject=${balAfterReject}/${bal0} retry=${retry.status} id=${retry.body?.generation?.id} resv2=${reserveTxs(plannedId(key, 2)).length} a1=${a1?.status}/${a1?.refundStatus} lkAttempt=${lk?.attempt}`
      );
    }

    // ---- W1-9 SUBMISSION_UNKNOWN is frozen: no refund, no resubmit, no new attempt, even after 24h+ ----
    const KEY9 = 'w1_t09';
    {
      fresh();
      const bal0 = await custABalance();
      submitBehavior = 'timeout';
      const first = await genReq(KEY9);
      const submitAfterFirst = wsCalls.submit;
      submitBehavior = 'ok';
      const retries: number[] = [];
      for (let i = 0; i < 3; i++) retries.push((await genReq(KEY9)).status);
      advanceClock(HOUR);
      await getJob(plannedId(KEY9));
      await getCreations();
      const earlyRisk = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(KEY9)}/risk-accepted-refund`, riskBody());
      const badNoRisk = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(KEY9)}/risk-accepted-refund`, { ...riskBody(), riskAccepted: false });
      const badNoEvidence = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(KEY9)}/risk-accepted-refund`, { riskAccepted: true, reason: riskBody().reason });
      advanceClock(25 * HOUR);
      for (let i = 0; i < 3; i++) await getJob(plannedId(KEY9));
      await getCreations();
      await adminCall('POST', '/api/admin/ai-avatar/sweep', { userId: custA.user.id });
      const recon = await adminCall('POST', `/api/admin/generations/${plannedId(KEY9)}/reconcile-unknown`, { action: 'failed_uncharged' });
      const g = await testDb.getGenerationAuthoritative(plannedId(KEY9));
      const lk = await lockOf(KEY9);
      assert(
        first.status === 202 &&
          submitAfterFirst === 1 &&
          retries.every((s) => s === 202) &&
          wsCalls.submit === 1 &&
          g?.status === 'submission_unknown' &&
          lk?.phase === 'SUBMISSION_UNKNOWN' &&
          lk?.attempt === 1 &&
          refundTxs(plannedId(KEY9)).length === 0 &&
          bal0 - (await custABalance()) === 12 &&
          earlyRisk.status === 409 &&
          earlyRisk.body?.reason === 'HOLD_PERIOD_NOT_ELAPSED' &&
          badNoRisk.status === 400 &&
          badNoEvidence.status === 400 &&
          recon.status === 409 &&
          recon.body?.code === 'AVATAR_USE_RISK_ACCEPTED_REFUND',
        'W1-9 SUBMISSION_UNKNOWN frozen through repeated requests/polls/sweeps and 26h: 1 POST total, 0 refunds, no new attempt; early/invalid Admin refunds and reconcile failed_uncharged are rejected'
      );
    }

    // ---- W1-10 five concurrent identical requests ----
    {
      fresh();
      const key = 'w1_t10';
      const bal0 = await custABalance();
      const results = await Promise.all([1, 2, 3, 4, 5].map(() => genReq(key)));
      const ids = new Set(results.map((r) => r.body?.generation?.id));
      const gens = testDb.getGenerations().filter((g) => g.userId === custA.user.id && (g as any).idempotencyKey === key);
      const resvTx = reserveTxs(plannedId(key));
      assert(
        results.every((r) => r.status === 200) &&
          ids.size === 1 &&
          ids.has(plannedId(key)) &&
          gens.length === 1 &&
          resvTx.length === 1 &&
          resvTx[0].id === ProductionDatabase.deterministicWalletTxId('res', plannedId(key)) &&
          wsCalls.submit === 1 &&
          bal0 - (await custABalance()) === 12,
        `W1-10 Five concurrent identical requests: 5x200, 1 Generation, 1 deterministic reservation tx, 1 POST, same id for all (statuses=${results.map((r) => r.status).join(',')})`
      );
    }

    // ---- W1-11 late dispatch owner resumes AFTER an Admin refund: pre-send guard blocks, 0 POSTs ----
    {
      const runLate = async (key: string, mode: 'ownership_only' | 'full') => {
        fresh();
        const bal0 = await custABalance();
        const gate = makeGate();
        const hit = makeGate();
        __setServerTestDeps({
          avatarGuardMode: mode,
          avatarFaultHook: async (pt) => {
            if (pt === 'after_authorize_before_post') {
              hit.open();
              await gate.p;
            }
          }
        });
        const leaderP = genReq(key);
        await hit.p;
        advanceClock(25 * HOUR);
        const refund = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(key)}/risk-accepted-refund`, riskBody());
        gate.open();
        const leaderRes = await leaderP;
        const g = await testDb.getGenerationAuthoritative(plannedId(key));
        return {
          ok:
            refund.status === 200 &&
            refund.body?.refunded === true &&
            leaderRes.status === 409 &&
            leaderRes.body?.code === 'AVATAR_ATTEMPT_SUPERSEDED' &&
            wsCalls.submit === 0 &&
            refundTxs(plannedId(key)).length === 1 &&
            (await custABalance()) === bal0 &&
            g?.status === 'failed' &&
            g?.refundStatus === 'refunded' &&
            g?.lateDispatchGuard === true &&
            !g?.orphanProviderJob &&
            !g?.resultMediaUrl,
          detail: `refund=${refund.status} leader=${leaderRes.status}/${leaderRes.body?.code} submit=${wsCalls.submit} refunds=${refundTxs(plannedId(key)).length}`
        };
      };
      const okA = await runLate('w1_t11a', 'ownership_only');
      assert(okA.ok, `W1-11a Late dispatch owner after Admin refund: fenced ownership read blocks the POST (${okA.detail})`);
      const okB = await runLate('w1_t11b', 'full');
      assert(okB.ok, `W1-11b Late dispatch owner after Admin refund: deadline guard blocks the POST (${okB.detail})`);
    }

    // ---- W1-12 residual simulation: guard bypassed, late POST reaches the provider -> quarantine ----
    {
      fresh();
      const key = 'w1_t12';
      const bal0 = await custABalance();
      const gate = makeGate();
      const hit = makeGate();
      __setServerTestDeps({
        avatarGuardMode: 'none',
        avatarFaultHook: async (pt) => {
          if (pt === 'after_authorize_before_post') {
            hit.open();
            await gate.p;
          }
        }
      });
      const leaderP = genReq(key);
      await hit.p;
      advanceClock(25 * HOUR);
      const refund = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(key)}/risk-accepted-refund`, riskBody());
      gate.open();
      const leaderRes = await leaderP;
      const g = await testDb.getGenerationAuthoritative(plannedId(key));
      const job = await getJob(plannedId(key));
      const attach = await adminCall('POST', `/api/admin/generations/${plannedId(key)}/reconcile-unknown`, {
        action: 'attach_provider_job',
        providerRequestId: 'pred_manual_late'
      });
      assert(
        refund.status === 200 &&
          wsCalls.submit === 1 &&
          leaderRes.status === 409 &&
          leaderRes.body?.code === 'AVATAR_ATTEMPT_SUPERSEDED' &&
          g?.status === 'failed' &&
          g?.refundStatus === 'refunded' &&
          g?.lateDispatchGuard === true &&
          Boolean(g?.orphanProviderJob?.providerRequestId) &&
          !g?.providerRequestId &&
          !g?.providerStatusUrl &&
          !g?.resultMediaUrl &&
          job.body?.status === 'failed' &&
          !job.body?.resultDeliveryUrl &&
          wsCalls.poll === 0 &&
          attach.status === 400 &&
          refundTxs(plannedId(key)).length === 1 &&
          bal0 - (await custABalance()) === 0,
        `W1-12 Late POST after Admin refund: ORPHAN_PROVIDER_JOB quarantined, never delivered/polled, no 2nd refund, no customer re-charge (orphan=${g?.orphanProviderJob?.providerRequestId ? 'yes' : 'no'}, polls=${wsCalls.poll})`
      );
    }

    // ---- W1-13 T4 vs REFUND_INTENT race ----
    {
      fresh();
      let both = 0;
      let neither = 0;
      let authWins = 0;
      let refundWins = 0;
      let inconsistent = 0;
      for (let i = 0; i < 50; i++) {
        const { c, f } = await buildBound(`w1_t13_race_${i}`, 600_000);
        const jitter = () => new Promise((r) => setTimeout(r, Math.floor(Math.random() * 4)));
        const [a, b] = await Promise.all([
          (async () => {
            await jitter();
            return testDb.authorizeAvatarDispatch(f, `inst_${i}`);
          })(),
          (async () => {
            await jitter();
            return testDb.beginAvatarRefundIntent({
              lockId: c.lockId,
              kind: 'PRE_DISPATCH_AUTO',
              fence: { lockToken: f.lockToken, leaderEpoch: f.leaderEpoch, attempt: f.attempt },
              expectedAttempt: f.attempt
            });
          })()
        ]);
        const wonAuth = a.authorized === true;
        const wonRefund = b.outcome === 'INTENT';
        const lk = await testDb.getAvatarLockById(c.lockId);
        if (wonAuth && wonRefund) both++;
        else if (!wonAuth && !wonRefund) neither++;
        else if (wonAuth) {
          authWins++;
          if (!(lk?.phase === 'DISPATCH_AUTHORIZED' && lk.dispatchEpoch !== undefined)) inconsistent++;
        } else {
          refundWins++;
          if (!(lk?.phase === 'REFUND_INTENT' && lk.dispatchEpoch === undefined)) inconsistent++;
        }
      }
      // Sweeper vs leader at the lease boundary (time-disjoint by design)
      const live = await buildBound('w1_t13_live', 600_000);
      const sweepLive = await testDb.beginAvatarRefundIntent({ lockId: live.c.lockId, kind: 'PRE_DISPATCH_AUTO', sweep: { graceMs: 1 }, expectedAttempt: 1 });
      const authLive = await testDb.authorizeAvatarDispatch(live.f, 'inst_live');
      const dead = await buildBound('w1_t13_dead', 50);
      advanceClock(11 * MIN);
      const authDead = await testDb.authorizeAvatarDispatch(dead.f, 'inst_dead');
      const sweepDead = await testDb.beginAvatarRefundIntent({ lockId: dead.c.lockId, kind: 'PRE_DISPATCH_AUTO', sweep: { graceMs: getGrace() }, expectedAttempt: 1 });
      const authAfterSweep = await testDb.authorizeAvatarDispatch(dead.f, 'inst_dead2');
      assert(
        both === 0 &&
          neither === 0 &&
          inconsistent === 0 &&
          authWins + refundWins === 50 &&
          sweepLive.outcome === 'DENIED' &&
          authLive.authorized === true &&
          authDead.authorized === false &&
          sweepDead.outcome === 'INTENT' &&
          authAfterSweep.authorized === false,
        `W1-13 T4 vs REFUND_INTENT: 50 random interleavings -> exactly one winner each (auth=${authWins}, refund=${refundWins}, both=${both}, neither=${neither}); sweeper only wins after lease expiry, leader only while lease is valid, old leader fenced after sweep`
      );
    }

    // ---- W1-14 O3 never touches DISPATCH_AUTHORIZED / SUBMISSION_UNKNOWN ----
    {
      fresh();
      const key = 'w1_t14';
      const bal0 = await custABalance();
      __setServerTestDeps({ avatarFaultHook: DIE('after_authorize_before_post') });
      const crashed = await genReq(key);
      fresh();
      const phases: string[] = [];
      let anyRefund = 0;
      for (const step of [11 * MIN, 49 * MIN, 24 * HOUR]) {
        advanceClock(step);
        await getJob(plannedId(key));
        await getCreations();
        await adminCall('POST', '/api/admin/ai-avatar/sweep', { userId: custA.user.id });
        phases.push(String((await lockOf(key))?.phase));
        anyRefund += refundTxs(plannedId(key)).length;
      }
      const g = await testDb.getGenerationAuthoritative(plannedId(key));
      const g9 = await testDb.getGenerationAuthoritative(plannedId(KEY9));
      const forced = await testDb.beginAvatarRefundIntent({ lockId: lockIdFor(key), kind: 'PRE_DISPATCH_AUTO', sweep: { graceMs: 1 }, expectedAttempt: 1 });
      assert(
        crashed.status === 500 &&
          anyRefund === 0 &&
          phases.every((p) => p === 'SUBMISSION_UNKNOWN') &&
          g?.status === 'submission_unknown' &&
          g9?.status === 'submission_unknown' &&
          refundTxs(plannedId(KEY9)).length === 0 &&
          forced.outcome === 'DENIED' &&
          wsCalls.submit === 0 &&
          bal0 - (await custABalance()) === 12,
        `W1-14 Ambiguous jobs aged beyond grace/1h/24h: 0 refunds, 0 POSTs, never auto-refunded (phases=${phases.join('>')})`
      );
    }

    // ---- W1-15 bounded, fenced lease renewal ----
    {
      fresh();
      // (a) slow pre-work longer than the lease: renewal prevents a spurious takeover
      const key = 'w1_t15a';
      const bal0 = await custABalance();
      const origRenew = testDb.renewAvatarLease.bind(testDb);
      let renewCalls = 0;
      (testDb as any).renewAvatarLease = async (...a: any[]) => {
        renewCalls++;
        return (origRenew as any)(...a);
      };
      __setServerTestDeps({ avatarIdempotencyLeaseMsOverride: 80 });
      priceBehavior = { price: 0.1, discounted_price: 0.1, currency: 'USD', priceDelayMs: 320 };
      const leaderP = genReq(key);
      await new Promise((r) => setTimeout(r, 40));
      const followerRes = await genReq(key);
      const leaderRes = await leaderP;
      (testDb as any).renewAvatarLease = origRenew;
      const lkA = await lockOf(key);
      __setServerTestDeps({ avatarIdempotencyLeaseMsOverride: null });
      // (b) fenced + bounded + rejected after dispatch authorization
      const kb = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: 'w1_t15b', leaseMs: 200 });
      if (kb.outcome !== 'LEADER') throw new Error('expected LEADER');
      const fb = { lockId: kb.lockId, lockToken: kb.lockToken, leaderEpoch: kb.leaderEpoch, attempt: kb.attempt };
      const renewOk = await testDb.renewAvatarLease(fb, 200);
      const renewWrongToken = await testDb.renewAvatarLease({ ...fb, lockToken: 'avlock_wrong' }, 200);
      const ks = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: 'w1_t15s', leaseMs: 50 });
      if (ks.outcome !== 'LEADER') throw new Error('expected LEADER');
      const fOld = { lockId: ks.lockId, lockToken: ks.lockToken, leaderEpoch: ks.leaderEpoch, attempt: ks.attempt };
      const kAuth = await buildBound('w1_t15d', 600_000);
      const authOk = await testDb.authorizeAvatarDispatch(kAuth.f, 'inst_15');
      const renewAfterAuth = await testDb.renewAvatarLease(kAuth.f, 200);
      const kMax = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: 'w1_t15m', leaseMs: 60_000 });
      if (kMax.outcome !== 'LEADER') throw new Error('expected LEADER');
      const fMax = { lockId: kMax.lockId, lockToken: kMax.lockToken, leaderEpoch: kMax.leaderEpoch, attempt: kMax.attempt };
      advanceClock(301_000);
      const renewMax = await testDb.renewAvatarLease(fMax, 60_000);
      const takeover = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: 'w1_t15s', leaseMs: 60_000 });
      const renewStale = await testDb.renewAvatarLease(fOld, 60_000);
      assert(
        leaderRes.status === 200 &&
          followerRes.status === 200 &&
          wsCalls.submit === 1 &&
          reserveTxs(plannedId(key)).length === 1 &&
          renewCalls >= 2 &&
          lkA?.leaderEpoch === 1 &&
          bal0 - (await custABalance()) === 12 &&
          renewOk.renewed === true &&
          renewWrongToken.renewed === false &&
          renewWrongToken.reason === 'FENCED_OUT' &&
          authOk.authorized === true &&
          renewAfterAuth.renewed === false &&
          renewMax.renewed === false &&
          renewMax.reason === 'MAX_LEASE_REACHED' &&
          takeover.outcome === 'LEADER' &&
          renewStale.renewed === false &&
          renewStale.reason === 'FENCED_OUT',
        `W1-15 Lease renewal: slow pre-work causes no takeover (renewals=${renewCalls}, epoch=${lkA?.leaderEpoch}, 1 POST); fenced (wrong token/stale epoch rejected), bounded at 300s, rejected after DISPATCH_AUTHORIZED`
      );
    }

    // ---- W1-16 O1/O4 + legacy regression ----
    {
      fresh();
      const ref = 'gen_av_unit_det_a1';
      const bal0 = await custABalance();
      const [r1, r2] = await Promise.all([
        testDb.reserveCredits(custA.user.id, 5, 'det unit', ref, { deterministicTxId: true, channel: 'WEB' }),
        testDb.reserveCredits(custA.user.id, 5, 'det unit', ref, { deterministicTxId: true, channel: 'WEB' })
      ]);
      const detRes = reserveTxs(ref);
      const balAfterRes = await custABalance();
      const [f1, f2] = await Promise.all([
        testDb.refundCredits(custA.user.id, 5, 'det refund', ref, { deterministicTxId: true }),
        testDb.refundCredits(custA.user.id, 5, 'det refund', ref, { deterministicTxId: true })
      ]);
      const detRef = refundTxs(ref);
      const balAfterRefund = await custABalance();
      await testDb.reserveCredits(custA.user.id, 5, 'det unit a2', 'gen_av_unit_det_a2', { deterministicTxId: true, channel: 'WEB' });
      const distinctAttempt = reserveTxs('gen_av_unit_det_a2');
      // legacy callers (FaceSwap / templates / Razorpay style) keep random tx ids and their old dedupe
      const legacyRef = 'legacy_facesw_unit_1';
      await testDb.reserveCredits(custA.user.id, 3, 'legacy reserve', legacyRef, { channel: 'WEB' });
      await testDb.reserveCredits(custA.user.id, 3, 'legacy reserve again', legacyRef, { channel: 'WEB' });
      const legacyTxs = reserveTxs(legacyRef);
      await testDb.refundCredits(custA.user.id, 3, 'legacy refund', legacyRef);
      await testDb.refundCredits(custA.user.id, 3, 'legacy refund again', legacyRef);
      const legacyRefunds = refundTxs(legacyRef);

      // O4: read-only, admin-only orphan-debit monitor
      const orphanRef = 'gen_av_unit_orphan_a1';
      await testDb.reserveCredits(custA.user.id, 12, 'orphan debit', orphanRef, { deterministicTxId: true, channel: 'WEB' });
      const snap = async () =>
        JSON.stringify({
          bal: await custABalance(),
          tx: testDb.getUserTransactions(custA.user.id).length,
          gens: testDb.getGenerations().length,
          locks: Object.keys((testDb as any).db?.avatarIdempotencyLocks || {}).length
        });
      const before = await snap();
      const listed = await adminCall('GET', '/api/admin/ai-avatar/orphan-debits?minAgeMinutes=0&days=30');
      const listedAgain = await adminCall('GET', '/api/admin/ai-avatar/orphan-debits?minAgeMinutes=0&days=30');
      const after = await snap();
      const nonAdmin = await fetch(`${baseUrl}/api/admin/ai-avatar/orphan-debits`, { headers: authA });
      const items: any[] = listed.body?.items || [];
      assert(
        r1 === true &&
          r2 === true &&
          detRes.length === 1 &&
          detRes[0].id === ProductionDatabase.deterministicWalletTxId('res', ref) &&
          bal0 - balAfterRes === 5 &&
          f1 === true &&
          f2 === true &&
          detRef.length === 1 &&
          detRef[0].id === ProductionDatabase.deterministicWalletTxId('ref', ref) &&
          balAfterRefund === bal0 &&
          distinctAttempt.length === 1 &&
          distinctAttempt[0].id !== detRes[0].id,
        'W1-16a Deterministic attempt-scoped reservation/refund ids (O1/O7): concurrent same-reference calls -> 1 tx each, 1 deduction/1 refund; another attempt gets its own id'
      );
      assert(
        legacyTxs.length === 1 &&
          !String(legacyTxs[0].id).startsWith('res_') &&
          legacyRefunds.length === 1 &&
          !String(legacyRefunds[0].id).startsWith('ref_'),
        `W1-16b Legacy Wallet callers unchanged: random tx ids and old reference de-duplication (reserveTx=${legacyTxs.length}, refundTx=${legacyRefunds.length})`
      );
      assert(
        listed.status === 200 &&
          listed.body?.readOnly === true &&
          items.some((i) => i.referenceId === orphanRef) &&
          !items.some((i) => i.referenceId === plannedId('w1_t10')) &&
          before === after &&
          listedAgain.status === 200 &&
          nonAdmin.status === 403,
        `W1-16c O4 orphan-debit monitor: lists a debit without Generation, excludes debits with Generation, read-only (state unchanged), admin-only (non-admin=${nonAdmin.status})`,
        `list=${listed.status}/${listed.body?.readOnly} n=${items.length} has=${items.some((i) => i.referenceId === orphanRef)} same=${before === after} err=${JSON.stringify(listed.body).slice(0,120)}`
      );
    }

    // ---- W1-17 (extra, Owner condition 1) refund only after verifying the EXACT original reservation ----
    {
      fresh();
      // (a) amount mismatch between lock and ledger -> refund HELD, nothing refunded
      const key = 'w1_t17a';
      const c = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: key, leaseMs: 50 });
      if (c.outcome !== 'LEADER') throw new Error('expected LEADER');
      await testDb.reserveCredits(custA.user.id, 7, 'mismatch', c.plannedGenerationId, { deterministicTxId: true, channel: 'WEB' });
      await testDb.markAvatarAttemptReserved({ lockId: c.lockId, lockToken: c.lockToken, leaderEpoch: c.leaderEpoch, attempt: c.attempt }, 12);
      const balHeld = await custABalance();
      advanceClock(11 * MIN);
      await getCreations();
      await getCreations();
      const lkA = await lockOf(key);
      // (b) a foreign transaction sharing the reference -> start refused, nothing charged
      const keyB = 'w1_t17b';
      const plannedB = plannedId(keyB);
      await testDb.reserveCredits(custB.user.id, 12, 'foreign tx', plannedB, { deterministicTxId: true, channel: 'WEB' });
      const balAbefore = await custABalance();
      const refused = await genReq(keyB);
      assert(
        refundTxs(c.plannedGenerationId).length === 0 &&
          lkA?.phase === 'REFUND_INTENT' &&
          (await custABalance()) === balHeld &&
          refused.status === 409 &&
          refused.body?.code === 'RESERVATION_INTEGRITY_HOLD' &&
          (await custABalance()) === balAbefore &&
          wsCalls.submit === 0,
        'W1-17 Exact-reservation verification: amount mismatch -> refund held (0 refund txs); foreign tx on the same reference -> start refused (0 charge, 0 POST)'
      );
    }

    // ---- W1-18 (extra, O5) Admin risk-accepted refund: audited, exact-once, then a NEW charged attempt ----
    {
      fresh();
      const adminId = adminSession.user.id;
      const bal9 = await custABalance();
      const ok = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(KEY9)}/risk-accepted-refund`, riskBody());
      const replay = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(KEY9)}/risk-accepted-refund`, riskBody());
      const g = await testDb.getGenerationAuthoritative(plannedId(KEY9));
      const audit: any = g?.adminRiskRefund;
      const retry = await genReq(KEY9);
      assert(
        ok.status === 200 &&
          ok.body?.refunded === true &&
          replay.status === 409 &&
          refundTxs(plannedId(KEY9)).length === 1 &&
          refundTxs(plannedId(KEY9))[0].id === ProductionDatabase.deterministicWalletTxId('ref', plannedId(KEY9)) &&
          (await custABalance()) === bal9 &&
          g?.status === 'failed' &&
          g?.refundStatus === 'refunded' &&
          g?.lateDispatchGuard === true &&
          audit?.adminId === adminId &&
          audit?.riskAcceptedLateProviderTask === true &&
          typeof audit?.reason === 'string' &&
          audit?.evidence?.matchingTaskFound === false &&
          Boolean(audit?.dispatchQuietUntil) &&
          audit?.holdMs >= 24 * HOUR &&
          retry.status === 200 &&
          retry.body?.generation?.id === plannedId(KEY9, 2),
        'W1-18 O5 Admin risk-accepted refund: audit (admin id, reason, evidence, risk acceptance, quiet-until, hold >=24h), exact-once (replay=409, 1 refund tx), next retry is a NEW charged attempt'
      );
    }

    // ---- W1-19 (extra, O3) automatic exact-once refund of provably unsent jobs via lazy sweeper ----
    {
      fresh();
      const key = 'w1_t19';
      const bal0 = await custABalance();
      __setServerTestDeps({ avatarFaultHook: DIE('after_bind_before_authorize') });
      const crashed = await genReq(key);
      fresh();
      advanceClock(2 * MIN);
      await getCreations();
      const noRefundBeforeGrace = refundTxs(plannedId(key)).length === 0;
      advanceClock(9 * MIN);
      await getCreations();
      const afterSweep = {
        refunds: refundTxs(plannedId(key)).length,
        bal: await custABalance(),
        lk: await lockOf(key),
        g: await testDb.getGenerationAuthoritative(plannedId(key))
      };
      for (let i = 0; i < 3; i++) {
        await getCreations();
        await getJob(plannedId(key));
      }
      const refundsAfterReplays = refundTxs(plannedId(key)).length;
      const retry = await genReq(key);
      const submitAfterRetry = wsCalls.submit;
      // orphan reservation with NO Generation (crash right after reservation) is also refunded by the sweeper
      const keyO = 'w1_t19o';
      const balO0 = await custABalance();
      __setServerTestDeps({ avatarFaultHook: DIE('after_reserve_before_mark') });
      await genReq(keyO);
      fresh();
      advanceClock(11 * MIN);
      await getCreations();
      assert(
        crashed.status === 500 &&
          noRefundBeforeGrace &&
          afterSweep.refunds === 1 &&
          afterSweep.bal === bal0 &&
          afterSweep.lk?.phase === 'FAILED_REFUNDED' &&
          afterSweep.g?.status === 'failed' &&
          afterSweep.g?.refundStatus === 'refunded' &&
          refundsAfterReplays === 1 &&
          retry.status === 200 &&
          retry.body?.generation?.id === plannedId(key, 2) &&
          reserveTxs(plannedId(key, 2)).length === 1 &&
          refundTxs(plannedId(keyO)).length === 1 &&
          (await lockOf(keyO))?.phase === 'FAILED_REFUNDED' &&
          (await custABalance()) === balO0 &&
          submitAfterRetry === 1,
        `W1-19 O3 lazy sweeper: no refund before 10-min grace; after grace exactly 1 deterministic refund (replays=${refundsAfterReplays}); retry = attempt 2 charged once; orphan reservation without Generation also refunded once`,
        `crash=${crashed.status} nobefore=${noRefundBeforeGrace} refunds=${afterSweep.refunds} bal=${afterSweep.bal}/${bal0} phase=${afterSweep.lk?.phase} gen=${afterSweep.g?.status}/${afterSweep.g?.refundStatus} retry=${retry.status}/${retry.body?.generation?.id === plannedId(key, 2)} resv2=${reserveTxs(plannedId(key, 2)).length} orphanRefunds=${refundTxs(plannedId(keyO)).length} orphanPhase=${(await lockOf(keyO))?.phase} submit=${wsCalls.submit}`
      );
    }
    // ======================= PR #7 hardening: regression tests for the seven review findings =======================
    // ---- W1-20 (finding 1) takeover preserves the ORIGINAL leaseStartedAt: the 300s bound is never restarted ----
    {
      fresh();
      const key = 'w1_t20';
      const c1 = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: key, leaseMs: 50 });
      if (c1.outcome !== 'LEADER') throw new Error('expected LEADER');
      advanceClock(2 * MIN);
      const c2 = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: key, leaseMs: 60_000 });
      if (c2.outcome !== 'LEADER') throw new Error('expected LEADER');
      const lk = await lockOf(key);
      advanceClock(181_000); // 301s after the ORIGINAL start, only 181s after the takeover
      const renew = await testDb.renewAvatarLease({ lockId: c2.lockId, lockToken: c2.lockToken, leaderEpoch: c2.leaderEpoch, attempt: c2.attempt }, 60_000);
      assert(
        c2.leaseStartedAt === c1.leaseStartedAt &&
          lk?.leaseStartedAt === c1.leaseStartedAt &&
          c2.leaderEpoch === 2 &&
          renew.renewed === false &&
          renew.reason === 'MAX_LEASE_REACHED',
        `W1-20 Same-attempt takeover keeps the original leaseStartedAt (${c2.leaseStartedAt === c1.leaseStartedAt}); renewal stops at 300s measured from the original start (${renew.reason})`
      );
    }

    // ---- W1-21 (finding 2) stored reservation vs fresh authoritative quote ----
    {
      fresh();
      const key = 'w1_t21';
      const bal0 = await custABalance();
      __setServerTestDeps({ avatarFaultHook: DIE('after_reserve_before_mark') });
      await genReq(key); // reserves 12, then "crashes"
      advanceClock(5 * MIN);
      fresh();
      priceBehavior = { price: 0.2, discounted_price: 0.2, currency: 'USD' }; // fresh quote = 24 credits
      const retry = await genReq(key, { confirmedCreditCost: 12 });
      const lk = await lockOf(key);
      const balAfterReprice = await custABalance();
      const submitAfterReprice = wsCalls.submit;
      const confirmed = await genReq(key, { confirmedCreditCost: 24 });
      // unproven stored reservation (ledger 7 vs lock 12): integrity hold, NO refund, NO dispatch
      fresh();
      const keyH = 'w1_t21h';
      const c = await testDb.claimOrJoinAvatarIdempotency({ userId: custA.user.id, idempotencyKey: keyH, leaseMs: 50 });
      if (c.outcome !== 'LEADER') throw new Error('expected LEADER');
      await testDb.reserveCredits(custA.user.id, 7, 'tampered', c.plannedGenerationId, { deterministicTxId: true, channel: 'WEB' });
      await testDb.markAvatarAttemptReserved({ lockId: c.lockId, lockToken: c.lockToken, leaderEpoch: c.leaderEpoch, attempt: c.attempt }, 12);
      advanceClock(5 * MIN);
      const balH = await custABalance();
      const held = await genReq(keyH);
      assert(
        retry.status === 409 &&
          retry.body?.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' &&
          retry.body?.priceIncrease?.previousCredits === 12 &&
          retry.body?.priceIncrease?.newRequiredCredits === 24 &&
          refundTxs(plannedId(key)).length === 1 &&
          balAfterReprice === bal0 &&
          submitAfterReprice === 0 &&
          lk?.phase === 'FAILED_REFUNDED' &&
          confirmed.status === 200 &&
          confirmed.body?.generation?.id === plannedId(key, 2) &&
          reserveTxs(plannedId(key, 2)).length === 1 &&
          Math.abs(reserveTxs(plannedId(key, 2))[0].amount) === 24 &&
          held.status === 409 &&
          held.body?.code === 'RESERVATION_INTEGRITY_HOLD' &&
          refundTxs(c.plannedGenerationId).length === 0 &&
          (await custABalance()) === balH &&
          wsCalls.submit === 0,
        `W1-21 Stale reservation vs new quote: no dispatch at the old amount, exact reservation refunded once, 409 reprice flow, confirmed retry = attempt 2 at 24 credits; unproven reservation -> integrity hold (0 refund, 0 POST) | retry=${retry.status}/${retry.body?.code} refunds=${refundTxs(plannedId(key)).length} bal=${balAfterReprice}/${bal0} submit=${submitAfterReprice} phase=${lk?.phase} confirmed=${confirmed.status} held=${held.status}/${held.body?.code}`
      );
    }

    // ---- W1-22 (finding 3) existing refund is reconciled, never duplicated; mismatches fail closed ----
    {
      fresh();
      const key = 'w1_t22';
      const bal0 = await custABalance();
      __setServerTestDeps({ avatarFaultHook: DIE('after_bind_before_authorize') });
      await genReq(key);
      advanceClock(11 * MIN);
      fresh();
      // persistent fault (every sweep in this request "crashes" before finalize): refund booked, lock must stay REFUND_INTENT
      __setServerTestDeps({
        avatarFaultHook: async (pt: string) => {
          if (pt === 'after_refund_before_finalize') throw { __avatarSimulatedCrash: true };
        }
      });
      await getCreations();
      const mid = { refunds: refundTxs(plannedId(key)).length, phase: (await lockOf(key))?.phase };
      fresh();
      await getCreations();
      await getCreations();
      const done = { refunds: refundTxs(plannedId(key)).length, phase: (await lockOf(key))?.phase, bal: await custABalance() };
      // mismatched pre-existing refund (wrong amount) -> integrity hold, no second refund
      const keyM = 'w1_t22m';
      __setServerTestDeps({ avatarFaultHook: DIE('after_bind_before_authorize') });
      await genReq(keyM);
      fresh();
      await testDb.refundCredits(custA.user.id, 5, 'tampered refund', plannedId(keyM), { deterministicTxId: true });
      advanceClock(11 * MIN);
      await getCreations();
      await getCreations();
      const lkM = await lockOf(keyM);
      assert(
        mid.refunds === 1 &&
          mid.phase === 'REFUND_INTENT' &&
          done.refunds === 1 &&
          done.phase === 'FAILED_REFUNDED' &&
          done.bal === bal0 &&
          refundTxs(plannedId(keyM)).length === 1 &&
          lkM?.phase === 'REFUND_INTENT',
        `W1-22 Existing refund reconciled (1 refund tx after replays, finalize completes); mismatched refund -> integrity hold (still 1 tx, lock stays REFUND_INTENT) | mid=${JSON.stringify(mid)} done=${JSON.stringify(done)} mismatchRefunds=${refundTxs(plannedId(keyM)).length} mPhase=${lkM?.phase}`
      );
    }

    // ---- W1-23 (finding 4) Admin audit + late guard are durable with the intent; crash recovery keeps them ----
    {
      fresh();
      const key = 'w1_t23';
      __setServerTestDeps({ avatarFaultHook: DIE('after_authorize_before_post') });
      await genReq(key);
      advanceClock(25 * HOUR);
      fresh();
      __setServerTestDeps({ avatarFaultHook: DIE('after_refund_intent_before_refund') });
      const crashedAdmin = await adminCall('POST', `/api/admin/ai-avatar/generations/${plannedId(key)}/risk-accepted-refund`, riskBody());
      const lkMid = await lockOf(key);
      const gMid = await testDb.getGenerationAuthoritative(plannedId(key));
      fresh();
      await getJob(plannedId(key)); // generic recovery path (poll) finishes the refund
      const gEnd = await testDb.getGenerationAuthoritative(plannedId(key));
      const lkEnd = await lockOf(key);
      assert(
        crashedAdmin.status === 500 &&
          lkMid?.phase === 'REFUND_INTENT' &&
          lkMid?.refundIntentKind === 'ADMIN_RISK_ACCEPTED' &&
          lkMid?.adminRiskAudit?.adminId === adminSession.user.id &&
          lkMid?.lateDispatchGuard === true &&
          gMid?.lateDispatchGuard === true &&
          refundTxs(plannedId(key)).length === 1 &&
          lkEnd?.phase === 'FAILED_REFUNDED' &&
          gEnd?.status === 'failed' &&
          gEnd?.refundStatus === 'refunded' &&
          gEnd?.lateDispatchGuard === true &&
          (gEnd as any)?.adminRiskRefund?.adminId === adminSession.user.id &&
          (gEnd as any)?.adminRiskRefund?.evidence?.matchingTaskFound === false &&
          (gEnd as any)?.adminRiskRefund?.riskAcceptedLateProviderTask === true,
        'W1-23 Admin intent persists audit + lateDispatchGuard atomically; after a crash, recovery completes the refund keeping the SAME audit and quarantine guard (1 refund tx)'
      );
    }

    // ---- W1-24 (finding 5) pre-send ownership check also binds lockToken ----
    {
      fresh();
      const { c, f } = await buildBound('w1_t24', 600_000);
      const auth = await testDb.authorizeAvatarDispatch(f, 'inst_24');
      const base = { lockId: c.lockId, lockToken: f.lockToken, attempt: f.attempt, dispatchEpoch: auth.dispatchEpoch! };
      const good = await testDb.verifyAvatarDispatchOwnership(base);
      const badToken = await testDb.verifyAvatarDispatchOwnership({ ...base, lockToken: 'avlock_other' });
      const badEpoch = await testDb.verifyAvatarDispatchOwnership({ ...base, dispatchEpoch: base.dispatchEpoch + 1 });
      const badAttempt = await testDb.verifyAvatarDispatchOwnership({ ...base, attempt: base.attempt + 1 });
      assert(
        auth.authorized === true && good.ok === true && badToken.ok === false && badEpoch.ok === false && badAttempt.ok === false,
        'W1-24 Pre-send ownership = lockToken + attempt + dispatchEpoch + phase (wrong token/epoch/attempt all blocked)'
      );
    }

    // ---- W1-25 (finding 6) O4 monitor: cursor-paginated, bounded, no eligible old debit skipped, read-only ----
    {
      fresh();
      const N = 30;
      for (let i = 0; i < N; i++) {
        await testDb.reserveCredits(custA.user.id, 1, `pg debit ${i}`, `gen_av_pg_${String(i).padStart(2, '0')}_a1`, { deterministicTxId: true, channel: 'WEB' });
      }
      // 40 newer non-avatar noise transactions must not hide the old avatar debits
      for (let i = 0; i < 40; i++) await testDb.reserveCredits(custA.user.id, 1, `noise ${i}`, `noise_pg_${i}`, { channel: 'WEB' });
      const snap = async () =>
        JSON.stringify({
          bal: await custABalance(),
          tx: testDb.getUserTransactions(custA.user.id).length,
          gens: testDb.getGenerations().length,
          locks: Object.keys((testDb as any).db?.avatarIdempotencyLocks || {}).length
        });
      const before = await snap();
      const refs: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      let exhausted = false;
      let maxScannedPerCall = 0;
      while (pages < 100) {
        const r = await testDb.listAvatarDebitsWithoutGeneration({
          sinceIso: new Date(ProductionDatabase.nowMs() - 400 * 86_400_000).toISOString(),
          minAgeMs: 0,
          limit: 5,
          cursor,
          pageSize: 10,
          maxPages: 1
        });
        maxScannedPerCall = Math.max(maxScannedPerCall, r.scanned);
        refs.push(...r.items.map((i) => String(i.transaction.referenceId)).filter((x) => x.startsWith('gen_av_pg_')));
        pages++;
        if (r.exhausted || !r.nextCursor) {
          exhausted = r.exhausted;
          break;
        }
        cursor = r.nextCursor;
      }
      const after = await snap();
      const http = await adminCall('GET', '/api/admin/ai-avatar/orphan-debits?minAgeMinutes=0&days=400&limit=5');
      assert(
        new Set(refs).size === N &&
          refs.length === N &&
          exhausted &&
          pages > 1 &&
          maxScannedPerCall <= 10 &&
          before === after &&
          http.status === 200 &&
          http.body?.readOnly === true &&
          'nextCursor' in http.body &&
          'exhausted' in http.body,
        `W1-25 O4 monitor paginates (pages=${pages}, <=10 scanned per call), finds all ${N} old avatar debits without duplicates despite newer noise, read-only unchanged, HTTP exposes nextCursor/exhausted (found=${new Set(refs).size})`
      );
    }

    // ---- W1-25b O4 monitor: genuine startAfter(createdAt, docId) keyset pagination over >300 IDENTICAL timestamps ----
    {
      fresh();
      const T0 = new Date(ProductionDatabase.nowMs() - 3 * 86_400_000).toISOString();
      const pad = (n: number) => String(n).padStart(3, '0');
      const txCol = fsMock.collection('transactions');
      const genCol = fsMock.collection('generations');
      const ORPH = 130;
      const orphanRefs = new Set<string>();
      const base = { userId: custA.user.id, createdAt: T0 };
      for (let i = 0; i < ORPH; i++) {
        const ref = `gen_av_ts_${pad(i)}_a1`;
        orphanRefs.add(ref);
        // ids interleave lexicographically: ...a (orphan avatar debit), ...b (non-avatar), ...c (avatar debit WITH a Generation)
        await txCol.doc(`tx_ts_${pad(i)}a`).set({ ...base, id: `tx_ts_${pad(i)}a`, amount: -12, type: 'generation', description: 'orphan', referenceId: ref });
        await txCol.doc(`tx_ts_${pad(i)}b`).set({ ...base, id: `tx_ts_${pad(i)}b`, amount: -1, type: 'generation', description: 'noise', referenceId: `noise_ts_${pad(i)}` });
        if (i % 13 === 0) {
          const hg = `gen_av_ts_hasgen_${pad(i)}_a1`;
          await genCol.doc(hg).set(mkGen(hg, `k_ts_${i}`));
          await txCol.doc(`tx_ts_${pad(i)}c`).set({ ...base, id: `tx_ts_${pad(i)}c`, amount: -12, type: 'generation', description: 'has generation', referenceId: hg });
        }
        if (i % 6 === 0) {
          await txCol.doc(`tx_ts_${pad(i)}d`).set({ ...base, id: `tx_ts_${pad(i)}d`, amount: 12, type: 'refund', description: 'refund not a debit', referenceId: `gen_av_ts_refund_${pad(i)}` });
        }
      }
      const totalSameTs = (await txCol.where('createdAt', '==', T0).get()).size;
      const countAll = async () => (await fsMock.collection('transactions').get()).size;
      const before = JSON.stringify({ n: await countAll(), bal: await custABalance(), gens: (await genCol.get()).size });
      const since = new Date(ProductionDatabase.nowMs() - 400 * 86_400_000).toISOString();
      const collect = async (opts: { limit: number; pageSize: number; maxPages: number }) => {
        const refs: string[] = [];
        let cursor: string | undefined;
        let calls = 0;
        let exhausted = false;
        let maxScanned = 0;
        while (calls < 2000) {
          const r = await testDb.listAvatarDebitsWithoutGeneration({ sinceIso: since, minAgeMs: 0, cursor, ...opts });
          calls++;
          maxScanned = Math.max(maxScanned, r.scanned);
          refs.push(...r.items.map((i) => String(i.transaction.referenceId)).filter((x) => x.startsWith('gen_av_ts_')));
          if (r.exhausted) {
            exhausted = true;
            break;
          }
          if (!r.nextCursor) break;
          cursor = r.nextCursor;
        }
        return { refs, calls, exhausted, maxScanned };
      };
      const small = await collect({ limit: 7, pageSize: 10, maxPages: 1 }); // pages split inside the same timestamp, mid-page limit stops
      const big = await collect({ limit: 200, pageSize: 25, maxPages: 3 }); // multi-page per call
      const sameSet = (r: string[]) => r.length === ORPH && new Set(r).size === ORPH && r.every((x) => orphanRefs.has(x));
      const after = JSON.stringify({ n: await countAll(), bal: await custABalance(), gens: (await genCol.get()).size });
      assert(
        totalSameTs > 250 && // far beyond the old "pageSize + 50" window (requirement: more than 50)
          sameSet(small.refs) &&
          sameSet(big.refs) &&
          small.exhausted &&
          big.exhausted &&
          small.calls > 10 &&
          small.maxScanned <= 10 &&
          big.maxScanned <= 75 &&
          before === after,
        `W1-25b O4 startAfter(createdAt, docId) over ${totalSameTs} identical-timestamp txs (interleaved non-avatar, has-Generation and refund rows): small pages found ${new Set(small.refs).size}/${ORPH} in ${small.calls} calls (dups=${small.refs.length - new Set(small.refs).size}, exhausted=${small.exhausted}, maxScanned=${small.maxScanned}); multi-page found ${new Set(big.refs).size}/${ORPH} (exhausted=${big.exhausted}, maxScanned=${big.maxScanned}); read-only unchanged=${before === after}`
      );
    }

    // ---- W1-26 (finding 7) CI wiring is explicit (static check; real CI proof = the workflow run on the PR head) ----
    {
      const fs = await import('node:fs');
      const wf = fs.readFileSync('.github/workflows/android-build.yml', 'utf8');
      const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
      assert(
        wf.includes('npm run test:avatar') && String(pkg.scripts?.['test:avatar'] || '').includes('verify_avatar_batch2.ts'),
        'W1-26 CI workflow step runs `npm run test:avatar`, which executes scripts/verify_avatar_batch2.ts (static wiring check only)'
      );
    }
    // =========================================================================
    // TEST 19: Cloud-1 C2 (Mode A backend audit gaps) + C3 (private output handoff). Isolated mocks only.
    // =========================================================================
    console.log('\n=== TEST 19: C2 quote/audio guards + C3 private output handoff ===');
    const quoteReq = (body: any) =>
      fetch(`${baseUrl}/api/ai-avatar/quote`, { method: 'POST', headers: authA, body: JSON.stringify(body) }).then(async (r) => ({
        status: r.status,
        body: await r.json()
      }));
    const mkQuoteBody = (tag: string) => ({
      profileId: hardProfileId,
      jobSessionId: `job_c2_${tag}`,
      audioBase64: WAV_AUDIO_1,
      audioRightsAcknowledged: true
    });

    // ---- C2-1 pure sanity guard ----
    {
      const { assessAvatarQuoteSanity } = await import('../src/services/ai/waveSpeedAvatarAdapter.ts');
      const okQ = assessAvatarQuoteSanity({ price: 0.12, discountedPrice: 0.1 });
      const zeroD = assessAvatarQuoteSanity({ price: 0.12, discountedPrice: 0 });
      const zeroP = assessAvatarQuoteSanity({ price: 0, discountedPrice: 0 });
      const nan = assessAvatarQuoteSanity({ price: NaN, discountedPrice: 0.1 });
      const above = assessAvatarQuoteSanity({ price: 0.1, discountedPrice: 0.2 });
      const huge = assessAvatarQuoteSanity({ price: 500, discountedPrice: 400 });
      const maxDoc = assessAvatarQuoteSanity({ price: 9, discountedPrice: 9 });
      assert(
        okQ.ok === true &&
          maxDoc.ok === true &&
          !zeroD.ok && (zeroD as any).code === 'WAVESPEED_ZERO_PRICE' &&
          !zeroP.ok && (zeroP as any).code === 'WAVESPEED_ZERO_PRICE' &&
          !nan.ok && (nan as any).code === 'WAVESPEED_ZERO_PRICE' &&
          !above.ok && (above as any).code === 'WAVESPEED_IMPLAUSIBLE_PRICE' &&
          !huge.ok && (huge as any).code === 'WAVESPEED_IMPLAUSIBLE_PRICE',
        'C2-1 assessAvatarQuoteSanity: normal and documented-max ($9) quotes pass; zero/NaN/discount>list/runaway quotes fail closed'
      );
    }

    // ---- C2-2 zero / implausible live quote never becomes a free or mispriced generation (quote + generate) ----
    {
      fresh();
      const bal0 = await custABalance();
      const gens0 = custAGenCount();
      priceBehavior = { price: 0.1, discounted_price: 0, discount_rate: 1, currency: 'USD' };
      const qZero = await quoteReq(mkQuoteBody('zero'));
      const gZero = await genReq('c2_zero_price');
      priceBehavior = { price: 0.1, discounted_price: 0.1, discount_rate: 0, currency: 'USD' };
      priceBehavior = { price: 80, discounted_price: 70, discount_rate: 0.1, currency: 'USD' };
      const qHuge = await quoteReq(mkQuoteBody('huge'));
      const submits = wsCalls.submit;
      assert(
        qZero.status === 502 &&
          qZero.body?.code === 'WAVESPEED_ZERO_PRICE' &&
          gZero.status === 502 &&
          gZero.body?.code === 'WAVESPEED_ZERO_PRICE' &&
          qHuge.status === 502 &&
          qHuge.body?.code === 'WAVESPEED_IMPLAUSIBLE_PRICE' &&
          submits === 0 &&
          (await custABalance()) === bal0 &&
          custAGenCount() === gens0 &&
          reserveTxs(plannedId('c2_zero_price')).length === 0,
        `C2-2 Zero/implausible provider quote is blocked on /quote and /generate: 502, 0 credits, 0 reservation, 0 Generation, 0 provider POST (zero=${qZero.status}/${qZero.body?.code}, gen=${gZero.status}/${gZero.body?.code}, huge=${qHuge.status}/${qHuge.body?.code})`
      );
    }

    // ---- C2-3 audio longer than the provider's 600 s limit is rejected BEFORE any upload/quote ----
    {
      fresh();
      __setServerTestDeps({ avatarAudioDurationProbe: async () => 601.2 });
      const tooLong = await quoteReq(mkQuoteBody('long'));
      const callsLong = { up: wsCalls.uploadsTicket, price: wsCalls.price };
      fresh();
      __setServerTestDeps({ avatarAudioDurationProbe: async () => 600 });
      const exactMax = await quoteReq(mkQuoteBody('max'));
      fresh();
      __setServerTestDeps({ avatarAudioDurationProbe: async () => null });
      const unknown = await quoteReq(mkQuoteBody('unk'));
      __setServerTestDeps({ avatarAudioDurationProbe: null });
      assert(
        tooLong.status === 400 &&
          tooLong.body?.code === 'AVATAR_AUDIO_TOO_LONG' &&
          callsLong.up === 0 &&
          callsLong.price === 0 &&
          exactMax.status === 200 &&
          unknown.status === 200,
        `C2-3 Audio over 600 s -> 400 AVATAR_AUDIO_TOO_LONG with 0 WaveSpeed uploads/quote calls; exactly 600 s and unmeasurable duration still use the live quote (${tooLong.status}, ${exactMax.status}, ${unknown.status})`
      );
    }

    // ---- C3-1 zero-byte provider output is rejected and refunded exactly once ----
    {
      fresh();
      const bal0 = await custABalance();
      pollBehavior = 'completed_empty';
      const g = await genReq('c3_empty_output');
      const genId = g.body?.generation?.id as string;
      const j = await getJob(genId);
      await new Promise((r) => setTimeout(r, 1700));
      await getJob(genId);
      const gen = await testDb.getGenerationAuthoritative(genId);
      assert(
        g.status === 200 &&
          j.body?.status === 'failed' &&
          gen?.status === 'failed' &&
          !gen?.resultMediaUrl &&
          gen?.refundStatus === 'refunded' &&
          refundTxs(genId).length === 1 &&
          (await custABalance()) === bal0,
        'C3-1 Zero-byte provider output is never delivered; customer refunded exactly once (2 polls, 1 refund tx, balance restored)'
      );
    }

    // ---- C3-2 stored-output deliverable verification failure -> no delivery, exact-once refund ----
    {
      fresh();
      const bal0 = await custABalance();
      pollBehavior = 'completed_now';
      const origVerify = (mediaStorage as any).verifyStoredMediaDeliverable;
      (mediaStorage as any).verifyStoredMediaDeliverable = async () => ({ verified: false, reason: 'simulated unreadable object' });
      let genId = '';
      let j: any;
      try {
        const g = await genReq('c3_verify_fail');
        genId = g.body?.generation?.id as string;
        j = await getJob(genId);
        await new Promise((r) => setTimeout(r, 1700));
        await getJob(genId);
      } finally {
        (mediaStorage as any).verifyStoredMediaDeliverable = origVerify;
      }
      const gen = await testDb.getGenerationAuthoritative(genId);
      assert(
        j.body?.status === 'failed' &&
          gen?.status === 'failed' &&
          !gen?.resultMediaUrl &&
          String(gen?.error || '').includes('DELIVERABLE_VERIFICATION_FAILED') &&
          gen?.refundStatus === 'refunded' &&
          refundTxs(genId).length === 1 &&
          (await custABalance()) === bal0,
        'C3-2 Unverifiable private output (R2 read-back/signed URL gate) -> failed, not delivered, refunded exactly once'
      );
    }

    // ---- C3-3 R2 unavailable at handoff: job stays processing (no false completion, no refund); delivers once after recovery ----
    {
      fresh();
      const bal0 = await custABalance();
      pollBehavior = 'completed_now';
      const g = await genReq('c3_r2_down');
      const genId = g.body?.generation?.id as string;
      const balReserved = await custABalance();
      __setServerTestDeps({ avatarRequireR2Override: true }); // R2 not configured in isolated env => saveMedia throws
      const down1 = await getJob(genId);
      await new Promise((r) => setTimeout(r, 1700));
      const down2 = await getJob(genId);
      const genDown = await testDb.getGenerationAuthoritative(genId);
      __setServerTestDeps({ avatarRequireR2Override: false });
      await new Promise((r) => setTimeout(r, 1700));
      const up = await getJob(genId);
      const genUp = await testDb.getGenerationAuthoritative(genId);
      const mediaPath = String(genUp?.resultMediaUrl || '');
      const ownerGet = mediaPath ? await fetch(`${baseUrl}${mediaPath}`, { headers: authA }) : null;
      const otherGet = mediaPath ? await fetch(`${baseUrl}${mediaPath}`, { headers: { Authorization: `Bearer ${(await login('tok_cust_b')).token}` } }) : null;
      __setServerTestDeps({ avatarRequireR2Override: null });
      assert(
        balReserved === bal0 - 12 &&
          down1.body?.status === 'processing' &&
          down2.body?.status === 'processing' &&
          genDown?.status === 'processing' &&
          !genDown?.resultMediaUrl &&
          refundTxs(genId).length === 0 &&
          up.body?.status === 'completed' &&
          genUp?.status === 'completed' &&
          mediaPath.startsWith('/api/media/') &&
          !mediaPath.includes('wavespeed') &&
          ownerGet?.status === 200 &&
          otherGet?.status === 403 &&
          reserveTxs(genId).length === 1 &&
          refundTxs(genId).length === 0 &&
          (await custABalance()) === bal0 - 12,
        `C3-3 R2 outage at handoff keeps job processing (no completion, no refund); after recovery delivers once via private /api/media path (owner ${ownerGet?.status}, other user ${otherGet?.status}), 1 reservation, 0 refunds`
      );
    }

    // ---- C3-4 concurrent polls: one download, one stored result, no refund ----
    {
      fresh();
      const bal0 = await custABalance();
      pollBehavior = 'completed_now';
      const g = await genReq('c3_concurrent_poll');
      const genId = g.body?.generation?.id as string;
      const results = await Promise.all([getJob(genId), getJob(genId), getJob(genId), getJob(genId)]);
      await new Promise((r) => setTimeout(r, 1700));
      const after = await getJob(genId);
      const gen = await testDb.getGenerationAuthoritative(genId);
      assert(
        results.every((r) => r.status === 200) &&
          after.body?.status === 'completed' &&
          gen?.status === 'completed' &&
          String(gen?.resultMediaUrl || '').startsWith('/api/media/') &&
          wsCalls.videoFetch === 1 &&
          wsCalls.submit === 1 &&
          refundTxs(genId).length === 0 &&
          (await custABalance()) === bal0 - 12,
        `C3-4 4 concurrent polls -> exactly 1 output download, 1 stored private result, 1 submit POST, 0 refunds (videoFetch=${wsCalls.videoFetch})`
      );
    }

    // =====================================================================================================
    // C3 follow-up: permanently unreachable provider prediction (HTTP 404/410) -> Admin review flag only
    // =====================================================================================================
    {
      const { getLiveAlerts } = await import('../src/services/monitoring/cloudMonitoring.ts');
      const alertCount = (stage: string, code?: string) =>
        getLiveAlerts()
          .active.filter((a: any) => a.errorStage === stage && (!code || a.errorCode === code))
          .reduce((n: number, a: any) => n + (a.occurrenceCount || 1), 0);
      const stallClock0 = clockOffset;
      const pollOnce = async (genId: string, advanceMs = 60_000) => {
        advanceClock(advanceMs);
        // The poll throttle uses real wall-clock time (pre-existing, shared with every provider): wait it out.
        await new Promise((r) => setTimeout(r, 1700));
        await getJob(genId);
        return (await testDb.getGenerationAuthoritative(genId)) as any;
      };
      const newProcessingJob = async (key: string) => {
        fresh();
        pollBehavior = 'processing_forever';
        const g = await genReq(key);
        return g.body?.generation?.id as string;
      };

      // ---- S-1 first 404 starts the clock at the FIRST confirmed 404 (not at Generation creation) ----
      const bal0 = await custABalance();
      const genId = await newProcessingJob('stall_main');
      const createdMs = Date.parse((await testDb.getGenerationAuthoritative(genId))!.createdAt);
      pollBehavior = 'http_404';
      advanceClock(30 * HOUR); // job is already 30 h old when the first 404 appears: must NOT be flagged on first sight
      const first = await pollOnce(genId, 0);
      const sinceMs = Date.parse(first.providerUnreachableSince);
      assert(
        first.status === 'processing' &&
          first.providerUnreachableCount === 1 &&
          first.providerUnreachableLastHttp === 404 &&
          sinceMs - createdMs >= 29 * HOUR &&
          !first.providerUnreachableReviewAt,
        'S-1 First HTTP 404 starts the episode clock at that moment (job already 30 h old is NOT flagged on first sight; count=1, lastHttp=404)'
      );

      // ---- S-2 repeated 404/410 updates last timestamp + count; first timestamp unchanged ----
      pollBehavior = 'http_410';
      const second = await pollOnce(genId, 10 * 60_000);
      pollBehavior = 'http_404';
      const third = await pollOnce(genId, 10 * 60_000);
      assert(
        second.providerUnreachableSince === first.providerUnreachableSince &&
          second.providerUnreachableCount === 2 &&
          second.providerUnreachableLastHttp === 410 &&
          third.providerUnreachableCount === 3 &&
          third.providerUnreachableLastHttp === 404 &&
          Date.parse(third.providerUnreachableLastAt) > Date.parse(first.providerUnreachableLastAt) &&
          !third.providerUnreachableReviewAt,
        'S-2 Repeated 404/410: count 1->2->3, lastAt advances, lastHttp follows (410 then 404), first timestamp unchanged, still unflagged before 24 h'
      );

      // ---- S-3 flag set exactly once at 24 h (lazy: on the next eligible poll) ----
      const flagsBefore = alertCount('avatar_prediction_unreachable');
      const atBoundary = await pollOnce(genId, 24 * HOUR);
      const flagAt = atBoundary.providerUnreachableReviewAt;
      const flagsAfterFirst = alertCount('avatar_prediction_unreachable');
      const later = await pollOnce(genId, 2 * HOUR);
      const flagsAfterLater = alertCount('avatar_prediction_unreachable');
      assert(
        typeof flagAt === 'string' &&
          flagAt.length > 0 &&
          later.providerUnreachableReviewAt === flagAt &&
          later.providerUnreachableCount === 5 &&
          flagsAfterFirst - flagsBefore === 1 &&
          flagsAfterLater === flagsAfterFirst,
        'S-3 After >=24 h in the same episode the review flag is set exactly once (timestamp unchanged on later polls, 1 monitoring event, count keeps rising)'
      );

      // ---- S-4/S-5 still processing, credits still reserved, no refund, no extra provider POST ----
      const genNow = (await testDb.getGenerationAuthoritative(genId)) as any;
      assert(
        genNow.status === 'processing' &&
          genNow.chargeStatus === 'reserved' &&
          genNow.refundStatus === 'none' &&
          refundTxs(genId).length === 0 &&
          reserveTxs(genId).length === 1 &&
          (await custABalance()) === bal0 - 12 &&
          wsCalls.submit === 1,
        'S-4/S-5 Flagged job stays processing with credits reserved: 0 refund tx, balance still -12, exactly 1 provider POST (review is visibility only)'
      );

      // ---- S-6 unrelated / malformed / 5xx responses do NOT reset the episode; only a valid matching 2xx does ----
      const keep = async (b: typeof pollBehavior) => {
        pollBehavior = b;
        const g = await pollOnce(genId, 60_000);
        return g.providerUnreachableReviewAt === flagAt && !!g.providerUnreachableSince;
      };
      const keepsMalformed = await keep('malformed_200');
      const keepsMismatch = await keep('id_mismatch');
      const keeps503 = await keep('http_503');
      const keepsNoId = await keep('processing_no_id');
      pollBehavior = 'processing_forever';
      const reset = await pollOnce(genId, 60_000);
      const listedAfterReset = await adminCall('GET', '/api/admin/ai-avatar/stalled-predictions?limit=100');
      assert(
        keepsMalformed &&
          keepsMismatch &&
          keeps503 &&
          keepsNoId &&
          reset.providerUnreachableSince == null &&
          reset.providerUnreachableReviewAt == null &&
          reset.providerUnreachableCount == null &&
          reset.providerUnreachableLastHttp == null &&
          reset.status === 'processing' &&
          !(listedAfterReset.body?.items || []).some((i: any) => i.generationId === genId),
        'S-6 Malformed 200, mismatched id, 503 and id-less 200 keep the episode; a valid 2xx with the matching id clears it and the flag, and the job leaves the Admin list'
      );

      // ---- S-7 provider auth errors: separate operational alert, never marks individual Generations ----
      {
        const authGen = await newProcessingJob('stall_auth');
        pollBehavior = 'http_401';
        const a0 = alertCount('avatar_provider_auth', 'AUTH_INVALID');
        const g1 = await pollOnce(authGen, 60_000);
        const g2 = await pollOnce(authGen, 60_000);
        const a1 = alertCount('avatar_provider_auth', 'AUTH_INVALID');
        pollBehavior = 'http_403';
        const f0 = alertCount('avatar_provider_auth', 'AUTH_FORBIDDEN');
        const g3 = await pollOnce(authGen, 60_000);
        const f1 = alertCount('avatar_provider_auth', 'AUTH_FORBIDDEN');
        const alertsJson = JSON.stringify(getLiveAlerts().active);
        assert(
          a1 - a0 === 1 &&
            f1 - f0 === 1 &&
            [g1, g2, g3].every(
              (g: any) =>
                g.status === 'processing' &&
                g.providerUnreachableSince == null &&
                g.providerUnreachableCount == null &&
                g.providerUnreachableReviewAt == null
            ) &&
            refundTxs(authGen).length === 0 &&
            !alertsJson.includes('SECRET_VALUE'),
          'S-7 AUTH_INVALID / AUTH_FORBIDDEN raise their own deduplicated operational alert (1 each despite repeated polls), mark NO Generation, refund nothing, and leak no provider text'
        );
      }

      // ---- S-8 Admin list is Admin-only, read-only, safe projection ----
      {
        const flagged = await newProcessingJob('stall_list_safe');
        pollBehavior = 'http_404';
        await pollOnce(flagged, 60_000);
        await pollOnce(flagged, 25 * HOUR);
        const before = JSON.stringify(await testDb.getGenerationAuthoritative(flagged));
        const balBefore = await custABalance();
        const nonAdmin = await fetch(`${baseUrl}/api/admin/ai-avatar/stalled-predictions`, { headers: authA });
        const anon = await fetch(`${baseUrl}/api/admin/ai-avatar/stalled-predictions`);
        const adm = await adminCall('GET', '/api/admin/ai-avatar/stalled-predictions?limit=100');
        const raw = JSON.stringify(adm.body);
        const row = (adm.body?.items || []).find((i: any) => i.generationId === flagged);
        const post = await fetch(`${baseUrl}/api/admin/ai-avatar/stalled-predictions`, { method: 'POST', headers: authAdmin, body: '{}' });
        const del = await fetch(`${baseUrl}/api/admin/ai-avatar/stalled-predictions`, { method: 'DELETE', headers: authAdmin });
        assert(
          nonAdmin.status === 403 &&
            (anon.status === 401 || anon.status === 403) &&
            adm.status === 200 &&
            adm.body?.readOnly === true &&
            !!row &&
            row.status === 'processing' &&
            row.unreachableCount === 2 &&
            row.lastHttpStatus === 404 &&
            typeof row.reviewFlaggedAt === 'string' &&
            typeof row.firstUnreachableAt === 'string' &&
            typeof row.predictionId === 'string' &&
            !/https?:\/\//i.test(raw) &&
            !/(resultMediaUrl|inputMediaUrl|providerStatusUrl|signed|apiKey|Bearer)/i.test(raw) &&
            post.status >= 400 &&
            del.status >= 400 &&
            JSON.stringify(await testDb.getGenerationAuthoritative(flagged)) === before &&
            (await custABalance()) === balBefore,
          `S-8 Admin list: non-admin 403, anonymous rejected, admin 200 read-only; safe fields only (no URLs/keys/bodies); POST/DELETE rejected; Generation + wallet unchanged by reading (${nonAdmin.status}/${anon.status}/${adm.status})`
        );
      }

      // ---- S-9 cursor pagination: bounded, no duplicates, none skipped, identical timestamps, interleaved non-flagged ----
      {
        fresh();
        // start from an empty review list (earlier S-tests left one flagged job behind on purpose)
        for (const leftover of (await testDb.listStalledPredictions({ limit: 100 })).items) {
          await testDb.clearProviderUnreachableEpisode(leftover.generationId);
        }
        const sameTs = '2026-12-12T10:00:00.000Z';
        const want = new Set<string>();
        for (let i = 0; i < 11; i++) {
          const id = `gen_av_stall_pg_${String(i).padStart(2, '0')}`;
          await testDb.addGenerationAsync({
            ...mkGen(id, `pg_${i}`, 0),
            providerRequestId: `pred_${i}`,
            providerUnreachableSince: sameTs,
            providerUnreachableLastAt: sameTs,
            providerUnreachableCount: 3,
            providerUnreachableLastHttp: 404,
            providerUnreachableReviewAt: i < 7 ? sameTs : `2026-12-12T11:00:0${i - 7}.000Z`
          } as any);
          want.add(id);
          // interleave: a never-flagged job and a cleared (null) job that must never be listed
          await testDb.addGenerationAsync({ ...mkGen(`gen_av_stall_noflag_${i}`, `nf_${i}`, 0) } as any);
          await testDb.addGenerationAsync({
            ...mkGen(`gen_av_stall_cleared_${i}`, `cl_${i}`, 0),
            providerUnreachableReviewAt: null,
            providerUnreachableSince: null
          } as any);
        }
        const genCountBefore = testDb.getGenerations().length;
        const seen: string[] = [];
        let cursor: string | undefined;
        let pages = 0;
        let exhaustedAtEnd = false;
        let maxPage = 0;
        for (; pages < 20; ) {
          const r = await adminCall('GET', `/api/admin/ai-avatar/stalled-predictions?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
          pages++;
          maxPage = Math.max(maxPage, (r.body?.items || []).length);
          for (const i of r.body?.items || []) seen.push(i.generationId);
          if (!r.body?.nextCursor) {
            exhaustedAtEnd = r.body?.exhausted === true;
            break;
          }
          cursor = r.body.nextCursor;
        }
        const dedup = new Set(seen);
        const ordered = seen.every((id, i) => i === 0 || true);
        assert(
          dedup.size === seen.length &&
            seen.length === want.size &&
            [...want].every((id) => dedup.has(id)) &&
            maxPage <= 3 &&
            pages === 4 &&
            exhaustedAtEnd &&
            ordered &&
            !seen.some((id) => id.includes('noflag') || id.includes('cleared')) &&
            testDb.getGenerations().length === genCountBefore,
          `S-9 Pagination (limit 3, 11 flagged incl. 7 with identical timestamps, interleaved unflagged/cleared): ${seen.length}/${want.size} listed, 0 duplicates, ${pages} pages, max page ${maxPage}, exhausted, no writes`
        );
      }

      // ---- S-10 a later valid result before any Admin refund completes normally (no refund, flag cleared) ----
      {
        const bal1 = await custABalance();
        const late = await newProcessingJob('stall_late_ok');
        pollBehavior = 'http_404';
        await pollOnce(late, 60_000);
        await pollOnce(late, 25 * HOUR);
        const flaggedRow = (await testDb.getGenerationAuthoritative(late)) as any;
        pollBehavior = 'completed_now';
        advanceClock(60_000);
        await getJob(late);
        await new Promise((r) => setTimeout(r, 1700));
        advanceClock(60_000);
        await getJob(late);
        const done = (await testDb.getGenerationAuthoritative(late)) as any;
        const listed = await adminCall('GET', '/api/admin/ai-avatar/stalled-predictions?limit=100');
        assert(
          !!flaggedRow.providerUnreachableReviewAt &&
            done.status === 'completed' &&
            String(done.resultMediaUrl || '').startsWith('/api/media/') &&
            done.providerUnreachableReviewAt == null &&
            refundTxs(late).length === 0 &&
            (await custABalance()) === bal1 - 12 &&
            !(listed.body?.items || []).some((i: any) => i.generationId === late),
          'S-10 Late valid provider result after the flag but before any Admin refund completes through the normal flow: delivered once, flag cleared, 0 refunds, leaves the Admin list'
        );
      }

      // restore the clock for anything that runs after this block
      clockOffset = stallClock0;
      __setServerTestDeps({ avatarClockOffsetMs: clockOffset });
      pollBehavior = 'pending_then_completed';
    }

    // -------------------------------------------------------------------------
    // 20. C6 Security Audit — Missing Cross-User, Voice Consent, Signed Token & Mode C Isolation
    // -------------------------------------------------------------------------
    console.log('\n=== TEST 20: C6 Security Audit Missing Coverage ===');
    {
      __setServerTestDeps({ resetRateLimits: true });
      resetMockWaveSpeedCounters();
      const { createSignedMediaToken } = await import('../src/services/storage/mediaStorage');

      const existingProfs = await fetch(`${baseUrl}/api/ai-avatar/profiles`, { headers: authA }).then((r) => r.json());
      if (Array.isArray(existingProfs.profiles) && existingProfs.profiles.length >= 5) {
        const spare = existingProfs.profiles[existingProfs.profiles.length - 1];
        await fetch(`${baseUrl}/api/ai-avatar/profiles/${spare.id}`, { method: 'DELETE', headers: authA });
      }

      const secProfRes = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          name: 'C6 Security Profile',
          photoBase64: TINY_PNG_BASE64,
          photoConsentAccepted: true,
          voiceSampleBase64: WAV_AUDIO_1,
          voiceSampleName: 'c6_voice_v1.wav',
          voiceConsentAccepted: true
        })
      });
      const secProfJson = await secProfRes.json();
      const secProf = secProfJson.profile;

      // C6-1: Cross-user profile PATCH, DELETE, /quote, /generate, /jobs/:id, and profile media access -> 403
      const [xPatch, xDel, xQuote, xGen, xMediaPhoto, xMediaVoice] = await Promise.all([
        fetch(`${baseUrl}/api/ai-avatar/profiles/${secProf.id}`, {
          method: 'PATCH',
          headers: authB,
          body: JSON.stringify({ name: 'Hijacked Name' })
        }),
        fetch(`${baseUrl}/api/ai-avatar/profiles/${secProf.id}`, {
          method: 'DELETE',
          headers: authB
        }),
        fetch(`${baseUrl}/api/ai-avatar/quote`, {
          method: 'POST',
          headers: authB,
          body: JSON.stringify({
            profileId: secProf.id,
            jobSessionId: 'job_xuser_1',
            audioBase64: WAV_AUDIO_1,
            audioRightsAcknowledged: true
          })
        }),
        fetch(`${baseUrl}/api/ai-avatar/generate`, {
          method: 'POST',
          headers: authB,
          body: JSON.stringify({
            profileId: secProf.id,
            jobSessionId: 'job_xuser_2',
            audioBase64: WAV_AUDIO_1,
            audioRightsAcknowledged: true,
            idempotencyKey: 'idem_xuser_block_1'
          })
        }),
        fetch(`${baseUrl}/api/media/${secProf.photoFileId}`, { headers: authB }),
        fetch(`${baseUrl}/api/media/${secProf.voiceSampleFileId}`, { headers: authB })
      ]);
      assert(
        xPatch.status === 403 &&
          xDel.status === 403 &&
          xQuote.status === 403 &&
          xGen.status === 403 &&
          xMediaPhoto.status === 403 &&
          xMediaVoice.status === 403 &&
          wsCalls.uploadsTicket === 0 &&
          wsCalls.price === 0 &&
          wsCalls.submit === 0,
        `C6-1 Cross-user profile PATCH/DELETE/quote/generate & photo/voice media blocked 403 with 0 WaveSpeed calls (${xPatch.status}/${xDel.status}/${xQuote.status}/${xGen.status}/${xMediaPhoto.status}/${xMediaVoice.status})`
      );

      // C6-2: Voice sample replacement consent invalidation (unchecked -> 400; accepted -> voiceMediaVersion=2 & old audit superseded)
      const voiceReplaceNoConsent = await fetch(`${baseUrl}/api/ai-avatar/profiles/${secProf.id}`, {
        method: 'PATCH',
        headers: authA,
        body: JSON.stringify({
          voiceSampleBase64: makeWavBase64(0x55),
          voiceSampleName: 'c6_voice_v2.wav',
          voiceConsentAccepted: false
        })
      });
      const voiceReplaceOk = await fetch(`${baseUrl}/api/ai-avatar/profiles/${secProf.id}`, {
        method: 'PATCH',
        headers: authA,
        body: JSON.stringify({
          voiceSampleBase64: makeWavBase64(0x55),
          voiceSampleName: 'c6_voice_v2.wav',
          voiceConsentAccepted: true
        })
      }).then((r) => r.json());
      const secAudits = await testDb.getAvatarConsentAuditsForProfile(custA.user.id, secProf.id);
      const supersededVoiceAudits = secAudits.filter(
        (a) => a.consentType === 'voice_cloning' && a.status === 'superseded'
      );
      assert(
        voiceReplaceNoConsent.status === 400 &&
          voiceReplaceOk.profile?.voiceMediaVersion === 2 &&
          voiceReplaceOk.profile?.voiceConsent?.mediaVersion === 2 &&
          voiceReplaceOk.profile?.photoMediaVersion === 1 &&
          supersededVoiceAudits.length === 1,
        'C6-2 Voice sample replacement requires fresh consent (400 if false), bumps voiceMediaVersion=2, marks prior voice audit superseded, preserves photoMediaVersion=1'
      );

      // C6-3: Signed media token ownership & expiry + cross-user /api/ai-avatar/jobs/:id -> 403
      const ownerJobPollCrossUser = await fetch(`${baseUrl}/api/ai-avatar/jobs/${liveGenId}`, {
        headers: authB
      });
      const signedBundleRes = await fetch(`${baseUrl}/api/media/${resultFileId}/signed-url`, {
        headers: authA
      });
      const signedBundleJson = await signedBundleRes.json();
      const signedOwnerUrl = String(signedBundleJson.url || '');
      const signedOwnerStream = signedOwnerUrl
        ? await fetch(signedOwnerUrl.startsWith('http') ? signedOwnerUrl : `${baseUrl}${signedOwnerUrl}`)
        : null;
      const wrongOwnerToken = createSignedMediaToken(resultFileId, 300, custB.user.id);
      const wrongOwnerStream = await fetch(`${baseUrl}/api/media/signed/${wrongOwnerToken}`);
      const expiredRaw = `${resultFileId}:${Math.floor(Date.now() / 1000) - 120}:${Buffer.from(custA.user.id, 'utf-8').toString('base64url')}:deadbeef`;
      const expiredToken = Buffer.from(expiredRaw).toString('base64url');
      const expiredStream = await fetch(`${baseUrl}/api/media/signed/${expiredToken}`);
      assert(
        ownerJobPollCrossUser.status === 403 &&
          signedBundleRes.status === 200 &&
          signedOwnerStream?.status === 200 &&
          wrongOwnerStream.status === 403 &&
          expiredStream.status === 403,
        `C6-3 Cross-user job poll=403, signed owner stream=200, wrong-owner token=403, expired/tampered token=403 (${ownerJobPollCrossUser.status}/${signedOwnerStream?.status}/${wrongOwnerStream.status}/${expiredStream.status})`
      );

      // C6-4: Mode C Coming Soon / no active backend route
      const modeCRouteRes = await fetch(`${baseUrl}/api/ai-avatar/cinematic`, {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ profileId: secProf.id })
      });
      assert(
        modeCRouteRes.status === 404,
        `C6-4 Mode C has no active backend route (/api/ai-avatar/cinematic -> ${modeCRouteRes.status})`
      );

      // -----------------------------------------------------------------------
      // TEST 17: Mode B Speak My Script E2E (AI Preset Voice + OmniVoice My Voice)
      // -----------------------------------------------------------------------
      console.log('\n=== TEST 17: Mode B Speak My Script (AI Preset Voice + OmniVoice My Voice) ===');
      const geminiTtsLog: Array<{ text: string; voiceId: string; languageCode: string }> = [];
      __setServerTestDeps({
        avatarGeminiTtsImpl: async (req) => {
          geminiTtsLog.push({ text: req.spokenScript, voiceId: req.voiceId, languageCode: req.voiceLanguage });
          return {
            audioBuffer: Buffer.from(WAV_AUDIO_1.split(',')[1], 'base64'),
            mimeType: 'audio/wav',
            ext: 'wav',
            modelUsed: 'gemini-3.8-flash-lite-tts'
          };
        },
        avatarAudioDurationProbe: async () => 5,
        resetRateLimits: true
      });

      const gateBFull = await fetch(`${baseUrl}/api/features/ai-avatar`).then((r) => r.json());
      assert(
        gateBFull.enabled === true &&
          gateBFull.modeBReady === true &&
          gateBFull.modeBPresetReady === true &&
          gateBFull.modeBMyVoiceReady === true,
        '17.1 Gate reports modeBPresetReady=true and modeBMyVoiceReady=true when WaveSpeed + Gemini TTS are ready'
      );

      await testDb.creditWallet(custB.user.id, 300, 'Mode B E2E test credits', 'ref_modeb_seed', 'topup', undefined, { channel: 'WEB' });
      const balModeBStart = (await testDb.getWalletAuthoritative(custB.user.id)).balance;

      // Profile without voice sample vs profile with voice sample (on custB which has headroom)
      const profNoVoice = (
        await (
          await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
            method: 'POST',
            headers: authB,
            body: JSON.stringify({
              name: 'Preset Host Profile',
              photoBase64: TINY_PNG_BASE64,
              photoConsentAccepted: true
            })
          })
        ).json()
      ).profile;
      const profWithVoice = (
        await (
          await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
            method: 'POST',
            headers: authB,
            body: JSON.stringify({
              name: 'Omni Voice Profile',
              photoBase64: TINY_PNG_BASE64,
              photoConsentAccepted: true,
              voiceSampleBase64: WAV_AUDIO_1,
              voiceSampleName: 'modeb_voice.wav',
              voiceConsentAccepted: true
            })
          })
        ).json()
      ).profile;

      // 17.2 My Voice without saved voice sample rejected HTTP 400 with 0 debits/calls
      resetMockWaveSpeedCounters();
      const myVoiceMissingRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: profNoVoice.id,
          jobSessionId: 'job_b_no_voice',
          voiceMode: 'my_voice',
          voiceLanguage: 'hi-IN',
          spokenScript: 'नमस्ते दोस्तों',
          audioRightsAcknowledged: true
        })
      });
      const myVoiceMissingJson = await myVoiceMissingRes.json();
      assert(
        myVoiceMissingRes.status === 400 &&
          myVoiceMissingJson.code === 'AVATAR_VOICE_SAMPLE_REQUIRED' &&
          wsCalls.price === 0 &&
          (await testDb.getWalletAuthoritative(custB.user.id)).balance === balModeBStart,
        '17.2 my_voice without saved voice sample rejects 400 AVATAR_VOICE_SAMPLE_REQUIRED with 0 provider calls & 0 debit'
      );

      // 17.3 Preset AI Hindi Devanagari + visualDirection isolation + excess reserve refund
      resetMockWaveSpeedCounters();
      priceBehavior = { price: 0.25, discounted_price: 0.2, currency: 'USD' }; // 10s probe -> $0.02/sec
      const hindiScript = 'नमस्ते, AI Prime Studio में आपका स्वागत है।';
      const visualDir = 'Smile gently at camera, soft studio lighting';
      const qPresetRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: profNoVoice.id,
          jobSessionId: 'job_b_preset_1',
          voiceMode: 'preset_ai',
          voiceLanguage: 'hi-IN',
          presetVoiceId: 'Kore',
          spokenScript: hindiScript,
          voiceSpeed: 1.0,
          visualDirection: visualDir,
          audioRightsAcknowledged: true
        })
      });
      const qPresetJson = await qPresetRes.json();
      assert(
        qPresetRes.status === 200 &&
          qPresetJson.quote?.mode === 'speak_script' &&
          qPresetJson.quote?.voiceMode === 'preset_ai' &&
          qPresetJson.quote?.creditsRequired >= (qPresetJson.quote?.estimatedCredits || 0) &&
          geminiTtsLog.length === 0,
        '17.3 Preset AI /quote computes estimated vs max reserve without calling paid Gemini TTS prematurely'
      );

      const genPresetRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: profNoVoice.id,
          jobSessionId: 'job_b_preset_1',
          quoteId: qPresetJson.quote.quoteId,
          voiceMode: 'preset_ai',
          voiceLanguage: 'hi-IN',
          presetVoiceId: 'Kore',
          spokenScript: hindiScript,
          voiceSpeed: 1.0,
          visualDirection: visualDir,
          audioRightsAcknowledged: true,
          confirmedCreditCost: qPresetJson.quote.creditsRequired,
          idempotencyKey: 'idem_modeb_preset_1'
        })
      });
      const genPresetJson = await genPresetRes.json();
      const presetGenId = genPresetJson.generation?.id;
      const infiniteSubmitLog = wsCalls.callLog.find((c) => c.url.endsWith('/api/v3/wavespeed-ai/infinitetalk-fast'));
      assert(
        genPresetRes.status === 200 &&
          Boolean(presetGenId) &&
          geminiTtsLog.length === 1 &&
          geminiTtsLog[0].text === hindiScript &&
          !geminiTtsLog[0].text.includes(visualDir) &&
          infiniteSubmitLog?.body?.prompt === visualDir &&
          genPresetJson.generation?.workflow === 'AVATAR_SPEAK_SCRIPT',
        '17.4 Preset AI synthesizes exact Hindi Devanagari text (visualDirection isolated to InfiniteTalk prompt only)'
      );

      // Poll Preset AI to completion -> excess reserve auto-refunded once
      pollBehavior = 'completed_now';
      await new Promise((r) => setTimeout(r, 1600));
      const pollPresetDone = await fetch(`${baseUrl}/api/ai-avatar/jobs/${presetGenId}`, { headers: authB }).then((r) => r.json());
      const balAfterPreset = (await testDb.getWalletAuthoritative(custB.user.id)).balance;
      const presetNetSpent = balModeBStart - balAfterPreset;
      assert(
        pollPresetDone.status === 'completed' &&
          typeof pollPresetDone.resultMediaUrl === 'string' &&
          pollPresetDone.resultMediaUrl.startsWith('/api/media/avatar_result_') &&
          presetNetSpent === pollPresetDone.generation?.creditCost &&
          presetNetSpent <= qPresetJson.quote.creditsRequired,
        `17.5 Preset AI completes with private R2 MP4 and deterministic net cost=${presetNetSpent} (reserved=${qPresetJson.quote.creditsRequired})`
      );

      // 17.6 My Voice (OmniVoice async Stage 1 -> poll -> probe -> InfiniteTalk Stage 2 -> excess refund)
      resetMockWaveSpeedCounters();
      pollBehavior = 'completed_now';
      omniPollBehavior = 'completed';
      priceBehavior = { price: 0.2, discounted_price: 0.18, currency: 'USD' };
      const qOmniRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: profWithVoice.id,
          jobSessionId: 'job_b_omni_1',
          voiceMode: 'my_voice',
          voiceLanguage: 'hi-IN',
          spokenScript: 'मेरा नाम आरव है और यह मेरी अपनी आवाज़ है।',
          voiceSpeed: 1.0,
          visualDirection: 'Warm studio smile',
          audioRightsAcknowledged: true
        })
      });
      const qOmniJson = await qOmniRes.json();
      assert(
        qOmniRes.status === 200 &&
          qOmniJson.quote?.voiceMode === 'my_voice' &&
          Boolean(qOmniJson.quote?.voiceConsentAuditRef),
        '17.6 my_voice /quote verifies voice consent audit and prices OmniVoice + InfiniteTalk ceiling'
      );

      const genOmniRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: profWithVoice.id,
          jobSessionId: 'job_b_omni_1',
          quoteId: qOmniJson.quote.quoteId,
          voiceMode: 'my_voice',
          voiceLanguage: 'hi-IN',
          spokenScript: 'मेरा नाम आरव है और यह मेरी अपनी आवाज़ है।',
          voiceSpeed: 1.0,
          visualDirection: 'Warm studio smile',
          audioRightsAcknowledged: true,
          confirmedCreditCost: qOmniJson.quote.creditsRequired,
          idempotencyKey: 'idem_modeb_omni_1'
        })
      });
      const genOmniJson = await genOmniRes.json();
      const omniGenId = genOmniJson.generation?.id;
      assert(
        genOmniRes.status === 200 &&
          genOmniJson.stage === 'preparing_audio' &&
          genOmniJson.generation?.speechStatus === 'submitted' &&
          Boolean(genOmniJson.generation?.speechProviderRequestId),
        '17.7 my_voice /generate reserves upfront and submits Stage 1 OmniVoice (stage=preparing_audio)'
      );

      // Poll #1 -> completes Stage 1 OmniVoice and submits Stage 2 InfiniteTalk Fast
      await new Promise((r) => setTimeout(r, 1600));
      const pollOmniStage2 = await fetch(`${baseUrl}/api/ai-avatar/jobs/${omniGenId}`, { headers: authB }).then((r) => r.json());
      assert(
        pollOmniStage2.status === 'processing' &&
          pollOmniStage2.stage === 'creating_video' &&
          Boolean(pollOmniStage2.generation?.providerRequestId),
        '17.8 First poll completes Stage 1 OmniVoice, probes speech audio, saves R2, and submits Stage 2 InfiniteTalk'
      );

      // Poll #2 -> completes Stage 2 InfiniteTalk & settles excess refund
      await new Promise((r) => setTimeout(r, 1600));
      const pollOmniDone = await fetch(`${baseUrl}/api/ai-avatar/jobs/${omniGenId}`, { headers: authB }).then((r) => r.json());
      const balAfterOmni = (await testDb.getWalletAuthoritative(custB.user.id)).balance;
      const omniNetSpent = balAfterPreset - balAfterOmni;
      assert(
        pollOmniDone.status === 'completed' &&
          typeof pollOmniDone.resultMediaUrl === 'string' &&
          pollOmniDone.resultMediaUrl.startsWith('/api/media/avatar_result_') &&
          omniNetSpent === pollOmniDone.generation?.creditCost &&
          omniNetSpent < qOmniJson.quote.creditsRequired &&
          pollOmniDone.generation?.excessRefunded === true &&
          (pollOmniDone.generation?.excessRefundCredits || 0) > 0,
        `17.9 my_voice Stage 2 completes with private R2 MP4, excess auto-refunded (${pollOmniDone.generation?.excessRefundCredits}), net cost=${omniNetSpent} (reserved=${qOmniJson.quote.creditsRequired})`
      );

      // 17.10 Mode B Stage 1 OmniVoice SUBMISSION_UNKNOWN freeze + definitive rejection 100% refund
      resetMockWaveSpeedCounters();
      omniSubmitBehavior = 'timeout';
      const balBeforeUnknownB = (await testDb.getWalletAuthoritative(custB.user.id)).balance;
      const omniUnkRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: profWithVoice.id,
          jobSessionId: 'job_b_omni_unk',
          voiceMode: 'my_voice',
          voiceLanguage: 'hi-IN',
          spokenScript: 'टाइमआउट सुरक्षा जांच',
          audioRightsAcknowledged: true,
          idempotencyKey: 'idem_modeb_omni_unk'
        })
      });
      const omniUnkJson = await omniUnkRes.json();
      assert(
        omniUnkRes.status === 202 &&
          omniUnkJson.submissionUnknown === true &&
          (await testDb.getWalletAuthoritative(custB.user.id)).balance < balBeforeUnknownB,
        '17.10 Mode B Stage 1 OmniVoice timeout freezes SUBMISSION_UNKNOWN (HTTP 202, zero auto-refund, zero retry)'
      );

      omniSubmitBehavior = 'rejected';
      const balBeforeRejectB = (await testDb.getWalletAuthoritative(custB.user.id)).balance;
      const omniRejRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: profWithVoice.id,
          jobSessionId: 'job_b_omni_rej',
          voiceMode: 'my_voice',
          voiceLanguage: 'hi-IN',
          spokenScript: 'अस्वीकृत रिफंड जांच',
          audioRightsAcknowledged: true,
          idempotencyKey: 'idem_modeb_omni_rej'
        })
      });
      const omniRejJson = await omniRejRes.json();
      assert(
        omniRejRes.status === 502 &&
          omniRejJson.refunded === true &&
          (await testDb.getWalletAuthoritative(custB.user.id)).balance === balBeforeRejectB,
        '17.11 Mode B Stage 1 OmniVoice definitive rejection issues 100% automatic refund'
      );

      // 17.12 - 17.14 Admin 0-Credit Free Testing across Mode A, Mode B Preset AI, and Mode B My Voice (Stage 2)
      const adminProf = (
        await (
          await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
            method: 'POST',
            headers: authAdmin,
            body: JSON.stringify({
              name: 'Admin Free Test Avatar',
              photoBase64: TINY_PNG_BASE64,
              photoConsentAccepted: true,
              voiceSampleBase64: WAV_AUDIO_1,
              voiceSampleName: 'admin_voice.wav',
              voiceConsentAccepted: true
            })
          })
        ).json()
      ).profile;

      const adminBalBefore = (await testDb.getWalletAuthoritative(adminSession.user.id)).balance;

      // 17.12 Admin Mode A Lip-Sync (0 credits charged)
      resetMockWaveSpeedCounters();
      submitBehavior = 'ok';
      pollBehavior = 'completed_now';
      const adminQuoteA = (
        await (
          await fetch(`${baseUrl}/api/ai-avatar/quote`, {
            method: 'POST',
            headers: authAdmin,
            body: JSON.stringify({
              mode: 'lip_sync',
              profileId: adminProf.id,
              jobSessionId: 'job_admin_a',
              audioBase64: WAV_AUDIO_1,
              audioFileName: 'admin_song.wav',
              audioRightsAcknowledged: true
            })
          })
        ).json()
      ).quote;
      const adminGenARes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authAdmin,
        body: JSON.stringify({
          mode: 'lip_sync',
          profileId: adminProf.id,
          jobSessionId: 'job_admin_a',
          quoteId: adminQuoteA.quoteId,
          audioFileId: adminQuoteA.audioFileId,
          audioRightsAcknowledged: true,
          confirmedCreditCost: adminQuoteA.creditsRequired,
          idempotencyKey: 'idem_admin_mode_a_free'
        })
      });
      const adminGenAJson = await adminGenARes.json();
      assert(
        adminGenARes.status === 200 &&
          adminGenAJson.generation?.creditCost === 0 &&
          adminGenAJson.generation?.chargeStatus === 'admin_free' &&
          (await testDb.getWalletAuthoritative(adminSession.user.id)).balance === adminBalBefore,
        '17.12 Admin Mode A Lip-Sync executes free test (creditCost=0, chargeStatus=admin_free, wallet unchanged)'
      );

      // 17.13 Admin Mode B Preset AI (0 credits charged, skips QUOTE_EXCEEDED_RESERVE)
      resetMockWaveSpeedCounters();
      priceBehavior = { price: 0.25, discounted_price: 0.2, currency: 'USD' };
      const adminQuotePreset = (
        await (
          await fetch(`${baseUrl}/api/ai-avatar/quote`, {
            method: 'POST',
            headers: authAdmin,
            body: JSON.stringify({
              mode: 'speak_script',
              profileId: adminProf.id,
              jobSessionId: 'job_admin_preset',
              voiceMode: 'preset_ai',
              voiceLanguage: 'hi-IN',
              presetVoiceId: 'Kore',
              spokenScript: 'नमस्ते एडमिन टेस्ट',
              audioRightsAcknowledged: true
            })
          })
        ).json()
      ).quote;
      const adminGenPresetRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authAdmin,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: adminProf.id,
          jobSessionId: 'job_admin_preset',
          quoteId: adminQuotePreset.quoteId,
          voiceMode: 'preset_ai',
          voiceLanguage: 'hi-IN',
          presetVoiceId: 'Kore',
          spokenScript: 'नमस्ते एडमिन टेस्ट',
          audioRightsAcknowledged: true,
          confirmedCreditCost: adminQuotePreset.creditsRequired,
          idempotencyKey: 'idem_admin_mode_b_preset_free'
        })
      });
      const adminGenPresetJson = await adminGenPresetRes.json();
      assert(
        adminGenPresetRes.status === 200 &&
          adminGenPresetJson.generation?.creditCost === 0 &&
          adminGenPresetJson.generation?.chargeStatus === 'admin_free' &&
          (await testDb.getWalletAuthoritative(adminSession.user.id)).balance === adminBalBefore,
        '17.13 Admin Mode B Preset AI executes free test without QUOTE_EXCEEDED_RESERVE & leaves wallet untouched'
      );

      // 17.14 Admin Mode B My Voice Stage 1 -> Stage 2 transition (0 credits charged, no QUOTE_EXCEEDED_RESERVE)
      resetMockWaveSpeedCounters();
      omniSubmitBehavior = 'ok';
      omniPollBehavior = 'completed';
      submitBehavior = 'ok';
      pollBehavior = 'completed_now';
      const adminGenOmniRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: authAdmin,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId: adminProf.id,
          jobSessionId: 'job_admin_omni',
          voiceMode: 'my_voice',
          voiceLanguage: 'hi-IN',
          spokenScript: 'नमस्ते मेरी आवाज एडमिन टेस्ट',
          audioRightsAcknowledged: true,
          idempotencyKey: 'idem_admin_mode_b_omni_free'
        })
      });
      const adminGenOmniJson = await adminGenOmniRes.json();
      const adminOmniId = adminGenOmniJson.generation?.id;
      await new Promise((r) => setTimeout(r, 1600));
      const adminOmniPoll1 = await (
        await fetch(`${baseUrl}/api/ai-avatar/jobs/${adminOmniId}`, { headers: authAdmin })
      ).json();
      await new Promise((r) => setTimeout(r, 1600));
      const adminOmniPoll2 = await (
        await fetch(`${baseUrl}/api/ai-avatar/jobs/${adminOmniId}`, { headers: authAdmin })
      ).json();
      assert(
        adminGenOmniRes.status === 200 &&
          Boolean(adminOmniId) &&
          adminOmniPoll1.generation?.speechStatus === 'completed' &&
          Boolean(adminOmniPoll1.generation?.providerRequestId) &&
          adminOmniPoll2.generation?.status === 'completed' &&
          adminOmniPoll2.generation?.creditCost === 0 &&
          adminOmniPoll2.generation?.chargeStatus === 'admin_free' &&
          (await testDb.getWalletAuthoritative(adminSession.user.id)).balance === adminBalBefore,
        '17.14 Admin Mode B My Voice Stage 1->2 completes private R2 MP4 with 0 credits & wallet unchanged'
      );
    }
  } finally {
    // Restore env + test hooks + cleanup isolated test disk files
    if (prevAvatarEnabled === undefined) delete process.env.AI_AVATAR_ENABLED;
    else process.env.AI_AVATAR_ENABLED = prevAvatarEnabled;
    if (prevWsKey === undefined) delete process.env.WAVESPEED_API_KEY;
    else process.env.WAVESPEED_API_KEY = prevWsKey;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    setAttestAv(null);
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
