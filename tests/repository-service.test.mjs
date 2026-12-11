import test from 'node:test';
import assert from 'node:assert/strict';
import { createRepositoryService } from '../repository-service.mjs';
import { createBusinessRepository } from '../offline-architecture.mjs';

function createFakeRepository(initialState = {}) {
  const stores = new Map(Object.entries(initialState));
  const syncQueue = [];

  return {
    async initialize() {},
    async saveState(key, value) {
      stores.set(key, value);
      return value;
    },
    async loadState(key) {
      return stores.get(key);
    },
    async saveEntity(entityType, entity, options = {}) {
      const storeName = entityType;
      stores.set(`${storeName}:${entity.id}`, { ...entity, __options: options });
      return entity;
    },
    async getEntity(entityType, id) {
      return stores.get(`${entityType}:${id}`) || null;
    },
    async enqueueSyncAction(action) {
      const envelope = { ...action, id: action.id || 'sync-1', entityType: action.entityType, payload: action.payload, tenantScope: action.tenantScope };
      syncQueue.push(envelope);
      return envelope;
    },
    async getSyncQueue() {
      return syncQueue.slice();
    },
    async markSyncActionProcessed(id) {
      const index = syncQueue.findIndex((item) => item.id === id);
      if (index >= 0) syncQueue.splice(index, 1);
    },
    async markSyncActionProcessing(id) {
      const item = syncQueue.find((entry) => entry.id === id);
      if (item) item.syncStatus = 'processing';
    },
    async markSyncActionFailed(id, error) {
      const item = syncQueue.find((entry) => entry.id === id);
      if (item) {
        item.syncStatus = 'retry';
        item.lastError = error instanceof Error ? error.message : String(error || 'Sync failed');
        item.lastErrorCode = error && typeof error === 'object' && error.code ? String(error.code) : '';
      }
    }
  };
}

test('createRepositoryService persists state through the repository abstraction', async () => {
  const fakeRepository = createFakeRepository();
  const service = createRepositoryService({ repository: fakeRepository, userId: 'user-1', deviceId: 'device-1' });

  await service.initialize();
  await service.saveState('settings', { theme: 'dark' });
  const loaded = await service.loadState('settings');

  assert.deepEqual(loaded, { theme: 'dark' });
});

test('createRepositoryService queues sync actions and flushes them through a cloud handler', async () => {
  const fakeRepository = createFakeRepository();
  const handled = [];
  const service = createRepositoryService({
    repository: fakeRepository,
    userId: 'user-1',
    deviceId: 'device-1',
    cloudSyncHandler: async (action) => handled.push(action)
  });

  await service.initialize();
  await service.enqueueSyncAction({ id: 'sync-123', entityType: 'products', payload: { id: 'p-1' } });
  await service.flushSyncQueue();

  assert.equal(handled.length, 1);
  assert.equal(handled[0].entityType, 'products');
});

test('createRepositoryService flushes independent queued actions concurrently', async () => {
  const fakeRepository = createFakeRepository();
  let activeWrites = 0;
  let maxActiveWrites = 0;
  const service = createRepositoryService({
    repository: fakeRepository,
    userId: 'user-1',
    deviceId: 'device-1',
    cloudSyncHandler: async () => {
      activeWrites += 1;
      maxActiveWrites = Math.max(maxActiveWrites, activeWrites);
      await Promise.resolve();
      activeWrites -= 1;
    }
  });

  await service.initialize();
  await Promise.all(['sync-a', 'sync-b', 'sync-c'].map(id => (
    service.enqueueSyncAction({ id, entityType: 'products', payload: { id } })
  )));
  const results = await service.flushSyncQueue();

  assert.equal(results.length, 3);
  assert.equal(results.every(result => result.status === 'processed'), true);
  assert.equal(maxActiveWrites, 3);
});

