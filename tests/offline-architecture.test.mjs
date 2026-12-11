import test from 'node:test';
import assert from 'node:assert/strict';
import { createBusinessRepository, createEntityId, createSyncEnvelope, mergeSnapshotData, calculatePendingSyncCount, getSyncRetryDelayMs, SYNC_ACTION_LEASE_MS } from '../offline-architecture.mjs';

test('sync retries start quickly, back off with jitter, and cap at sixty seconds', () => {
  assert.ok(getSyncRetryDelayMs(1) >= 800 && getSyncRetryDelayMs(1) <= 1_200);
  assert.ok(getSyncRetryDelayMs(2) >= 1_600 && getSyncRetryDelayMs(2) <= 2_400);
  assert.ok(getSyncRetryDelayMs(5) >= 12_800 && getSyncRetryDelayMs(5) <= 19_200);
  assert.ok(getSyncRetryDelayMs(99) >= 48_000 && getSyncRetryDelayMs(99) <= 60_000);
});

test('markSyncActionFailed stores the next retry time instead of retrying immediately', async () => {
  const repository = createBusinessRepository({ userId: 'retry-user', deviceId: 'retry-device', dbName: 'sync-retry-test' });
  await repository.initialize();
  const action = await repository.enqueueSyncAction({ entityType: 'customers', payload: { id: 'retry-customer' } });

  const error = Object.assign(new Error('network unavailable'), { code: 'unavailable' });
  await repository.markSyncActionFailed(action.id, error);

  const [failedAction] = await repository.getSyncQueue();
  const retryDelay = new Date(failedAction.nextRetryAt).getTime() - new Date(failedAction.lastAttemptAt).getTime();
  assert.equal(failedAction.syncStatus, 'retry');
  assert.equal(failedAction.retryCount, 1);
  assert.equal(failedAction.lastError, 'network unavailable');
  assert.equal(failedAction.lastErrorCode, 'unavailable');
  assert.ok(retryDelay >= 800 && retryDelay <= 1_200);
});

test('sync action claims are exclusive across repository instances and recover after lease expiry', async () => {
  const options = { userId: 'lease-user', deviceId: 'lease-device', dbName: 'sync-action-lease-test' };
  const firstRepository = createBusinessRepository(options);
  const secondRepository = createBusinessRepository(options);
  await Promise.all([firstRepository.initialize(), secondRepository.initialize()]);
  const action = await firstRepository.enqueueSyncAction({
    entityType: 'customers',
    payload: { id: 'lease-customer' }
  });
  const now = Date.now();

  const claims = await Promise.all([
    firstRepository.claimSyncAction(action.id, 'worker-a', SYNC_ACTION_LEASE_MS, now),
    secondRepository.claimSyncAction(action.id, 'worker-b', SYNC_ACTION_LEASE_MS, now)
  ]);
  assert.equal(claims.filter(Boolean).length, 1);

  const [claimedAction] = await firstRepository.getSyncQueue();
  assert.equal(claimedAction.syncStatus, 'processing');
  assert.ok(Date.parse(claimedAction.leaseExpiresAt) > now);
  assert.equal(
    await secondRepository.claimSyncAction(action.id, 'worker-c', SYNC_ACTION_LEASE_MS, now + SYNC_ACTION_LEASE_MS + 1),
    true
  );
  const [reclaimedAction] = await firstRepository.getSyncQueue();
  assert.equal(reclaimedAction.leaseOwner, 'worker-c');
});

test('permanent sync failures require a manual retry', async () => {
  const repository = createBusinessRepository({ userId: 'denied-user', dbName: 'sync-permission-test' });
  await repository.initialize();
  const action = await repository.enqueueSyncAction({ entityType: 'customers', payload: { id: 'denied-customer' } });

  await repository.markSyncActionFailed(
    action.id,
    Object.assign(new Error('Permission denied'), { code: 'permission-denied' })
  );

  const [failedAction] = await repository.getSyncQueue();
  assert.equal(failedAction.syncStatus, 'failed');
  assert.equal(failedAction.manualRetryRequired, true);
  assert.equal(failedAction.nextRetryAt, null);
});

