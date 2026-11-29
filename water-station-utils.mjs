export function mergeWaterStationRecords(localRecords = [], remoteRecords = []) {
  const merged = new Map();
  [...(Array.isArray(localRecords) ? localRecords : []), ...(Array.isArray(remoteRecords) ? remoteRecords : [])]
    .filter(record => record && record.id)
    .forEach(record => {
      const current = merged.get(String(record.id));
      const currentTime = new Date(current?.updatedAt || current?.createdAt || 0).getTime() || 0;
      const incomingTime = new Date(record.updatedAt || record.createdAt || 0).getTime() || 0;
      if (!current || incomingTime >= currentTime) merged.set(String(record.id), record);
    });

  return [...merged.values()]
    .filter(record => record.deleted !== true)
    .sort((left, right) => (
      new Date(right.updatedAt || right.createdAt || 0).getTime()
      - new Date(left.updatedAt || left.createdAt || 0).getTime()
    ));
}

export function getWaterStationInvoiceDetails(transaction = {}) {
  const details = transaction?.waterStation;
  if (!details || typeof details !== 'object' || Array.isArray(details)) return [];

  const rows = [];
  const volumeLitres = Number(details.volumeLitres);
  if (Number.isFinite(volumeLitres) && volumeLitres > 0) {
    rows.push(['Refill volume', `${volumeLitres.toLocaleString()} L`]);
  }

  const issuedValue = Number(details.containersIssued || 0);
  const returnedValue = Number(details.containersReturned || 0);
  const containersIssued = Number.isFinite(issuedValue) && issuedValue >= 0 ? issuedValue : 0;
  const containersReturned = Number.isFinite(returnedValue) && returnedValue >= 0 ? returnedValue : 0;
  if (containersIssued > 0 || containersReturned > 0) {
    rows.push(['Containers issued', containersIssued.toLocaleString()]);
    rows.push(['Containers returned', containersReturned.toLocaleString()]);
  }

  if (details.isDelivery === true) {
    rows.push(['Delivery', 'Yes']);
    if (typeof details.deliveryAddress === 'string' && details.deliveryAddress.trim()) {
      rows.push(['Delivery address', details.deliveryAddress.trim()]);
    }
    if (typeof details.deliveryDriver === 'string' && details.deliveryDriver.trim()) {
      rows.push(['Driver / rider', details.deliveryDriver.trim()]);
    }
  }

  return rows;
}

function parseLocalDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) {
    return null;
  }
  return date;
}

function getRecordDate(value) {
  if (value && typeof value.toDate === 'function') return value.toDate();
  if (value && Number.isFinite(value.seconds)) return new Date(value.seconds * 1000);
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return parseLocalDate(value);
  return value == null ? null : new Date(value);
}

export function filterWaterStationRecordsByDate(records = [], filter = {}, now = new Date()) {
  const sourceRecords = (Array.isArray(records) ? records : []).filter(record => record && record.deleted !== true);
  const preset = filter?.preset || 'all_time';
  if (preset === 'all_time') return sourceRecords;

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start;
  let end;
  if (preset === 'today') {
    start = todayStart;
    end = new Date(todayStart.getFullYear(), todayStart.getMonth(), todayStart.getDate() + 1);
  } else if (preset === 'last_week') {
    start = new Date(todayStart.getFullYear(), todayStart.getMonth(), todayStart.getDate() - 6);
    end = new Date(todayStart.getFullYear(), todayStart.getMonth(), todayStart.getDate() + 1);
  } else if (preset === 'last_month') {
    start = new Date(todayStart.getFullYear(), todayStart.getMonth() - 1, 1);
    end = new Date(todayStart.getFullYear(), todayStart.getMonth(), 1);
  } else if (preset === 'custom') {
    start = parseLocalDate(filter.startDate);
    const endDate = parseLocalDate(filter.endDate);
    if (!start || !endDate || start > endDate) return [];
    end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() + 1);
  } else {
    return sourceRecords;
  }

  return sourceRecords.filter(record => {
    const value = record.date || record.createdAt || record.updatedAt;
    const date = getRecordDate(value);
    const timestamp = date?.getTime();
    return Number.isFinite(timestamp) && timestamp >= start.getTime() && timestamp < end.getTime();
  });
}

export function calculateWaterContainerBalances(records = []) {
  const balances = new Map();
  (Array.isArray(records) ? records : []).forEach(record => {
    if (!record || record.deleted === true) return;
    const type = record.type;
    const movement = type === 'refill_sale' || type === 'container_movement';
    const customerId = String(record.customerId || record.customerName || 'walk-in').trim();
    if (!movement) return;

    const balance = balances.get(customerId) || {
      customerId,
      customerName: record.customerName || 'Walk-in Customer',
      containersWithCustomer: 0,
      containersLost: 0,
      depositBalance: 0
    };
    balance.containersWithCustomer += Number(record.containersIssued || 0)
      - Number(record.containersReturned || 0)
      - Number(record.containersLost || 0);
    balance.containersLost += Number(record.containersLost || 0);
    balance.depositBalance += Number(record.depositCharged || 0)
      - Number(record.depositRefunded || 0);
    if (record.customerName) balance.customerName = record.customerName;
    balances.set(customerId, balance);
  });
  return [...balances.values()].filter(balance => (
    balance.containersWithCustomer !== 0 ||
    balance.containersLost !== 0 ||
    balance.depositBalance !== 0
  ));
}

export function calculateWaterStockBalances(records = []) {
  const stock = new Map();
  (Array.isArray(records) ? records : []).forEach(record => {
    if (!record || record.type !== 'stock_adjustment' || record.deleted === true) return;
    const itemName = String(record.itemName || '').trim();
    if (!itemName) return;
    const key = itemName.toLowerCase();
    const current = stock.get(key) || { itemName, unit: record.unit || 'units', quantity: 0 };
    current.quantity += Number(record.quantityDelta || 0);
    if (record.unit) current.unit = record.unit;
    stock.set(key, current);
  });
  return [...stock.values()].sort((left, right) => left.itemName.localeCompare(right.itemName));
}

export function getWaterStationInventoryItems(items = []) {
  return (Array.isArray(items) ? items : []).filter(item => item && item.stock !== undefined);
}

export function calculateWaterStationInventoryContainerCount(items = []) {
  return getWaterStationInventoryItems(items)
    .filter(item => /empty.*container|returned.*bottle/i.test(String(item.name || '')))
    .reduce((total, item) => total + (Number(item.stock) || 0), 0);
}

export function summarizeWaterStation(records = []) {
  const activeRecords = (Array.isArray(records) ? records : []).filter(record => record && record.deleted !== true);
  return {
    refillLitres: activeRecords.reduce((total, record) => (
      total + (record.type === 'refill_sale' ? Number(record.volumeLitres || 0) : 0)
    ), 0),
    pendingDeliveries: activeRecords.filter(record => (
      record.type === 'delivery' && !['delivered', 'cancelled'].includes(record.status)
    )).length,
    outstandingContainers: calculateWaterContainerBalances(activeRecords)
      .reduce((total, balance) => total + Math.max(0, balance.containersWithCustomer), 0),
    containersInStock: calculateWaterStockBalances(activeRecords)
      .filter(item => /empty container|returned bottle/i.test(item.itemName))
      .reduce((total, item) => total + item.quantity, 0)
  };
}
