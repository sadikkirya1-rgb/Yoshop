function buildSyncPayload(base = {}, defaults = {}) {
  const now = new Date().toISOString();
  return {
    ...defaults,
    ...base,
    updatedAt: base.updatedAt || defaults.updatedAt || now,
    syncStatus: base.syncStatus || defaults.syncStatus || 'pending',
    version: Number(base.version || defaults.version || 0) + 1
  };
}

export function buildSettingsSyncPayload(settings = {}, defaults = {}) {
  return buildSyncPayload(settings, {
    ...defaults,
    id: 'settings',
    recordId: 'settings',
    syncStatus: 'pending'
  });
}

export function buildTransactionSyncPayload(transaction = {}, defaults = {}) {
  return buildSyncPayload(transaction, {
    ...defaults,
    id: transaction?.id || transaction?.recordId || 'transaction',
    recordId: transaction?.recordId || transaction?.id || 'transaction',
    orderStatus: 'pending',
    orderType: 'product',
    serviceOrder: {},
    syncStatus: 'pending'
  });
}

const CLOUD_HASH_IGNORED_KEYS = new Set([
  'updatedAt',
  'lastUpdated',
  'lastSyncedAt',
  'lastSyncAt',
  'createdAt',
  'version',
  'syncStatus',
  'businessId',
  'userId',
  'staffId',
  'deviceId',
  'authorizedEmptyOverwrite'
]);

function normalizeCloudHashValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) {
    return value.map(item => normalizeCloudHashValue(item));
  }

  if (typeof value === 'object') {
    return Object.keys(value)
      .filter(key => !CLOUD_HASH_IGNORED_KEYS.has(key))
      .sort()
      .reduce((acc, key) => {
        acc[key] = normalizeCloudHashValue(value[key]);
        return acc;
      }, {});
  }

  return String(value);
}

export function buildCloudDataHash(data = {}, { menu, categories } = {}) {
  if (!data) return '';

  return JSON.stringify({
    menu: normalizeCloudHashValue(menu ?? data.menu ?? []),
    activeOrders: normalizeCloudHashValue(data.activeOrders || {}),
    settings: normalizeCloudHashValue(data.settings || {}),
    staff: normalizeCloudHashValue(Array.isArray(data.staff) ? data.staff : []),
    customers: normalizeCloudHashValue(Array.isArray(data.customers) ? data.customers : []),
    expenses: normalizeCloudHashValue(Array.isArray(data.expenses) ? data.expenses : []),
    suppliers: normalizeCloudHashValue(Array.isArray(data.suppliers) ? data.suppliers : []),
    purchaseHistory: normalizeCloudHashValue(Array.isArray(data.purchaseHistory) ? data.purchaseHistory : []),
    wastageLossHistory: normalizeCloudHashValue(Array.isArray(data.wastageLossHistory) ? data.wastageLossHistory : []),
    categories: normalizeCloudHashValue(categories ?? data.dishCategories ?? data.categories ?? []),
    units: normalizeCloudHashValue(Array.isArray(data.units) ? data.units : []),
    restockHistory: normalizeCloudHashValue(Array.isArray(data.restockHistory) ? data.restockHistory : []),
    appAdminSettings: normalizeCloudHashValue(data.appAdminSettings || {}),
    authorizedRecordDeletes: normalizeCloudHashValue(data.authorizedRecordDeletes || {})
  });
}

export function normalizeInvoiceNumber(invoiceNumber) {
  if (!invoiceNumber || typeof invoiceNumber !== 'string') return invoiceNumber;
  const trimmed = invoiceNumber.trim();
  if (/^INV-\d{2}\/\d{2}\/\d{4}\/\d{4}$/.test(trimmed)) return trimmed;
  const oldDashMatch = /^INV-(\d{2})(\d{2})-(\d{4})$/.exec(trimmed);
  if (oldDashMatch) return `INV-${oldDashMatch[1]}/${oldDashMatch[2]}/${oldDashMatch[3]}`;
  const dashDateMatch = /^INV-(\d{2})\/(\d{2})-(\d{4})$/.exec(trimmed);
  if (dashDateMatch) return `INV-${dashDateMatch[1]}/${dashDateMatch[2]}/${dashDateMatch[3]}`;
  return trimmed;
}

export function parseInvoiceSequence(invoiceNumber) {
  const normalized = normalizeInvoiceNumber(invoiceNumber);
  const match = /^INV-\d{2}\/\d{2}\/\d{4}\/(\d{4})$/.exec(normalized);
  if (!match) return null;
  const serial = Number(match[1]);
  return Number.isFinite(serial) && serial > 0 ? serial : null;
}

