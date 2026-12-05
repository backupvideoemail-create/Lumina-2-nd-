#!/usr/bin/env node
/**
 * Writes build-time provenance metadata (commit SHA, git branch, build timestamp,
 * and strict Android google-services.json verification without ever reading .example).
 * Outputs build-provenance.json and, when dist/ exists, dist/build-provenance.json.
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const cwd = process.cwd();
const hasGit = fs.existsSync(path.resolve(cwd, '.git'));

function safeGit(cmd) {
  if (!hasGit) return '';
  try {
    return execSync(cmd, { encoding: 'utf-8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

const envSha = (process.env.COMMIT_SHA || process.env.GIT_COMMIT || process.env.GITHUB_SHA || '').trim();
const gitSha = envSha ? '' : safeGit('git rev-parse HEAD');
const commitSha = envSha || gitSha || 'UNVERIFIED/BLOCKED';
const commitSource = envSha ? 'env' : gitSha ? 'git' : 'UNVERIFIED_RUNTIME_NO_GIT_BASELINE_FALLBACK';

const envBranch = (process.env.GIT_BRANCH || process.env.GITHUB_REF_NAME || '').trim();
const gitBranchCmd = envBranch ? '' : safeGit('git rev-parse --abbrev-ref HEAD');
const gitBranch = envBranch || gitBranchCmd || 'BLOCKED (no .git metadata in runtime)';

const buildTime = (process.env.BUILD_TIME || '').trim() || new Date().toISOString();

// Strictly check REAL android/app/google-services.json — NEVER infer from .example!
let androidFirebaseConfigPresent = false;
let androidFirebaseConfigVerified = false;
let androidFirebaseProjectId = 'UNAVAILABLE';
let androidFirebaseProjectNumber = 'UNAVAILABLE';

const realGoogleServicesPath = path.resolve(cwd, 'android/app/google-services.json');
if (fs.existsSync(realGoogleServicesPath)) {
  androidFirebaseConfigPresent = true;
  try {
    const raw = fs.readFileSync(realGoogleServicesPath, 'utf-8').replace(/^\uFEFF/, '').trim();
    const parsed = JSON.parse(raw);
    const pid = parsed?.project_info?.project_id || 'UNAVAILABLE';
    const pnum = parsed?.project_info?.project_number ? String(parsed.project_info.project_number) : 'UNAVAILABLE';
    const pkgs = Array.isArray(parsed?.client)
      ? parsed.client
          .map((c) => c?.client_info?.android_client_info?.package_name)
          .filter(Boolean)
      : [];
    androidFirebaseProjectId = pid;
    androidFirebaseProjectNumber = pnum;
    androidFirebaseConfigVerified =
      pid === 'ai-prime-studio' &&
      pnum === '855598524398' &&
      pkgs.includes('com.aiprimestudio.app');
  } catch {
    androidFirebaseConfigVerified = false;
  }
}

const payload = {
  commitSha,
  commitSource,
  gitBranch,
  buildTime,
  androidFirebaseConfigPresent,
  androidFirebaseConfigVerified,
  androidFirebaseProjectId,
  androidFirebaseProjectNumber
};

const json = JSON.stringify(payload, null, 2) + '\n';
const rootOut = path.resolve(cwd, 'build-provenance.json');
fs.writeFileSync(rootOut, json, 'utf-8');

const distDir = path.resolve(cwd, 'dist');
if (fs.existsSync(distDir) && fs.statSync(distDir).isDirectory()) {
  fs.writeFileSync(path.join(distDir, 'build-provenance.json'), json, 'utf-8');
}

console.log(`[write_build_provenance] commitSha=${commitSha} (${commitSource}) branch=${gitBranch} androidVerified=${androidFirebaseConfigVerified}`);
