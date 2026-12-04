function normalizeInvoiceNumber(invoiceNumber) {
  if (!invoiceNumber || typeof invoiceNumber !== 'string') return invoiceNumber;
  const trimmed = invoiceNumber.trim();
  return trimmed || null;
}

export const INVOICE_ROWS_PER_PAGE = 30;

export function normalizeInvoiceHiddenStaffIds(staffIds = []) {
  const source = Array.isArray(staffIds) ? staffIds : [];
  return [...new Set(source
    .map(staffId => String(staffId || '').trim().toLowerCase())
    .filter(Boolean))];
}

export function isInvoiceVisibleToStaff(transaction = {}, staffId = '', hasFullAccess = false) {
  if (hasFullAccess) return true;

  const hiddenStaffIds = normalizeInvoiceHiddenStaffIds(transaction?.hiddenFromStaffIds);
  if (hiddenStaffIds.length === 0) return true;

  const normalizedStaffId = String(staffId || '').trim().toLowerCase();
  return Boolean(normalizedStaffId) && !hiddenStaffIds.includes(normalizedStaffId);
}

export function paginateInvoiceItems(items = [], rowsPerPage = INVOICE_ROWS_PER_PAGE) {
  const source = Array.isArray(items) ? items : [];
  const pageSize = Math.max(1, Number(rowsPerPage) || INVOICE_ROWS_PER_PAGE);
  if (source.length === 0) return [[]];

  return Array.from(
    { length: Math.ceil(source.length / pageSize) },
    (_, pageIndex) => source.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize)
  );
}

export function calculateInvoiceItemQuantityDeltas(previousItems = [], updatedItems = []) {
  const quantities = new Map();
  const addItems = (items, direction) => {
    (Array.isArray(items) ? items : []).forEach(item => {
      if (!item || typeof item !== 'object') return;
      const name = String(item.name || item.productName || item.itemName || '').trim();
      const productId = String(item.productId || item.productRecordId || item.product?.recordId || item.product?.id || '').trim();
      const key = productId ? `id:${productId}` : `name:${name.toLowerCase()}`;
      if (key === 'name:') return;
      const entry = quantities.get(key) || { item, quantity: 0 };
      entry.quantity += direction * Math.max(0, Number.parseInt(item.qty ?? item.quantity, 10) || 0);
      if (direction > 0) entry.item = item;
      quantities.set(key, entry);
    });
  };

  addItems(previousItems, -1);
  addItems(updatedItems, 1);
  return [...quantities.values()]
    .filter(entry => entry.quantity !== 0)
    .map(entry => ({ item: entry.item, quantity: entry.quantity }));
}

function normalizeCustomerName(value) {
  return String(value || '').trim().toLowerCase();
}

function getTransactionCustomerIdentity(transaction = {}) {
  const customerId = transaction.customerId || transaction.customer?.id;
  if (customerId) return `id:${String(customerId)}`;

  const customerName = normalizeCustomerName(
    transaction.customerNameReal || transaction.customer?.name || transaction.customerName
  );
  return customerName ? `name:${customerName}` : '';
}

function findMatchingCustomer(customer, transaction, customers = []) {
  if (!customer || !transaction) return null;
  const transactionCustomerId = transaction.customerId || transaction.customer?.id;
  if (transactionCustomerId) {
    return customer.id && String(transactionCustomerId) === String(customer.id) ? customer : null;
  }

  const transactionName = normalizeCustomerName(transaction.customerNameReal || transaction.customer?.name || transaction.customerName);
  const customerName = normalizeCustomerName(customer.name);
  if (!transactionName || transactionName !== customerName) return null;

  const sameNameCustomers = customers.filter(candidate => normalizeCustomerName(candidate?.name) === transactionName);
  if (sameNameCustomers.length !== 1) return null;
  const onlyMatch = sameNameCustomers[0];
  return (customer.id && onlyMatch.id && String(customer.id) === String(onlyMatch.id)) || onlyMatch === customer
    ? customer
    : null;
}

function createCustomerIndexes(customers = []) {
  const customerById = new Map();
  const customerByName = new Map();

  (Array.isArray(customers) ? customers : []).forEach(customer => {
    if (!customer || typeof customer !== 'object') return;

    if (customer.id) {
      const id = String(customer.id);
      if (!customerById.has(id)) customerById.set(id, customer);
    }

    const name = normalizeCustomerName(customer.name);
    if (!name) return;
    const entry = customerByName.get(name);
    if (entry) {
      entry.count += 1;
    } else {
      customerByName.set(name, { customer, count: 1 });
    }
  });

  return {
    find(transaction = {}) {
      const customerId = transaction.customerId || transaction.customer?.id;
      if (customerId) return customerById.get(String(customerId)) || null;

      const name = normalizeCustomerName(
        transaction.customerNameReal || transaction.customer?.name || transaction.customerName
      );
      const entry = name ? customerByName.get(name) : null;
      return entry?.count === 1 ? entry.customer : null;
    }
  };
}

export function getTransactionsForCustomer(customer, customers = [], transactions = []) {
  const customerList = Array.isArray(customers) ? customers : [];
  const transactionList = Array.isArray(transactions) ? transactions : [];
  return transactionList.filter(transaction => findMatchingCustomer(customer, transaction, customerList));
}

