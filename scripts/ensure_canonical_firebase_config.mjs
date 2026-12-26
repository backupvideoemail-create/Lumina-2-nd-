#!/usr/bin/env node
/**
 * Permanent Canonical Firebase/Firestore Target Guard for AI Prime Studio.
 * Runs via npm predev / prestart / prebuild / pretest hooks so transient workspace
 * overwrites (such as named database injections after container resets) never
 * disconnect the app from its locked canonical Firestore '(default)' database.
 *
 * Fail-closed rules:
 * - Never auto-accepts a different Firebase projectId or project number.
 * - Never auto-accepts a non-default FIRESTORE_DATABASE_ID environment override.
 * - Restores missing or overwritten firestoreDatabaseId strictly back to '(default)'
 *   only when projectId === 'ai-prime-studio'.
 */

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

export const CANONICAL_FIREBASE_PROJECT_ID = 'ai-prime-studio';
export const CANONICAL_FIREBASE_PROJECT_NUMBER = '855598524398';
export const CANONICAL_FIRESTORE_DATABASE_ID = '(default)';

export function ensureCanonicalFirebaseConfig(options = {}) {
  const cwd = options.cwd || process.cwd();
  const configPath = options.configPath || path.resolve(cwd, 'firebase-applet-config.json');
  const envDbOverride =
    options.envDatabaseOverride !== undefined
      ? String(options.envDatabaseOverride || '').trim()
      : String(process.env.FIRESTORE_DATABASE_ID || '').trim();

  if (envDbOverride && envDbOverride !== CANONICAL_FIRESTORE_DATABASE_ID) {
    throw new Error(
      `CRITICAL_FIREBASE_LOCK: FIRESTORE_DATABASE_ID='${envDbOverride}' is invalid; must be '${CANONICAL_FIRESTORE_DATABASE_ID}' or unset.`
    );
  }

  if (!fs.existsSync(configPath)) {
    throw new Error(`CRITICAL_FIREBASE_LOCK: Missing canonical Firebase config file at ${configPath}`);
  }

  const raw = fs.readFileSync(configPath, 'utf-8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`CRITICAL_FIREBASE_LOCK: Unparseable firebase-applet-config.json: ${err?.message || err}`);
  }

  const projectId = String(parsed?.projectId || '').trim();
  if (projectId !== CANONICAL_FIREBASE_PROJECT_ID) {
    throw new Error(
      `CRITICAL_FIREBASE_LOCK: Refusing non-canonical Firebase projectId '${projectId || 'UNSET'}' (expected '${CANONICAL_FIREBASE_PROJECT_ID}').`
    );
  }

  const senderId = String(parsed?.messagingSenderId || '').trim();
  if (senderId && senderId !== CANONICAL_FIREBASE_PROJECT_NUMBER) {
    throw new Error(
      `CRITICAL_FIREBASE_LOCK: Refusing mismatched Firebase project number / messagingSenderId '${senderId}' (expected '${CANONICAL_FIREBASE_PROJECT_NUMBER}').`
    );
  }

  const previousDatabaseId = String(parsed?.firestoreDatabaseId || '').trim();
  const checkOnly = Boolean(options.checkOnly);
  let healed = false;

  if (previousDatabaseId !== CANONICAL_FIRESTORE_DATABASE_ID) {
    if (checkOnly) {
      throw new Error(
        `CRITICAL_FIREBASE_LOCK: Committed firebase-applet-config.json has drifted firestoreDatabaseId='${previousDatabaseId || 'UNSET'}' (expected '${CANONICAL_FIRESTORE_DATABASE_ID}'). Fix the committed file directly; --check refuses to auto-heal.`
      );
    }
    parsed.firestoreDatabaseId = CANONICAL_FIRESTORE_DATABASE_ID;
    const serialized = JSON.stringify(parsed, null, 2) + '\n';
    const tmpPath = `${configPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPath, serialized, 'utf-8');
    fs.renameSync(tmpPath, configPath);
    healed = true;
    console.warn(
      `[canonical-firebase-guard] Restored firestoreDatabaseId from '${previousDatabaseId || 'UNSET'}' to '${CANONICAL_FIRESTORE_DATABASE_ID}' for project '${CANONICAL_FIREBASE_PROJECT_ID}'.`
    );
  }

  return {
    ok: true,
    healed,
    checkOnly,
    projectId,
    projectNumber: senderId || CANONICAL_FIREBASE_PROJECT_NUMBER,
    previousDatabaseId: previousDatabaseId || 'UNSET',
    firestoreDatabaseId: CANONICAL_FIRESTORE_DATABASE_ID,
    configPath
  };
}

const isCliEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCliEntry) {
  try {
    const checkOnly =
      process.argv.includes('--check') ||
      String(process.env.FAIL_ON_CANONICAL_DRIFT || '').toLowerCase() === 'true';
    const result = ensureCanonicalFirebaseConfig({ checkOnly });
    if (!result.healed) {
      console.log(
        `[canonical-firebase-guard] Verified locked canonical target${checkOnly ? ' (strict --check, no auto-heal)' : ''}: ${result.projectId} (#${result.projectNumber}) / ${result.firestoreDatabaseId}`
      );
    }
  } catch (err) {
    console.error(err?.message || String(err));
    process.exit(1);
  }
}
