import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function parseSource(html) {
  const text = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');
  const version = text.match(/(?:Версия игры|Game version)\s*:\s*([0-9][A-Za-z0-9.+_-]{0,60})/i)?.[1];
  if (!version) throw new Error('Source game version could not be read');
  const manual = /GDK_Helper|универсальный GDK-Fix/i.test(text);
  const update = text.match(/Обновлено\s*:[\s\S]{0,700}?(?=Пароль|Релиз игры)/i)?.[0] ?? version;
  const platform = manual ? 'microsoftstore' : /(?:Игра через|Play via)\s*:\s*Steam/i.test(text) ? 'steam' : 'unknown';
  return { version, platform, installMode: manual ? 'manual' : 'copy', fingerprint: createHash('sha256').update(JSON.stringify({ version, platform, update })).digest('hex') };
}

export function mergeSource(current, source) {
  if (source.platform === 'unknown') throw new Error('Source platform could not be read');
  const changed = current.sourceFingerprint !== source.fingerprint;
  return { ...current, ...(changed && { version: source.version + (source.platform === 'microsoftstore' ? '-GDK' : ''), platform: source.platform,
    installMode: source.installMode, verified: false, supportedBuildIds: [], gameHashes: {}, archiveUrl: null, archiveSha256: null, archiveBytes: 0, files: [], launcher: null }),
    sourceFingerprint: source.fingerprint, sourceStatus: 'checked', sourceCheckedAt: new Date().toISOString() };
}

async function loadSource(url) {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://online-fix.me' || !parsed.pathname.startsWith('/games/')) throw new Error('Invalid source URL');
  const response = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'UnlockCore-SourceTracker/1.0', accept: 'text/html' } });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const reader = response.body.getReader(); let size = 0; const parts = [];
  while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('Source size limit'); } parts.push(value); }
  const bytes = Buffer.concat(parts), charset = response.headers.get('content-type')?.includes('1251') || bytes.includes(Buffer.from('windows-1251')) ? 'windows-1251' : 'utf-8';
  return new TextDecoder(charset).decode(bytes);
}

function git(args, extra = {}) { return execFileSync('git', args, { encoding: 'utf8', timeout: 30000, env: { ...process.env, ...extra } }).trim(); }
function publishBranch(record) {
  if (!/^[1-9][0-9]{0,9}$/.test(String(record.appId))) throw new Error('Invalid AppID');
  const ref = 'refs/heads/' + record.appId, remote = git(['ls-remote', '--heads', 'origin', ref]);
  const parent = remote ? remote.split(/\s+/)[0] : null;
  if (parent) git(['fetch', '--no-tags', '--depth=1', 'origin', ref]);
  const folder = mkdtempSync(join(tmpdir(), 'onlinefix-index-'));
  try {
    const file = join(folder, 'package.json'), index = join(folder, 'git-index'), env = { GIT_INDEX_FILE: index };
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
    const blob = git(['hash-object', '-w', file]); git(['read-tree', '--empty'], env);
    git(['update-index', '--add', '--cacheinfo', '100644,' + blob + ',package.json'], env);
    const tree = git(['write-tree'], env);
    if (parent && git(['rev-parse', parent + '^{tree}']) === tree) return;
    const commit = git(['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'Update OnlineFix AppID ' + record.appId], env);
    git(['push', 'origin', '--force-with-lease=' + ref + ':' + (parent ?? ''), commit + ':' + ref]);
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

async function main() {
  const index = JSON.parse(readFileSync('index.json', 'utf8').replace(/^\uFEFF/, ''));
  if (index.schema !== 1 || !Array.isArray(index.packages) || index.packages.length > 100) throw new Error('Unexpected catalog');
  const dryRun = process.argv.includes('--dry-run'); let failed = 0;
  for (let i = 0; i < index.packages.length; i++) {
    const current = index.packages[i];
    try { index.packages[i] = mergeSource(current, parseSource(await loadSource(current.sourceUrl))); }
    catch (error) { index.packages[i] = { ...current, sourceStatus: 'unavailable', sourceCheckedAt: new Date().toISOString() }; failed++; console.error('AppID ' + current.appId + ': ' + error.message); }
    if (!dryRun) publishBranch(index.packages[i]);
  }
  if (!dryRun) {
    writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n');
    const rows = index.packages.map(p => '| ' + p.name.replace(/[|\r\n]/g, ' ') + ' | ' + p.version + ' | ' + (p.sourceStatus === 'unavailable' ? 'Chưa truy cập được nguồn' : p.verified ? 'Đã kiểm thử' : 'Chờ kiểm thử / thiết lập theo nguồn') + ' |');
    writeFileSync('README.md', '# Cập nhật OnlineFix\n\n| Game | Phiên bản nguồn | Trạng thái |\n| --- | --- | --- |\n' + rows.join('\n') + '\n');
  }
  console.log(JSON.stringify({ checked: index.packages.length, failed, dryRun, packages: index.packages.map(p => ({ appId: p.appId, version: p.version, sourceStatus: p.sourceStatus })) }));
  if (failed) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
