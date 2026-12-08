/**
 * Focused MOCK tests for the isolated WaveSpeed Avatar adapter.
 * No network, no real API key, no real media. Run with:
 *   npx tsx scripts/verify_wavespeed_avatar_adapter.ts
 */
process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
delete process.env.WAVESPEED_API_KEY;

import {
  INFINITETALK_FAST_MODEL_ID,
  OMNIVOICE_VOICE_CLONE_MODEL_ID,
  WAVESPEED_PRICING_ENDPOINT,
  buildInfiniteTalkFastRequest,
  buildOmniVoiceRequest,
  buildQuoteRequest,
  getPredictionResult,
  parseQuoteResponse,
  requestModelQuote,
  submitInfiniteTalkFast,
  submitOmniVoiceVoiceClone,
  waitForPrediction,
  type WaveSpeedSubmitResult
} from '../src/services/ai/waveSpeedAvatarAdapter.ts';
import {
  WAVESPEED_UPLOAD_ENDPOINT,
  uploadMediaToWaveSpeed
} from '../src/services/ai/waveSpeedMediaUpload.ts';
import { sanitizeDiagnostic, type FetchLike } from '../src/services/ai/waveSpeedCommon.ts';

let passed = 0;
let failed = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passed++;
  } else {
    console.error(`[FAIL] ${message}`);
    failed++;
  }
}

// ---- fixtures (all fake) ----
const API_KEY = 'ws_test_FAKE_KEY_0123456789';
const SIGNED_URL = 'https://storage.fake-signed.test/bucket/obj?X-Signature=SECRETSIG123&X-Expires=999';
const DOWNLOAD_URL = 'https://cdn.fake-media.test/files/uuid-1.jpg';
const IMAGE_URL = 'https://cdn.fake-media.test/files/photo.jpg';
const AUDIO_URL = 'https://cdn.fake-media.test/files/song.mp3';
const REF_AUDIO_URL = 'https://cdn.fake-media.test/files/ref.wav';
const PRED_ID = 'pred_abc123XYZ';
const RESULT_URL = `https://api.wavespeed.ai/api/v3/predictions/${PRED_ID}/result`;
const OUTPUT_URL = 'https://temp.fake-out.test/out/video.mp4?sig=OUTSECRET';

const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText?: string;
  bodyBytes?: number;
}
type Handler = (call: Call, init: RequestInit) => Response | Promise<Response>;

function makeMock(handler: Handler) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init = {}) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[k.toLowerCase()] = v;
    }
    const call: Call = { url, method: String(init.method ?? 'GET'), headers };
    if (typeof init.body === 'string') call.bodyText = init.body;
    else if (init.body) call.bodyBytes = (init.body as Uint8Array).byteLength;
    calls.push(call);
    return handler(call, init);
  };
  return { calls, fetchImpl };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ticketBody = (overrides: Record<string, unknown> = {}) => ({
  code: 200,
  message: 'success',
  data: {
    type: 'image',
    download_url: DOWNLOAD_URL,
    filename: 'uuid-1.jpg',
    size: jpegBytes.byteLength,
    upload: {
      method: 'PUT',
      url: SIGNED_URL,
      headers: { 'Content-Type': 'image/jpeg', 'If-None-Match': '*' },
      expires_at: '2026-12-08T10:00:00Z'
    },
    ...overrides
  }
});

const submitOk = (urlsGet?: unknown) =>
  json(200, {
    code: 200,
    message: 'success',
    data: {
      id: PRED_ID,
      model: INFINITETALK_FAST_MODEL_ID,
      status: 'created',
      outputs: [],
      urls: urlsGet === undefined ? {} : { get: urlsGet }
    }
  });

const dump = (v: unknown) => JSON.stringify(v);
function noLeak(v: unknown, label: string) {
  const s = dump(v);
  const leaked = [API_KEY, 'SECRETSIG123', 'OUTSECRET', 'X-Signature', DOWNLOAD_URL, SIGNED_URL].filter((t) => s.includes(t));
  assert(leaked.length === 0, `${label}: no secret / signed URL / private URL in result`);
}

