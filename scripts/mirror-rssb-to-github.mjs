import fs from 'fs';
import http from 'http';
import https from 'https';
import os from 'os';
import path from 'path';
import tls from 'tls';

/**
 * Mirrors RSSB PDFs from official rssb.rajasthan.gov.in into the GitHub Release
 * tag `pdf-mirror-rssb` so RajPaper.apk can open them 24x7 from GitHub's fast CDN
 * even when the official government server is slow, down, or unreachable.
 *
 * Works BOTH inside GitHub Actions (auto-uses GITHUB_TOKEN) and locally from
 * India (Termux on Android or PC/laptop) with zero extra npm dependencies:
 *
 *   GITHUB_TOKEN=ghp_your_token node scripts/mirror-rssb-to-github.mjs
 *
 * Optional flags:
 *   --limit 50       Only attempt up to N missing PDFs in this run
 *   --min-year 2024  Prioritize/filter papers from this year onwards
 */

const REPO = (
  process.env.MIRROR_REPO ||
  process.env.GITHUB_REPOSITORY ||
  'vikramgehlot526-cpu/Raj-Paper-'
).trim();
const TAG = (process.env.MIRROR_TAG || 'pdf-mirror-rssb').trim();
const TOKEN = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
const SNAPSHOT_PATH = path.resolve(process.cwd(), 'public', 'archive-snapshot.json');

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

// Build verified HTTPS agent with system roots + official DigiCert G5 / RapidSSL G5 CA certs
const extraCerts = [];
for (const certFile of [
  'digicert_tls_rsa4096_root_g5.pem',
  'rapidssl_g5_tls_rsa4096_sha384_2022_ca1.pem',
]) {
  const certPath = path.resolve(process.cwd(), 'scripts', 'certs', certFile);
  if (fs.existsSync(certPath)) {
    extraCerts.push(fs.readFileSync(certPath, 'utf8'));
  }
}
const rssbHttpsAgent = new https.Agent({
  ca: [...tls.rootCertificates, ...extraCerts],
  keepAlive: true,
});

function parseArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx < 0 || idx + 1 >= process.argv.length) return null;
  return process.argv[idx + 1];
}

const limitArg = Number(parseArgValue('--limit') || '0');
const minYearArg = Number(parseArgValue('--min-year') || '0');
const LIMIT = Number.isFinite(limitArg) && limitArg > 0 ? limitArg : Infinity;
const MIN_YEAR = Number.isFinite(minYearArg) && minYearArg > 0 ? minYearArg : 0;

if (!TOKEN) {
  console.error(
    'Missing GITHUB_TOKEN. Run inside GitHub Actions OR pass GITHUB_TOKEN=ghp_xxx locally.'
  );
  process.exit(1);
}

if (!fs.existsSync(SNAPSHOT_PATH)) {
  console.error(`Snapshot not found at ${SNAPSHOT_PATH}`);
  process.exit(1);
}

function ghHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'RajPaper-Mirror-Sync/1.0',
    ...extra,
  };
}

async function ensureRelease() {
  const getRes = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`, {
    headers: ghHeaders(),
  });
  if (getRes.ok) {
    return getRes.json();
  }
  if (getRes.status !== 404) {
    const body = await getRes.text();
    throw new Error(`GitHub release lookup failed (${getRes.status}): ${body}`);
  }

  console.log(`Creating release tag "${TAG}" on ${REPO}...`);
  const createRes = await fetch(`https://api.github.com/repos/${REPO}/releases`, {
    method: 'POST',
    headers: ghHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      tag_name: TAG,
      name: 'RSSB PDF Cloud Mirror',
      body: 'Automated 24x7 CDN mirror of official RSSB Question Papers and Answer Keys for RajPaper.apk.',
      draft: false,
      prerelease: false,
      make_latest: 'false',
    }),
  });
  if (!createRes.ok) {
    const body = await createRes.text();
    throw new Error(`Could not create release (${createRes.status}): ${body}`);
  }
  return createRes.json();
}

async function listReleaseAssets(releaseId) {
  const names = new Set();
  for (let page = 1; page <= 15; page++) {
    const res = await fetch(
      `https://api.github.com/repos/${REPO}/releases/${releaseId}/assets?per_page=100&page=${page}`,
      { headers: ghHeaders() }
    );
    if (!res.ok) {
      throw new Error(`Failed to list release assets (${res.status})`);
    }
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) break;
    for (const item of items) {
      if (item && typeof item.name === 'string') {
        names.add(item.name);
      }
    }
    if (items.length < 100) break;
  }
  return names;
}