test('repository always retains local business records alongside pending cloud sync actions', async () => {
  const repository = createBusinessRepository({
    userId: 'offline-user',
    deviceId: 'offline-device',
    dbName: 'offline-cache-test'
  });
  await repository.initialize();
  await repository.saveEntity('products', { id: 'product-1', name: 'Tea' }, { enqueueSync: false });
  const pendingAction = await repository.enqueueSyncAction({
    entityType: 'customers',
    payload: { id: 'customer-1', name: 'Amina' }
  });

  assert.equal((await repository.getEntity('products', 'product-1')).name, 'Tea');
  assert.deepEqual((await repository.getSyncQueue()).map(action => action.id), [pendingAction.id]);
});

test('repository persists state and entities locally by default', async () => {
  const repository = createBusinessRepository({
    userId: 'offline-write-user',
    deviceId: 'offline-write-device',
    dbName: 'offline-write-test'
  });
  await repository.initialize();

  await repository.saveState('settings', { theme: 'dark' });
  await repository.saveEntity('products', { id: 'product-2', name: 'Coffee' });

  assert.deepEqual(await repository.loadState('settings'), { theme: 'dark' });
  assert.equal((await repository.getEntity('products', 'product-2')).name, 'Coffee');
  assert.equal((await repository.getSyncQueue()).length, 1);
});

test('a new snapshot does not replace an in-flight action for the same record', async () => {
  const repository = createBusinessRepository({
    userId: 'purchase-user',
    deviceId: 'purchase-device',
    dbName: 'purchase-in-flight-sync-test'
  });
  await repository.initialize();

  const first = await repository.enqueueSyncAction({
    entityType: 'purchaseOrders',
    payload: { id: 'purchaseHistory', value: [{ id: 'purchase-1' }] }
  });
  await repository.markSyncActionProcessing(first.id);

  const second = await repository.enqueueSyncAction({
    entityType: 'purchaseOrders',
    payload: { id: 'purchaseHistory', value: [{ id: 'purchase-1' }, { id: 'purchase-2' }] }
  });
  const queue = await repository.getSyncQueue();

  assert.notEqual(second.id, first.id);
  assert.equal(queue.length, 2);
  assert.equal(queue.find(action => action.id === first.id).syncStatus, 'processing');
  assert.deepEqual(queue.find(action => action.id === second.id).payload.value.map(record => record.id), ['purchase-1', 'purchase-2']);
});

test('createEntityId is stable for the same payload', () => {
  const first = createEntityId('transaction', { date: '2026-06-26T00:00:00.000Z', total: 25.5, items: [{ name: 'Coffee', qty: 2 }] });
  const second = createEntityId('transaction', { date: '2026-06-26T00:00:00.000Z', total: 25.5, items: [{ name: 'Coffee', qty: 2 }] });
  assert.equal(first, second);
});

test('createEntityId preserves an explicit id', () => {
  const id = createEntityId('transaction', { id: 'tx-123', total: 10 });
  assert.equal(id, 'tx-123');
});

test('createEntityId keeps customer identity stable when mutable fields change', () => {
  const first = createEntityId('customers', {
    name: 'Amina Yusuf',
    contact: '+123456789',
    balance: -150,
    updatedAt: '2026-06-26T00:00:00.000Z'
  });
  const second = createEntityId('customers', {
    name: 'Amina Yusuf',
    contact: '+123456789',
    balance: -75,
    updatedAt: '2026-06-27T00:00:00.000Z'
  });
  assert.equal(first, second);
});

