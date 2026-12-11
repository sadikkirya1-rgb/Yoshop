const LOCAL_ONLY_STATE_KEYS = new Set([
  'activeOrders',
  'dashboardCache',
  'appState',
  'productImages'
]);

const DEFAULT_ENTITY_MAPPINGS = {
  menu: { entityType: 'products', id: 'menu' },
  products: { entityType: 'products', id: 'products' },
  activeOrders: { entityType: 'dashboardCache', id: 'activeOrders' },
  transactions: { entityType: 'sales', id: 'transactions' },
  settings: { entityType: 'settings', id: 'settings' },
  staff: { entityType: 'staff', id: 'staff' },
  dishCategories: { entityType: 'categories', id: 'dishCategories' },
  customers: { entityType: 'customers', id: 'customers' },
  units: { entityType: 'units', id: 'units' },
  restockHistory: { entityType: 'inventoryHistory', id: 'restockHistory' },
  appAdminSettings: { entityType: 'appAdminSettings', id: 'appAdminSettings' },
  auditTrail: { entityType: 'auditLog', id: 'auditTrail' },
  notifications: { entityType: 'notifications', id: 'notifications' },
  customers: { entityType: 'customers', id: 'customers' },
  suppliers: { entityType: 'suppliers', id: 'suppliers' },
  purchaseHistory: { entityType: 'purchaseOrders', id: 'purchaseHistory' },
  wastageLossHistory: { entityType: 'expenses', id: 'wastageLossHistory' },
  purchaseOrders: { entityType: 'purchaseOrders', id: 'purchaseOrders' },
  purchaseItems: { entityType: 'purchaseItems', id: 'purchaseItems' },
  expenses: { entityType: 'expenses', id: 'expenses' },
  payments: { entityType: 'payments', id: 'payments' },
  receipts: { entityType: 'receipts', id: 'receipts' },
  reports: { entityType: 'reports', id: 'reports' },
  roles: { entityType: 'roles', id: 'roles' },
  permissions: { entityType: 'permissions', id: 'permissions' },
  subscription: { entityType: 'subscription', id: 'subscription' },
  businessProfile: { entityType: 'businessProfile', id: 'businessProfile' },
  profile: { entityType: 'businessProfile', id: 'businessProfile' },
  metadata: { entityType: 'metadata', id: 'metadata' },
  databaseVersion: { entityType: 'databaseVersion', id: 'databaseVersion' },
  productImages: { entityType: 'productImages', id: 'productImages' },
  activityLog: { entityType: 'activityLog', id: 'activityLog' },
  sales: { entityType: 'sales', id: 'sales' },
  returns: { entityType: 'returns', id: 'returns' },
  inventory: { entityType: 'inventory', id: 'inventory' },
  purchaseOrders: { entityType: 'purchaseOrders', id: 'purchaseOrders' },
  expenses: { entityType: 'expenses', id: 'expenses' },
  payments: { entityType: 'payments', id: 'payments' },
  receipts: { entityType: 'receipts', id: 'receipts' },
  roles: { entityType: 'roles', id: 'roles' },
  permissions: { entityType: 'permissions', id: 'permissions' },
  staff: { entityType: 'staff', id: 'staff' },
  settings: { entityType: 'settings', id: 'settings' },
  subscription: { entityType: 'subscription', id: 'subscription' },
  syncQueue: { entityType: 'syncQueue', id: 'syncQueue' }
};

