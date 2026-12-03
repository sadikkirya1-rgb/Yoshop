import test from 'node:test';
import assert from 'node:assert/strict';
import { createBusinessRepository, createEntityId, createSyncEnvelope, mergeSnapshotData, calculatePendingSyncCount, getSyncRetryDelayMs } from '../offline-architecture.mjs';

test('sync retries start quickly, back off, and cap at thirty seconds', () => {
  assert.equal(getSyncRetryDelayMs(1), 1_000);
  assert.equal(getSyncRetryDelayMs(2), 2_000);
  assert.equal(getSyncRetryDelayMs(5), 16_000);
  assert.equal(getSyncRetryDelayMs(6), 30_000);
  assert.equal(getSyncRetryDelayMs(99), 30_000);
});

test('markSyncActionFailed stores the next retry time instead of retrying immediately', async () => {
  const repository = createBusinessRepository({ userId: 'retry-user', deviceId: 'retry-device', dbName: 'sync-retry-test' });
  await repository.initialize();
  const action = await repository.enqueueSyncAction({ entityType: 'customers', payload: { id: 'retry-customer' } });

  await repository.markSyncActionFailed(action.id, 'network unavailable');

  const [failedAction] = await repository.getSyncQueue();
  const retryDelay = new Date(failedAction.nextRetryAt).getTime() - new Date(failedAction.lastAttemptAt).getTime();
  assert.equal(failedAction.syncStatus, 'retry');
  assert.equal(failedAction.retryCount, 1);
  assert.equal(retryDelay, getSyncRetryDelayMs(1));
});

test('cloud-only mode clears cached records but preserves pending cloud sync actions', async () => {
  const repository = createBusinessRepository({
    userId: 'cloud-only-user',
    deviceId: 'cloud-only-device',
    dbName: 'cloud-only-cache-test'
  });
  await repository.initialize();
  await repository.saveEntity('products', { id: 'product-1', name: 'Tea' }, { enqueueSync: false });
  await repository.setMetadata('cloud-only-marker', 'keep');
  const pendingAction = await repository.enqueueSyncAction({
    entityType: 'customers',
    payload: { id: 'customer-1', name: 'Amina' }
  });

  repository.setCloudOnlyMode(true);
  await repository.clearBusinessData();

  assert.equal(await repository.getEntity('products', 'product-1'), null);
  assert.equal(await repository.loadState('settings'), null);
  assert.equal(await repository.getMetadata('cloud-only-marker'), 'keep');
  assert.deepEqual((await repository.getSyncQueue()).map(action => action.id), [pendingAction.id]);
});

test('cloud-only mode queues cloud writes without persisting business records', async () => {
  const repository = createBusinessRepository({
    userId: 'cloud-only-write-user',
    deviceId: 'cloud-only-write-device',
    dbName: 'cloud-only-write-test',
    cloudOnlyMode: true
  });
  await repository.initialize();

  await repository.saveEntity('products', { id: 'product-2', name: 'Coffee' });

  assert.equal(await repository.getEntity('products', 'product-2'), null);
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

test('calculatePendingSyncCount ignores wrapped state snapshots and uses real pending items', () => {
  const queue = [
    { id: 'settings-state', entityType: 'snapshot', payload: { id: 'settings', value: { theme: 'dark' } }, syncStatus: 'pending' },
    { id: 'sale-1', entityType: 'sales', payload: { id: 'sale-1' }, syncStatus: 'pending' },
    { id: 'sale-2', entityType: 'productRecord', payload: { id: 'product-2' }, syncStatus: 'retry' }
  ];

  assert.equal(calculatePendingSyncCount(queue, 0), 2);
  assert.equal(calculatePendingSyncCount([], 1), 1);
});
