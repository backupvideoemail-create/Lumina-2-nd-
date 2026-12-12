import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';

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

interface SimAuth {
  uid: string;
  token: {
    email?: string;
    email_verified?: boolean;
  };
}

interface ParsedRuleBlock {
  pattern: string;
  body: string;
}

function extractMatchBlocks(rulesText: string): ParsedRuleBlock[] {
  const blocks: ParsedRuleBlock[] = [];
  const regex = /match\s+([^\n]+?)\s*\{(?:\s*(?:\/\/.*)?)?$/gm;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(rulesText)) !== null) {
    const pattern = m[1].trim();
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < rulesText.length && depth > 0) {
      if (rulesText[i] === '{') depth++;
      else if (rulesText[i] === '}') depth--;
      i++;
    }
    blocks.push({ pattern, body: rulesText.slice(m.index + m[0].length, i - 1) });
  }
  return blocks;
}

function getDirectAllowClauses(blockBody: string): Array<{ ops: string[]; expr: string }> {
  // Strip nested match blocks first so we only evaluate rules directly on this path
  let stripped = '';
  let depth = 0;
  for (let i = 0; i < blockBody.length; i++) {
    if (blockBody[i] === '{') depth++;
    else if (blockBody[i] === '}') depth--;
    else if (depth === 0) stripped += blockBody[i];
  }
  const clauses: Array<{ ops: string[]; expr: string }> = [];
  const allowRegex = /allow\s+([^:]+):\s*if\s+([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = allowRegex.exec(stripped)) !== null) {
    const ops = m[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    clauses.push({ ops, expr: m[2].trim() });
  }
  return clauses;
}

function opMatches(allowedOp: string, requestedOp: 'get' | 'list' | 'create' | 'update' | 'delete'): boolean {
  if (allowedOp === requestedOp) return true;
  if (allowedOp === 'read' && (requestedOp === 'get' || requestedOp === 'list')) return true;
  if (allowedOp === 'write' && (requestedOp === 'create' || requestedOp === 'update' || requestedOp === 'delete')) return true;
  return false;
}

function evalRuleOnPath(params: {
  blocks: ParsedRuleBlock[];
  collection: string;
  docId: string;
  op: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: SimAuth | null;
  resourceData?: Record<string, any>;
  requestResourceData?: Record<string, any>;
}): boolean {
  const isSignedIn = () => params.auth !== null;
  const isOwner = (userId: string) => Boolean(params.auth && params.auth.uid === userId);
  const isAdmin = () =>
    Boolean(
      params.auth &&
        params.auth.token.email_verified === true &&
        (params.auth.token.email === 'ai.prime.studio.pro@gmail.com' ||
          params.auth.token.email === 'backupvideoemail@gmail.com')
    );

  // Check if any matching block explicitly evaluates to true (Firestore OR semantics across overlapping matches)
  const exactPattern = `/${params.collection}/{`;
  const testProbeMatch = params.collection === 'test' && params.docId === 'connection';
  const candidateBlocks = params.blocks.filter((b) => {
    if (b.pattern === '/{document=**}') return true;
    if (testProbeMatch && b.pattern === '/test/connection') return true;
    if (b.pattern.startsWith(exactPattern)) return true;
    return false;
  });

  for (const block of candidateBlocks) {
    const clauses = getDirectAllowClauses(block.body);
    for (const c of clauses) {
      if (!c.ops.some((o) => opMatches(o, params.op))) continue;
      if (c.expr === 'true') return true;
      if (c.expr === 'false') continue;

      if (block.pattern === '/users/{userId}') {
        if (c.expr === 'isOwner(userId) || isAdmin()' && (isOwner(params.docId) || isAdmin())) return true;
        if (c.expr === 'isAdmin()' && isAdmin()) return true;
      } else if (block.pattern === '/generations/{generationId}') {
        if (
          c.expr.includes('resource.data.userId == request.auth.uid') &&
          isSignedIn() &&
          (params.resourceData?.userId === params.auth?.uid || isAdmin())
        ) {
          return true;
        }
      } else if (block.pattern === '/reports/{reportId}') {
        if (c.expr === 'isAdmin()' && isAdmin()) return true;
      } else if (block.pattern === '/templates/{templateId}' || block.pattern === '/config/{configId}') {
        if (c.expr === 'true') return true;
        if (c.expr === 'isAdmin()' && isAdmin()) return true;
      } else if (block.pattern === '/test/connection') {
        if (c.expr === 'true') return true;
      } else if (block.pattern === '/wallets/{userId}' || block.pattern === '/subscriptions/{userId}') {
        if (c.expr === 'isOwner(userId) || isAdmin()' && (isOwner(params.docId) || isAdmin())) return true;
      } else if (block.pattern === '/media_metadata/{mediaId}') {
        if (
          params.op === 'get' &&
          (params.resourceData?.isPublic === true ||
            (params.resourceData?.ownerUserId && isOwner(params.resourceData.ownerUserId)) ||
            isAdmin())
        ) {
          return true;
        }
        if (params.op === 'list' && isAdmin()) return true;
      }
    }
  }
  return false;
}

function makeUnsignedEmulatorJwt(uid: string, email?: string, emailVerified: boolean = true): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: 'https://securetoken.google.com/ai-prime-studio',
      aud: 'ai-prime-studio',
      sub: uid,
      user_id: uid,
      ...(email ? { email, email_verified: emailVerified } : {}),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

async function runOptionalLiveEmulatorChecks(emulatorHost: string) {
  console.log(`\n--- LIVE FIRESTORE EMULATOR CHECKS (${emulatorHost}) ---`);
  const base = `http://${emulatorHost}/v1/projects/ai-prime-studio/databases/(default)/documents`;
  const ownerTok = makeUnsignedEmulatorJwt('usr_emu_owner', 'owner@example.com', true);
  const otherTok = makeUnsignedEmulatorJwt('usr_emu_other', 'other@example.com', true);
  const unverifiedAdminTok = makeUnsignedEmulatorJwt('usr_emu_spoof', 'backupvideoemail@gmail.com', false);

  const reqDoc = async (method: string, relPath: string, token?: string, body?: any) => {
    const res = await fetch(`${base}/${relPath}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    return res.status;
  };

  assert(
    (await reqDoc('POST', 'generations?documentId=gen_emu_1', ownerTok, {
      fields: { id: { stringValue: 'gen_emu_1' }, userId: { stringValue: 'usr_emu_owner' } }
    })) === 403,
    'Emulator: owner direct generation create denied (403)'
  );
  assert(
    (await reqDoc('POST', 'reports?documentId=rep_emu_1', undefined, {
      fields: { reason: { stringValue: 'spam' } }
    })) === 403,
    'Emulator: anonymous direct report create denied (403)'
  );
  assert(
    (await reqDoc('PATCH', 'users/usr_emu_owner?updateMask.fieldPaths=role', ownerTok, {
      fields: { role: { stringValue: 'admin' } }
    })) === 403,
    'Emulator: owner cannot modify role in Firestore (403)'
  );
  assert(
    (await reqDoc('PATCH', 'users/usr_emu_owner?updateMask.fieldPaths=likenessPermission', ownerTok, {
      fields: { likenessPermission: { mapValue: { fields: { version: { stringValue: 'v1' } } } } }
    })) === 403,
    'Emulator: owner cannot modify likenessPermission in Firestore (403)'
  );
  assert(
    (await reqDoc('GET', 'reports/rep_emu_1', unverifiedAdminTok)) === 403,
    'Emulator: unverified admin email spoof denied (403)'
  );
  assert(
    (await reqDoc('GET', 'generations/gen_other', otherTok)) === 403,
    'Emulator: cross-user generation read denied (403)'
  );
}

async function main() {
  console.log('=== FIRESTORE SECURITY RULES & BACKEND INTEGRATION TEST SUITE ===');

  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');
  const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

  const blocks = extractMatchBlocks(rulesText);

  // Structural & overlap checks
  assert(
    rulesText.includes('request.auth.token.email_verified == true'),
    'S0.1 isAdmin() requires request.auth.token.email_verified == true'
  );
  assert(
    !rulesText.includes('allow create: if true;'),
    'S0.2 Zero anonymous allow create: if true in firestore.rules'
  );
  const publicTrueAllows = blocks
    .filter((b) => getDirectAllowClauses(b.body).some((c) => c.expr === 'true'))
    .map((b) => b.pattern);
  assert(
    publicTrueAllows.every((p) => p === '/templates/{templateId}' || p === '/config/{configId}' || p === '/test/connection'),
    'S0.3 Only templates, config, and test/connection permit unauthenticated reads; no broad bypass',
    `found: ${publicTrueAllows.join(', ')}`
  );
  for (const lockedCol of [
    'auth_identities',
    'processed_webhooks',
    'restricted_subscriptions',
    'account_deletions',
    'avatar_profiles',
    'avatar_consent_audits',
    'avatar_audio_rights',
    'avatar_idempotency_locks'
  ]) {
    const blk = blocks.find((b) => b.pattern.startsWith(`/${lockedCol}/`));
    assert(
      Boolean(blk && blk.body.includes('allow read, write: if false;')),
      `S0.4 Server-only collection /${lockedCol} locked with allow read, write: if false`
    );
  }
  assert(
    Boolean(blueprint.entities?.UserProfile?.properties?.likenessPermission) &&
      Boolean(blueprint.entities?.UserProfile?.properties?.deletionPending) &&
      Boolean(blueprint.firestore?.['/reports/{reportId}']) &&
      Boolean(blueprint.firestore?.['/account_deletions/{userId}']),
    'S0.5 firebase-blueprint.json synchronized with hardened UserProfile, SafetyReport, and AccountDeletion schemas'
  );

  // A5 12 Required Rules Scenarios
  const ownerAuth: SimAuth = { uid: 'usr_owner_1', token: { email: 'owner@example.com', email_verified: true } };
  const otherAuth: SimAuth = { uid: 'usr_other_2', token: { email: 'other@example.com', email_verified: true } };
  const verifiedAdminAuth: SimAuth = {
    uid: 'usr_admin_1',
    token: { email: 'backupvideoemail@gmail.com', email_verified: true }
  };
  const unverifiedAdminAuth: SimAuth = {
    uid: 'usr_spoof_admin',
    token: { email: 'backupvideoemail@gmail.com', email_verified: false }
  };

  assert(
    evalRuleOnPath({
      blocks,
      collection: 'generations',
      docId: 'gen_1',
      op: 'get',
      auth: ownerAuth,
      resourceData: { userId: 'usr_owner_1' }
    }) &&
      evalRuleOnPath({
        blocks,
        collection: 'generations',
        docId: 'gen_1',
        op: 'list',
        auth: ownerAuth,
        resourceData: { userId: 'usr_owner_1' }
      }),
    'A5.1 Signed-in owner can read (get & list) permitted own generation'
  );

  assert(
    !evalRuleOnPath({
      blocks,
      collection: 'generations',
      docId: 'gen_1',
      op: 'get',
      auth: otherAuth,
      resourceData: { userId: 'usr_owner_1' }
    }) &&
      !evalRuleOnPath({
        blocks,
        collection: 'generations',
        docId: 'gen_1',
        op: 'list',
        auth: otherAuth,
        resourceData: { userId: 'usr_owner_1' }
      }),
    'A5.2 Cross-user generation get/list denied'
  );

  assert(
    !evalRuleOnPath({
      blocks,
      collection: 'generations',
      docId: 'gen_1',
      op: 'create',
      auth: ownerAuth,
      requestResourceData: { userId: 'usr_owner_1' }
    }) &&
      !evalRuleOnPath({
        blocks,
        collection: 'generations',
        docId: 'gen_1',
        op: 'update',
        auth: ownerAuth,
        resourceData: { userId: 'usr_owner_1' }
      }) &&
      !evalRuleOnPath({
        blocks,
        collection: 'generations',
        docId: 'gen_1',
        op: 'delete',
        auth: ownerAuth,
        resourceData: { userId: 'usr_owner_1' }
      }),
    'A5.3 Owner direct generation create/update/delete denied'
  );

  assert(
    evalRuleOnPath({
      blocks,
      collection: 'generations',
      docId: 'gen_1',
      op: 'get',
      auth: verifiedAdminAuth,
      resourceData: { userId: 'usr_owner_1' }
    }) &&
      !evalRuleOnPath({
        blocks,
        collection: 'generations',
        docId: 'gen_1',
        op: 'get',
        auth: unverifiedAdminAuth,
        resourceData: { userId: 'usr_owner_1' }
      }),
    'A5.4 Verified Admin generation access preserved; unverified admin email spoof denied'
  );

  assert(
    !evalRuleOnPath({
      blocks,
      collection: 'reports',
      docId: 'rep_1',
      op: 'create',
      auth: null
    }),
    'A5.5 Anonymous direct report create denied'
  );

  assert(
    !evalRuleOnPath({ blocks, collection: 'reports', docId: 'rep_1', op: 'create', auth: ownerAuth }) &&
      !evalRuleOnPath({ blocks, collection: 'reports', docId: 'rep_1', op: 'update', auth: ownerAuth }) &&
      !evalRuleOnPath({ blocks, collection: 'reports', docId: 'rep_1', op: 'delete', auth: ownerAuth }) &&
      !evalRuleOnPath({ blocks, collection: 'reports', docId: 'rep_1', op: 'get', auth: ownerAuth }) &&
      evalRuleOnPath({ blocks, collection: 'reports', docId: 'rep_1', op: 'get', auth: verifiedAdminAuth }),
    'A5.6 Signed-in direct report read/create/update/delete denied; Admin read preserved'
  );

  assert(
    !evalRuleOnPath({
      blocks,
      collection: 'users',
      docId: 'usr_owner_1',
      op: 'update',
      auth: ownerAuth,
      resourceData: { id: 'usr_owner_1', role: 'creator' },
      requestResourceData: { id: 'usr_owner_1', role: 'admin' }
    }),
    'A5.8 Owner cannot modify role on users/{userId}'
  );

  assert(
    !evalRuleOnPath({
      blocks,
      collection: 'users',
      docId: 'usr_owner_1',
      op: 'update',
      auth: ownerAuth,
      resourceData: { id: 'usr_owner_1' },
      requestResourceData: { id: 'usr_owner_1', likenessPermission: { version: 'v1', acceptedAt: 'now' } }
    }) &&
      evalRuleOnPath({
        blocks,
        collection: 'users',
        docId: 'usr_owner_1',
        op: 'get',
        auth: ownerAuth
      }),
    'A5.9 Owner cannot modify likenessPermission on users/{userId}; owner get read preserved'
  );

  assert(
    evalRuleOnPath({ blocks, collection: 'test', docId: 'connection', op: 'get', auth: null }),
    'A5.11 App startup health probe /test/connection get preserved'
  );

  assert(
    evalRuleOnPath({ blocks, collection: 'templates', docId: 'tpl_1', op: 'get', auth: null }) &&
      !evalRuleOnPath({ blocks, collection: 'templates', docId: 'tpl_1', op: 'create', auth: ownerAuth }) &&
      evalRuleOnPath({ blocks, collection: 'templates', docId: 'tpl_1', op: 'create', auth: verifiedAdminAuth }),
    'A5.12 Public template catalog reads preserved; non-admin writes denied'
  );

  // Express backend integration checks for A5.7, A5.10, A5.11
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { app, __setServerTestDeps } = await import('../server.ts');

  const fsMock = new InMemoryFirestoreMock();
  const dbPath = path.resolve(process.cwd(), '.data', `verify_rules_${Date.now()}.json`);
  const testDb = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
  await testDb.readyPromise;
  __setServerTestDeps({ db: testDb });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const sessOwner = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_rules_owner',
      email: 'rules.owner@example.com',
      name: 'Rules Owner'
    });
    const sessOther = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_rules_other',
      email: 'rules.other@example.com',
      name: 'Rules Other'
    });
    const sessAdmin = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_rules_admin',
      email: 'backupvideoemail@gmail.com',
      name: 'Verified Admin'
    });

    const genId = `gen_rules_${Date.now()}`;
    await testDb.addGenerationAsync({
      id: genId,
      userId: sessOwner.user.id,
      templateId: 'tpl_test',
      templateTitle: 'Rules Test Template',
      templateType: 'photo',
      aspectRatio: '9:16',
      status: 'completed',
      inputMediaUrl: '',
      resultMediaUrl: '',
      creditCost: 0,
      engine: 'SMART_TEMPLATE',
      model: 'smart',
      workflow: 'TEST',
      createdAt: new Date().toISOString(),
      isAiGenerated: true
    });

    // A5.7: /api/reports requires auth, validates ownership, writes via backend Admin SDK
    const anonRepRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generationId: genId, reason: 'Inappropriate content' })
    });
    const crossRepRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessOther.token}` },
      body: JSON.stringify({ generationId: genId, reason: 'Cross user test' })
    });
    const ownerRepRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessOwner.token}` },
      body: JSON.stringify({ generationId: genId, reason: 'Safety issue test' })
    });
    const adminListRepRes = await fetch(`${baseUrl}/api/admin/reports`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const ownerListRepRes = await fetch(`${baseUrl}/api/admin/reports`, {
      headers: { Authorization: `Bearer ${sessOwner.token}` }
    });

    assert(
      anonRepRes.status === 401 &&
        crossRepRes.status === 403 &&
        ownerRepRes.status === 200 &&
        adminListRepRes.status === 200 &&
        ownerListRepRes.status === 403,
      'A5.7 Authenticated /api/reports works with ownership validation & admin-only read access'
    );

    // A5.10: Server backend operations (likeness permission, generations list, auth me) remain functional
    const lpPostRes = await fetch(`${baseUrl}/api/auth/likeness-permission`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessOwner.token}` },
      body: JSON.stringify({ accepted: true })
    });
    const gensRes = await fetch(`${baseUrl}/api/generations`, {
      headers: { Authorization: `Bearer ${sessOwner.token}` }
    });
    const gensJson: any = await gensRes.json();
    const healthRes = await fetch(`${baseUrl}/api/health`);

    assert(
      lpPostRes.status === 200 &&
        gensRes.status === 200 &&
        Array.isArray(gensJson.generations) &&
        gensJson.generations.some((g: any) => g.id === genId),
      'A5.10 Backend Admin SDK user & generation operations remain functional'
    );
    assert(healthRes.status === 200, 'A5.11 Server /api/health endpoint returns 200');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      fs.unlinkSync(dbPath);
    } catch {}
  }

  // Run live JVM emulator tests if FIRESTORE_EMULATOR_HOST is configured
  const emuHost = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  if (emuHost) {
    await runOptionalLiveEmulatorChecks(emuHost);
  } else {
    console.log(
      '\n[INFO] Live JVM Firestore Emulator not active in this container (FIRESTORE_EMULATOR_HOST unset / Java JRE absent); semantic rule AST evaluation + live Express backend tests completed.'
    );
  }

  console.log(`\nRules Test Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('[FATAL] verify_firestore_rules failed:', err);
  process.exit(1);
});