function createSyncWorkerId() {
  return globalThis.crypto?.randomUUID?.() ||
    `sync-worker-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createRepositoryService(options = {}) {
  const repository = options.repository;
  const userId = options.userId || 'guest';
  const deviceId = options.deviceId || 'browser';
  const cloudSyncHandler = options.cloudSyncHandler || null;
  const tenantScope = options.tenantScope || `${userId}:${deviceId}`;
  const syncWorkerId = options.syncWorkerId || createSyncWorkerId();

  if (!repository || typeof repository !== 'object') {
    throw new Error('A repository implementation is required');
  }

  const service = {
    async initialize() {
      if (typeof repository.initialize === 'function') {
        await repository.initialize();
      }
      return repository;
    },
    async saveState(key, value, options = {}) {
      const mapping = DEFAULT_ENTITY_MAPPINGS[key];
      if (mapping) {
        const isLocalOnlyState = LOCAL_ONLY_STATE_KEYS.has(key) || LOCAL_ONLY_STATE_KEYS.has(mapping.entityType);
        const enqueueSync = isLocalOnlyState ? false : options.enqueueSync !== false;

        const normalized = {
          id: mapping.id,
          value,
          updatedAt: new Date().toISOString(),
          syncStatus: 'pending',
          businessId: options.businessId || tenantScope,
          userId: options.userId || userId,
          deviceId: options.deviceId || deviceId,
          tenantScope,
          allowEmptyOverwriteFields: Array.isArray(options.allowEmptyOverwriteFields)
            ? options.allowEmptyOverwriteFields
            : [],
          authorizedDeleteRecordIds: Array.isArray(options.authorizedDeleteRecordIds)
            ? options.authorizedDeleteRecordIds.map(String)
            : []
        };

        await repository.saveEntity(mapping.entityType, normalized, { enqueueSync });
        return value;
      }

      await repository.saveState(key, value);
      return value;
    },
    async saveStateAndEnqueueSync(key, value, action) {
      if (typeof repository.saveStateAndEnqueueSync !== 'function') {
        throw new Error('The repository does not support atomic state save and sync enqueue');
      }
      const scopedAction = {
        ...action,
        tenantScope,
        businessId: action.businessId || tenantScope,
        userId: action.userId || userId,
        deviceId: action.deviceId || deviceId
      };
      return repository.saveStateAndEnqueueSync(key, value, scopedAction);
    },
    async loadState(key) {
      const mapping = DEFAULT_ENTITY_MAPPINGS[key];
      if (mapping) {
        const entity = await repository.getEntity(mapping.entityType, mapping.id);
        if (entity && Object.prototype.hasOwnProperty.call(entity, 'value')) {
          return entity.value;
        }
        if (entity) {
          return entity;
        }
      }

      return repository.loadState(key);
    },
    async enqueueSyncAction(action) {
      if (typeof repository.enqueueSyncAction === 'function') {
        const scopedAction = {
          ...action,
          tenantScope,
          businessId: action.businessId || tenantScope,
          userId: action.userId || userId,
          deviceId: action.deviceId || deviceId
        };
        return repository.enqueueSyncAction(scopedAction);
      }
      return null;
    },
    async flushSyncQueue(options = {}) {
      if (!cloudSyncHandler || typeof cloudSyncHandler !== 'function') {
        return [];
      }

      const force = options.force === true;
      const retryFailed = options.retryFailed === true;
      const queue = await repository.getSyncQueue();
      const results = new Array(Array.isArray(queue) ? queue.length : 0);
      const now = Date.now();
      console.log('[SYNC] Flushing sync queue, length:', Array.isArray(queue) ? queue.length : 0);

      const actionGroups = new Map();
      queue.forEach((action, index) => {
        const payload = action?.payload || {};
        const recordId = payload.recordId || payload.id || action?.recordId || action?.id;
        const key = recordId
          ? [action?.businessId || '', action?.userId || '', action?.tenantScope || '', action?.entityType || '', recordId].join('|')
          : `action:${index}`;
        if (!actionGroups.has(key)) actionGroups.set(key, []);
        actionGroups.get(key).push({ action, index });
      });
      const groups = [...actionGroups.values()];
      groups.forEach(group => {
        group.sort((left, right) => {
          const leftTime = new Date(left.action.updatedAt || left.action.createdAt || 0).getTime() || 0;
          const rightTime = new Date(right.action.updatedAt || right.action.createdAt || 0).getTime() || 0;
          return leftTime - rightTime || left.index - right.index;
        });
      });

      let nextGroupIndex = 0;
      const processActions = async () => {
        while (nextGroupIndex < groups.length) {
          const groupIndex = nextGroupIndex++;
          for (const { action, index: actionIndex } of groups[groupIndex]) {
            const nextRetryTime = action.nextRetryAt ? new Date(action.nextRetryAt).getTime() : 0;

            if (!retryFailed && action.syncStatus === 'failed' && action.manualRetryRequired === true) {
              results[actionIndex] = {
                id: action.id,
                status: 'failed',
                error: action.lastError || 'Manual retry required.',
                errorCode: action.lastErrorCode || ''
              };
              continue;
            }

            if (!force && nextRetryTime && Number.isFinite(nextRetryTime) && nextRetryTime > now) {
              results[actionIndex] = {
                id: action.id,
                status: 'scheduled',
                nextRetryAt: action.nextRetryAt
              };
              continue;
            }

            try {
              if (typeof repository.claimSyncAction === 'function') {
                const claimed = await repository.claimSyncAction(action.id, syncWorkerId);
                if (!claimed) {
                  results[actionIndex] = {
                    id: action.id,
                    status: 'scheduled',
                    leaseExpiresAt: action.leaseExpiresAt || null
                  };
                  break;
                }
              } else if (typeof repository.markSyncActionProcessing === 'function') {
                await repository.markSyncActionProcessing(action.id);
              }
            } catch (error) {
              results[actionIndex] = {
                id: action.id,
                status: 'pending',
                error: error?.message || String(error || 'Could not claim sync action'),
                errorCode: error?.code || ''
              };
              break;
            }

            try {
              console.log('[SYNC] Processing action:', action.id, action.entityType, action.payload && (action.payload.recordId || action.payload.id));
              const timeoutMs = Number(options.syncTimeoutMs) || 45_000;
              await Promise.race([
                Promise.resolve().then(() => cloudSyncHandler(action)),
                new Promise((_, reject) => {
                  const timeoutId = setTimeout(() => {
                    const timeoutError = new Error(`Cloud sync timed out after ${timeoutMs}ms.`);
                    timeoutError.code = 'deadline-exceeded';
                    reject(timeoutError);
                  }, timeoutMs);
                  action.__syncTimeoutId = timeoutId;
                })
              ]).finally(() => {
                if (action.__syncTimeoutId) clearTimeout(action.__syncTimeoutId);
                delete action.__syncTimeoutId;
              });
              await repository.markSyncActionProcessed(action.id);
              results[actionIndex] = { id: action.id, status: 'processed' };
              console.log('[SYNC] Processed action:', action.id);
            } catch (error) {
              const errorMessage = error?.message || String(error || 'Sync failed');
              await repository.markSyncActionFailed(action.id, error);
              results[actionIndex] = {
                id: action.id,
                status: 'pending',
                error: errorMessage,
                errorCode: error?.code || ''
              };
              console.warn('[SYNC] Action failed:', action.id, error && error.message);
            }
          }
        }
      };

      const requestedConcurrency = Math.floor(Number(options.concurrency) || 8);
      const concurrency = Math.min(groups.length, Math.max(1, requestedConcurrency));
      await Promise.all(Array.from({ length: concurrency }, processActions));

      return results.filter(Boolean);
    },
    getRepository() {
      return repository;
    }
  };

  return service;
}