function collectRssbTargets() {
  const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  const byFile = new Map();

  for (const group of snap.rssb || []) {
    for (const paper of group.papers || []) {
      const year = Number(paper.year) || 0;
      if (MIN_YEAR > 0 && year < MIN_YEAR) continue;
      for (const rawUrl of [paper.questionPaperUrl, paper.provisionalKeyUrl, paper.finalKeyUrl]) {
        if (!rawUrl || typeof rawUrl !== 'string') continue;
        let parsed;
        try {
          parsed = new URL(rawUrl);
        } catch {
          continue;
        }
        const host = parsed.hostname.toLowerCase();
        if (host !== 'rssb.rajasthan.gov.in' && host !== 'rsmssb.rajasthan.gov.in') continue;
        const base = path.posix.basename(parsed.pathname);
        if (!/^[a-zA-Z0-9._-]+\.pdf$/i.test(base)) continue;
        if (!byFile.has(base) || year > byFile.get(base).year) {
          byFile.set(base, {
            fileName: base,
            url: rawUrl,
            year,
            exam: group.familyName || paper.examName || 'RSSB Exam',
          });
        }
      }
    }
  }

  // Newest exams first (2026 -> 2025 -> 2024 -> older)
  return Array.from(byFile.values()).sort((a, b) => b.year - a.year || a.fileName.localeCompare(b.fileName));
}

function buildCandidates(rawUrl, fileName) {
  const list = [
    { url: rawUrl, referer: null },
    { url: rawUrl, referer: 'https://rssb.rajasthan.gov.in/oldpapers' },
  ];
  try {
    const u = new URL(rawUrl);
    if (u.pathname.includes('/storage/questionpaper_item/') && !u.pathname.includes('//')) {
      list.push({
        url: `https://rssb.rajasthan.gov.in${u.pathname.replace('/storage/questionpaper_item/', '/storage/questionpaper_item//')}`,
        referer: 'https://rssb.rajasthan.gov.in/oldpapers',
      });
    }
    if (u.pathname.includes('/storage/answerkey_item/') && !u.pathname.includes('//')) {
      list.push({
        url: `https://rssb.rajasthan.gov.in${u.pathname.replace('/storage/answerkey_item/', '/storage/answerkey_item//')}`,
        referer: 'https://rssb.rajasthan.gov.in/oldpapers',
      });
    }
    list.push({ url: `https://rssb.rajasthan.gov.in/Static/files/${fileName}`, referer: null });
    list.push({ url: `https://rssb.rajasthan.gov.in/storage/files/${fileName}`, referer: 'https://rssb.rajasthan.gov.in/oldpapers' });
  } catch {
    // Ignore parse errors
  }
  return list;
}

function isValidPdf(buf) {
  if (!buf || buf.length < 100) return false;
  const head = buf.subarray(0, Math.min(buf.length, 64)).toString('ascii');
  return head.includes('%PDF-');
}

function fetchBufferVerified(urlStr, referer, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      return reject(Object.assign(err, { isNetworkError: true }));
    }
    const isHttps = parsed.protocol === 'https:';
    const lib = isHttps ? https : http;
    const headers = {
      'User-Agent': MOBILE_UA,
      Accept: 'application/pdf,text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'en-IN,en;q=0.9',
    };
    if (referer) headers.Referer = referer;

    const req = lib.request(
      parsed,
      {
        method: 'GET',
        headers,
        agent: isHttps ? rssbHttpsAgent : undefined,
        timeout: 15000,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (
          (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return resolve(fetchBufferVerified(nextUrl, referer, redirectsLeft - 1));
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return resolve({ ok: false, status, reason: `HTTP ${status}`, isNetworkError: false });
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({ ok: true, status, buf: Buffer.concat(chunks) });
        });
        res.on('error', (err) => {
          reject(Object.assign(err, { isNetworkError: true }));
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT', isNetworkError: true }));
    });
    req.on('error', (err) => {
      reject(Object.assign(err, { isNetworkError: true }));
    });
    req.end();
  });
}

