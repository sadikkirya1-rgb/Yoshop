import test from 'node:test';
import assert from 'node:assert/strict';
import backupUtils from '../functions/firestore-backup-utils.js';

const { buildFirestoreBackupPrefix } = backupUtils;

test('Firestore backup exports use a normalized bucket and unique database prefix', () => {
  assert.equal(
    buildFirestoreBackupPrefix({
      projectId: 'yoshop-b502f',
      databaseId: 'yoshop',
      bucket: 'gs://yoshop-b502f.firebasestorage.app/',
      timestamp: '2026-12-04T02-00-00-000Z',
      backupId: 'backup-123'
    }),
    'gs://yoshop-b502f.firebasestorage.app/firestore-yoshop/2026-12-04T02-00-00-000Z-backup-123'
  );
});

test('Firestore backup export rejects unsafe prefixes and incomplete configuration', () => {
  assert.throws(() => buildFirestoreBackupPrefix({
    projectId: 'yoshop-b502f',
    databaseId: 'yoshop',
    bucket: 'bucket/path',
    timestamp: '2026-12-04',
    backupId: 'backup-123'
  }), /valid Cloud Storage bucket/);

  assert.throws(() => buildFirestoreBackupPrefix({
    projectId: 'yoshop-b502f',
    databaseId: 'yoshop',
    bucket: 'backup-bucket',
    timestamp: '2026-12-04',
    backupId: '../unsafe'
  }), /unsupported characters/);
});
