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

  const depositCharged = Number(details.depositCharged || 0);
  const depositRefunded = Number(details.depositRefunded || 0);
  if (Number.isFinite(depositCharged) && depositCharged > 0) {
    rows.push(['Container deposit charged', depositCharged.toLocaleString()]);
  }
  if (Number.isFinite(depositRefunded) && depositRefunded > 0) {
    rows.push(['Container deposit refunded', depositRefunded.toLocaleString()]);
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

function getLocalDateKey(value) {
  const date = getRecordDate(value);
  if (!date || !Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getRecordDate(value) {
  if (value && typeof value.toDate === 'function') return value.toDate();
  if (value && Number.isFinite(value.seconds)) return new Date(value.seconds * 1000);
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return parseLocalDate(value);
  return value == null ? null : new Date(value);
}

export function calculateWaterSalesReport(transactions = [], filter = {}, now = new Date()) {
  const filteredTransactions = filterWaterStationRecordsByDate(
    (Array.isArray(transactions) ? transactions : []).filter(transaction => (
      transaction?.waterStation && !['draft', 'cancelled', 'canceled', 'void'].includes(
        String(transaction.orderStatus || transaction.status || '').toLowerCase()
      )
    )),
    filter,
    now
  );
  const daily = new Map();
  const products = new Map();
  let litresSold = 0;
  let revenue = 0;

  filteredTransactions.forEach(transaction => {
    const details = transaction.waterStation;
    const litres = Number(details.volumeLitres || 0);
    const charged = Number(details.depositCharged || 0);
    const refunded = Number(details.depositRefunded || 0);
    const saleRevenue = Number.isFinite(Number(details.saleAmount))
      ? Number(details.saleAmount)
      : Number(transaction.total || 0) - charged + refunded;
    const day = getLocalDateKey(transaction.date || transaction.createdAt);
    litresSold += Number.isFinite(litres) ? litres : 0;
    revenue += Number.isFinite(saleRevenue) ? saleRevenue : 0;

    if (day) {
      const currentDay = daily.get(day) || { date: day, sales: 0, litres: 0, revenue: 0 };
      currentDay.sales += 1;
      currentDay.litres += Number.isFinite(litres) ? litres : 0;
      currentDay.revenue += Number.isFinite(saleRevenue) ? saleRevenue : 0;
      daily.set(day, currentDay);
    }

    (Array.isArray(transaction.items) ? transaction.items : []).forEach(item => {
      const name = String(item?.name || item?.productName || 'Unnamed item').trim();
      const quantity = Number(item?.qty || item?.quantity || 0);
      if (!Number.isFinite(quantity) || quantity <= 0) return;
      const price = Number(item?.basePrice ?? item?.price ?? item?.unitPrice ?? 0);
      const discount = Math.max(0, Number(item?.discountAmount || 0));
      const currentProduct = products.get(name) || { name, quantity: 0, revenue: 0 };
      currentProduct.quantity += quantity;
      currentProduct.revenue += Number.isFinite(price) ? Math.max(0, quantity * price - discount) : 0;
      products.set(name, currentProduct);
    });
  });

  return {
    sales: filteredTransactions.length,
    litresSold,
    revenue,
    averagePricePerLitre: litresSold > 0 ? revenue / litresSold : 0,
    daily: [...daily.values()].sort((left, right) => right.date.localeCompare(left.date)),
    products: [...products.values()].sort((left, right) => right.revenue - left.revenue)
  };
}

export function calculateWaterSaleTotal(saleTotal, depositCharged = 0, depositRefunded = 0) {
  const amounts = [saleTotal, depositCharged, depositRefunded].map(Number);
  if (amounts.some(amount => !Number.isFinite(amount) || amount < 0)) {
    throw new RangeError('Water sale amounts must be finite and non-negative.');
  }
  const [baseSaleTotal, charged, refunded] = amounts;
  return {
    total: Math.max(0, baseSaleTotal + charged - refunded),
    refundExceedsSale: refunded > baseSaleTotal
  };
}

export function getWaterMaintenanceStatus(record = {}, now = new Date()) {
  if (record.completed === true) return 'completed';
  const dueDate = parseLocalDate(record.nextDueDate || record.dueDate);
  if (!dueDate) return 'unscheduled';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (dueDate < today) return 'overdue';
  const warningDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
  return dueDate <= warningDate ? 'due_soon' : 'scheduled';
}

export function calculateWaterDailyCloseTotals(transactions = [], date, now = new Date()) {
  const targetDate = parseLocalDate(date);
  if (!targetDate) return { cash: 0, mobile: 0, other: 0 };
  const targetKey = getLocalDateKey(targetDate);
  return (Array.isArray(transactions) ? transactions : []).reduce((totals, transaction) => {
    if (!transaction || transaction.deleted === true
      || ['draft', 'cancelled', 'canceled', 'void'].includes(String(transaction.orderStatus || transaction.status || '').toLowerCase())
      || getLocalDateKey(transaction.date || transaction.createdAt) !== targetKey) {
      return totals;
    }
    const total = Math.max(0, Number(transaction.total || 0));
    const paid = Math.max(0, Number(transaction.amountPaid || 0));
    const collected = Math.min(total, paid);
    const method = String(transaction.paymentMethod || '').toLowerCase();
    if (method.includes('cash')) totals.cash += collected;
    else if (method.includes('mobile') || method.includes('mtn') || method.includes('airtel')) totals.mobile += collected;
    else totals.other += collected;
    return totals;
  }, { cash: 0, mobile: 0, other: 0 });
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