export function calculateCustomerTotalPaid(customer, customers = [], transactions = []) {
  const customerTransactions = getTransactionsForCustomer(customer, customers, transactions);
  const invoicePaid = customerTransactions.reduce((sum, transaction) => {
    const total = Number(transaction.total ?? transaction.grandTotal ?? transaction.amount ?? 0) || 0;
    const recordedAmountPaid = transaction.amountPaid ?? transaction.totalPaid ?? transaction.paidAmount;
    const storedBalance = Number(transaction.balance);
    const amountPaid = recordedAmountPaid === undefined && Number.isFinite(storedBalance) && storedBalance < 0
      ? Math.max(0, Math.min(total, total + storedBalance))
      : calculateInvoicePaymentSummary(transaction, total).amountPaid;
    return sum + amountPaid;
  }, 0);
  const invoiceAdjustmentIds = new Set(customerTransactions.flatMap(transaction => [
    ...(Array.isArray(transaction.adjustments) ? transaction.adjustments : []),
    transaction.lastAdjustment
  ]).map(adjustment => adjustment?.id).filter(Boolean).map(String));
  const standaloneReceiptTotal = (Array.isArray(customer?.adjustments) ? customer.adjustments : [])
    .filter(adjustment => adjustment && adjustment.id && !invoiceAdjustmentIds.has(String(adjustment.id)))
    .reduce((sum, adjustment) => sum + Math.max(0, Number(adjustment.amount) || 0), 0);
  return invoicePaid + standaloneReceiptTotal;
}

export function reconcileCustomerTransactionReferences(customers = [], transactions = []) {
  const customerList = Array.isArray(customers) ? customers : [];
  const transactionList = Array.isArray(transactions) ? transactions : [];
  transactionList.forEach(transaction => {
    if (!transaction?.customerId || transaction.customerNameReal || transaction.customer?.name) return;
    const customer = customerList.find(candidate => candidate?.id && String(candidate.id) === String(transaction.customerId));
    if (!customer) return;
    transaction.customerNameReal = customer.name;
  });
}

function getDateKey(dateValue) {
  if (!dateValue) return null;
  const parsedDate = new Date(dateValue);
  if (!Number.isFinite(parsedDate.getTime())) return null;
  return `${parsedDate.getFullYear()}-${String(parsedDate.getMonth() + 1).padStart(2, '0')}-${String(parsedDate.getDate()).padStart(2, '0')}`;
}

function getRelevantAdjustments(transaction = {}, customer = null) {
  const transactionAdjustments = Array.isArray(transaction.adjustments) ? transaction.adjustments.filter(Boolean) : [];
  if (transactionAdjustments.length > 0) {
    return transactionAdjustments;
  }

  const fallbackAdjustment = transaction?.lastAdjustment && typeof transaction.lastAdjustment === 'object'
    ? [transaction.lastAdjustment]
    : [];

  return fallbackAdjustment;
}

function getRecordedAmountPaid(transaction = {}, total = 0) {
  const recordedAmount = transaction.amountPaid ?? transaction.totalPaid ?? transaction.paidAmount;
  if (recordedAmount !== undefined) return Number(recordedAmount) || 0;
  return getRelevantAdjustments(transaction).length > 0 ? 0 : total;
}

export function calculateInvoicePaymentSummary(transaction = {}, totalOverride = null) {
  const total = totalOverride === null ? Number(transaction.total || 0) : Number(totalOverride || 0);
  let amountPaid = getRecordedAmountPaid(transaction, total);
  const adjustments = getRelevantAdjustments(transaction);
  const adjustmentTotal = adjustments.reduce((sum, adjustment) => sum + (Number(adjustment?.amount) || 0), 0);
  const storedBalance = Number(transaction.balance);
  const storedBalanceChange = Number(transaction.balanceChange);
  let paymentIncludesAdjustments = transaction.adjustmentsAppliedToAmountPaid === true;
  if (amountPaid > total) {
    const originalBalance = Number.isFinite(storedBalanceChange) && storedBalanceChange < 0
      ? storedBalanceChange
      : storedBalance;
    if (Number.isFinite(originalBalance) && originalBalance < 0) {
      const balanceDerivedPaid = total + originalBalance;
      if (balanceDerivedPaid >= 0) {
        amountPaid = balanceDerivedPaid;
        paymentIncludesAdjustments = false;
      }
    }
  }
  const effectiveAmountPaid = Math.min(
    total,
    amountPaid + (paymentIncludesAdjustments ? 0 : adjustmentTotal)
  );

  return {
    total,
    amountPaid: effectiveAmountPaid,
    adjustmentTotal,
    balance: Math.min(0, effectiveAmountPaid - total)
  };
}

export function reverseLastInvoiceAdjustment(transaction = {}) {
  const sourceTransaction = transaction && typeof transaction === 'object' ? { ...transaction } : {};
  const adjustments = Array.isArray(sourceTransaction.adjustments) && sourceTransaction.adjustments.length > 0
    ? sourceTransaction.adjustments.filter(Boolean)
    : (sourceTransaction.lastAdjustment && typeof sourceTransaction.lastAdjustment === 'object' ? [sourceTransaction.lastAdjustment] : []);

  if (adjustments.length === 0) {
    return {
      reversed: false,
      removedAmount: 0,
      removedAdjustment: null,
      transaction: {
        ...sourceTransaction,
        adjustments: [],
        lastAdjustment: null,
        amountPaid: Number(sourceTransaction.amountPaid ?? 0) || 0,
        balance: Number(sourceTransaction.balance ?? 0) || 0
      }
    };
  }

  const lastAdjustment = adjustments[adjustments.length - 1];
  const removedAmount = Number(lastAdjustment?.amount) || 0;
  const remainingAdjustments = adjustments.slice(0, -1);

  const nextTransaction = {
    ...sourceTransaction,
    adjustments: remainingAdjustments,
    lastAdjustment: remainingAdjustments.length > 0 ? remainingAdjustments[remainingAdjustments.length - 1] : null,
    lastTransactionDate: remainingAdjustments.length > 0 ? remainingAdjustments[remainingAdjustments.length - 1].date || sourceTransaction.lastTransactionDate || null : null,
    adjustmentsAppliedToAmountPaid: remainingAdjustments.length > 0 ? Boolean(sourceTransaction.adjustmentsAppliedToAmountPaid) : false
  };

  if (sourceTransaction.adjustmentsAppliedToAmountPaid === true) {
    nextTransaction.amountPaid = Math.max(0, (Number(sourceTransaction.amountPaid) || 0) - removedAmount);
  } else {
    nextTransaction.amountPaid = Number(sourceTransaction.amountPaid) || 0;
  }

  nextTransaction.balance = Math.min(0, Number(nextTransaction.amountPaid || 0) - Number(sourceTransaction.total || 0));

  return {
    reversed: true,
    removedAmount,
    removedAdjustment: lastAdjustment,
    transaction: nextTransaction
  };
}