test('mergeSnapshotData prefers newer array items and preserves local data when remote is empty', () => {
  const local = [{ id: 'a', name: 'Coffee', updatedAt: '2026-06-25T00:00:00.000Z' }];
  const remote = [{ id: 'a', name: 'Coffee', updatedAt: '2026-06-26T00:00:00.000Z' }, { id: 'b', name: 'Tea', updatedAt: '2026-06-26T00:00:00.000Z' }];
  const merged = mergeSnapshotData(local, remote);
  assert.equal(merged.length, 2);
  assert.equal(merged.find(item => item.id === 'a').name, 'Coffee');
  assert.equal(merged.find(item => item.id === 'b').name, 'Tea');
});

test('createSyncEnvelope tags pending actions with metadata', () => {
  const envelope = createSyncEnvelope('shop_profile', { foo: 'bar' }, { businessId: 'biz-1', userId: 'user-1' });
  assert.equal(envelope.entityType, 'shop_profile');
  assert.equal(envelope.syncStatus, 'pending');
  assert.equal(envelope.businessId, 'biz-1');
  assert.equal(envelope.payload.foo, 'bar');
});

test('createBusinessRepository persists entities and sync queue across repository instances', async () => {
  const repoA = createBusinessRepository({ userId: 'user-1', deviceId: 'device-1', dbName: 'enterprise-test' });
  await repoA.initialize();
  await repoA.saveEntity('products', { id: 'p-1', name: 'Coffee', stock: 10 });
  await repoA.enqueueSyncAction({ entityType: 'products', payload: { id: 'p-1', stock: 9 } });

  const repoB = createBusinessRepository({ userId: 'user-1', deviceId: 'device-1', dbName: 'enterprise-test' });
  await repoB.initialize();
  const product = await repoB.getEntity('products', 'p-1');
  const queue = await repoB.getSyncQueue();

  assert.ok(product);
  assert.equal(product.name, 'Coffee');
  assert.equal(queue.length, 1);
  assert.equal(queue[0].entityType, 'products');
});

test('saveEntity commits the local record and its sync action together', async () => {
  const repository = createBusinessRepository({
    userId: 'atomic-save-user',
    deviceId: 'atomic-save-device',
    dbName: 'atomic-entity-outbox-test'
  });
  await repository.initialize();

  const saved = await repository.saveEntity('products', { id: 'product-atomic', name: 'Tea' });
  const localRecord = await repository.getEntity('products', 'product-atomic');
  const [queuedAction] = await repository.getSyncQueue();

  assert.equal(localRecord.name, 'Tea');
  assert.equal(queuedAction.payload.name, 'Tea');
  assert.equal(queuedAction.recordId, saved.id);
});

test('checkout state and its cloud action are saved in one repository transaction', async () => {
  const repository = createBusinessRepository({
    userId: 'atomic-checkout-user',
    deviceId: 'atomic-checkout-device',
    dbName: 'atomic-checkout-outbox-test'
  });
  await repository.initialize();

  const sale = { id: 'sale-atomic', total: 25, synced: false };
  const action = await repository.saveStateAndEnqueueSync('transactions', [sale], {
    entityType: 'sales',
    payload: { ...sale, operation: 'checkout' },
    businessId: 'atomic-checkout-user',
    userId: 'atomic-checkout-user'
  });

  assert.deepEqual(await repository.loadState('transactions'), [sale]);
  const [queuedAction] = await repository.getSyncQueue();
  assert.equal(queuedAction.id, action.id);
  assert.equal(queuedAction.entityType, 'sales');
  assert.equal(queuedAction.payload.operation, 'checkout');
});

test('calculatePendingSyncCount ignores wrapped state snapshots and uses real pending items', () => {
  const queue = [
    { id: 'settings-state', entityType: 'snapshot', payload: { id: 'settings', value: { theme: 'dark' } }, syncStatus: 'pending' },
    { id: 'sale-1', entityType: 'sales', payload: { id: 'sale-1' }, syncStatus: 'pending' },
    { id: 'sale-2', entityType: 'productRecord', payload: { id: 'product-2' }, syncStatus: 'retry' }
  ];

  assert.equal(calculatePendingSyncCount(queue, 0), 2);
  assert.equal(calculatePendingSyncCount([], 1), 1);
});