test('createRepositoryService prevents two workers from syncing the same leased action', async () => {
  const repositoryOptions = {
    userId: 'multi-worker-user',
    deviceId: 'multi-worker-device',
    dbName: 'multi-worker-sync-lease-test'
  };
  const repositoryA = createBusinessRepository(repositoryOptions);
  const repositoryB = createBusinessRepository(repositoryOptions);
  await Promise.all([repositoryA.initialize(), repositoryB.initialize()]);

  let handlerCalls = 0;
  let signalStarted;
  let releaseHandler;
  const handlerStarted = new Promise(resolve => { signalStarted = resolve; });
  const handlerGate = new Promise(resolve => { releaseHandler = resolve; });
  const serviceA = createRepositoryService({
    repository: repositoryA,
    syncWorkerId: 'worker-a',
    cloudSyncHandler: async () => {
      handlerCalls += 1;
      signalStarted();
      await handlerGate;
    }
  });
  const serviceB = createRepositoryService({
    repository: repositoryB,
    syncWorkerId: 'worker-b',
    cloudSyncHandler: async () => { handlerCalls += 1; }
  });

  await serviceA.enqueueSyncAction({
    id: 'shared-sync-action',
    entityType: 'customers',
    payload: { id: 'customer-1' }
  });

  const flushA = serviceA.flushSyncQueue();
  await handlerStarted;
  const resultsB = await serviceB.flushSyncQueue();
  assert.equal(resultsB[0].status, 'scheduled');
  assert.equal(handlerCalls, 1);

  releaseHandler();
  const resultsA = await flushA;
  assert.equal(resultsA[0].status, 'processed');
  assert.equal(handlerCalls, 1);
});

test('createRepositoryService serializes queued snapshots for the same record', async () => {
  const fakeRepository = createFakeRepository();
  const processedValues = [];
  let activeWrites = 0;
  let maxActiveWrites = 0;
  const service = createRepositoryService({
    repository: fakeRepository,
    cloudSyncHandler: async (action) => {
      activeWrites += 1;
      maxActiveWrites = Math.max(maxActiveWrites, activeWrites);
      await new Promise(resolve => setTimeout(resolve, action.payload.value === 'older' ? 10 : 0));
      processedValues.push(action.payload.value);
      activeWrites -= 1;
    }
  });

  await service.enqueueSyncAction({
    id: 'sync-new',
    entityType: 'purchaseOrders',
    updatedAt: '2026-01-02T00:00:00.000Z',
    payload: { id: 'purchaseHistory', value: 'newer' }
  });
  await service.enqueueSyncAction({
    id: 'sync-old',
    entityType: 'purchaseOrders',
    updatedAt: '2026-01-01T00:00:00.000Z',
    payload: { id: 'purchaseHistory', value: 'older' }
  });

  const results = await service.flushSyncQueue();

  assert.equal(results.every(result => result.status === 'processed'), true);
  assert.equal(maxActiveWrites, 1);
  assert.deepEqual(processedValues, ['older', 'newer']);
});

test('createRepositoryService processes a larger sync backlog with increased default concurrency', async () => {
  const fakeRepository = createFakeRepository();
  let activeWrites = 0;
  let maxActiveWrites = 0;
  const service = createRepositoryService({
    repository: fakeRepository,
    cloudSyncHandler: async () => {
      activeWrites += 1;
      maxActiveWrites = Math.max(maxActiveWrites, activeWrites);
      await new Promise(resolve => setTimeout(resolve, 5));
      activeWrites -= 1;
    }
  });

  await Promise.all(Array.from({ length: 12 }, (_, index) => (
    service.enqueueSyncAction({ id: `sync-${index}`, entityType: 'products', payload: { id: `p-${index}` } })
  )));
  const results = await service.flushSyncQueue();

  assert.equal(results.length, 12);
  assert.equal(results.every(result => result.status === 'processed'), true);
  assert.equal(maxActiveWrites, 8);
});

