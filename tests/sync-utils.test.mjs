import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCloudDataHash, buildSettingsSyncPayload, buildTransactionSyncPayload, buildInvoiceNumber, normalizeInvoiceNumber, parseInvoiceSequence, getSyncQueueCollectionPath, getSyncQueueDocumentPath, buildSyncIdempotencyKey, withSyncTimeout, shouldProtectEmptyOverwriteField, shouldApplyEmptyCloudSnapshot, mergeProtectedRecordArray, getPendingArraySnapshot, summarizeSyncResults, formatSyncWaitDuration, getSyncErrorGuidance, isRetryableSyncError, isFirestoreInternalAssertionError } from '../sync-utils.mjs';

test('sync idempotency keys are stable and timeout errors are retryable', async () => {
  assert.equal(buildSyncIdempotencyKey({ id: 'sale-1', entityType: 'sales' }), 'sale-1');

  await assert.rejects(
    withSyncTimeout(() => new Promise(() => {}), 1001),
    error => error.code === 'deadline-exceeded'
  );
});

test('sync wait time is presented in readable units', () => {
  assert.equal(formatSyncWaitDuration(4_999), '4s');
  assert.equal(formatSyncWaitDuration(60_000), '1m');
  assert.equal(formatSyncWaitDuration(3_660_000), '1h 1m');
});

test('sync failure guidance maps common Firebase and network errors', () => {
  assert.match(getSyncErrorGuidance('permission-denied'), /Access denied/);
  assert.match(getSyncErrorGuidance('auth/unauthenticated'), /Sign in again/);
  assert.match(getSyncErrorGuidance('', 'Failed to fetch'), /network or cloud service/i);
});

test('permanent Firebase errors wait for user action instead of retrying automatically', () => {
  assert.equal(isRetryableSyncError(Object.assign(new Error('Access denied'), { code: 'permission-denied' })), false);
  assert.equal(isRetryableSyncError(new Error('network unavailable')), true);
});

test('Firestore failed-precondition conflicts are retried after a fresh merge read', () => {
  assert.equal(
    isRetryableSyncError(Object.assign(new Error('document update conflict'), { code: 'failed-precondition' })),
    true
  );
  assert.match(
    getSyncErrorGuidance('failed-precondition', 'document update conflict'),
    /refresh and retry/
  );
});

test('Firestore internal write-stream assertions are detected and remain retryable', () => {
  const assertion = new Error(
    'FIRESTORE (12.13.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: da08)'
  );
  assert.equal(isFirestoreInternalAssertionError(assertion), true);
  assert.equal(isRetryableSyncError(assertion), true);
  assert.match(
    getSyncErrorGuidance('', assertion.message),
    /restart its connection/
  );
});

test('app shell and service worker use one current Firebase SDK generation', () => {
  const files = [
    'app.js',
    'kiosk.js',
    'order-status.js',
    'order-display.js',
    'service-queue-display.js',
    'sw.js'
  ];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /firebasejs\/12\.13\.0/, file);
  }
});

