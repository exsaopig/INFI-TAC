import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compareSemver,
  isRemoteNewer,
  extractSha256FromNotes,
  parseGitHubRelease,
  parseVersionManifest,
  buildDownloadCandidates,
  checkForAppUpdate,
  JSDELIVR_MANIFEST_URL,
  GITHUB_API_LATEST_URL,
} from '../src/ui/updater.js';

test('compareSemver & isRemoteNewer handle v-prefix, multi-digit versions, and versionCode tie-breaks', () => {
  assert.equal(compareSemver('v1.5.0', '1.4.3'), 1);
  assert.equal(compareSemver('1.10.0', '1.9.9'), 1);
  assert.equal(compareSemver('v1.5.0', '1.5.0'), 0);
  assert.equal(compareSemver('1.4.3', '1.5.0'), -1);

  assert.equal(isRemoteNewer({ version: '1.5.0', versionCode: 15 }, { version: '1.5.1', versionCode: 16 }), true);
  assert.equal(isRemoteNewer({ version: '1.5.0', versionCode: 15 }, { version: '1.5.0', versionCode: 16 }), true);
  assert.equal(isRemoteNewer({ version: '1.5.0', versionCode: 15 }, { version: '1.5.0', versionCode: 15 }), false);
  assert.equal(isRemoteNewer({ version: '1.5.0', versionCode: 15 }, { version: '1.4.9', versionCode: 14 }), false);
});

test('parseGitHubRelease extracts APK asset, size, and SHA-256 from release notes', () => {
  const sampleSha = 'a'.repeat(64);
  const parsed = parseGitHubRelease({
    tag_name: 'v1.6.0',
    html_url: 'https://github.com/exsaopig/INFI-TAC/releases/tag/v1.6.0',
    published_at: '2026-12-09T00:00:00Z',
    body: `## 更新日志\n- 新增自动更新\n\nSHA-256: \`${sampleSha}\``,
    assets: [
      { name: 'notes.txt', size: 120, browser_download_url: 'https://example.com/notes.txt' },
      {
        name: 'INFI-TAC-N5.3.apk',
        size: 25100000,
        browser_download_url: 'https://github.com/exsaopig/INFI-TAC/releases/download/v1.6.0/INFI-TAC-N5.3.apk',
      },
    ],
  });

  assert.ok(parsed);
  assert.equal(parsed.version, '1.6.0');
  assert.equal(parsed.tag, 'v1.6.0');
  assert.equal(parsed.apkName, 'INFI-TAC-N5.3.apk');
  assert.equal(parsed.apkSize, 25100000);
  assert.equal(parsed.apkSha256, sampleSha);
  assert.equal(extractSha256FromNotes(`SHA256：${sampleSha.toUpperCase()}`), sampleSha);
});

test('buildDownloadCandidates prioritizes China mirrors or GitHub direct according to preference', () => {
  const directUrl = 'https://github.com/exsaopig/INFI-TAC/releases/download/v1.6.0/INFI-TAC-N5.3.apk';

  const mirrorFirst = buildDownloadCandidates(directUrl, true);
  assert.ok(mirrorFirst.length >= 3);
  assert.match(mirrorFirst[0].label, /国内镜像/);
  assert.equal(mirrorFirst[mirrorFirst.length - 1].url, directUrl);

  const directFirst = buildDownloadCandidates(directUrl, false);
  assert.equal(directFirst[0].url, directUrl);
  assert.match(directFirst[1].label, /国内镜像/);
});

test('checkForAppUpdate automatically falls back to jsDelivr version.json when GitHub API fails', async () => {
  const visited = [];
  const sampleSha = 'b'.repeat(64);
  const fakeFetch = async (url) => {
    visited.push(url);
    if (url === GITHUB_API_LATEST_URL) {
      throw new Error('ETIMEDOUT');
    }
    if (url.startsWith(JSDELIVR_MANIFEST_URL)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          version: '1.6.0',
          versionCode: 16,
          tag: 'v1.6.0',
          apkName: 'INFI-TAC-N5.3.apk',
          apkSize: 25000000,
          apkSha256: sampleSha,
          downloadUrl: 'https://github.com/exsaopig/INFI-TAC/releases/download/v1.6.0/INFI-TAC-N5.3.apk',
          releaseUrl: 'https://github.com/exsaopig/INFI-TAC/releases/tag/v1.6.0',
          notes: '支持镜像回退',
        }),
      };
    }
    throw new Error('Unexpected URL');
  };

  const res = await checkForAppUpdate({
    currentVersion: '1.5.0',
    currentVersionCode: 15,
    fetchImpl: fakeFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.hasUpdate, true);
  assert.equal(res.latest.version, '1.6.0');
  assert.equal(res.latest.apkSha256, sampleSha);
  assert.match(res.latest.source, /jsDelivr/);
  assert.equal(visited.length, 2);
});

test('parseVersionManifest validates SHA-256 strictly and ignores invalid digests', () => {
  const manifest = parseVersionManifest({
    version: '1.5.0',
    versionCode: 15,
    apkSha256: 'not-a-valid-hash',
    downloadUrl: 'https://example.com/a.apk',
  });
  assert.equal(manifest.version, '1.5.0');
  assert.equal(manifest.apkSha256, '');
});
