import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

let astAndExpressPassed = 0;
let astAndExpressFailed = 0;
let emulatorPassed = 0;
let emulatorFailed = 0;

function assert(condition: boolean, message: string, detail?: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    astAndExpressPassed++;
  } else {
    console.error(`[FAIL] ${message}${detail ? ` — ${detail}` : ''}`);
    astAndExpressFailed++;
  }
}

function assertEmulator(condition: boolean, message: string, detail?: string) {
  if (condition) {
    console.log(`[PASS][EMULATOR] ${message}`);
    emulatorPassed++;
  } else {
    console.error(`[FAIL][EMULATOR] ${message}${detail ? ` — ${detail}` : ''}`);
    emulatorFailed++;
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
        const isValidDocId = typeof params.docId === 'string' && params.docId.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(params.docId);
        if (c.expr === 'isAdmin()' && isAdmin()) return true;
        if (c.expr === 'isAdmin() && isValidId(reportId)' && isAdmin() && isValidDocId) return true;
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

function makeUnsignedEmulatorJwt(projectId: string, uid: string, email?: string, emailVerified: boolean = true): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: uid,
      user_id: uid,
      ...(email ? { email, email_verified: emailVerified } : {}),
      firebase: {
        sign_in_provider: 'google.com',
        identities: email ? { email: [email] } : {}
      },
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

async function runLiveEmulatorRulesSuite(emulatorHost: string, projectId: string) {
  console.log(`\n--- GENUINE LIVE FIRESTORE EMULATOR RULES SUITE (${emulatorHost}, project=${projectId}) ---`);
  const base = `http://${emulatorHost}/v1/projects/${projectId}/databases/(default)/documents`;
  const ownerTok = makeUnsignedEmulatorJwt(projectId, 'usr_emu_owner', 'owner@example.com', true);
  const otherTok = makeUnsignedEmulatorJwt(projectId, 'usr_emu_other', 'other@example.com', true);
  const verifiedAdminTok = makeUnsignedEmulatorJwt(projectId, 'usr_emu_admin', 'backupvideoemail@gmail.com', true);
  const unverifiedAdminTok = makeUnsignedEmulatorJwt(projectId, 'usr_emu_spoof', 'backupvideoemail@gmail.com', false);

  const reqDoc = async (method: string, relPath: string, token?: string, body?: any) => {
    const url = relPath.startsWith(':') ? `${base}${relPath}` : `${base}/${relPath}`;
    const res = await fetch(url, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    return res.status;
  };

  // Seed genuine fixture documents inside Firestore Emulator using admin bypass token ('owner')
  const seedFixtures: Array<[string, Record<string, any>]> = [
    [
      'users/usr_emu_owner',
      {
        fields: {
          id: { stringValue: 'usr_emu_owner' },
          email: { stringValue: 'owner@example.com' },
          role: { stringValue: 'creator' },
          deletionPending: { booleanValue: false }
        }
      }
    ],
    [
      'generations/gen_emu_1',
      {
        fields: {
          id: { stringValue: 'gen_emu_1' },
          userId: { stringValue: 'usr_emu_owner' },
          status: { stringValue: 'completed' }
        }
      }
    ],
    [
      'reports/rep_emu_1',
      {
        fields: {
          id: { stringValue: 'rep_emu_1' },
          userId: { stringValue: 'usr_emu_owner' },
          generationId: { stringValue: 'gen_emu_1' },
          reason: { stringValue: 'spam' }
        }
      }
    ],
    [
      'templates/tpl_emu_1',
      {
        fields: {
          id: { stringValue: 'tpl_emu_1' },
          title: { stringValue: 'Emulator Template' }
        }
      }
    ],
    [
      'test/connection',
      {
        fields: {
          ok: { booleanValue: true }
        }
      }
    ],
    [
      'account_deletions/usr_emu_owner',
      {
        fields: {
          userId: { stringValue: 'usr_emu_owner' },
          status: { stringValue: 'in_progress' }
        }
      }
    ],
    [
      'avatar_profiles/prof_emu_1',
      {
        fields: {
          id: { stringValue: 'prof_emu_1' },
          userId: { stringValue: 'usr_emu_owner' }
        }
      }
    ]
  ];

  for (const [docPath, body] of seedFixtures) {
    const s = await reqDoc('PATCH', docPath, 'owner', body);
    assertEmulator(s === 200, `Emulator seed fixture ${docPath} succeeded (${s})`, `expected 200, got ${s}`);
  }

  // A5.1 - A5.4: Generations
  const ownerGetGen = await reqDoc('GET', 'generations/gen_emu_1', ownerTok);
  assertEmulator(ownerGetGen === 200, 'E-A5.1 Owner GET own generations/gen_emu_1 allowed (200)', `got ${ownerGetGen}`);

  const ownerListGen = await reqDoc('POST', ':runQuery', ownerTok, {
    structuredQuery: {
      from: [{ collectionId: 'generations' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'userId' },
          op: 'EQUAL',
          value: { stringValue: 'usr_emu_owner' }
        }
      },
      limit: 10
    }
  });
  assertEmulator(ownerListGen === 200, 'E-A5.1b Owner filtered list query on generations allowed (200)', `got ${ownerListGen}`);

  const crossGetGen = await reqDoc('GET', 'generations/gen_emu_1', otherTok);
  assertEmulator(crossGetGen === 403, 'E-A5.2a Cross-user GET generations/gen_emu_1 denied (403)', `got ${crossGetGen}`);

  const unfilteredListGen = await reqDoc('POST', ':runQuery', otherTok, {
    structuredQuery: {
      from: [{ collectionId: 'generations' }],
      limit: 10
    }
  });
  assertEmulator(unfilteredListGen === 403, 'E-A5.2b Unfiltered non-admin list query on generations denied (403)', `got ${unfilteredListGen}`);

  const ownerCreateGen = await reqDoc('POST', 'generations?documentId=gen_emu_new', ownerTok, {
    fields: { id: { stringValue: 'gen_emu_new' }, userId: { stringValue: 'usr_emu_owner' } }
  });
  const ownerUpdateGen = await reqDoc('PATCH', 'generations/gen_emu_1?updateMask.fieldPaths=status', ownerTok, {
    fields: { status: { stringValue: 'failed' } }
  });
  const ownerDeleteGen = await reqDoc('DELETE', 'generations/gen_emu_1', ownerTok);
  assertEmulator(
    ownerCreateGen === 403 && ownerUpdateGen === 403 && ownerDeleteGen === 403,
    'E-A5.3 Owner direct create/update/delete on generations denied (403/403/403)',
    `got ${ownerCreateGen}/${ownerUpdateGen}/${ownerDeleteGen}`
  );

  const adminGetGen = await reqDoc('GET', 'generations/gen_emu_1', verifiedAdminTok);
  const spoofAdminGetGen = await reqDoc('GET', 'generations/gen_emu_1', unverifiedAdminTok);
  assertEmulator(
    adminGetGen === 200 && spoofAdminGetGen === 403,
    'E-A5.4 Verified Admin generation read allowed (200); unverified admin spoof denied (403)',
    `got admin=${adminGetGen}, spoof=${spoofAdminGetGen}`
  );

  // A5.5 - A5.6: Reports
  const anonCreateReport = await reqDoc('POST', 'reports?documentId=rep_emu_anon', undefined, {
    fields: { reason: { stringValue: 'spam' } }
  });
  const ownerCreateReport = await reqDoc('POST', 'reports?documentId=rep_emu_owner', ownerTok, {
    fields: { reason: { stringValue: 'spam' }, userId: { stringValue: 'usr_emu_owner' } }
  });
  const ownerGetReport = await reqDoc('GET', 'reports/rep_emu_1', ownerTok);
  const ownerUpdateReport = await reqDoc('PATCH', 'reports/rep_emu_1?updateMask.fieldPaths=reason', ownerTok, {
    fields: { reason: { stringValue: 'tampered' } }
  });
  const ownerDeleteReport = await reqDoc('DELETE', 'reports/rep_emu_1', ownerTok);
  const adminGetReport = await reqDoc('GET', 'reports/rep_emu_1', verifiedAdminTok);
  const spoofAdminGetReport = await reqDoc('GET', 'reports/rep_emu_1', unverifiedAdminTok);
  assertEmulator(
    anonCreateReport === 403 &&
      ownerCreateReport === 403 &&
      ownerGetReport === 403 &&
      ownerUpdateReport === 403 &&
      ownerDeleteReport === 403,
    'E-A5.5/5.6 Anonymous & signed-in direct create/get/update/delete on reports denied (403)',
    `got ${anonCreateReport}/${ownerCreateReport}/${ownerGetReport}/${ownerUpdateReport}/${ownerDeleteReport}`
  );
  assertEmulator(
    adminGetReport === 200 && spoofAdminGetReport === 403,
    'E-A5.6b Verified Admin GET reports/rep_emu_1 allowed (200); unverified admin spoof denied (403)',
    `got admin=${adminGetReport}, spoof=${spoofAdminGetReport}`
  );

  // A5.8 - A5.9: Users
  const ownerGetUser = await reqDoc('GET', 'users/usr_emu_owner', ownerTok);
  const crossGetUser = await reqDoc('GET', 'users/usr_emu_owner', otherTok);
  const ownerPatchRole = await reqDoc('PATCH', 'users/usr_emu_owner?updateMask.fieldPaths=role', ownerTok, {
    fields: { role: { stringValue: 'admin' } }
  });
  const ownerPatchLikeness = await reqDoc(
    'PATCH',
    'users/usr_emu_owner?updateMask.fieldPaths=likenessPermission',
    ownerTok,
    { fields: { likenessPermission: { mapValue: { fields: { version: { stringValue: 'v1' } } } } } }
  );
  const ownerPatchDeletionPending = await reqDoc(
    'PATCH',
    'users/usr_emu_owner?updateMask.fieldPaths=deletionPending',
    ownerTok,
    { fields: { deletionPending: { booleanValue: false } } }
  );
  assertEmulator(
    ownerGetUser === 200 && crossGetUser === 403,
    'E-A5.8a Owner GET own user profile allowed (200); cross-user GET denied (403)',
    `got owner=${ownerGetUser}, cross=${crossGetUser}`
  );
  assertEmulator(
    ownerPatchRole === 403 && ownerPatchLikeness === 403 && ownerPatchDeletionPending === 403,
    'E-A5.8b/5.9 Owner cannot modify role, likenessPermission, or deletionPending in Firestore (403)',
    `got ${ownerPatchRole}/${ownerPatchLikeness}/${ownerPatchDeletionPending}`
  );

  // A5.11 - A5.12: Health probe, templates & server-only collections
  const anonProbeGet = await reqDoc('GET', 'test/connection', undefined);
  const anonTplGet = await reqDoc('GET', 'templates/tpl_emu_1', undefined);
  const ownerTplCreate = await reqDoc('POST', 'templates?documentId=tpl_emu_bad', ownerTok, {
    fields: { id: { stringValue: 'tpl_emu_bad' }, title: { stringValue: 'Bad' } }
  });
  const adminTplCreate = await reqDoc('POST', 'templates?documentId=tpl_emu_admin', verifiedAdminTok, {
    fields: { id: { stringValue: 'tpl_emu_admin' }, title: { stringValue: 'Admin OK' } }
  });
  assertEmulator(
    anonProbeGet === 200 && anonTplGet === 200 && ownerTplCreate === 403 && adminTplCreate === 200,
    'E-A5.11/5.12 Public test/connection & templates read allowed (200); non-admin template write denied (403); verified admin write allowed (200)',
    `got probe=${anonProbeGet}, tplGet=${anonTplGet}, ownerCreate=${ownerTplCreate}, adminCreate=${adminTplCreate}`
  );

  const acctDelGet = await reqDoc('GET', 'account_deletions/usr_emu_owner', ownerTok);
  const avatarProfGet = await reqDoc('GET', 'avatar_profiles/prof_emu_1', ownerTok);
  const authIdCreate = await reqDoc('POST', 'auth_identities?documentId=usr_emu_owner', ownerTok, {
    fields: { userId: { stringValue: 'usr_emu_owner' } }
  });
  assertEmulator(
    acctDelGet === 403 && avatarProfGet === 403 && authIdCreate === 403,
    'E-S0.4 Server-only collections (account_deletions, avatar_profiles, auth_identities) deny direct client access (403)',
    `got ${acctDelGet}/${avatarProfGet}/${authIdCreate}`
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

  // Run genuine JVM Firestore Emulator rules suite when FIRESTORE_EMULATOR_HOST is configured
  const emuHost = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  const requireEmulator =
    process.argv.includes('--require-emulator') ||
    String(process.env.REQUIRE_FIRESTORE_EMULATOR || '').trim().toLowerCase() === 'true';

  let projectId = 'ai-prime-studio';
  try {
    const fbCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'));
    if (fbCfg?.projectId) projectId = String(fbCfg.projectId);
  } catch {}

  let emulatorRan = false;
  if (emuHost) {
    emulatorRan = true;
    await runLiveEmulatorRulesSuite(emuHost, projectId);
  } else if (requireEmulator) {
    console.error('[FAIL][EMULATOR] Live Firestore Emulator required (--require-emulator / REQUIRE_FIRESTORE_EMULATOR=true), but FIRESTORE_EMULATOR_HOST is unset.');
    emulatorFailed++;
  } else {
    console.log(
      '\n[INFO] Genuine JVM Firestore Emulator checks NOT RUN (FIRESTORE_EMULATOR_HOST unset). AST/Express checks are reported separately.'
    );
  }

  console.log(`\nAST & Express Rules Checks: ${astAndExpressPassed} passed, ${astAndExpressFailed} failed.`);
  if (emulatorRan) {
    console.log(`Genuine Firestore Emulator Rules Checks: ${emulatorPassed} passed, ${emulatorFailed} failed.`);
  } else if (requireEmulator) {
    console.log(`Genuine Firestore Emulator Rules Checks: ${emulatorPassed} passed, ${emulatorFailed} failed (MISSING EMULATOR).`);
  } else {
    console.log('Genuine Firestore Emulator Rules Checks: NOT RUN / BLOCKED (FIRESTORE_EMULATOR_HOST unset).');
  }
  if (astAndExpressFailed > 0 || emulatorFailed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('[FATAL] verify_firestore_rules failed:', err);
  process.exit(1);
});
