import http from 'http';
import fs from 'fs';
import os from 'os';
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

function makeWav(tag: number): Buffer {
  const buf = Buffer.alloc(48);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(40, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(24000, 24);
  buf.writeUInt32LE(48000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(8, 40);
  buf.fill(tag, 44, 48);
  return buf;
}

async function run() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { app, __setServerTestDeps } = await import('../server.ts');
  const { CURATED_HINDI_FIRST_PRESET_VOICES } = await import('../src/config/avatarVoiceCatalog.ts');

  // Start from a clean temp cache so results are deterministic.
  fs.rmSync(path.join(os.tmpdir(), 'lumina-avatar-voice-samples'), { recursive: true, force: true });

  const testDb = new ProductionDatabase(path.resolve(process.cwd(), '.data', `verify_voice_samples_${Date.now()}.json`), {
    firestoreOverride: new InMemoryFirestoreMock(),
    persistToDisk: false
  });
  await testDb.readyPromise;

  const ttsCalls: Array<{ spokenScript: string; voiceId: string; voiceLanguage: string }> = [];
  __setServerTestDeps({
    db: testDb,
    verifyFirebaseToken: async (idToken: string) => ({
      uid: 'uid_voice_sample_user',
      email: 'voice.sample@example.com',
      name: 'Voice Sample',
      emailVerified: true
    })
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  const login = await fetch(`${baseUrl}/api/auth/firebase-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: 'tok_voice' })
  }).then((r) => r.json());
  const auth = { Authorization: `Bearer ${login.token}` };

  const prevEnabled = process.env.AI_AVATAR_ENABLED;
  const prevWs = process.env.WAVESPEED_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  const staticDir = path.resolve(process.cwd(), 'public', 'avatar-voices');
  const staticDirExisted = fs.existsSync(staticDir);
  const staticFile = path.join(staticDir, 'Charon-en-IN.wav');

  try {
    console.log('\n=== AI Avatar real-voice sample route ===\n');
    delete process.env.GEMINI_API_KEY;
    process.env.WAVESPEED_API_KEY = 'ws_test_key_voice_samples';

    const noAuth = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Kore?lang=hi-IN`);
    assert(noAuth.status === 401, 'Voice sample needs a signed-in customer (401 without login)');

    process.env.AI_AVATAR_ENABLED = 'false';
    __setServerTestDeps({ avatarGeminiTtsImpl: null });
    const gateOff = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Kore?lang=hi-IN`, { headers: auth });
    const gateOffJson = await gateOff.json();
    assert(gateOff.status === 503 && gateOffJson.code === 'AI_AVATAR_DISABLED', 'Gate OFF => 503, no sample generated');

    process.env.AI_AVATAR_ENABLED = 'true';
    const notConfigured = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Kore?lang=hi-IN`, { headers: auth });
    const ncJson = await notConfigured.json();
    assert(notConfigured.status === 503 && ncJson.code === 'GEMINI_TTS_NOT_CONFIGURED', 'No Gemini key => 503 and no paid call attempted');

    __setServerTestDeps({
      avatarGeminiTtsImpl: async (req) => {
        ttsCalls.push({ spokenScript: req.spokenScript, voiceId: req.voiceId, voiceLanguage: req.voiceLanguage });
        return { audioBuffer: makeWav(0x51), mimeType: 'audio/wav', ext: 'wav', modelUsed: 'test-tts' };
      }
    });

    const bad1 = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/NotAVoice?lang=hi-IN`, { headers: auth });
    const bad2 = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Kore?lang=fr-FR`, { headers: auth });
    assert(bad1.status === 400 && bad2.status === 400 && ttsCalls.length === 0, 'Unknown voice / language rejected with 0 TTS calls');

    const kore = CURATED_HINDI_FIRST_PRESET_VOICES.find((v) => v.voiceId === 'Kore')!;
    const first = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Kore?lang=hi-IN&text=SECRET_CUSTOMER_TEXT`, { headers: auth });
    const firstBytes = Buffer.from(await first.arrayBuffer());
    assert(first.status === 200 && (first.headers.get('content-type') || '').startsWith('audio/'), 'Real AI voice sample returned as audio');
    assert(first.headers.get('x-voice-sample-source') === 'generated' && ttsCalls.length === 1, 'First request makes exactly 1 TTS call');
    assert(
      ttsCalls[0].spokenScript === kore.sampleScriptHi && ttsCalls[0].voiceId === 'Kore' && ttsCalls[0].voiceLanguage === 'hi-IN',
      'TTS text is the fixed catalogue sample (customer text in the URL is ignored)'
    );
    assert(firstBytes.subarray(0, 4).toString('ascii') === 'RIFF', 'Sample bytes are a valid WAV');

    const second = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Kore?lang=hi-IN`, { headers: auth });
    await second.arrayBuffer();
    assert(second.headers.get('x-voice-sample-source') === 'cache' && ttsCalls.length === 1, 'Second tap is served from cache (no new paid call)');

    const english = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Kore?lang=en-IN`, { headers: auth });
    await english.arrayBuffer();
    assert(english.status === 200 && ttsCalls.length === 2 && ttsCalls[1].spokenScript === kore.sampleScriptEn, 'English sample uses the English catalogue sentence');

    // Two simultaneous taps on a new voice must still cost only ONE paid call.
    const [p1, p2] = await Promise.all([
      fetch(`${baseUrl}/api/ai-avatar/voice-samples/Aoede?lang=hi-IN`, { headers: auth }),
      fetch(`${baseUrl}/api/ai-avatar/voice-samples/Aoede?lang=hi-IN`, { headers: auth })
    ]);
    await Promise.all([p1.arrayBuffer(), p2.arrayBuffer()]);
    assert(p1.status === 200 && p2.status === 200 && ttsCalls.length === 3, 'Two simultaneous taps share a single paid call');

    // Pre-made static file wins and costs nothing.
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(staticFile, makeWav(0x77));
    const stat = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Charon?lang=en-IN`, { headers: auth });
    await stat.arrayBuffer();
    assert(stat.status === 200 && stat.headers.get('x-voice-sample-source') === 'static' && ttsCalls.length === 3, 'Pre-made static sample is served with zero provider cost');

    // A newly added MALE and FEMALE voice work through the same route: fixed catalogue text, one paid call each, then cached.
    const before = ttsCalls.length;
    const fenrir = CURATED_HINDI_FIRST_PRESET_VOICES.find((v) => v.voiceId === 'Fenrir')!;
    const gacrux = CURATED_HINDI_FIRST_PRESET_VOICES.find((v) => v.voiceId === 'Gacrux')!;
    const m1 = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Fenrir?lang=hi-IN`, { headers: auth });
    await m1.arrayBuffer();
    const f1 = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Gacrux?lang=en-IN`, { headers: auth });
    await f1.arrayBuffer();
    const m2 = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/Fenrir?lang=hi-IN`, { headers: auth });
    await m2.arrayBuffer();
    assert(
      m1.status === 200 && f1.status === 200 && m2.status === 200 &&
        ttsCalls.length === before + 2 &&
        ttsCalls[before].voiceId === 'Fenrir' && ttsCalls[before].spokenScript === fenrir.sampleScriptHi &&
        ttsCalls[before + 1].voiceId === 'Gacrux' && ttsCalls[before + 1].spokenScript === gacrux.sampleScriptEn &&
        m2.headers.get('x-voice-sample-source') === 'cache',
      'New male (Fenrir) and female (Gacrux) voices play real samples: fixed text, one paid call each, then cached'
    );
    const unknown = await fetch(`${baseUrl}/api/ai-avatar/voice-samples/NotAVoice?lang=hi-IN`, { headers: auth });
    await unknown.arrayBuffer();
    assert(unknown.status === 400, 'A voice that is not in the catalogue is rejected (400)');

    // Catalogue integrity: 12 male + 8 female, gender matches Google's official voice table, unique, usable in both languages.
    const { GEMINI_PRESET_VOICE_IDS, DEFAULT_PRESET_VOICE_ID } = await import('../src/config/avatarVoiceCatalog.ts');
    const GOOGLE_GENDER: Record<string, 'male' | 'female'> = {
      Achernar: 'female', Achird: 'male', Algenib: 'male', Algieba: 'male', Alnilam: 'male', Aoede: 'female',
      Autonoe: 'female', Callirrhoe: 'female', Charon: 'male', Despina: 'female', Enceladus: 'male', Erinome: 'female',
      Fenrir: 'male', Gacrux: 'female', Iapetus: 'male', Kore: 'female', Laomedeia: 'female', Leda: 'female',
      Orus: 'male', Puck: 'male', Pulcherrima: 'female', Rasalgethi: 'male', Sadachbia: 'male', Sadaltager: 'male',
      Schedar: 'male', Sulafat: 'female', Umbriel: 'male', Vindemiatrix: 'female', Zephyr: 'female', Zubenelgenubi: 'male'
    };
    const cat = CURATED_HINDI_FIRST_PRESET_VOICES;
    const maleCount = cat.filter((v) => v.genderHint === 'male').length;
    const femaleCount = cat.filter((v) => v.genderHint === 'female').length;
    assert(cat.length === 20 && maleCount === 12 && femaleCount === 8, 'Catalogue has 20 voices: 12 male + 8 female', `total=${cat.length} male=${maleCount} female=${femaleCount}`);
    assert(
      new Set(cat.map((v) => v.voiceId)).size === cat.length &&
        new Set(cat.map((v) => v.customerLabel)).size === cat.length &&
        cat.map((v) => v.voiceId).sort().join(',') === [...GEMINI_PRESET_VOICE_IDS].sort().join(','),
      'Every voice id and customer name is unique and the id list matches the catalogue exactly'
    );
    assert(cat.every((v) => GOOGLE_GENDER[v.voiceId] === v.genderHint), 'Every voice gender label matches the Google Chirp 3 HD voice table');
    assert(
      cat.every((v) => v.supportedLanguages.includes('hi-IN') && v.supportedLanguages.includes('en-IN') && v.sampleScriptHi.length > 10 && v.sampleScriptEn.length > 10),
      'Every voice supports Hindi + English with a fixed sample sentence'
    );
    assert(cat.find((v) => v.voiceId === DEFAULT_PRESET_VOICE_ID)?.genderHint === 'male', 'Default voice shown first is a male voice');
    const origTone: Record<string, string> = { Kore: 'Firm & Clear', Aoede: 'Breezy & Warm', Puck: 'Upbeat & Energetic', Charon: 'Informative & Steady' };
    assert(
      Object.entries(origTone).every(([id, tone]) => cat.find((v) => v.voiceId === id)?.toneTag === tone),
      'The 4 original voices keep their exact provider style hints (existing customers hear no change)'
    );
    const capMatch = /AVATAR_VOICE_SAMPLE_MAX_FRESH_PER_HOUR\s*=\s*(\d+)/.exec(fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8'));
    assert(!!capMatch && Number(capMatch[1]) >= cat.length * 2 && Number(capMatch[1]) <= 100, 'Hourly cap covers all voice x language clips but stays small', `cap=${capMatch?.[1]}`);

    const src = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert(/AVATAR_VOICE_SAMPLE_MAX_FRESH_PER_HOUR\s*=\s*\d+/.test(src), 'Hard hourly cap on fresh voice generations exists');
  } finally {
    try {
      fs.rmSync(staticFile, { force: true });
      if (!staticDirExisted) fs.rmSync(staticDir, { recursive: true, force: true });
    } catch {}
    fs.rmSync(path.join(os.tmpdir(), 'lumina-avatar-voice-samples'), { recursive: true, force: true });
    if (prevEnabled === undefined) delete process.env.AI_AVATAR_ENABLED; else process.env.AI_AVATAR_ENABLED = prevEnabled;
    if (prevWs === undefined) delete process.env.WAVESPEED_API_KEY; else process.env.WAVESPEED_API_KEY = prevWs;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevGemini;
    __setServerTestDeps();
    await new Promise((r) => server.close(() => r(null)));
  }

  console.log(`\nVoice sample route: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Voice sample suite crashed:', err);
  process.exit(1);
});