function getTransactionItemsSignature(transaction = {}) {
  const items = Array.isArray(transaction?.items) ? transaction.items : [];
  const normalizedItems = items
    .filter(Boolean)
    .map(item => {
      const name = typeof item?.name === 'string' ? item.name.trim().toLowerCase() : '';
      const qty = Number(item?.qty || 0);
      const price = Number(item?.price || item?.unitPrice || 0);
      const notes = typeof item?.notes === 'string' ? item.notes.trim().toLowerCase() : '';
      return `${name}|${qty}|${price}|${notes}`;
    })
    .sort()
    .join('~');

  return normalizedItems;
}

function getTransactionFallbackKey(transaction = {}) {
  const date = transaction.date;
  const total = Number(transaction.total || 0);
  const customer = getTransactionCustomerIdentity(transaction);
  const amountPaid = Number(transaction.amountPaid || transaction.amount || 0);
  const paymentMethod = typeof transaction.paymentMethod === 'string' ? transaction.paymentMethod.trim().toLowerCase() : '';
  const tableNo = typeof transaction.tableNo === 'string' ? transaction.tableNo.trim().toLowerCase() : '';
  const itemsSignature = getTransactionItemsSignature(transaction);

  if (date && customer && Number.isFinite(total)) {
    return `fallback:${String(date)}|${String(customer)}|${String(total)}|${String(amountPaid)}|${paymentMethod}|${tableNo}|${itemsSignature}`;
  }

  return '';
}

export function getTransactionDuplicateKey(transaction = {}) {
  if (!transaction || typeof transaction !== 'object') return '';

  const invoiceKey = normalizeInvoiceNumber(transaction.invoiceNumber);
  if (invoiceKey) {
    const customerIdentity = getTransactionCustomerIdentity(transaction);
    return `invoice:${invoiceKey}|customer:${customerIdentity || 'unknown'}`;
  }

  const id = transaction.id || transaction.recordId || transaction.transactionId;
  if (id) return `id:${String(id)}`;

  return getTransactionFallbackKey(transaction);
}

function getTransactionMatchKeys(transaction = {}) {
  if (!transaction || typeof transaction !== 'object') return [];

  const keys = [];
  const invoiceKey = normalizeInvoiceNumber(transaction.invoiceNumber);
  if (invoiceKey) {
    const customerIdentity = getTransactionCustomerIdentity(transaction);
    keys.push(`invoice:${invoiceKey}|customer:${customerIdentity || 'unknown'}`);
  }

  const id = transaction.id || transaction.recordId || transaction.transactionId;
  if (id) keys.push(`id:${String(id)}`);

  const fallbackKey = getTransactionFallbackKey(transaction);
  if (fallbackKey) keys.push(fallbackKey);

  return keys;
}

function createTransactionDeduplicator() {
  const deduped = [];
  const indexByMatchKey = new Map();
  const matchKeysByIndex = [];

  const add = transaction => {
    if (!transaction || typeof transaction !== 'object') return;

    const matchKeys = getTransactionMatchKeys(transaction);
    let existingIndex = -1;
    matchKeys.forEach(key => {
      const candidateIndex = indexByMatchKey.get(key);
      if (candidateIndex !== undefined && (existingIndex === -1 || candidateIndex < existingIndex)) {
        existingIndex = candidateIndex;
      }
    });

    if (existingIndex < 0) {
      deduped.push({ ...transaction, duplicateCount: 0 });
      const newIndex = deduped.length - 1;
      const newKeys = getTransactionMatchKeys(deduped[newIndex]);
      matchKeysByIndex[newIndex] = new Set(newKeys);
      newKeys.forEach(key => {
        if (!indexByMatchKey.has(key)) indexByMatchKey.set(key, newIndex);
      });
      return;
    }

    const currentRecord = deduped[existingIndex];
    const currentVersion = Number(transaction.version || 0);
    const existingVersion = Number(currentRecord.version || 0);
    const currentTime = Number(new Date(transaction.updatedAt || transaction.date || 0).getTime());
    const existingTime = Number(new Date(currentRecord.updatedAt || currentRecord.date || 0).getTime());
    const shouldReplace = currentVersion > existingVersion || (currentVersion === existingVersion && currentTime >= existingTime);
    const mergedRecord = shouldReplace ? { ...currentRecord, ...transaction } : { ...transaction, ...currentRecord };
    mergedRecord.duplicateCount = (currentRecord.duplicateCount || 0) + 1;
    deduped[existingIndex] = mergedRecord;
    matchKeysByIndex[existingIndex].forEach(key => {
      if (indexByMatchKey.get(key) === existingIndex) indexByMatchKey.delete(key);
    });
    const mergedKeys = getTransactionMatchKeys(mergedRecord);
    matchKeysByIndex[existingIndex] = new Set(mergedKeys);
    mergedKeys.forEach(key => {
      const mappedIndex = indexByMatchKey.get(key);
      if (mappedIndex === undefined || mappedIndex > existingIndex) {
        indexByMatchKey.set(key, existingIndex);
      }
    });
  };

  return {
    add,
    finish() {
      return deduped.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }
  };
}

export function deduplicateTransactions(transactions = []) {
  const source = Array.isArray(transactions) ? transactions : [];
  const deduplicator = createTransactionDeduplicator();
  source.forEach(deduplicator.add);
  return deduplicator.finish();
}

