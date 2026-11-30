import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSource, mergeSource } from './sync.mjs';

test('PEAK GDK source requires manual setup', () => {
  const source = parseSource('<h1>PEAK</h1><p>Версия игры: 3.0.0</p><p>Игра через: Microsoft Store</p><p>GDK_Helper.bat</p>');
  assert.equal(source.platform, 'microsoftstore'); assert.equal(source.installMode, 'manual'); assert.equal(source.version, '3.0.0');
});
test('changed upstream revokes stale compatibility approval', () => {
  const result = mergeSource({ verified: true, supportedBuildIds: ['123'], archiveUrl: 'old', files: [{}] }, { version: '3.0.0', platform: 'microsoftstore', installMode: 'manual', fingerprint: 'changed' });
  assert.equal(result.verified, false); assert.equal(result.archiveUrl, null); assert.deepEqual(result.supportedBuildIds, []); assert.deepEqual(result.files, []);
});
test('unchanged source retains manually tested package', () => {
  const result = mergeSource({ sourceFingerprint: 'same', verified: true, archiveUrl: 'approved' }, { version: '1', platform: 'steam', installMode: 'copy', fingerprint: 'same' });
  assert.equal(result.verified, true); assert.equal(result.archiveUrl, 'approved');
});
test('changed markup is rejected', () => { assert.throws(() => parseSource('<h1>Login required</h1>')); });