async function main() {
  // =====================================================================
  // 1. Missing API key
  // =====================================================================
  {
    const m = makeMock(() => json(200, {}));
    const up = await uploadMediaToWaveSpeed(
      { bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'me.jpg' },
      { fetchImpl: m.fetchImpl }
    );
    assert(!up.ok && up.code === 'MISSING_API_KEY', '1a. upload without API key -> MISSING_API_KEY');
    const sub = await submitInfiniteTalkFast({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL }, { fetchImpl: m.fetchImpl });
    assert(sub.status === 'REJECTED' && sub.code === 'MISSING_API_KEY', '1b. submit without API key -> REJECTED/MISSING_API_KEY');
    const st = await getPredictionResult({ predictionId: PRED_ID }, { fetchImpl: m.fetchImpl });
    assert(st.state === 'error' && st.code === 'MISSING_API_KEY', '1c. status without API key -> error/MISSING_API_KEY');
    assert(m.calls.length === 0, '1d. zero network calls without an API key');
  }

  // =====================================================================
  // 2-4. Upload ticket, signed PUT, no Authorization on PUT
  // =====================================================================
  {
    const m = makeMock((call) =>
      call.url === WAVESPEED_UPLOAD_ENDPOINT ? json(200, ticketBody()) : new Response(null, { status: 200 })
    );
    const up = await uploadMediaToWaveSpeed(
      { bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'Customer Private Name.JPG' },
      { apiKey: API_KEY, fetchImpl: m.fetchImpl }
    );
    const ticketCall = m.calls[0];
    const putCall = m.calls[1];
    const ticketPayload = JSON.parse(ticketCall.bodyText ?? '{}');
    assert(up.ok === true, '2a. upload succeeds end-to-end (mock)');
    assert(
      ticketCall.url === 'https://api.wavespeed.ai/api/v3/media/uploads' &&
        ticketCall.method === 'POST' &&
        ticketCall.headers['authorization'] === `Bearer ${API_KEY}`,
      '2b. ticket request uses official endpoint with Bearer key'
    );
    assert(
      ticketPayload.size === jpegBytes.byteLength &&
        ticketPayload.content_type === 'image/jpeg' &&
        /^avatar-[0-9a-f-]{36}\.jpg$/.test(ticketPayload.filename) &&
        !String(ticketPayload.filename).includes('Customer'),
      '2c. ticket body has exact size/content_type and a random filename (customer filename not leaked)'
    );
    assert(
      putCall?.method === 'PUT' && putCall.url === SIGNED_URL && putCall.bodyBytes === jpegBytes.byteLength,
      '3a. signed PUT goes to the dynamic upload URL with the exact byte length'
    );
    assert(
      putCall?.headers['content-type'] === 'image/jpeg' && putCall.headers['if-none-match'] === '*',
      '3b. signed PUT uses the headers returned by the ticket'
    );
    assert(
      putCall !== undefined && !('authorization' in putCall.headers),
      '4a. signed PUT carries NO Authorization header'
    );
    if (up.ok) {
      assert(up.downloadUrl === DOWNLOAD_URL && up.size === jpegBytes.byteLength, '2d. returns validated download_url + size');
      noLeak(up.sanitized, '2e. sanitized upload metadata');
    }
  }
  {
    // ticket tries to smuggle an Authorization header into the PUT headers
    const m = makeMock((call) =>
      call.url === WAVESPEED_UPLOAD_ENDPOINT
        ? json(200, ticketBody({ upload: { method: 'PUT', url: SIGNED_URL, headers: { Authorization: 'Bearer leaked', 'Content-Type': 'image/jpeg' } } }))
        : new Response(null, { status: 200 })
    );
    await uploadMediaToWaveSpeed(
      { bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.jpg' },
      { apiKey: API_KEY, fetchImpl: m.fetchImpl }
    );
    assert(!('authorization' in (m.calls[1]?.headers ?? {})), '4b. Authorization stripped even if ticket returns one');
  }

  // =====================================================================
  // 5. Wrong MIME / invalid media (no network)
  // =====================================================================
  {
    const m = makeMock(() => json(200, ticketBody()));
    const deps = { apiKey: API_KEY, fetchImpl: m.fetchImpl };
    const wrongMime = await uploadMediaToWaveSpeed({ bytes: jpegBytes, kind: 'image', contentType: 'application/pdf', originalFilename: 'a.pdf' }, deps);
    const wrongExt = await uploadMediaToWaveSpeed({ bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.png' }, deps);
    const forged = await uploadMediaToWaveSpeed({ bytes: mp3Bytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.jpg' }, deps);
    const empty = await uploadMediaToWaveSpeed({ bytes: new Uint8Array(0), kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.jpg' }, deps);
    const audioAsImage = await uploadMediaToWaveSpeed({ bytes: mp3Bytes, kind: 'image', contentType: 'audio/mpeg', originalFilename: 'a.mp3' }, deps);
    assert(!wrongMime.ok && wrongMime.code === 'UNSUPPORTED_TYPE', '5a. wrong MIME rejected');
    assert(!wrongExt.ok && wrongExt.code === 'INVALID_MEDIA', '5b. extension/MIME mismatch rejected');
    assert(!forged.ok && forged.code === 'INVALID_MEDIA', '5c. forged magic bytes rejected');
    assert(!empty.ok && empty.code === 'INVALID_MEDIA', '5d. empty media rejected');
    assert(!audioAsImage.ok && audioAsImage.code === 'UNSUPPORTED_TYPE', '5e. audio type rejected for image kind');
    assert(m.calls.length === 0, '5f. invalid media never reaches the network');
    const pngOk = await uploadMediaToWaveSpeed(
      { bytes: pngBytes, kind: 'image', contentType: 'image/png', originalFilename: 'a.png' },
      { apiKey: API_KEY, fetchImpl: makeMock((c) => (c.url === WAVESPEED_UPLOAD_ENDPOINT ? json(200, ticketBody({ size: pngBytes.byteLength })) : new Response(null, { status: 200 }))).fetchImpl }
    );
    assert(pngOk.ok === true, '5g. valid PNG accepted');
  }

  // Ticket / PUT failures
  {
    const badTicket = await uploadMediaToWaveSpeed(
      { bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.jpg' },
      { apiKey: API_KEY, fetchImpl: makeMock(() => json(200, ticketBody({ download_url: 'http://insecure.test/x.jpg' }))).fetchImpl }
    );
    assert(!badTicket.ok && badTicket.code === 'INVALID_TICKET', '5h. insecure/invalid ticket URL rejected');
    const wrongSize = await uploadMediaToWaveSpeed(
      { bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.jpg' },
      { apiKey: API_KEY, fetchImpl: makeMock(() => json(200, ticketBody({ size: 1 }))).fetchImpl }
    );
    assert(!wrongSize.ok && wrongSize.code === 'INVALID_TICKET', '5i. ticket size mismatch rejected');
    const putFail = await uploadMediaToWaveSpeed(
      { bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.jpg' },
      { apiKey: API_KEY, fetchImpl: makeMock((c) => (c.url === WAVESPEED_UPLOAD_ENDPOINT ? json(200, ticketBody()) : new Response('denied', { status: 403 }))).fetchImpl }
    );
    assert(!putFail.ok && putFail.code === 'UPLOAD_PUT_FAILED', '5j. failed signed PUT reported');
    noLeak(putFail, '5k. failed PUT result');
    for (const [status, code] of [[401, 'AUTH_INVALID'], [403, 'AUTH_FORBIDDEN'], [413, 'TOO_LARGE'], [429, 'RATE_LIMITED'], [503, 'PROVIDER_ERROR']] as const) {
      const r = await uploadMediaToWaveSpeed(
        { bytes: jpegBytes, kind: 'image', contentType: 'image/jpeg', originalFilename: 'a.jpg' },
        { apiKey: API_KEY, fetchImpl: makeMock(() => new Response('{}', { status })).fetchImpl }
      );
      assert(!r.ok && r.code === code, `14-upload. ticket HTTP ${status} -> ${code}`);
    }
  }

  // =====================================================================
  // 6. InfiniteTalk Fast submit
  // =====================================================================
  {
    const m = makeMock(() => submitOk(RESULT_URL));
    const r = await submitInfiniteTalkFast(
      { imageUrl: IMAGE_URL, audioUrl: AUDIO_URL, prompt: 'smiling, soft nod', seed: -1 },
      { apiKey: API_KEY, fetchImpl: m.fetchImpl }
    );
    const call = m.calls[0];
    const body = JSON.parse(call.bodyText ?? '{}');
    assert(
      call.url === 'https://api.wavespeed.ai/api/v3/wavespeed-ai/infinitetalk-fast' && call.method === 'POST',
      '6a. InfiniteTalk Fast official endpoint'
    );
    assert(
      JSON.stringify(Object.keys(body).sort()) === JSON.stringify(['audio', 'image', 'prompt', 'seed']) &&
        !('resolution' in body) &&
        !('enable_sync_mode' in body),
      '6b. only documented fields sent (no resolution / sync mode)'
    );
    assert(
      r.status === 'SUBMITTED' &&
        r.predictionId === PRED_ID &&
        r.model === INFINITETALK_FAST_MODEL_ID &&
        r.resultUrl === RESULT_URL &&
        r.resultUrlSource === 'provider',
      '6c. prediction id, model and provider result URL captured'
    );
    assert(m.calls.length === 1, '6d. exactly one POST');
    const minimal = buildInfiniteTalkFastRequest({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL });
    assert(minimal.ok && JSON.stringify(Object.keys(minimal.body).sort()) === JSON.stringify(['audio', 'image']), '6e. optional fields omitted when unset');
    const badSeed = buildInfiniteTalkFastRequest({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL, seed: 1.5 });
    const badImg = buildInfiniteTalkFastRequest({ imageUrl: 'http://x.test/a.jpg', audioUrl: AUDIO_URL });
    assert(!badSeed.ok && !badImg.ok, '6f. invalid seed / non-https image rejected');
    const m2 = makeMock(() => submitOk());
    const invalidSubmit = await submitInfiniteTalkFast({ imageUrl: 'nope', audioUrl: AUDIO_URL }, { apiKey: API_KEY, fetchImpl: m2.fetchImpl });
    assert(invalidSubmit.status === 'REJECTED' && invalidSubmit.code === 'INVALID_INPUT' && m2.calls.length === 0, '6g. invalid input never reaches the network');
  }

  // =====================================================================
  // 7. OmniVoice submit
  // =====================================================================
  {
    const m = makeMock(() => submitOk());
    const r = await submitOmniVoiceVoiceClone(
      { text: 'नमस्ते दोस्तों', referenceAudioUrl: REF_AUDIO_URL, referenceText: 'hello friends', speed: 1 },
      { apiKey: API_KEY, fetchImpl: m.fetchImpl }
    );
    const call = m.calls[0];
    const body = JSON.parse(call.bodyText ?? '{}');
    assert(
      call.url === 'https://api.wavespeed.ai/api/v3/wavespeed-ai/omnivoice/voice-clone' && call.method === 'POST',
      '7a. OmniVoice official endpoint'
    );
    assert(
      body.text === 'नमस्ते दोस्तों' && body.audio === REF_AUDIO_URL && body.reference_text === 'hello friends' && body.speed === 1,
      '7b. text sent unmodified; reference audio included'
    );
    assert(r.status === 'SUBMITTED' && r.model === OMNIVOICE_VOICE_CLONE_MODEL_ID, '7c. OmniVoice submission captured');
    const noRef = buildOmniVoiceRequest({ text: 'hi', referenceAudioUrl: '' });
    const emptyText = buildOmniVoiceRequest({ text: '   ', referenceAudioUrl: REF_AUDIO_URL });
    const fastSpeed = buildOmniVoiceRequest({ text: 'hi', referenceAudioUrl: REF_AUDIO_URL, speed: 6 });
    const slowSpeed = buildOmniVoiceRequest({ text: 'hi', referenceAudioUrl: REF_AUDIO_URL, speed: 0.05 });
    assert(!noRef.ok && !emptyText.ok && !fastSpeed.ok && !slowSpeed.ok, '7d. missing reference audio / empty text / speed outside 0.1-5 rejected');
    const edge = buildOmniVoiceRequest({ text: 'hi', referenceAudioUrl: REF_AUDIO_URL, speed: 0.1 });
    assert(edge.ok, '7e. speed boundary 0.1 accepted');
  }

  // =====================================================================
  // 8. Missing prediction ID -> SUBMISSION_UNKNOWN (never silent success)
  // =====================================================================
  {
    const m = makeMock(() => json(200, { code: 200, message: 'success', data: { status: 'created' } }));
    const r = await submitInfiniteTalkFast({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL }, { apiKey: API_KEY, fetchImpl: m.fetchImpl });
    assert(
      r.status === 'SUBMISSION_UNKNOWN' && r.reason === 'MISSING_PREDICTION_ID' && r.requiresReconciliation && r.doNotAutoRetry,
      '8a. 2xx without data.id -> SUBMISSION_UNKNOWN (reconcile, no retry)'
    );
    assert(m.calls.length === 1, '8b. no second POST after missing id');
    const garbage = await submitInfiniteTalkFast(
      { imageUrl: IMAGE_URL, audioUrl: AUDIO_URL },
      { apiKey: API_KEY, fetchImpl: makeMock(() => new Response('<html>oops</html>', { status: 200 })).fetchImpl }
    );
    assert(garbage.status === 'SUBMISSION_UNKNOWN' && garbage.reason === 'UNREADABLE_RESPONSE', '8c. unreadable 2xx body -> SUBMISSION_UNKNOWN');
  }

  // Status URL fallback / validation at submit time
  {
    const noUrl = await submitInfiniteTalkFast({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL }, { apiKey: API_KEY, fetchImpl: makeMock(() => submitOk()).fetchImpl });
    assert(noUrl.status === 'SUBMITTED' && noUrl.resultUrl === RESULT_URL && noUrl.resultUrlSource === 'fallback', '12a. missing urls.get -> documented fallback URL');
    const evil = await submitInfiniteTalkFast(
      { imageUrl: IMAGE_URL, audioUrl: AUDIO_URL },
      { apiKey: API_KEY, fetchImpl: makeMock(() => submitOk('https://evil.example.test/steal')).fetchImpl }
    );
    assert(
      evil.status === 'SUBMITTED' && evil.resultUrl === RESULT_URL && evil.resultUrlSource === 'fallback' && !!evil.statusUrlWarning,
      '12b. foreign status URL ignored, fallback used, warning set'
    );
    noLeak(evil, '12c. submit result with foreign URL');
    assert(!dump(evil).includes('evil.example.test'), '12d. foreign URL not echoed back');
  }

  // =====================================================================
  // 9-11. Prediction status handling
  // =====================================================================
  const statusReply = (data: Record<string, unknown>) => json(200, { code: 200, message: 'success', data: { id: PRED_ID, ...data } });
  const ref = { predictionId: PRED_ID, resultUrl: RESULT_URL };
  {
    const m = makeMock(() => statusReply({ status: 'processing', outputs: [OUTPUT_URL] }));
    const r = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: m.fetchImpl });
    assert(r.state === 'pending', '9a. processing -> pending');
    assert(!dump(r).includes('video.mp4'), '9b. outputs ignored while not completed');
    assert(m.calls[0].url === RESULT_URL && m.calls[0].headers['authorization'] === `Bearer ${API_KEY}`, '9c. polls provider result URL with Bearer key');
    const created = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => statusReply({ status: 'created' })).fetchImpl });
    assert(created.state === 'pending', '9d. created -> pending');
    const processing = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => statusReply({ status: 'processing' })).fetchImpl });
    assert(processing.state === 'pending' && processing.providerStatus === 'processing', '9f. documented "processing" -> pending');
    for (const undocumented of ['canceled', 'queued', 'pending', 'running', 'in_progress']) {
      const u = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => statusReply({ status: undocumented, outputs: [OUTPUT_URL] })).fetchImpl });
      assert(
        u.state === 'unknown_status' && !dump(u).includes('video.mp4'),
        `9g. undocumented status "${undocumented}" -> unknown_status (not pending, failed or success)`
      );
    }
    const weird = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => statusReply({ status: 'teleporting', outputs: [OUTPUT_URL] })).fetchImpl });
    assert(weird.state === 'unknown_status' && !dump(weird).includes('video.mp4'), '9e. unknown status never treated as success');
  }
  {
    const m = makeMock(() => statusReply({ status: 'completed', outputs: ['not-a-url', OUTPUT_URL], timings: { inference: 41234 } }));
    const r = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: m.fetchImpl });
    assert(
      r.state === 'completed' && r.primaryOutputUrl === OUTPUT_URL && r.outputUrls.length === 1 && r.inferenceMs === 41234,
      '10a. completed -> https output extracted, junk filtered, inference time kept'
    );
    const empty = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => statusReply({ status: 'completed', outputs: [] })).fetchImpl });
    assert(empty.state === 'failed' && empty.reason === 'COMPLETED_WITHOUT_OUTPUT', '10b. completed without output is NOT success');
    const mismatch = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => json(200, { code: 200, data: { id: 'other_id', status: 'completed', outputs: [OUTPUT_URL] } })).fetchImpl });
    assert(mismatch.state === 'error' && mismatch.code === 'PREDICTION_ID_MISMATCH', '10c. response for a different prediction rejected');
    const completedOmni = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => statusReply({ status: 'completed', outputs: ['https://temp.fake-out.test/out/speech.mp3'] })).fetchImpl });
    assert(completedOmni.state === 'completed' && completedOmni.primaryOutputUrl.endsWith('speech.mp3'), '10d. audio output (OmniVoice) extracted the same way');
  }
  {
    for (const status of ['failed', 'cancelled', 'timeout', 'deleted']) {
      const r = await getPredictionResult(ref, {
        apiKey: API_KEY,
        fetchImpl: makeMock(() => statusReply({ status, outputs: [OUTPUT_URL], error: `boom ${SIGNED_URL} ${API_KEY}` })).fetchImpl
      });
      assert(r.state === 'failed' && r.reason === 'PROVIDER_FAILED' && r.providerStatus === status, `11a. provider status "${status}" -> failed`);
      if (status === 'failed') {
        noLeak(r, '11b. failed result (error text sanitized, outputs ignored)');
        assert(!dump(r).includes('video.mp4'), '11c. outputs ignored on failure');
      }
    }
  }

  // wait loop
  {
    let n = 0;
    const m = makeMock(() => {
      n += 1;
      return n < 3 ? statusReply({ status: 'processing' }) : statusReply({ status: 'completed', outputs: [OUTPUT_URL] });
    });
    const sleeps: number[] = [];
    const r = await waitForPrediction(ref, { apiKey: API_KEY, fetchImpl: m.fetchImpl }, { sleep: async (ms) => void sleeps.push(ms), pollIntervalMs: 10 });
    assert(r.state === 'completed' && m.calls.length === 3 && m.calls.every((c) => c.method === 'GET'), '11d. wait loop polls GET until completed');
    let clock = 0;
    const slow = makeMock(() => statusReply({ status: 'processing' }));
    const timedOut = await waitForPrediction(
      ref,
      { apiKey: API_KEY, fetchImpl: slow.fetchImpl },
      { sleep: async (ms) => void (clock += ms), now: () => clock, pollIntervalMs: 1000, maxWaitMs: 3500 }
    );
    assert(timedOut.state === 'poll_timeout' && slow.calls.every((c) => c.method === 'GET'), '11e. local poll timeout reported; only GETs issued (never a re-POST)');
    const flaky = makeMock(() => new Response('{}', { status: 503 }));
    const flakyR = await waitForPrediction(ref, { apiKey: API_KEY, fetchImpl: flaky.fetchImpl }, { sleep: async () => {}, maxConsecutiveErrors: 3 });
    assert(flakyR.state === 'error' && flaky.calls.length === 3, '11f. repeated retryable GET errors stop after the configured limit');
  }

  // =====================================================================
  // 12. Invalid / unexpected provider status URL (status side, zero fetches)
  // =====================================================================
  {
    const m = makeMock(() => statusReply({ status: 'completed', outputs: [OUTPUT_URL] }));
    const bad = [
      'https://evil.example.test/api/v3/predictions/pred_abc123XYZ/result',
      'http://api.wavespeed.ai/api/v3/predictions/pred_abc123XYZ/result',
      'https://api.wavespeed.ai.evil.test/api/v3/predictions/pred_abc123XYZ/result',
      'https://user:pw@api.wavespeed.ai/api/v3/predictions/pred_abc123XYZ/result',
      'https://api.wavespeed.ai:8443/api/v3/predictions/pred_abc123XYZ/result',
      'https://api.wavespeed.ai/api/v3/predictions/other_id/result',
      'https://api.wavespeed.ai/api/v3/predictions/pred_abc123XYZ/result?x=1',
      'https://api.wavespeed.ai/api/v3/anything/else'
    ];
    let allRejected = true;
    for (const url of bad) {
      const r = await getPredictionResult({ predictionId: PRED_ID, resultUrl: url }, { apiKey: API_KEY, fetchImpl: m.fetchImpl });
      if (!(r.state === 'error' && r.code === 'INVALID_STATUS_URL')) allRejected = false;
    }
    assert(allRejected, '12e. all 8 hostile/unexpected status URLs rejected');
    assert(m.calls.length === 0, '12f. no request (and no API key) ever sent to a rejected URL');
    const badId = await getPredictionResult({ predictionId: '../../x' }, { apiKey: API_KEY, fetchImpl: m.fetchImpl });
    assert(badId.state === 'error' && badId.code === 'INVALID_STATUS_URL' && m.calls.length === 0, '12g. malformed prediction id rejected');
  }

  // =====================================================================
  // 13. Timeout / network failure after POST -> SUBMISSION_UNKNOWN, never auto-resubmit
  // =====================================================================
  {
    const hang = makeMock(
      (_call, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        })
    );
    const t = await submitInfiniteTalkFast({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL }, { apiKey: API_KEY, fetchImpl: hang.fetchImpl, timeoutMs: 25 });
    assert(
      t.status === 'SUBMISSION_UNKNOWN' && t.reason === 'TIMEOUT' && t.requiresReconciliation && t.doNotAutoRetry,
      '13a. timeout after POST -> SUBMISSION_UNKNOWN'
    );
    assert(hang.calls.length === 1, '13b. exactly one POST after timeout (never auto-resubmitted)');
    const net = makeMock(() => {
      throw new TypeError('fetch failed');
    });
    const n = await submitOmniVoiceVoiceClone({ text: 'hi', referenceAudioUrl: REF_AUDIO_URL }, { apiKey: API_KEY, fetchImpl: net.fetchImpl });
    assert(n.status === 'SUBMISSION_UNKNOWN' && n.reason === 'NETWORK_ERROR' && net.calls.length === 1, '13c. connection error -> SUBMISSION_UNKNOWN, single POST');
    const five = makeMock(() => new Response('upstream', { status: 502 }));
    const f = await submitInfiniteTalkFast({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL }, { apiKey: API_KEY, fetchImpl: five.fetchImpl });
    assert(f.status === 'SUBMISSION_UNKNOWN' && f.reason === 'HTTP_5XX' && five.calls.length === 1, '13d. 5xx on submit -> SUBMISSION_UNKNOWN, single POST');
    noLeak([t, n, f], '13e. uncertain-submission results');
  }

  // =====================================================================
  // 14. API 401 / 403 / 429 / 4xx / 5xx on submit and status
  // =====================================================================
  {
    const cases: Array<[number, string]> = [[401, 'AUTH_INVALID'], [403, 'AUTH_FORBIDDEN'], [429, 'RATE_LIMITED']];
    for (const [status, code] of cases) {
      const m = makeMock(() => json(status, { code: status, message: `err ${SIGNED_URL}` }));
      const r = await submitInfiniteTalkFast({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL }, { apiKey: API_KEY, fetchImpl: m.fetchImpl });
      assert(r.status === 'REJECTED' && r.code === code && m.calls.length === 1, `14a. submit HTTP ${status} -> REJECTED/${code}, single POST`);
      const s = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => json(status, {})).fetchImpl });
      assert(s.state === 'error' && s.code === code, `14b. status HTTP ${status} -> error/${code}`);
    }
    const bad400 = await submitInfiniteTalkFast(
      { imageUrl: IMAGE_URL, audioUrl: AUDIO_URL },
      { apiKey: API_KEY, fetchImpl: makeMock(() => json(400, { code: 4006, message: `cannot measure ${SIGNED_URL}` })).fetchImpl }
    );
    assert(bad400.status === 'REJECTED' && bad400.code === 'PROVIDER_REJECTED' && bad400.providerCode === 4006, '14c. HTTP 400 provider code preserved');
    noLeak(bad400, '14d. 400 rejection message sanitized');
    const s5 = await getPredictionResult(ref, { apiKey: API_KEY, fetchImpl: makeMock(() => new Response('x', { status: 500 })).fetchImpl });
    assert(s5.state === 'error' && s5.code === 'PROVIDER_ERROR' && s5.retryable === true, '14e. status 5xx -> retryable GET error');
  }

  // =====================================================================
  // 15. Sanitization
  // =====================================================================
  {
    const dirty = `fail Bearer abc.DEF-123 key ${API_KEY} at ${SIGNED_URL} and http://x.test/y?z=1`;
    const clean = sanitizeDiagnostic(dirty, [API_KEY]);
    assert(
      !clean.includes(API_KEY) && !clean.includes('SECRETSIG123') && !clean.includes('http') && !clean.includes('abc.DEF-123'),
      '15a. sanitizer strips key, bearer token and every URL'
    );
    assert(sanitizeDiagnostic('x'.repeat(1000), [], 50).length <= 51, '15b. sanitizer truncates long text');
    const all: WaveSpeedSubmitResult[] = [
      await submitInfiniteTalkFast({ imageUrl: IMAGE_URL, audioUrl: AUDIO_URL }, { apiKey: API_KEY, fetchImpl: makeMock(() => submitOk(RESULT_URL)).fetchImpl })
    ];
    const s = dump(all);
    assert(!s.includes(IMAGE_URL) && !s.includes(AUDIO_URL) && !s.includes(API_KEY), '15c. submit result does not echo media URLs or key');
  }

  // =====================================================================
  // Quote contract (no live call; mock only; no price hardcoded)
  // =====================================================================
  {
    assert(WAVESPEED_PRICING_ENDPOINT === 'https://api.wavespeed.ai/api/v3/model/price', 'Q1. official pricing endpoint path used (/model/price)');
    const req = buildQuoteRequest(INFINITETALK_FAST_MODEL_ID, { image: IMAGE_URL, audio: AUDIO_URL });
    assert(req.model_id === INFINITETALK_FAST_MODEL_ID && Object.keys(req.input).sort().join() === 'audio,image', 'Q2. quote request = { model_id, input:{image,audio} }');
    const ok = parseQuoteResponse(200, { code: 200, message: 'success', data: { model_id: INFINITETALK_FAST_MODEL_ID, price: 0.45, discounted_price: 0.45, discount_rate: 100, currency: 'USD' } });
    assert(ok.ok && ok.discountedPrice === 0.45 && ok.currency === 'USD', 'Q3. documented quote response parsed (fixture value is arbitrary)');
    const fail = parseQuoteResponse(400, { code: 4006, message: 'duration' });
    assert(!fail.ok && fail.code === 'QUOTE_FAILED' && fail.providerCode === 4006, 'Q4. failed quote carries provider code, no usable price');
    const malformed = parseQuoteResponse(200, { code: 200, data: { price: 'free' } });
    assert(!malformed.ok && malformed.code === 'INVALID_QUOTE_RESPONSE', 'Q5. malformed quote rejected');
    const m = makeMock(() => json(200, { code: 200, message: 'success', data: { model_id: OMNIVOICE_VOICE_CLONE_MODEL_ID, price: 0.01, discounted_price: 0.01, discount_rate: 100, currency: 'USD' } }));
    const q = await requestModelQuote(OMNIVOICE_VOICE_CLONE_MODEL_ID, { text: 'hi', audio: REF_AUDIO_URL }, { apiKey: API_KEY, fetchImpl: m.fetchImpl });
    assert(q.ok && m.calls[0].url === WAVESPEED_PRICING_ENDPOINT && m.calls[0].method === 'POST', 'Q6. quote wrapper posts once to the official endpoint (mock)');
  }

  console.log(`\nWaveSpeed Avatar adapter mock tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('[FAIL] test runner crashed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
