#!/usr/bin/env node
/**
 * Writes build-time provenance metadata (commit SHA, git branch, build timestamp,
 * and strict Android google-services.json verification without ever reading .example).
 * When invoked with --release-manifest (after Android Firebase + AAB verification),
 * also writes release-verification-manifest.json with raw AAB SHA-256 (never a zip),
 * separate Debug/Release certificate verification status, and Secrets PRESENT/MISSING booleans.
 *
 * Outputs:
 * - build-provenance.json (and dist/build-provenance.json if dist/ exists)
 * - release-verification-manifest.json (and dist/release-verification-manifest.json if dist/ exists) when --release-manifest is passed
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';

const cwd = process.cwd();
const hasGit = fs.existsSync(path.resolve(cwd, '.git'));
const writeReleaseManifest =
  process.argv.includes('--release-manifest') || process.env.WRITE_RELEASE_MANIFEST === 'true';

function safeGit(cmd) {
  if (!hasGit) return '';
  try {
    return execSync(cmd, { encoding: 'utf-8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function inspectGoogleServicesFile(filePath) {
  const result = {
    present: false,
    verified: false,
    projectId: 'UNAVAILABLE',
    projectNumber: 'UNAVAILABLE',
    packages: []
  };
  if (!fs.existsSync(filePath)) {
    return result;
  }
  result.present = true;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '').trim();
    const parsed = JSON.parse(raw);
    const pid = parsed?.project_info?.project_id || 'UNAVAILABLE';
    const pnum = parsed?.project_info?.project_number ? String(parsed.project_info.project_number) : 'UNAVAILABLE';
    const pkgs = Array.isArray(parsed?.client)
      ? parsed.client
          .map((c) => c?.client_info?.android_client_info?.package_name)
          .filter(Boolean)
      : [];
    result.projectId = pid;
    result.projectNumber = pnum;
    result.packages = pkgs;
    result.verified =
      pid === 'ai-prime-studio' &&
      pnum === '855598524398' &&
      pkgs.includes('com.aiprimestudio.app') &&
      pkgs.includes('com.aiprimestudio.app.debug');
  } catch {
    result.verified = false;
  }
  return result;
}

const envSha = (
  process.env.COMMIT_SHA ||
  process.env.GIT_COMMIT ||
  process.env.GITHUB_SHA ||
  process.env.SHORT_SHA ||
  process.env.SOURCE_VERSION ||
  ''
).trim();
const gitSha = envSha ? '' : safeGit('git rev-parse HEAD');
const commitSha = envSha || gitSha || 'UNVERIFIED/BLOCKED';
const commitSource = envSha ? 'env' : gitSha ? 'git' : 'UNVERIFIED_MISSING_BUILD_SHA';

const envBranch = (process.env.GIT_BRANCH || process.env.GITHUB_REF_NAME || '').trim();
const gitBranchCmd = envBranch ? '' : safeGit('git rev-parse --abbrev-ref HEAD');
const gitBranch = envBranch || gitBranchCmd || 'BLOCKED (no .git metadata in runtime)';

const buildTime = (process.env.BUILD_TIME || '').trim() || new Date().toISOString();

// Strictly check REAL android/app/google-services.json (and debug google-services.json when present) — NEVER infer from .example!
const realGoogleServicesPath = path.resolve(cwd, 'android/app/google-services.json');
const debugGoogleServicesPath = path.resolve(cwd, 'android/app/src/debug/google-services.json');
const releaseGs = inspectGoogleServicesFile(realGoogleServicesPath);
const debugGs = inspectGoogleServicesFile(debugGoogleServicesPath);

const androidFirebaseConfigPresent = releaseGs.present;
const androidDebugFirebaseConfigPresent = debugGs.present;
const androidFirebaseProjectId = releaseGs.projectId;
const androidFirebaseProjectNumber = releaseGs.projectNumber;
const androidFirebaseConfigVerified =
  releaseGs.verified && (!debugGs.present || debugGs.verified);

const payload = {
  commitSha,
  commitSource,
  gitBranch,
  buildTime,
  provenanceStage: androidFirebaseConfigVerified ? 'post_android_firebase_verification' : 'pre_android_firebase_verification',
  androidFirebaseConfigPresent,
  androidDebugFirebaseConfigPresent,
  androidFirebaseConfigVerified,
  androidFirebaseProjectId,
  androidFirebaseProjectNumber,
  androidFirebasePackages: releaseGs.packages
};

const json = JSON.stringify(payload, null, 2) + '\n';
const rootOut = path.resolve(cwd, 'build-provenance.json');
fs.writeFileSync(rootOut, json, 'utf-8');

const distDir = path.resolve(cwd, 'dist');
if (fs.existsSync(distDir) && fs.statSync(distDir).isDirectory()) {
  fs.writeFileSync(path.join(distDir, 'build-provenance.json'), json, 'utf-8');
}

if (writeReleaseManifest) {
  const aabPath = path.resolve(
    cwd,
    (process.env.RELEASE_AAB_PATH || 'android/app/build/outputs/bundle/release/app-release.aab').trim()
  );
  const rawAabExists = fs.existsSync(aabPath) && fs.statSync(aabPath).isFile();
  const rawAabSha256 = rawAabExists ? sha256File(aabPath) : 'UNAVAILABLE';
  const rawAabSizeBytes = rawAabExists ? fs.statSync(aabPath).size : 0;

  const debugApkPath = path.resolve(
    cwd,
    (process.env.DEBUG_APK_PATH || 'android/app/build/outputs/apk/debug/app-debug.apk').trim()
  );
  const debugApkExists = fs.existsSync(debugApkPath) && fs.statSync(debugApkPath).isFile();
  const debugApkSha256 = debugApkExists ? sha256File(debugApkPath) : 'UNAVAILABLE';

  const manifest = {
    commitSha,
    commitSource,
    gitBranch,
    generatedAt: new Date().toISOString(),
    androidFirebaseConfigVerified,
    androidFirebaseProjectId,
    androidFirebaseProjectNumber,
    androidFirebasePackages: releaseGs.packages,
    debugVerification: {
      built: debugApkExists,
      apkSha256: debugApkSha256,
      keystoreMatchesApk: process.env.DEBUG_APK_VERIFIED === 'true',
      certSha1: (process.env.DEBUG_KEYSTORE_SHA1 || 'UNVERIFIED').trim(),
      certSha256: (process.env.DEBUG_KEYSTORE_SHA256 || 'UNVERIFIED').trim()
    },
    releaseVerification: {
      built: rawAabExists && process.env.RELEASE_AAB_BUILT === 'true',
      rawAabPath: rawAabExists ? path.relative(cwd, aabPath) : 'UNAVAILABLE',
      rawAabSha256,
      rawAabSizeBytes,
      jarsignerVerified: rawAabExists && process.env.RELEASE_AAB_SIGNED_VERIFIED === 'true',
      keystoreMatchesAabSigner: rawAabExists && process.env.RELEASE_KEYSTORE_CERT_MATCH === 'true',
      uploadCertSha1: (process.env.RELEASE_UPLOAD_CERT_SHA1 || 'UNVERIFIED').trim(),
      uploadCertSha256: (process.env.RELEASE_UPLOAD_CERT_SHA256 || 'UNVERIFIED').trim()
    },
    secretsStatus: {
      GOOGLE_SERVICES_JSON: process.env.SECRET_STATUS_GOOGLE_SERVICES_JSON === 'PRESENT' ? 'PRESENT' : 'MISSING',
      KEYSTORE_BASE64: process.env.SECRET_STATUS_KEYSTORE_BASE64 === 'PRESENT' ? 'PRESENT' : 'MISSING',
      KEYSTORE_PASSWORD: process.env.SECRET_STATUS_KEYSTORE_PASSWORD === 'PRESENT' ? 'PRESENT' : 'MISSING',
      KEY_ALIAS: process.env.SECRET_STATUS_KEY_ALIAS === 'PRESENT' ? 'PRESENT' : 'MISSING',
      KEY_PASSWORD: process.env.SECRET_STATUS_KEY_PASSWORD === 'PRESENT' ? 'PRESENT' : 'MISSING',
      PROD_SERVER_URL: process.env.SECRET_STATUS_PROD_SERVER_URL === 'PRESENT' ? 'PRESENT' : 'MISSING'
    }
  };

  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(path.resolve(cwd, 'release-verification-manifest.json'), manifestJson, 'utf-8');
  if (fs.existsSync(distDir) && fs.statSync(distDir).isDirectory()) {
    fs.writeFileSync(path.join(distDir, 'release-verification-manifest.json'), manifestJson, 'utf-8');
  }
  console.log(
    `[write_build_provenance] releaseManifest rawAabSha256=${rawAabSha256} signedVerified=${manifest.releaseVerification.jarsignerVerified} keystoreMatch=${manifest.releaseVerification.keystoreMatchesAabSigner}`
  );
}

console.log(
  `[write_build_provenance] commitSha=${commitSha} (${commitSource}) branch=${gitBranch} androidVerified=${androidFirebaseConfigVerified}`
);
