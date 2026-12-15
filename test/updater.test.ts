import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getSettings, updateCacheSettings, updateUpdateSettings } from '../src/store/settings.js';
import { applyMirrorUrl } from '../src/updater/http.js';
import {
  checkForUpdates,
  compareSemver,
  getUpdateStatus,
  parseGithubReleaseFallback,
  parseSha256Sums,
  resetUpdaterStateForTests,
  startUpdateDownload,
} from '../src/updater/index.js';

function sha256Hex(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

test('compareSemver, parseSha256Sums, parseGithubReleaseFallback, and applyMirrorUrl', () => {
  assert.equal(compareSemver('v0.3.1', '0.3.0'), 1);
  assert.equal(compareSemver('0.3.0', 'v0.3.0'), 0);
  assert.equal(compareSemver('0.2.9', '0.3.0'), -1);
  assert.equal(compareSemver('1.0.0', '1.0.0-beta.2'), 1);
  assert.equal(compareSemver('1.0.0-beta.2', '1.0.0-alpha.9'), 1);
  assert.equal(compareSemver('1.0.0-2', '1.0.0-10'), -1);

  const sums = parseSha256Sums(
    `${'a'.repeat(64)}  Mail-Hub-0.3.1-macos-arm64.dmg\n${'b'.repeat(64)} *Mail-Hub-0.3.1-macos-x64.dmg\n`
  );
  assert.equal(sums['Mail-Hub-0.3.1-macos-arm64.dmg'], 'a'.repeat(64));
  assert.equal(sums['Mail-Hub-0.3.1-macos-x64.dmg'], 'b'.repeat(64));

  const parsed = parseGithubReleaseFallback(
    {
      tag_name: 'v0.3.1',
      published_at: '2026-12-15T12:00:00Z',
      body: 'Release notes',
      html_url: 'https://github.com/ibreez3/mail-hub/releases/tag/v0.3.1',
      assets: [
        {
          name: 'Mail-Hub-0.3.1-macos-arm64.dmg',
          browser_download_url: 'https://github.com/ibreez3/mail-hub/releases/download/v0.3.1/Mail-Hub-0.3.1-macos-arm64.dmg',
          size: 12345,
        },
        {
          name: 'Mail-Hub-0.3.1-macos-x64.dmg',
          browser_download_url: 'https://github.com/ibreez3/mail-hub/releases/download/v0.3.1/Mail-Hub-0.3.1-macos-x64.dmg',
          size: 23456,
        },
      ],
    },
    sums
  );
  assert.equal(parsed.version, '0.3.1');
  assert.equal(parsed.assets.arm64?.sha256, 'a'.repeat(64));
  assert.equal(parsed.assets.x64?.sha256, 'b'.repeat(64));

  assert.equal(
    applyMirrorUrl('https://github.com/ibreez3/mail-hub/releases/latest/download/latest.json', 'https://gh-proxy.com/'),
    'https://gh-proxy.com/https://github.com/ibreez3/mail-hub/releases/latest/download/latest.json'
  );
  assert.equal(
    applyMirrorUrl('https://github.com/ibreez3/mail-hub/a.dmg', 'https://mirror.example.com/fetch?url={url}'),
    'https://mirror.example.com/fetch?url=https://github.com/ibreez3/mail-hub/a.dmg'
  );
  assert.equal(
    applyMirrorUrl('https://mail-hub.ibreez3.top/latest.json', 'https://gh-proxy.com/'),
    'https://mail-hub.ibreez3.top/latest.json'
  );
});

test('updateUpdateSettings persists cleanly and validates URLs without clobbering cache settings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-upd-cfg-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  process.env.MAIL_HUB_HOME = tmp;

  try {
    updateCacheSettings({ maxCacheMB: 2048 });
    const updated = updateUpdateSettings({
      autoCheck: false,
      behavior: 'auto_download',
      checkIntervalHours: 24,
      proxy: 'socks5://127.0.0.1:7890',
      feedUrl: 'https://mail-hub.ibreez3.top/latest.json',
      mirrorBaseUrl: 'https://gh-proxy.com/',
      skippedVersion: '0.3.1',
    });

    assert.equal(updated.cache.maxCacheMB, 2048);
    assert.equal(updated.update.autoCheck, false);
    assert.equal(updated.update.behavior, 'auto_download');
    assert.equal(updated.update.checkIntervalHours, 24);
    assert.equal(updated.update.proxy, 'socks5://127.0.0.1:7890');
    assert.equal(updated.update.feedUrl, 'https://mail-hub.ibreez3.top/latest.json');
    assert.equal(updated.update.mirrorBaseUrl, 'https://gh-proxy.com/');
    assert.equal(updated.update.skippedVersion, '0.3.1');

    // Clear optional fields
    updateUpdateSettings({ proxy: '', feedUrl: '', skippedVersion: '' });
    const reloaded = getSettings();
    assert.equal(reloaded.update.proxy, undefined);
    assert.equal(reloaded.update.feedUrl, undefined);
    assert.equal(reloaded.update.skippedVersion, undefined);
    assert.equal(reloaded.cache.maxCacheMB, 2048);

    assert.throws(() => updateUpdateSettings({ feedUrl: 'ftp://invalid.example.com/latest.json' }));
  } finally {
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('updater checks mock feed, follows redirects, verifies SHA-256, rejects corrupt packages, and supports auto_download', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-hub-upd-e2e-'));
  const prevHome = process.env.MAIL_HUB_HOME;
  const prevVer = process.env.MAIL_HUB_APP_VERSION;
  const prevForceAuto = process.env.MAIL_HUB_FORCE_AUTO_DOWNLOAD;

  process.env.MAIL_HUB_HOME = tmp;
  process.env.MAIL_HUB_APP_VERSION = '0.3.0';
  process.env.MAIL_HUB_FORCE_AUTO_DOWNLOAD = '1';
  resetUpdaterStateForTests();

  const dmgPayload = Buffer.from('FAKE-DMG-BINARY-CONTENT-FOR-VERIFICATION-' + 'x'.repeat(2048));
  const validSha = sha256Hex(dmgPayload);
  const archKey = process.arch === 'x64' ? 'x64' : 'arm64';

  let mode: 'valid' | 'corrupt-sha' | 'same-version' = 'valid';

  const server = http.createServer((req, res) => {
    if (req.url === '/latest.json') {
      const version = mode === 'same-version' ? '0.3.0' : '0.3.1';
      const manifest = {
        version,
        tag: `v${version}`,
        publishedAt: '2026-12-15T12:00:00Z',
        notes: 'Bug fixes and auto-updater',
        releaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/release`,
        assets: {
          [archKey]: {
            filename: `Mail-Hub-${version}-macos-${archKey}.dmg`,
            url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/redirect-dmg`,
            sha256: mode === 'corrupt-sha' ? '0'.repeat(64) : validSha,
            size: dmgPayload.length,
          },
        },
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(manifest));
      return;
    }

    if (req.url === '/redirect-dmg') {
      res.writeHead(302, { Location: '/download/actual.dmg' });
      res.end();
      return;
    }

    if (req.url === '/download/actual.dmg') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(dmgPayload.length),
      });
      res.end(dmgPayload);
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const feedUrl = `http://127.0.0.1:${port}/latest.json`;

  try {
    // 1. Notify mode: detects available update without auto-downloading
    updateUpdateSettings({ behavior: 'notify', feedUrl });
    const avail = await checkForUpdates({ trigger: 'manual', force: true });
    assert.equal(avail.phase, 'available');
    assert.equal(avail.latest?.version, '0.3.1');
    assert.equal(avail.source, 'custom-feed');

    // 2. Manual download + 302 redirect + SHA-256 verification
    const downloaded = await startUpdateDownload();
    assert.equal(downloaded.phase, 'ready_to_install');
    assert.equal(downloaded.verifiedSha256, validSha);
    assert.ok(downloaded.downloadedFilePath && fs.existsSync(downloaded.downloadedFilePath));

    // Remove file and test corrupt SHA-256 rejection
    fs.unlinkSync(downloaded.downloadedFilePath);
    mode = 'corrupt-sha';
    await checkForUpdates({ trigger: 'manual', force: true });
    await assert.rejects(() => startUpdateDownload(), /SHA-256/);
    assert.equal(getUpdateStatus().phase, 'error');
    const leftover = fs.readdirSync(path.join(tmp, 'updates'));
    assert.equal(leftover.filter((f) => f.endsWith('.part') || f.endsWith('.dmg')).length, 0);

    // 3. Auto-download mode with skippedVersion honored on trigger='auto'
    mode = 'valid';
    resetUpdaterStateForTests();
    updateUpdateSettings({ behavior: 'auto_download', feedUrl, skippedVersion: '0.3.1' });
    const skippedRes = await checkForUpdates({ trigger: 'auto', force: true });
    assert.equal(skippedRes.phase, 'available');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(getUpdateStatus().phase, 'available');

    // Clear skip & re-check: triggers silent background download
    updateUpdateSettings({ skippedVersion: '' });
    resetUpdaterStateForTests();
    const autoCheckRes = await checkForUpdates({ trigger: 'auto', force: true });
    assert.ok(autoCheckRes.phase === 'available' || autoCheckRes.phase === 'downloading' || autoCheckRes.phase === 'ready_to_install');

    const deadline = Date.now() + 3000;
    while (getUpdateStatus().phase !== 'ready_to_install' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(getUpdateStatus().phase, 'ready_to_install');
    assert.equal(getUpdateStatus().verifiedSha256, validSha);

    // 4. Up-to-date check
    mode = 'same-version';
    const upToDate = await checkForUpdates({ trigger: 'manual', force: true });
    assert.equal(upToDate.phase, 'up_to_date');
  } finally {
    resetUpdaterStateForTests();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevHome === undefined) delete process.env.MAIL_HUB_HOME;
    else process.env.MAIL_HUB_HOME = prevHome;
    if (prevVer === undefined) delete process.env.MAIL_HUB_APP_VERSION;
    else process.env.MAIL_HUB_APP_VERSION = prevVer;
    if (prevForceAuto === undefined) delete process.env.MAIL_HUB_FORCE_AUTO_DOWNLOAD;
    else process.env.MAIL_HUB_FORCE_AUTO_DOWNLOAD = prevForceAuto;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