test('sync status uses cross-platform CSS dots instead of emoji glyphs', () => {
  const appSource = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const styleSource = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(appSource, /sync-status-dot--\$\{statusColor\}/);
  assert.match(styleSource, /\.sync-status-dot--green\s*\{\s*background:\s*#16a34a;/);
});

test('cloud profile hash detects expense value and date changes', () => {
  const expense = { id: 'expense-1', amount: 25, date: '2026-12-01' };
  const initialHash = buildCloudDataHash({ expenses: [expense] });

  assert.notEqual(
    buildCloudDataHash({ expenses: [{ ...expense, amount: 30 }] }),
    initialHash
  );
  assert.notEqual(
    buildCloudDataHash({ expenses: [{ ...expense, date: '2026-12-02' }] }),
    initialHash
  );
  assert.equal(
    buildCloudDataHash({
      expenses: [{
        ...expense,
        updatedAt: '2026-12-03T08:00:00.000Z',
        syncStatus: 'synced'
      }]
    }),
    initialHash
  );
  assert.equal(
    buildCloudDataHash({
      expenses: [expense],
      authorizedEmptyOverwrite: { expenses: true }
    }),
    initialHash
  );
  assert.notEqual(
    buildCloudDataHash({
      expenses: [expense],
      authorizedRecordDeletes: { expenses: ['expense-removed'] }
    }),
    initialHash
  );
});

test('getPendingArraySnapshot preserves the latest queued full-array state including intentional deletes', () => {
  const queue = [
    { entityType: 'purchaseOrders', syncStatus: 'pending', updatedAt: '2026-01-01T00:00:00.000Z', payload: { id: 'purchaseHistory', value: [{ id: 'old' }] } },
    { entityType: 'purchaseOrders', syncStatus: 'processing', updatedAt: '2026-01-02T00:00:00.000Z', payload: { id: 'purchaseHistory', value: [] } },
    { entityType: 'expenses', syncStatus: 'pending', payload: { id: 'wastageLossHistory', value: [{ id: 'waste-1' }] } }
  ];

  assert.deepEqual(getPendingArraySnapshot(queue, 'purchaseOrders', 'purchaseHistory'), []);
  assert.deepEqual(getPendingArraySnapshot(queue, 'expenses', 'wastageLossHistory'), [{ id: 'waste-1' }]);
  assert.equal(getPendingArraySnapshot(queue, 'expenses', 'expenses'), undefined);
});

test('sync queue path stays under the tenant-owned data collection', () => {
  const collectionPath = getSyncQueueCollectionPath('user-123');
  const documentPath = getSyncQueueDocumentPath('user-123', 'shop_profile-abc');

  assert.deepEqual(collectionPath, ['users', 'user-123', 'data', 'sync_queue', 'items']);
  assert.deepEqual(documentPath, ['users', 'user-123', 'data', 'sync_queue', 'items', 'shop_profile-abc']);
});

test('buildSettingsSyncPayload preserves service mode and marks payload for sync', () => {
  const payload = buildSettingsSyncPayload({ serviceMode: true, name: 'Laundry' }, { theme: 'light' });

  assert.equal(payload.serviceMode, true);
  assert.equal(payload.name, 'Laundry');
  assert.equal(payload.syncStatus, 'pending');
  assert.ok(payload.updatedAt);
  assert.ok(payload.version >= 1);
});

test('buildTransactionSyncPayload preserves order status and service details', () => {
  const payload = buildTransactionSyncPayload({
    id: 'tx-1',
    orderStatus: 'ready',
    orderType: 'service',
    serviceOrder: { pickupDate: '2026-08-10' }
  });

  assert.equal(payload.orderStatus, 'ready');
  assert.equal(payload.orderType, 'service');
  assert.equal(payload.serviceOrder.pickupDate, '2026-08-10');
  assert.equal(payload.syncStatus, 'pending');
  assert.ok(payload.updatedAt);
  assert.ok(payload.version >= 1);
});

test('buildInvoiceNumber and parser support the new date-based invoice format', () => {
  const invoiceNumber = buildInvoiceNumber(new Date('2026-08-07T12:00:00Z'), 7);
  const normalized = normalizeInvoiceNumber(invoiceNumber);
  const sequence = parseInvoiceSequence(invoiceNumber);

  assert.equal(invoiceNumber, 'INV-07/08/2026/0007');
  assert.equal(normalized, 'INV-07/08/2026/0007');
  assert.equal(sequence, 7);
});

test('empty purchase and expense snapshots are protected unless an intentional clear is allowed', () => {
  for (const field of ['purchaseHistory', 'wastageLossHistory', 'expenses']) {
    assert.equal(shouldProtectEmptyOverwriteField(field, {}), true);
    assert.equal(shouldProtectEmptyOverwriteField(field, { allowEmptyOverwriteFields: [field] }), false);
  }
  assert.equal(shouldProtectEmptyOverwriteField('menu', {}), true);
  assert.equal(shouldProtectEmptyOverwriteField('customers', { payload: { allowEmptyOverwriteFields: ['customers'] } }), false);
});

test('empty cloud purchase and expense snapshots need explicit authorization before clearing local records', () => {
  for (const field of ['purchaseHistory', 'wastageLossHistory', 'expenses']) {
    assert.equal(shouldApplyEmptyCloudSnapshot(field, [{ id: 'keep-me' }]), false);
    assert.equal(shouldApplyEmptyCloudSnapshot(field, [{ id: 'keep-me' }], { [field]: true }), true);
    assert.equal(shouldApplyEmptyCloudSnapshot(field, [{ id: 'keep-me' }], {}, ['keep-me']), true);
    assert.equal(shouldApplyEmptyCloudSnapshot(field, []), true);
  }
  assert.equal(shouldApplyEmptyCloudSnapshot('customers', [{ id: 'customer-1' }]), true);
});

test('protected purchase and expense merges retain unlisted records and apply only authorized deletes', () => {
  const existing = [
    { id: 'purchase-1', amount: 10, updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'purchase-2', amount: 20, updatedAt: '2026-01-01T00:00:00.000Z' }
  ];
  const incoming = [
    { id: 'purchase-1', amount: 15, updatedAt: '2026-01-02T00:00:00.000Z' },
    { id: 'purchase-3', amount: 30, updatedAt: '2026-01-03T00:00:00.000Z' }
  ];

  assert.deepEqual(
    mergeProtectedRecordArray(existing, incoming),
    [incoming[0], existing[1], incoming[1]]
  );
  assert.deepEqual(
    mergeProtectedRecordArray(existing, incoming, ['purchase-2']),
    [incoming[0], incoming[1]]
  );
});

test('summarizeSyncResults counts pending actions with errors as failed syncs', () => {
  assert.deepEqual(summarizeSyncResults([
    { status: 'processed' },
    { status: 'pending', error: 'Network unavailable' },
    { status: 'scheduled' }
  ]), {
    processed: 1,
    failed: 1,
    scheduled: 1,
    total: 3
  });
});