export async function deduplicateTransactionsInChunks(transactions = [], options = {}) {
  const source = Array.isArray(transactions) ? transactions : [];
  const chunkSize = Math.max(1, Math.floor(Number(options.chunkSize) || 500));
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false;
  const includeTransaction = typeof options.filter === 'function' ? options.filter : () => true;
  const yieldControl = typeof options.yieldControl === 'function'
    ? options.yieldControl
    : () => new Promise(resolve => setTimeout(resolve, 0));
  const deduplicator = createTransactionDeduplicator();

  for (let index = 0; index < source.length; index += 1) {
    if (shouldCancel()) return null;
    if (includeTransaction(source[index])) deduplicator.add(source[index]);
    if ((index + 1) % chunkSize === 0 && index + 1 < source.length) {
      await yieldControl();
    }
  }

  if (shouldCancel()) return null;
  return deduplicator.finish();
}

export function mergeTransactionsPreservingDuplicates(existingTransactions = [], incomingTransactions = []) {
  const merged = [];
  const indexByMatchKey = new Map();
  const mergeTransaction = transaction => {
    if (!transaction || !transaction.date) return;
    const transactionMatchKeys = getTransactionMatchKeys(transaction);
    let existingIndex = -1;
    transactionMatchKeys.forEach(key => {
      const candidateIndex = indexByMatchKey.get(key);
      if (candidateIndex !== undefined && (existingIndex < 0 || candidateIndex < existingIndex)) {
        existingIndex = candidateIndex;
      }
    });

    if (existingIndex >= 0) {
      const existingRecord = merged[existingIndex];
      const previousMatchKeys = new Set(getTransactionMatchKeys(existingRecord));
      const currentVersion = Number(transaction.version || 0);
      const existingVersion = Number(existingRecord.version || 0);
      const currentTime = Number(new Date(transaction.updatedAt || transaction.date || 0).getTime());
      const existingTime = Number(new Date(existingRecord.updatedAt || existingRecord.date || 0).getTime());
      const shouldReplace = currentVersion > existingVersion || (currentVersion === existingVersion && currentTime >= existingTime);

      merged[existingIndex] = shouldReplace
        ? { ...existingRecord, ...transaction }
        : { ...transaction, ...existingRecord };
      const mergedMatchKeys = getTransactionMatchKeys(merged[existingIndex]);
      const mergedMatchKeySet = new Set(mergedMatchKeys);
      previousMatchKeys.forEach(key => {
        if (!mergedMatchKeySet.has(key) && indexByMatchKey.get(key) === existingIndex) {
          indexByMatchKey.delete(key);
        }
      });
      mergedMatchKeys.forEach(key => {
        const mappedIndex = indexByMatchKey.get(key);
        if (mappedIndex === undefined || mappedIndex > existingIndex) {
          indexByMatchKey.set(key, existingIndex);
        }
      });
    } else {
      merged.push(transaction);
      const newIndex = merged.length - 1;
      transactionMatchKeys.forEach(key => {
        if (!indexByMatchKey.has(key)) indexByMatchKey.set(key, newIndex);
      });
    }
  };

  (Array.isArray(existingTransactions) ? existingTransactions : []).forEach(mergeTransaction);
  (Array.isArray(incomingTransactions) ? incomingTransactions : []).forEach(mergeTransaction);

  return deduplicateTransactions(merged);
}

export function retainTransactionsOutsideDateRange(transactions = [], startDate = null, endDate = null) {
  return (Array.isArray(transactions) ? transactions : []).filter(transaction => {
    if (!transaction || transaction.synced !== true) return true;
    const transactionDate = String(transaction.date || '').split('T')[0];
    if (!transactionDate) return true;
    return (startDate && transactionDate < startDate) || (endDate && transactionDate > endDate);
  });
}

export function filterInvoiceRowsByStatus(rows = [], status = 'all') {
  const invoiceRows = Array.isArray(rows) ? rows : [];
  const normalizedStatus = String(status || 'all').toLowerCase();

  if (normalizedStatus === 'pending') {
    return invoiceRows.filter(row => Number(row?.balance || 0) !== 0);
  }

  if (normalizedStatus === 'paid') {
    return invoiceRows.filter(row => Number(row?.balance || 0) === 0);
  }

  return invoiceRows;
}

export function filterInvoiceRowsBySalesBy(rows = [], salesBy = 'all') {
  const invoiceRows = Array.isArray(rows) ? rows : [];
  const normalizedSalesBy = String(salesBy || 'all').trim();
  if (!normalizedSalesBy || normalizedSalesBy.toLowerCase() === 'all') return invoiceRows;

  const normalizedTarget = normalizedSalesBy.toLowerCase();
  return invoiceRows.filter(row => {
    const transaction = row?.transaction || {};
    const salesByName = String(
      transaction.servedBy || transaction.staffName || transaction.cashier || transaction.createdByName || ''
    ).trim().toLowerCase();
    return salesByName === normalizedTarget;
  });
}

export function filterInvoiceRowsBySearch(rows = [], searchTerm = '') {
  const invoiceRows = Array.isArray(rows) ? rows : [];
  const normalizedTerm = String(searchTerm || '').trim().toLowerCase();
  if (!normalizedTerm) return invoiceRows;

  const customerNameMatches = invoiceRows.filter(row => {
    const customerName = String(row?.customer?.name || row?.customerName || '').trim().toLowerCase();
    return customerName.includes(normalizedTerm);
  });
  const exactCustomerMatches = customerNameMatches.filter(row => {
    const customerName = String(row?.customer?.name || row?.customerName || '').trim().toLowerCase();
    return customerName === normalizedTerm;
  });
  if (exactCustomerMatches.length > 0) return exactCustomerMatches;
  if (customerNameMatches.length > 0) return customerNameMatches;

  return invoiceRows.filter(row => {
    const transaction = row?.transaction || {};
    const searchableValues = [
      row?.customer?.name,
      row?.customerName,
      transaction.customerNameReal,
      transaction.customerName,
      row?.invoiceNumber,
      transaction.invoiceNumber,
      transaction.servedBy,
      transaction.staffName,
      transaction.cashier,
      transaction.createdByName
    ];
    return searchableValues.some(value => String(value || '').toLowerCase().includes(normalizedTerm));
  });
}