export function buildInvoiceNumber(dateValue = new Date(), nextNumber = 1) {
  const resolvedDate = dateValue instanceof Date ? dateValue : new Date(dateValue || Date.now());
  const dd = String(resolvedDate.getDate()).padStart(2, '0');
  const mm = String(resolvedDate.getMonth() + 1).padStart(2, '0');
  const yyyy = String(resolvedDate.getFullYear());
  const serial = String(Number(nextNumber) || 1).padStart(4, '0');
  return `INV-${dd}/${mm}/${yyyy}/${serial}`;
}

export function getSyncQueueCollectionPath(uid) {
  return ['users', uid, 'data', 'sync_queue', 'items'];
}

export function getSyncQueueDocumentPath(uid, actionId) {
  return [...getSyncQueueCollectionPath(uid), actionId];
}

export function shouldProtectEmptyOverwriteField(field, action = {}) {
  const protectedFields = new Set([
    'menu',
    'staff',
    'customers',
    'suppliers',
    'dishCategories',
    'units',
    'restockHistory',
    'purchaseHistory',
    'wastageLossHistory',
    'expenses'
  ]);

  if (!field || !protectedFields.has(field)) {
    return false;
  }

  const payload = action.payload || {};
  const allowList = new Set([
    ...(Array.isArray(action.allowEmptyOverwriteFields) ? action.allowEmptyOverwriteFields : []),
    ...(Array.isArray(payload.allowEmptyOverwriteFields) ? payload.allowEmptyOverwriteFields : [])
  ]);

  return !allowList.has(field);
}

export function shouldApplyEmptyCloudSnapshot(field, localValue, authorizedEmptyOverwrite = {}, authorizedDeletedIds = []) {
  const protectedFields = new Set([
    'purchaseHistory',
    'wastageLossHistory',
    'expenses'
  ]);

  if (!protectedFields.has(field)) return true;
  if (!Array.isArray(localValue) || localValue.length === 0) return true;
  if (authorizedEmptyOverwrite?.[field] === true) return true;

  const deletedIds = new Set((Array.isArray(authorizedDeletedIds) ? authorizedDeletedIds : []).map(String));
  return localValue.every(record => {
    const id = String(record?.recordId || record?.id || '');
    return id && deletedIds.has(id);
  });
}

export function mergeProtectedRecordArray(existingRecords = [], incomingRecords = [], authorizedDeletedIds = []) {
  const deletedIds = new Set((Array.isArray(authorizedDeletedIds) ? authorizedDeletedIds : []).map(String));
  const recordsById = new Map();
  const recordsWithoutId = [];

  const getId = record => String(record?.recordId || record?.id || '').trim();
  const isIncomingNewer = (existing, incoming) => {
    const existingTime = Date.parse(existing?.updatedAt || 0) || 0;
    const incomingTime = Date.parse(incoming?.updatedAt || 0) || 0;
    if (incomingTime !== existingTime) return incomingTime > existingTime;
    return Number(incoming?.version || 0) > Number(existing?.version || 0);
  };
  const addRecord = (record, preferIncoming = false) => {
    if (!record || typeof record !== 'object') return;
    const id = getId(record);
    if (!id) {
      recordsWithoutId.push(record);
      return;
    }
    if (deletedIds.has(id)) return;
    const existing = recordsById.get(id);
    if (!existing || (preferIncoming && isIncomingNewer(existing, record))) {
      recordsById.set(id, record);
    }
  };

  (Array.isArray(existingRecords) ? existingRecords : []).forEach(record => addRecord(record));
  (Array.isArray(incomingRecords) ? incomingRecords : []).forEach(record => addRecord(record, true));

  return [...recordsById.values(), ...recordsWithoutId];
}

export function getPendingArraySnapshot(queue = [], entityType = '', stateId = '') {
  const pendingActions = (Array.isArray(queue) ? queue : [])
    .filter(action => {
      const payload = action?.payload || {};
      const status = String(action?.syncStatus || '').trim().toLowerCase();
      return action?.entityType === entityType &&
        String(payload.id || '') === String(stateId) &&
        Array.isArray(payload.value) &&
        !['processed', 'synced', 'completed', 'done'].includes(status);
    })
    .sort((left, right) => {
      const leftTime = new Date(left.updatedAt || left.createdAt || 0).getTime() || 0;
      const rightTime = new Date(right.updatedAt || right.createdAt || 0).getTime() || 0;
      return rightTime - leftTime;
    });

  return pendingActions.length ? pendingActions[0].payload.value : undefined;
}

export function summarizeSyncResults(results = []) {
  const summary = {
    processed: 0,
    failed: 0,
    scheduled: 0,
    total: Array.isArray(results) ? results.length : 0
  };

  if (!Array.isArray(results)) return summary;

  results.forEach(result => {
    if (!result || !result.status) return;
    if (result.status === 'processed') summary.processed += 1;
    if (result.status === 'failed' || result.error) summary.failed += 1;
    if (result.status === 'scheduled') summary.scheduled += 1;
  });

  return summary;
}