test('createRepositoryService keeps transient sync errors pending so they can retry without getting stuck', async () => {
  const fakeRepository = createFakeRepository();
  const service = createRepositoryService({
    repository: fakeRepository,
    userId: 'user-1',
    deviceId: 'device-1',
    cloudSyncHandler: async () => {
      throw Object.assign(new Error('Failed to fetch'), { code: 'unavailable' });
    }
  });

  await service.initialize();
  await service.enqueueSyncAction({ id: 'sync-999', entityType: 'products', payload: { id: 'p-2' } });

  const results = await service.flushSyncQueue();
  const queued = await fakeRepository.getSyncQueue();

  assert.equal(results[0].status, 'pending');
  assert.equal(results[0].errorCode, 'unavailable');
  assert.equal(queued.length, 1);
  assert.equal(queued[0].id, 'sync-999');
  assert.equal(queued[0].lastError, 'Failed to fetch');
  assert.equal(queued[0].lastErrorCode, 'unavailable');
});

test('createRepositoryService times out stalled cloud writes and keeps them queued', async () => {
  const fakeRepository = createFakeRepository();
  const service = createRepositoryService({
    repository: fakeRepository,
    syncTimeoutMs: undefined,
    cloudSyncHandler: async () => new Promise(() => {})
  });

  await service.enqueueSyncAction({
    id: 'sync-timeout',
    entityType: 'customers',
    payload: { id: 'customer-timeout' }
  });

  const results = await service.flushSyncQueue({ syncTimeoutMs: 1100 });
  const queued = await fakeRepository.getSyncQueue();

  assert.equal(results[0].status, 'pending');
  assert.equal(results[0].errorCode, 'deadline-exceeded');
  assert.equal(queued[0].syncStatus, 'retry');
});

test('createRepositoryService retries permanent failures only on explicit user request', async () => {
  const fakeRepository = createFakeRepository();
  const handled = [];
  const service = createRepositoryService({
    repository: fakeRepository,
    cloudSyncHandler: async action => handled.push(action.id)
  });
  const failedAction = await service.enqueueSyncAction({
    id: 'sync-permission-denied',
    entityType: 'customers',
    payload: { id: 'customer-1' }
  });
  failedAction.syncStatus = 'failed';
  failedAction.manualRetryRequired = true;
  failedAction.lastError = 'Permission denied';

  const skipped = await service.flushSyncQueue();
  assert.equal(skipped[0].status, 'failed');
  assert.equal(handled.length, 0);

  const forcedBackgroundFlush = await service.flushSyncQueue({ force: true });
  assert.equal(forcedBackgroundFlush[0].status, 'failed');
  assert.equal(handled.length, 0);

  const retried = await service.flushSyncQueue({ force: true, retryFailed: true });
  assert.equal(retried[0].status, 'processed');
  assert.deepEqual(handled, ['sync-permission-denied']);
});

test('createRepositoryService excludes local-only cart and UI state from cloud sync while keeping true business state synced', async () => {
  const fakeRepository = createFakeRepository();
  const service = createRepositoryService({
    repository: fakeRepository,
    userId: 'user-1',
    deviceId: 'device-1'
  });

  await service.initialize();

  await service.saveState('activeOrders', { cartId: { items: [{ id: 'p-1' }] } });
  await service.saveState('settings', { theme: 'dark' });

  const activeOrdersEntity = await fakeRepository.getEntity('dashboardCache', 'activeOrders');
  const settingsEntity = await fakeRepository.getEntity('settings', 'settings');

  assert.equal(activeOrdersEntity.__options.enqueueSync, false);
  assert.equal(settingsEntity.__options.enqueueSync, true);
});

test('createRepositoryService keeps authorized purchase deletion metadata in the queued business snapshot', async () => {
  const fakeRepository = createFakeRepository();
  const service = createRepositoryService({
    repository: fakeRepository,
    userId: 'user-1',
    deviceId: 'device-1'
  });

  await service.saveState('purchaseHistory', [], {
    allowEmptyOverwriteFields: ['purchaseHistory'],
    authorizedDeleteRecordIds: ['purchase-1']
  });
  const purchaseSnapshot = await fakeRepository.getEntity('purchaseOrders', 'purchaseHistory');

  assert.deepEqual(purchaseSnapshot.value, []);
  assert.deepEqual(purchaseSnapshot.allowEmptyOverwriteFields, ['purchaseHistory']);
  assert.deepEqual(purchaseSnapshot.authorizedDeleteRecordIds, ['purchase-1']);
});