async function downloadPdf(target) {
  const candidates = buildCandidates(target.url, target.fileName);
  let lastReason = 'unknown';
  let networkFailed = false;

  for (const cand of candidates) {
    try {
      const res = await fetchBufferVerified(cand.url, cand.referer);
      if (!res.ok) {
        lastReason = res.reason;
        if (res.status !== 404 && res.status !== 403) break;
        continue;
      }
      if (!isValidPdf(res.buf)) {
        lastReason = 'not-a-pdf';
        continue;
      }
      return { ok: true, buf: res.buf, source: cand.url, networkFailed: false };
    } catch (err) {
      const code = err?.cause?.code || err?.code || '';
      const msg = err?.message || 'network-error';
      lastReason = code ? `${code}: ${msg}` : msg;
      networkFailed = true;
      // Stop trying alternate paths on the exact same unreachable/TLS-failing host
      break;
    }
  }

  return { ok: false, reason: lastReason, networkFailed };
}

async function uploadAsset(uploadUrlTemplate, fileName, buf) {
  const baseUrl = uploadUrlTemplate.replace(/\{[^}]*\}/g, '');
  const uploadUrl = `${baseUrl}?name=${encodeURIComponent(fileName)}`;
  const tmpFile = path.join(os.tmpdir(), `rajpaper-mirror-${Date.now()}-${fileName}`);
  fs.writeFileSync(tmpFile, buf);
  try {
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: ghHeaders({
        'Content-Type': 'application/pdf',
        'Content-Length': String(buf.length),
      }),
      body: buf,
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Upload failed (${res.status}): ${txt.slice(0, 180)}`);
    }
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function main() {
  console.log(`Repo: ${REPO} | Tag: ${TAG}`);
  const targets = collectRssbTargets();
  console.log(`Found ${targets.length} unique RSSB PDFs in snapshot.`);

  const release = await ensureRelease();
  const existing = await listReleaseAssets(release.id);
  console.log(`Already mirrored in "${TAG}": ${existing.size} files.`);

  const missing = targets.filter((t) => !existing.has(t.fileName));
  const queue = missing.slice(0, LIMIT);
  console.log(`Will attempt to mirror ${queue.length} missing PDFs.`);

  let uploaded = 0;
  let failed = 0;
  let consecutiveNetFails = 0;
  let abortedForNetwork = false;
  const failures = [];

  console.log(`Loaded ${extraCerts.length} verified DigiCert/RapidSSL G5 CA cert(s) for RSSB TLS.`);

  for (let i = 0; i < queue.length; i++) {
    const target = queue[i];
    const prefix = `[${i + 1}/${queue.length}] ${target.year} ${target.fileName}`;
    const dl = await downloadPdf(target);
    if (!dl.ok) {
      failed++;
      failures.push(`${target.fileName} (${dl.reason})`);
      console.log(`${prefix} -> SKIP (${dl.reason})`);
      if (dl.networkFailed) {
        consecutiveNetFails++;
        if (consecutiveNetFails >= 8) {
          abortedForNetwork = true;
          console.error('');
          console.error(
            `STOPPED EARLY: ${consecutiveNetFails} consecutive network/TLS failures reaching rssb.rajasthan.gov.in (${dl.reason}).`
          );
          console.error(
            'If running on GitHub Actions (foreign IP), rssb.rajasthan.gov.in may be blocking/dropping non-India traffic.'
          );
          console.error(
            'Run locally from India (PC or Termux): GITHUB_TOKEN=ghp_xxx node scripts/mirror-rssb-to-github.mjs'
          );
          break;
        }
      } else {
        consecutiveNetFails = 0;
      }
      continue;
    }

    consecutiveNetFails = 0;
    try {
      await uploadAsset(release.upload_url, target.fileName, dl.buf);
      uploaded++;
      const mb = (dl.buf.length / (1024 * 1024)).toFixed(2);
      console.log(`${prefix} -> UPLOADED (${mb} MB)`);
    } catch (err) {
      failed++;
      failures.push(`${target.fileName} (${err.message})`);
      console.log(`${prefix} -> UPLOAD ERROR (${err.message})`);
    }
  }

  console.log('');
  console.log('=== RSSB Mirror Summary ===');
  console.log(`Already mirrored: ${existing.size}`);
  console.log(`Newly uploaded:   ${uploaded}`);
  console.log(`Failed / 404:     ${failed}`);
  if (failures.length > 0) {
    console.log(`Sample failures:  ${failures.slice(0, 12).join(', ')}`);
  }
  if (abortedForNetwork && uploaded === 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