export function buildInvoiceListItems({ customers = [], transactions = [] } = {}) {
  const customerList = Array.isArray(customers) ? customers : [];
  const txList = Array.isArray(transactions) ? transactions : [];
  const customerIndexes = createCustomerIndexes(customerList);

  return txList
    .filter(tx => tx && (tx.invoiceNumber || tx.customerId || tx.customerNameReal || tx.customerName || tx.amountPaid !== undefined || tx.balance !== undefined))
    .map(transaction => {
      const customer = customerIndexes.find(transaction);
      const total = Number(transaction.total || 0);
      const paymentSummary = calculateInvoicePaymentSummary(transaction, total);
      const amountPaid = paymentSummary.amountPaid;
      const balance = paymentSummary.balance;

      const hasRealCustomer = Boolean(customer?.id);
      const hasRecordedCustomer = Boolean(transaction.customerId);
      const isDraft = String(transaction.orderStatus || transaction.status || '').toLowerCase() === 'draft';
      const shouldIncludeInvoice = isDraft || ((hasRealCustomer || hasRecordedCustomer) && (balance <= 0 || transaction.amountPaid !== undefined));
      if (!shouldIncludeInvoice) return null;

      const mergedAdjustments = getRelevantAdjustments(transaction, customer);
      const lastAdjustment = mergedAdjustments.length > 0 ? mergedAdjustments[mergedAdjustments.length - 1] : (transaction.lastAdjustment || null);

      const normalizedBalance = Number.isFinite(paymentSummary.balance) ? paymentSummary.balance : 0;
      const customerName = transaction.customerNameReal || transaction.customer?.name || customer?.name || transaction.customerName || 'Unknown Customer';
      const previewData = {
        date: transaction.date || new Date().toISOString(),
        customerName,
        customerNameReal: customerName,
        customerContact: transaction.customerContact || transaction.customerPhone || transaction.contact || transaction.customer?.contact || transaction.customer?.phone || customer?.contact || customer?.phone || customer?.mobile || '',
        customerAddress: transaction.customerAddress || transaction.address || transaction.customer?.address || customer?.address || '',
        tableNo: transaction.tableNo || 'Customer Account',
        items: Array.isArray(transaction.items) && transaction.items.length > 0
          ? transaction.items
          : [{ name: 'Account Summary', qty: 1, price: total, notes: 'Transaction summary' }],
        total,
        subtotal: transaction.subtotal !== undefined ? Number(transaction.subtotal) : total,
        tax: transaction.tax !== undefined ? Number(transaction.tax) : 0,
        deliveryFee: transaction.deliveryFee !== undefined ? Number(transaction.deliveryFee) : 0,
        ...(transaction.waterStation ? { waterStation: transaction.waterStation } : {}),
        discount: transaction.discount || { amount: 0 },
        receiptType: 'customerDebtInvoice',
        paymentMethod: transaction.paymentMethod || 'On Account',
        customerId: transaction.customerId || null,
        note: balance < 0
          ? `Outstanding balance due for ${transaction.customerNameReal || transaction.customerName || customer?.name || 'customer account'}`
          : `Invoice paid in full for ${transaction.customerNameReal || transaction.customerName || customer?.name || 'customer account'}`,
        amountPaid,
        balance: normalizedBalance,
        adjustmentsAppliedToAmountPaid: transaction.adjustmentsAppliedToAmountPaid === true,
        lastAdjustment,
        adjustments: mergedAdjustments,
        invoiceNumber: normalizeInvoiceNumber(transaction.invoiceNumber)
          || normalizeInvoiceNumber(customer?.invoiceNumber)
          || normalizeInvoiceNumber(customer?.lastInvoiceNumber)
          || 'INV-UNKNOWN'
      };

      return {
        id: transaction.id || transaction.recordId || transaction.date || transaction.invoiceNumber,
        date: transaction.date || new Date().toISOString(),
        customer,
        customerName: previewData.customerName,
        invoiceNumber: previewData.invoiceNumber,
        total,
        amountPaid,
        balance: normalizedBalance,
        paymentMethod: transaction.paymentMethod || 'On Account',
        previewData,
        transaction
      };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export function calculateTotalExpenses(expenses = []) {
  const expenseList = Array.isArray(expenses) ? expenses : [];
  return expenseList.reduce((sum, expense) => {
    if (!expense || typeof expense !== 'object') return sum;
    const amount = Number(expense.amount ?? expense.total ?? expense.cost ?? expense.value ?? 0);
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
}

export function calculatePurchaseAmount(qty = 0, cost = 0) {
  const parsedQty = Number(qty || 0);
  const parsedCost = Number(cost || 0);
  const safeQty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
  const safeCost = Number.isFinite(parsedCost) ? parsedCost : 0;
  return safeQty * safeCost;
}

export function summarizePurchaseImpact(purchases = []) {
  const purchaseList = Array.isArray(purchases) ? purchases : [];
  const totalPurchases = purchaseList.reduce((sum, purchase) => {
    const amount = Number(purchase?.amount ?? purchase?.purchaseAmount ?? purchase?.total ?? purchase?.cost ?? 0);
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);

  const internalRevenueDeduction = purchaseList.reduce((sum, purchase) => {
    const amount = Number(purchase?.amount ?? purchase?.purchaseAmount ?? purchase?.total ?? purchase?.cost ?? 0);
    if (!Number.isFinite(amount)) return sum;
    return sum + ((purchase?.purchaseSource === 'internal') ? amount : 0);
  }, 0);

  const serviceExpense = purchaseList.reduce((sum, purchase) => {
    const amount = Number(purchase?.amount ?? purchase?.purchaseAmount ?? purchase?.total ?? purchase?.cost ?? 0);
    if (!Number.isFinite(amount)) return sum;
    return sum + ((purchase?.purchaseType === 'service') ? amount : 0);
  }, 0);

  const stockValueIncrease = purchaseList.reduce((sum, purchase) => {
    const amount = Number(purchase?.amount ?? purchase?.purchaseAmount ?? purchase?.total ?? purchase?.cost ?? 0);
    if (!Number.isFinite(amount)) return sum;
    return sum + ((purchase?.purchaseType === 'stock') ? amount : 0);
  }, 0);

  return {
    totalPurchases,
    internalRevenueDeduction,
    serviceExpense,
    stockValueIncrease
  };
}

export function calculateTotalWastageLoss(records = []) {
  const sourceRecords = Array.isArray(records) ? records : [];
  return sourceRecords.reduce((sum, record) => {
    if (!record || typeof record !== 'object') return sum;
    const amount = Number(record.amount ?? record.total ?? record.cost ?? record.value ?? 0);
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
}

export async function summarizeDashboardListsInChunks(options = {}) {
  const lists = [
    Array.isArray(options.expenses) ? options.expenses : [],
    Array.isArray(options.purchases) ? options.purchases : [],
    Array.isArray(options.wastage) ? options.wastage : [],
    Array.isArray(options.adjustments) ? options.adjustments : []
  ];
  const chunkSize = Math.max(1, Math.floor(Number(options.chunkSize) || 500));
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false;
  const yieldControl = typeof options.yieldControl === 'function'
    ? options.yieldControl
    : () => new Promise(resolve => setTimeout(resolve, 0));
  const summary = {
    operatingExpenses: 0,
    totalPurchases: 0,
    internalRevenueDeduction: 0,
    serviceExpense: 0,
    stockValueIncrease: 0,
    totalWastageLoss: 0,
    filteredPurchasesTotal: 0,
    adjustedAmounts: 0
  };

  for (let listIndex = 0; listIndex < lists.length; listIndex += 1) {
    const records = lists[listIndex];
    for (let index = 0; index < records.length; index += 1) {
      if (shouldCancel()) return null;
      const record = records[index];
      if (record && typeof record === 'object') {
        if (listIndex === 0 || listIndex === 2) {
          const amount = Number(record.amount ?? record.total ?? record.cost ?? record.value ?? 0);
          if (Number.isFinite(amount)) {
            if (listIndex === 0) summary.operatingExpenses += amount;
            else summary.totalWastageLoss += amount;
          }
        } else if (listIndex === 1) {
          const amount = Number(record.amount ?? record.purchaseAmount ?? record.total ?? record.cost ?? 0);
          if (Number.isFinite(amount)) {
            summary.totalPurchases += amount;
            if (record.purchaseSource === 'internal') summary.internalRevenueDeduction += amount;
            if (record.purchaseType === 'service') summary.serviceExpense += amount;
            if (record.purchaseType === 'stock') summary.stockValueIncrease += amount;
          }
          const dashboardAmount = Number(
            record.purchaseAmount ?? record.amount ?? record.cost ?? record.totalCost ?? record.total ?? record.value ?? 0
          );
          if (Number.isFinite(dashboardAmount)) summary.filteredPurchasesTotal += dashboardAmount;
        } else {
          const amount = Number(record.amount || 0);
          if (Number.isFinite(amount)) summary.adjustedAmounts += amount;
        }
      }

      if ((index + 1) % chunkSize === 0 && index + 1 < records.length) await yieldControl();
    }
  }

  if (shouldCancel()) return null;
  return summary;
}

function createProductCostIndex(menu = []) {
  const costByProductName = new Map();
  (Array.isArray(menu) ? menu : []).forEach(dish => {
    if (dish && !costByProductName.has(dish.name)) {
      costByProductName.set(dish.name, Number(dish.costPrice || 0));
    }
  });
  return costByProductName;
}

function addDashboardRevenueTransaction(summary, transaction, costByProductName) {
  if (!transaction || typeof transaction !== 'object') return;

  const total = Number(transaction.total || 0);
  const paymentSummary = calculateInvoicePaymentSummary(transaction, total);
  const settledRevenue = Math.max(0, Math.min(total, total + paymentSummary.balance));
  const transactionCost = (Array.isArray(transaction.items) ? transaction.items : []).reduce((itemSum, item) => {
    const qty = Number(item?.qty || 0);
    const unitCost = costByProductName.get(item?.name) || 0;
    return itemSum + (unitCost * qty);
  }, 0);
  const costShare = total > 0 ? (settledRevenue / total) : 0;

  summary.totalRevenue += settledRevenue;
  summary.totalCost += transactionCost * costShare;
}

function finishDashboardRevenueMetrics(totals) {
  return { ...totals, netProfit: totals.totalRevenue - totals.totalCost };
}

export function calculateDashboardRevenueMetrics({ transactions = [], menu = [], productCostIndex = null } = {}) {
  const transactionList = Array.isArray(transactions) ? transactions : [];
  const costByProductName = productCostIndex instanceof Map ? productCostIndex : createProductCostIndex(menu);
  const totals = { totalRevenue: 0, totalCost: 0 };
  transactionList.forEach(transaction => addDashboardRevenueTransaction(totals, transaction, costByProductName));
  return finishDashboardRevenueMetrics(totals);
}

export async function calculateDashboardRevenueMetricsInChunks(options = {}) {
  const transactionList = Array.isArray(options.transactions) ? options.transactions : [];
  const costByProductName = options.productCostIndex instanceof Map
    ? options.productCostIndex
    : createProductCostIndex(options.menu);
  const chunkSize = Math.max(1, Math.floor(Number(options.chunkSize) || 500));
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false;
  const yieldControl = typeof options.yieldControl === 'function'
    ? options.yieldControl
    : () => new Promise(resolve => setTimeout(resolve, 0));
  const totals = { totalRevenue: 0, totalCost: 0 };

  for (let index = 0; index < transactionList.length; index += 1) {
    if (shouldCancel()) return null;
    addDashboardRevenueTransaction(totals, transactionList[index], costByProductName);
    if ((index + 1) % chunkSize === 0 && index + 1 < transactionList.length) await yieldControl();
  }

  if (shouldCancel()) return null;
  return finishDashboardRevenueMetrics(totals);
}

function createDashboardPaymentMethodAccumulator() {
  const getPaymentBucket = paymentMethod => {
    const normalizedMethod = typeof paymentMethod === 'string'
      ? paymentMethod.trim().toLowerCase()
      : '';

    if (normalizedMethod === 'cash') return 'cash';
    if (normalizedMethod.includes('digital')
      || normalizedMethod.includes('transfer')
      || normalizedMethod.includes('bank')
      || normalizedMethod.includes('card')
      || normalizedMethod.includes('debit')
      || normalizedMethod.includes('credit')
      || normalizedMethod.includes('mobile')
      || normalizedMethod.includes('momo')
      || normalizedMethod.includes('wallet')) return 'digital';
    return null;
  };

  const addPayment = (totals, paymentMethod, amount) => {
    const bucket = getPaymentBucket(paymentMethod);
    const paidAmount = Math.max(0, Number(amount) || 0);
    if (bucket) totals[bucket] += paidAmount;
  };

  const totals = { cash: 0, digital: 0 };
  const seenAdjustmentIds = new Set();
  const addAdjustment = adjustment => {
    if (!adjustment || typeof adjustment !== 'object') return;
    const adjustmentId = adjustment.id || adjustment.recordId;
    if (adjustmentId) {
      if (seenAdjustmentIds.has(String(adjustmentId))) return;
      seenAdjustmentIds.add(String(adjustmentId));
    }
    addPayment(totals, adjustment.method, adjustment.amount);
  };

  const addTransaction = transaction => {
    if (!transaction || typeof transaction !== 'object') return;

    const total = Number(transaction.total || 0);
    const paymentSummary = calculateInvoicePaymentSummary(transaction, total);
    const transactionAdjustments = Array.isArray(transaction.adjustments) && transaction.adjustments.length > 0
      ? transaction.adjustments.filter(Boolean)
      : (transaction.lastAdjustment ? [transaction.lastAdjustment] : []);
    const adjustmentTotal = transactionAdjustments.reduce((sum, adjustment) => sum + (Number(adjustment?.amount) || 0), 0);
    const basePaidAmount = Math.max(0, paymentSummary.amountPaid - adjustmentTotal);

    addPayment(totals, transaction.paymentMethod, basePaidAmount);
    transactionAdjustments.forEach(addAdjustment);
  };

  const addPurchase = purchase => {
    if (!purchase || purchase.purchaseSource !== 'internal') return;
    const bucket = getPaymentBucket(purchase.paymentMethod || 'Cash');
    if (!bucket) return;

    const amount = Number(purchase.purchaseAmount ?? purchase.amount ?? purchase.total ?? 0);
    if (Number.isFinite(amount)) totals[bucket] -= Math.max(0, amount);
  };

  return { totals, addTransaction, addAdjustment, addPurchase };
}

export function calculateDashboardPaymentMethodTotals({ transactions = [], adjustments = [], purchases = [] } = {}) {
  const accumulator = createDashboardPaymentMethodAccumulator();
  (Array.isArray(transactions) ? transactions : []).forEach(accumulator.addTransaction);
  (Array.isArray(adjustments) ? adjustments : []).forEach(accumulator.addAdjustment);
  (Array.isArray(purchases) ? purchases : []).forEach(accumulator.addPurchase);
  return accumulator.totals;
}

export async function calculateDashboardPaymentMethodTotalsInChunks(options = {}) {
  const transactionList = Array.isArray(options.transactions) ? options.transactions : [];
  const adjustmentList = Array.isArray(options.adjustments) ? options.adjustments : [];
  const purchaseList = Array.isArray(options.purchases) ? options.purchases : [];
  const chunkSize = Math.max(1, Math.floor(Number(options.chunkSize) || 500));
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false;
  const yieldControl = typeof options.yieldControl === 'function'
    ? options.yieldControl
    : () => new Promise(resolve => setTimeout(resolve, 0));
  const accumulator = createDashboardPaymentMethodAccumulator();

  for (const [records, addRecord] of [
    [transactionList, accumulator.addTransaction],
    [adjustmentList, accumulator.addAdjustment],
    [purchaseList, accumulator.addPurchase]
  ]) {
    for (let index = 0; index < records.length; index += 1) {
      if (shouldCancel()) return null;
      addRecord(records[index]);
      if ((index + 1) % chunkSize === 0 && index + 1 < records.length) await yieldControl();
    }
  }

  if (shouldCancel()) return null;
  return accumulator.totals;
}

export function calculateInternalFundsAvailability({
  transactions = [],
  adjustments = [],
  purchases = [],
  paymentMethod = 'Cash',
  now = new Date()
} = {}) {
  const normalizePaymentBucket = method => {
    const normalizedMethod = typeof method === 'string' ? method.trim().toLowerCase() : '';
    if (normalizedMethod === 'cash') return 'cash';
    if (normalizedMethod.includes('digital')
      || normalizedMethod.includes('transfer')
      || normalizedMethod.includes('bank')
      || normalizedMethod.includes('card')
      || normalizedMethod.includes('debit')
      || normalizedMethod.includes('credit')
      || normalizedMethod.includes('mobile')
      || normalizedMethod.includes('momo')
      || normalizedMethod.includes('wallet')) return 'digital';
    return null;
  };
  const requestedBucket = normalizePaymentBucket(paymentMethod);
  if (!requestedBucket) return { today: 0, month: 0, allTime: 0 };

  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const monthKey = todayKey.slice(0, 7);
  const values = { today: 0, month: 0, allTime: 0 };
  const add = (method, amount, dateValue, direction = 1) => {
    if (normalizePaymentBucket(method) !== requestedBucket) return;
    const value = Number(amount);
    if (!Number.isFinite(value)) return;
    const delta = value * direction;
    values.allTime += delta;
    if (!dateValue) return;
    const dateOnly = typeof dateValue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateValue);
    const date = dateValue instanceof Date
      ? dateValue
      : (typeof dateValue?.toDate === 'function' ? dateValue.toDate() : new Date(dateValue));
    if (Number.isNaN(date.getTime())) return;
    const dateKey = dateOnly
      ? dateValue
      : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    if (dateKey === todayKey) values.today += delta;
    if (dateKey.slice(0, 7) === monthKey) values.month += delta;
  };

  const transactionAdjustments = [];
  (Array.isArray(transactions) ? transactions : []).forEach(transaction => {
    if (!transaction || typeof transaction !== 'object') return;
    const saleDate = transaction.date || transaction.createdAt;
    const saleAdjustments = Array.isArray(transaction.adjustments) && transaction.adjustments.length > 0
      ? transaction.adjustments.filter(Boolean)
      : (transaction.lastAdjustment ? [transaction.lastAdjustment] : []);
    const adjustmentTotal = saleAdjustments.reduce((sum, adjustment) => sum + (Number(adjustment?.amount) || 0), 0);
    const paymentSummary = calculateInvoicePaymentSummary(transaction, Number(transaction.total || 0));
    add(transaction.paymentMethod, Math.max(0, paymentSummary.amountPaid - adjustmentTotal), saleDate);
    saleAdjustments.forEach(adjustment => {
      transactionAdjustments.push(adjustment);
      add(adjustment.method, adjustment.amount, adjustment.date || saleDate);
    });
  });

  const seenAdjustmentIds = new Set(transactionAdjustments
    .map(adjustment => adjustment?.id || adjustment?.recordId)
    .filter(Boolean)
    .map(String));
  (Array.isArray(adjustments) ? adjustments : []).forEach(adjustment => {
    if (!adjustment || typeof adjustment !== 'object') return;
    const id = adjustment.id || adjustment.recordId;
    if (id && seenAdjustmentIds.has(String(id))) return;
    if (id) seenAdjustmentIds.add(String(id));
    add(adjustment.method, adjustment.amount, adjustment.date);
  });

  (Array.isArray(purchases) ? purchases : []).forEach(purchase => {
    if (!purchase || purchase.purchaseSource !== 'internal') return;
    add(
      purchase.paymentMethod || 'Cash',
      Math.max(0, Number(purchase.purchaseAmount ?? purchase.amount ?? purchase.total ?? 0)),
      purchase.date || purchase.createdAt,
      -1
    );
  });

  return values;
}

export function summarizeDebtInvoices({ customers = [], transactions = [], invoiceRows: suppliedInvoiceRows = null } = {}) {
  const invoiceRows = Array.isArray(suppliedInvoiceRows)
    ? suppliedInvoiceRows
    : buildInvoiceListItems({ customers, transactions });
  const outstandingDebt = invoiceRows.reduce((sum, row) => {
    const balance = Number(row?.balance || 0);
    return sum + (balance < 0 ? Math.abs(balance) : 0);
  }, 0);
  const pendingInvoices = invoiceRows.filter(row => (Number(row?.balance || 0)) < 0).length;

  return { invoiceRows, outstandingDebt, pendingInvoices };
}

export async function summarizeDashboardInvoicesInChunks(options = {}) {
  const customers = Array.isArray(options.customers) ? options.customers : [];
  const transactions = Array.isArray(options.transactions) ? options.transactions : [];
  const chunkSize = Math.max(1, Math.floor(Number(options.chunkSize) || 500));
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false;
  const yieldControl = typeof options.yieldControl === 'function'
    ? options.yieldControl
    : () => new Promise(resolve => setTimeout(resolve, 0));
  const customerIndexes = createCustomerIndexes(customers);
  let totalInvoices = 0;
  let outstandingDebt = 0;
  let pendingInvoices = 0;

  for (let index = 0; index < transactions.length; index += 1) {
    if (shouldCancel()) return null;
    const transaction = transactions[index];
    if (!transaction || !(
      transaction.invoiceNumber
      || transaction.customerId
      || transaction.customerNameReal
      || transaction.customerName
      || transaction.amountPaid !== undefined
      || transaction.balance !== undefined
    )) continue;

    const customer = customerIndexes.find(transaction);
    const total = Number(transaction.total || 0);
    const balance = calculateInvoicePaymentSummary(transaction, total).balance;
    const hasRealCustomer = Boolean(customer?.id);
    const hasRecordedCustomer = Boolean(transaction.customerId);
    const isDraft = String(transaction.orderStatus || transaction.status || '').toLowerCase() === 'draft';
    const includeInvoice = isDraft || (
      (hasRealCustomer || hasRecordedCustomer)
      && (balance <= 0 || transaction.amountPaid !== undefined)
    );

    if (includeInvoice) {
      totalInvoices += 1;
      if (balance < 0) {
        outstandingDebt += Math.abs(balance);
        pendingInvoices += 1;
      }
    }

    if ((index + 1) % chunkSize === 0 && index + 1 < transactions.length) {
      await yieldControl();
    }
  }

  if (shouldCancel()) return null;
  return { totalInvoices, outstandingDebt, pendingInvoices };
}
