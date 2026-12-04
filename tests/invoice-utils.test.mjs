import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildInvoiceListItems, mergeTransactionsPreservingDuplicates, deduplicateTransactions, deduplicateTransactionsInChunks, getTransactionDuplicateKey, summarizeDebtInvoices, summarizeDashboardInvoicesInChunks, summarizeDashboardListsInChunks, filterInvoiceRowsByStatus, filterInvoiceRowsBySalesBy, filterInvoiceRowsBySearch, calculateTotalExpenses, calculateTotalWastageLoss, calculatePurchaseAmount, summarizePurchaseImpact, calculateDashboardRevenueMetrics, calculateDashboardRevenueMetricsInChunks, calculateInvoicePaymentSummary, calculateDashboardPaymentMethodTotals, calculateDashboardPaymentMethodTotalsInChunks, calculateInternalFundsAvailability, reverseLastInvoiceAdjustment, INVOICE_ROWS_PER_PAGE, paginateInvoiceItems, calculateInvoiceItemQuantityDeltas, retainTransactionsOutsideDateRange, getTransactionsForCustomer, calculateCustomerTotalPaid, reconcileCustomerTransactionReferences, isInvoiceVisibleToStaff } from '../invoice-utils.mjs';

test('invoice visibility restrictions match staff identifiers and preserve admin access', () => {
  const invoice = { hiddenFromStaffIds: ['staff-1'] };

  assert.equal(isInvoiceVisibleToStaff(invoice, 'STAFF-1'), false);
  assert.equal(isInvoiceVisibleToStaff(invoice, 'staff-2'), true);
  assert.equal(isInvoiceVisibleToStaff(invoice, '', true), true);
  assert.equal(isInvoiceVisibleToStaff(invoice, ''), false);
  assert.equal(isInvoiceVisibleToStaff({}), true);
});

test('customer transaction totals use stable ids and ignore ambiguous legacy names', () => {
  const customers = [{ id: 'cust-1', name: 'Alex' }, { id: 'cust-2', name: 'Alex' }];
  const transactions = [
    { customerId: 'cust-1', customerNameReal: 'Alex', total: 100, amountPaid: 60 },
    { customerName: 'Alex', total: 40, amountPaid: 40 },
    { customerId: 'deleted-customer', customerNameReal: 'Alex', total: 25, amountPaid: 25 }
  ];

  assert.deepEqual(getTransactionsForCustomer(customers[0], customers, transactions), [transactions[0]]);
  assert.equal(calculateCustomerTotalPaid(customers[0], customers, transactions), 60);
});

test('legacy name-only transactions match only a unique customer and totals include recorded adjustments', () => {
  const customer = { id: 'cust-unique', name: 'Morgan' };
  const transactions = [
    { customerName: 'Morgan', total: 100, amountPaid: 25, adjustments: [{ amount: 10 }] },
    { customerId: 'cust-unique', total: 80, amountPaid: 50 }
  ];

  assert.equal(calculateCustomerTotalPaid(customer, [customer], transactions), 85);
  assert.equal(calculateCustomerTotalPaid(customer, [customer, { id: 'cust-other', name: 'Morgan' }], transactions), 50);
});

test('customer paid totals use a stored debt balance when legacy invoices omit amount paid', () => {
  const customer = { id: 'cust-legacy', name: 'Taylor' };
  const transactions = [{ customerId: 'cust-legacy', total: 100, balance: -40 }];

  assert.equal(calculateCustomerTotalPaid(customer, [customer], transactions), 60);
});

test('customer lifetime paid includes standalone receipts but not duplicated invoice adjustments', () => {
  const customer = {
    id: 'cust-receipts',
    name: 'Sam',
    adjustments: [
      { id: 'receipt-1', amount: 25 },
      { id: 'invoice-payment-1', amount: 10 }
    ]
  };
  const transactions = [{
    customerId: 'cust-receipts',
    total: 100,
    amountPaid: 50,
    adjustments: [{ id: 'invoice-payment-1', amount: 10 }]
  }];

  assert.equal(calculateCustomerTotalPaid(customer, [customer], transactions), 85);
});

test('customer reference reconciliation preserves recorded invoice customer names', () => {
  const transaction = { customerId: 'deleted-customer', customerNameReal: 'Alex', customerName: 'Alex' };
  const linkedTransaction = { customerId: 'cust-1', customerNameReal: 'Old name', customerName: 'Old name' };
  const missingSnapshotTransaction = { customerId: 'cust-1' };

  reconcileCustomerTransactionReferences(
    [{ id: 'cust-1', name: 'Current name' }, { id: 'cust-2', name: 'Alex' }],
    [transaction, linkedTransaction, missingSnapshotTransaction]
  );

  assert.equal(transaction.customerId, 'deleted-customer');
  assert.equal(transaction.customerNameReal, 'Alex');
  assert.equal(linkedTransaction.customerNameReal, 'Old name');
  assert.equal(linkedTransaction.customerName, 'Old name');
  assert.equal(missingSnapshotTransaction.customerNameReal, 'Current name');
});

test('calculateInvoiceItemQuantityDeltas reconciles edited invoice quantities by product', () => {
  const deltas = calculateInvoiceItemQuantityDeltas(
    [
      { name: 'Item', qty: 100 },
      { name: 'Item', qty: 50 },
      { name: 'Removed', qty: 3 }
    ],
    [
      { name: 'Item', qty: 200 },
      { name: 'Item', qty: 25 },
      { name: 'Added', qty: 4 }
    ]
  );

  assert.deepEqual(deltas.map(({ item, quantity }) => [item.name, quantity]), [
    ['Item', 75],
    ['Removed', -3],
    ['Added', 4]
  ]);
});

test('A4 invoice total summary row uses green cell styling for all invoices', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.match(appSource, /tr\.grand\s*td\s*\{/i, 'A4 invoice total summary row should style the total cells directly so the green background appears on every invoice.');
  assert.match(appSource, /background:\s*linear-gradient\(135deg,#10b981,#059669\)/i, 'A4 invoice total summary row should use the green invoice total styling.');
});

test('optional customer company details are saved and included on receipt and A4 invoices', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const htmlSource = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  assert.match(htmlSource, /id="customerCompanyInput"[^>]*optional/i);
  assert.match(htmlSource, /<th\b[^>]*>Company<\/th>/);
  assert.doesNotMatch(htmlSource, /id="customerContactInput"/);
  assert.match(appSource, /companyName:\s*document\.getElementById\('customerCompanyInput'\)/);
  assert.match(appSource, /contact:\s*existingCustomer\?\.contact/);
  assert.match(appSource, /escapeHtml\(customer\.companyName \|\| ''\)/);
  assert.match(appSource, /linkedCustomer\?\.companyName/);
  assert.match(appSource, /customerCompanyLine/);
  assert.match(appSource, /safeCustomerCompany/);
});

test('tenant sales load all cloud cursor pages and render only expanded rows', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.match(appSource, /const TRANSACTION_CLOUD_PAGE_SIZE = 200/);
  assert.match(appSource, /startAfter\(transactionCloudPagination\.lastDocument\)/);
  assert.match(appSource, /constraints\.push\(limit\(TRANSACTION_CLOUD_PAGE_SIZE\)\)/);
  assert.match(appSource, /if \(!append && transactionCloudPagination\.hasMore\)\s*\{\s*setDashboardUpdating\(true\);\s*loadAllTransactionsFromCloud\(uid, generation\)/);
  assert.match(appSource, /loadTransactionsFromCloud\(uid, page\.startDate, page\.endDate, \{ append: true, background: true \}\)/);
  assert.match(appSource, /if \(!background\) \{\s*renderTransactions\(\);\s*if \(!transactionCloudPagination\.hasMore\) updateDashboard\(\);/);
  assert.match(appSource, /async function loadAllTransactionsFromCloud\(uid, generation\)/);
  assert.match(appSource, /sourceArray\.slice\(0, transactionVisibleRowCount\)/);
});

test('historical sales queries preserve cached records outside the requested range and pending sales', () => {
  const transactions = [
    { id: 'recent', date: '2026-10-09T10:00:00.000Z', synced: true },
    { id: 'in-range', date: '2026-10-05T10:00:00.000Z', synced: true },
    { id: 'older', date: '2026-09-20T10:00:00.000Z', synced: true },
    { id: 'pending', date: '2026-10-05T11:00:00.000Z', synced: false }
  ];

  assert.deepEqual(
    retainTransactionsOutsideDateRange(transactions, '2026-10-01', '2026-10-07').map(transaction => transaction.id),
    ['recent', 'older', 'pending']
  );
});

test('large product catalogs render in pages and precompute cart quantities once', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.match(appSource, /const PRODUCT_RENDER_PAGE_SIZE = 100/);
  assert.match(appSource, /productsForTable\.slice\(0, productTableVisibleRowCount\)/);
  assert.match(appSource, /totalInCartsByProduct\.set\(/);
});

test('dashboard calculations yield and cancel stale work while aggregating chart data in batches', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  assert.match(appSource, /async function getFilteredDashboardTransactions\(generation\)/);
  assert.match(appSource, /deduplicateTransactionsInChunks\(source, \{[\s\S]*?shouldCancel: \(\) => generation !== dashboardUpdateGeneration/);
  assert.match(appSource, /async function getDashboardChartData\(sourceTransactions, sourceMenu, generation\)/);
  assert.match(appSource, /async function updateDashboard\(generation = \+\+dashboardUpdateGeneration\)/);
  assert.match(appSource, /calculateDashboardRevenueMetricsInChunks\(/);
  assert.match(appSource, /calculateDashboardPaymentMethodTotalsInChunks\(/);
  assert.match(appSource, /summarizeDashboardInvoicesInChunks\(/);
  assert.match(appSource, /function markAppDataReady\(\)/);
  assert.match(appSource, /dashboardLastSectionReadyDurationMs = performance\.now\(\) - sectionReadyStartedAt/);
  assert.match(indexHtml, /id="networkHealthSyncQueue"/);
  assert.doesNotMatch(indexHtml, /id="networkHealthUplink"/);
  assert.match(indexHtml, /id="deviceHealthStorage"/);
  assert.match(indexHtml, /id="appHealthReady"/);
  assert.match(indexHtml, /id="appHealthSectionReady"/);
  assert.match(indexHtml, /id="appHealthTransactions"/);
  assert.match(indexHtml, /id="appHealthProducts"/);
});

test('Shop paginates the filtered product catalog and exposes page-size controls', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  assert.match(indexHtml, /id="menuPageSize"/);
  assert.match(indexHtml, /id="menuPreviousPage"/);
  assert.match(indexHtml, /id="menuNextPage"/);
  assert.ok(indexHtml.indexOf('id="menuCategories"') < indexHtml.indexOf('class="menu-pagination-controls"'));
  assert.match(appSource, /const MENU_PAGE_SIZE_OPTIONS = \[10, 25, 50, 100\]/);
  assert.match(appSource, /filteredMenu\.slice\(pageStartIndex, pageEndIndex\)/);
  assert.match(appSource, /window\.setMenuPageSize = setMenuPageSize/);
});

test('invoice adjustment prompt records the selected adjustment date', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const adjustmentPrompt = appSource.slice(
    appSource.indexOf('async function showInvoiceAdjustmentPrompt'),
    appSource.indexOf('function toggleCustomerAdjustmentPanel')
  );

  assert.match(adjustmentPrompt, /<input id="adjDateInput"[^>]+type="date"/);
  assert.match(adjustmentPrompt, /class="invoice-adjustment-stepper"/);
  assert.match(adjustmentPrompt, /<div class="invoice-adjustment-panel" data-adjustment-panel="1">/);
  assert.match(adjustmentPrompt, /class="invoice-adjustment-progress"/);
  assert.match(adjustmentPrompt, /marker\.textContent = isComplete \? '✓'/);
  assert.match(adjustmentPrompt, /const updateConfirmButton = \(\) => \{\s*confirmBtn\.disabled = false;/);
  assert.doesNotMatch(adjustmentPrompt, /Choose a payment method below, then enter the adjustment amount\./);
  assert.match(adjustmentPrompt, /adjustmentDateInput\.value = getLocalDateInputValue\(\)/);
  assert.match(adjustmentPrompt, /date: new Date\(adjustmentDateInput\.value\)\.toISOString\(\)/);
});

test('receipt preview actions have separate visual treatments', () => {
  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const styleSource = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

  assert.match(indexHtml, /class="receipt-modal-controls"/);
  assert.doesNotMatch(indexHtml, /receiptInvoiceDateTime|Save date/);
  assert.match(indexHtml, /class="btn receipt-action-btn save-pdf-btn"/);
  assert.match(indexHtml, /class="btn receipt-action-btn close-modal-btn"/);
  assert.match(styleSource, /#receiptModal \.receipt-actions/);
  assert.match(styleSource, /display: flex;\s*flex-wrap: wrap !important;/);
  assert.match(styleSource, /#receiptModal \.receipt-actions > \.receipt-action-btn\s*\{[^}]*flex: 0 1 auto;/s);
  assert.match(styleSource, /\.receipt-modal-controls\s*\{[^}]*background:/s);
});

test('product cloud sync hydrates in pages and uses a bounded realtime change feed', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const indexConfig = JSON.parse(fs.readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8'));

  assert.match(appSource, /const PRODUCT_CLOUD_PAGE_SIZE = 200/);
  assert.match(appSource, /function setupPagedProductSync\(uid\)/);
  assert.match(appSource, /collectionConfigs\.filter\(config => config\.collectionName !== 'products'\)/);
  assert.match(appSource, /limit\(PRODUCT_CLOUD_PAGE_SIZE\)/);
  assert.match(appSource, /enqueueSync: false,[\s\S]*?saveState\('activeOrders'/);
  const productHydration = appSource.slice(
    appSource.indexOf('async function hydrateProductsInPages'),
    appSource.indexOf('async function applyLiveProductSnapshot')
  );
  assert.match(productHydration, /document\.getElementById\('menuTab'\)\?\.classList\.contains\('active'\)/);
  assert.doesNotMatch(productHydration, /renderDishesTable\(\)|renderStockListTable\(\)|renderInventoryReport\(\)/);
  assert.ok(Array.isArray(indexConfig.indexes));
});

test('paginateInvoiceItems uses one shared thirty-row A4 page limit', () => {
  const items = Array.from({ length: 61 }, (_, index) => ({ id: index + 1 }));

  assert.equal(INVOICE_ROWS_PER_PAGE, 30);
  assert.deepEqual(paginateInvoiceItems(items).map(page => page.length), [30, 30, 1]);
  assert.deepEqual(paginateInvoiceItems(items.slice(0, 30)).map(page => page.length), [30]);
  assert.deepEqual(paginateInvoiceItems([]), [[]]);
});

test('filterInvoiceRowsByStatus separates paid and pending invoices', () => {
  const rows = [
    { balance: -50 },
    { balance: 0 },
    { balance: 25 }
  ];

  assert.deepEqual(filterInvoiceRowsByStatus(rows, 'pending').map(row => row.balance), [-50, 25]);
  assert.deepEqual(filterInvoiceRowsByStatus(rows, 'paid').map(row => row.balance), [0]);
  assert.deepEqual(filterInvoiceRowsByStatus(rows, 'all').map(row => row.balance), [-50, 0, 25]);
});

test('filterInvoiceRowsBySalesBy keeps only rows from the selected sales staff', () => {
  const rows = [
    { balance: 0, transaction: { servedBy: 'Alice' } },
    { balance: 0, transaction: { servedBy: 'Bob' } },
    { balance: 0, transaction: { servedBy: 'Alice' } }
  ];

  assert.deepEqual(filterInvoiceRowsBySalesBy(rows, 'Alice').map(row => row.transaction.servedBy), ['Alice', 'Alice']);
  assert.deepEqual(filterInvoiceRowsBySalesBy(rows, 'all').map(row => row.transaction.servedBy), ['Alice', 'Bob', 'Alice']);
  assert.deepEqual(filterInvoiceRowsBySalesBy(rows, 'Charlie').map(row => row.transaction.servedBy), []);
});

test('filterInvoiceRowsBySearch matches customer, served-by, and invoice number', () => {
  const rows = [
    { customerName: 'Alice Smith', invoiceNumber: 'INV-101', transaction: { servedBy: 'Jordan Lee' } },
    { customerName: 'Morgan Chen', invoiceNumber: 'INV-202', transaction: { servedBy: 'Taylor Reed' } }
  ];

  assert.deepEqual(filterInvoiceRowsBySearch(rows, 'ALICE'), [rows[0]]);
  assert.deepEqual(filterInvoiceRowsBySearch(rows, 'jordan'), [rows[0]]);
  assert.deepEqual(filterInvoiceRowsBySearch(rows, 'inv-202'), [rows[1]]);
  assert.deepEqual(filterInvoiceRowsBySearch(rows, 'unknown'), []);
  assert.deepEqual(filterInvoiceRowsBySearch(rows, ''), rows);
});

test('filterInvoiceRowsBySearch prioritizes the exact customer and excludes cross-field matches', () => {
  const rows = [
    { customer: { id: 'customer-1', name: 'Alex Smith' }, customerName: 'Alex Smith', invoiceNumber: 'INV-101' },
    { customer: { id: 'customer-2', name: 'Morgan Lee' }, customerName: 'Morgan Lee', invoiceNumber: 'Alex Smith-202', transaction: { servedBy: 'Alex Smith' } },
    { customer: { id: 'customer-1', name: 'Alex Smith' }, customerName: 'Alex Smith', invoiceNumber: 'INV-102' }
  ];

  assert.deepEqual(filterInvoiceRowsBySearch(rows, 'Alex Smith'), [rows[0], rows[2]]);
  assert.deepEqual(filterInvoiceRowsBySearch(rows, 'Alex'), [rows[0], rows[2]]);
});

test('buildInvoiceListItems keeps separate debt transactions for the same customer', () => {
  const customer = {
    id: 'cust-1',
    name: 'Alice',
    balance: -150,
    lastTransactionDate: '2024-10-02T10:00:00.000Z'
  };

  const transactions = [
    {
      id: 'tx-1',
      date: '2024-10-01T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-001',
      total: 100,
      amountPaid: 50
    },
    {
      id: 'tx-2',
      date: '2024-10-02T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-002',
      total: 80,
      amountPaid: 0
    }
  ];

  const rows = buildInvoiceListItems({ customers: [customer], transactions });

  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.invoiceNumber).sort(), ['INV-001', 'INV-002']);
  assert.equal(rows[0].customer.id, 'cust-1');
  assert.deepEqual(rows.map(row => row.balance).sort((a, b) => a - b), [-80, -50]);
});

test('buildInvoiceListItems preserves an invoice after its customer is deleted without attaching it to a same-name customer', () => {
  const customer = { id: 'new-customer', name: 'Alex' };
  const transactions = [{
    id: 'old-sale',
    customerId: 'old-customer',
    customerNameReal: 'Alex',
    total: 100,
    amountPaid: 0
  }];

  const rows = buildInvoiceListItems({ customers: [customer], transactions });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].customer, null);
  assert.equal(rows[0].customerName, 'Alex');
  assert.equal(rows[0].previewData.customerId, 'old-customer');
});

test('buildInvoiceListItems displays saved customer details instead of changed customer records', () => {
  const rows = buildInvoiceListItems({
    customers: [{ id: 'cust-1', name: 'New Name', contact: 'new phone', address: 'New address' }],
    transactions: [{
      id: 'tx-1',
      customerId: 'cust-1',
      customerNameReal: 'Invoice-time Name',
      customerContact: 'invoice-time phone',
      customerAddress: 'Invoice-time address',
      total: 100,
      amountPaid: 0
    }]
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].customerName, 'Invoice-time Name');
  assert.equal(rows[0].previewData.customerContact, 'invoice-time phone');
  assert.equal(rows[0].previewData.customerAddress, 'Invoice-time address');
});

test('buildInvoiceListItems includes fully paid account invoices even without an invoice number', () => {
  const customer = {
    id: 'cust-2',
    name: 'Bob',
    balance: 0,
    lastTransactionDate: '2024-10-03T10:00:00.000Z'
  };

  const transactions = [
    {
      id: 'tx-3',
      date: '2024-10-03T10:00:00.000Z',
      customerId: 'cust-2',
      customerNameReal: 'Bob',
      total: 120,
      amountPaid: 120,
      paymentMethod: 'On Account'
    }
  ];

  const rows = buildInvoiceListItems({ customers: [customer], transactions });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].invoiceNumber, 'INV-UNKNOWN');
  assert.equal(rows[0].balance, 0);
});

test('buildInvoiceListItems applies each adjustment once to the outstanding balance', () => {
  const [row] = buildInvoiceListItems({
    customers: [{ id: 'cust-adjusted', name: 'Dana' }],
    transactions: [{
      id: 'tx-adjusted',
      date: '2024-10-01T10:00:00.000Z',
      customerId: 'cust-adjusted',
      customerNameReal: 'Dana',
      total: 300000,
      amountPaid: 0,
      adjustments: [{ amount: 100000, date: '2024-10-02T10:00:00.000Z' }]
    }]
  });

  assert.equal(row.amountPaid, 100000);
  assert.equal(row.balance, -200000);
});

test('buildInvoiceListItems keeps a partially adjusted invoice balance when amountPaid is missing', () => {
  const [row] = buildInvoiceListItems({
    customers: [{ id: 'cust-legacy-adjusted', name: 'Evan' }],
    transactions: [{
      id: 'tx-legacy-adjusted',
      date: '2024-10-01T10:00:00.000Z',
      customerId: 'cust-legacy-adjusted',
      customerNameReal: 'Evan',
      total: 300000,
      adjustments: [{ amount: 150000, date: '2024-10-02T10:00:00.000Z' }]
    }]
  });

  assert.equal(row.amountPaid, 150000);
  assert.equal(row.balance, -150000);
});

test('calculateInvoicePaymentSummary adds adjustments to the recorded paid amount', () => {
  const summary = calculateInvoicePaymentSummary({
    total: 300000,
    amountPaid: 150000,
    balance: 0,
    adjustments: [{ amount: 150000 }]
  });

  assert.equal(summary.amountPaid, 300000);
  assert.equal(summary.balance, 0);
});

test('calculateInvoicePaymentSummary recalculates stale paid and balance values', () => {
  const summary = calculateInvoicePaymentSummary({
    total: 300000,
    amountPaid: 150000,
    balance: -150000,
    adjustments: [{ amount: 50000 }]
  });

  assert.equal(summary.amountPaid, 200000);
  assert.equal(summary.balance, -100000);
});

test('calculateInvoicePaymentSummary does not double-count adjustments saved in paid amount', () => {
  const summary = calculateInvoicePaymentSummary({
    total: 300000,
    amountPaid: 200000,
    balance: -100000,
    adjustmentsAppliedToAmountPaid: true,
    adjustments: [{ amount: 50000 }]
  });

  assert.equal(summary.amountPaid, 200000);
  assert.equal(summary.balance, -100000);
});

test('reverseLastInvoiceAdjustment removes only the latest invoice adjustment and restores the balance', () => {
  const transaction = {
    id: 'tx-reverse',
    date: '2024-10-01T10:00:00.000Z',
    customerId: 'cust-reverse',
    customerNameReal: 'Reverse Customer',
    total: 300000,
    amountPaid: 300000,
    balance: 0,
    adjustmentsAppliedToAmountPaid: true,
    adjustments: [
      { id: 'adj-1', amount: 100000, date: '2024-10-02T10:00:00.000Z', method: 'Cash' },
      { id: 'adj-2', amount: 50000, date: '2024-10-03T10:00:00.000Z', method: 'Card' }
    ]
  };

  const result = reverseLastInvoiceAdjustment(transaction);

  assert.equal(result.removedAmount, 50000);
  assert.equal(result.transaction.amountPaid, 250000);
  assert.equal(result.transaction.balance, -50000);
  assert.deepEqual(result.transaction.adjustments.map(entry => entry.amount), [100000]);
  assert.equal(result.transaction.lastAdjustment.amount, 100000);
});

test('buildInvoiceListItems preserves payment state for invoice previews', () => {
  const [row] = buildInvoiceListItems({
    customers: [{ id: 'cust-preview', name: 'Preview Customer' }],
    transactions: [{
      id: 'tx-preview',
      date: '2024-10-01T10:00:00.000Z',
      customerId: 'cust-preview',
      customerNameReal: 'Preview Customer',
      total: 300000,
      amountPaid: 200000,
      balance: -100000,
      adjustmentsAppliedToAmountPaid: true,
      adjustments: [{ amount: 50000 }]
    }]
  });

  assert.equal(row.amountPaid, 200000);
  assert.equal(row.previewData.amountPaid, 200000);
  assert.equal(row.previewData.adjustmentsAppliedToAmountPaid, true);
});

test('buildInvoiceListItems preserves Water Station sale details for invoice previews', () => {
  const waterStation = {
    volumeLitres: 20,
    containersIssued: 1,
    containersReturned: 0,
    isDelivery: false
  };
  const [row] = buildInvoiceListItems({
    customers: [{ id: 'cust-water', name: 'Water Customer' }],
    transactions: [{
      id: 'tx-water',
      date: '2026-11-29T10:00:00.000Z',
      customerId: 'cust-water',
      customerNameReal: 'Water Customer',
      total: 25000,
      amountPaid: 0,
      balance: -25000,
      waterStation
    }]
  });

  assert.deepEqual(row.previewData.waterStation, waterStation);
});

test('calculateInvoicePaymentSummary repairs an overpaid stale invoice using its stored balance', () => {
  const summary = calculateInvoicePaymentSummary({
    total: 300000,
    amountPaid: 395000,
    balance: -150000,
    adjustments: [{ amount: 50000 }]
  });

  assert.equal(summary.amountPaid, 200000);
  assert.equal(summary.balance, -100000);
});

test('calculateInvoicePaymentSummary repairs an overwritten paid value using balance change', () => {
  const summary = calculateInvoicePaymentSummary({
    total: 300000,
    amountPaid: 395000,
    balance: 0,
    balanceChange: -150000,
    adjustmentsAppliedToAmountPaid: true,
    adjustments: [{ amount: 50000 }]
  });

  assert.equal(summary.amountPaid, 200000);
  assert.equal(summary.balance, -100000);
});

test('calculateInvoicePaymentSummary never displays paid above the invoice total', () => {
  const summary = calculateInvoicePaymentSummary({
    total: 300000,
    amountPaid: 395000,
    adjustments: [{ amount: 50000 }]
  });

  assert.equal(summary.amountPaid, 300000);
  assert.equal(summary.balance, 0);
});

test('calculateInvoicePaymentSummary includes a new adjustment in paid and balance values', () => {
  const summary = calculateInvoicePaymentSummary({
    total: 300000,
    amountPaid: 0,
    balance: -200000,
    adjustments: [{ amount: 100000 }]
  });

  assert.equal(summary.amountPaid, 100000);
  assert.equal(summary.balance, -200000);
});

test('calculateTotalExpenses sums expense records with flexible amount fields', () => {
  const expenses = [
    { amount: 15 },
    { total: 25 },
    { cost: 10 },
    { amount: '7.50' },
    { note: 'skip me' },
    null,
    { amount: -5 }
  ];

  assert.equal(calculateTotalExpenses(expenses), 52.5);
});

test('calculateTotalWastageLoss sums wastage records with flexible amount fields', () => {
  const wastage = [
    { amount: 12 },
    { total: 18 },
    { cost: 7 },
    { amount: '5.50' },
    { note: 'skip me' },
    null,
    { amount: -3 }
  ];

  assert.equal(calculateTotalWastageLoss(wastage), 39.5);
});

test('calculatePurchaseAmount uses quantity and unit cost to compute the total purchase value', () => {
  assert.equal(calculatePurchaseAmount(4, 2.5), 10);
  assert.equal(calculatePurchaseAmount(0, 5), 5);
  assert.equal(calculatePurchaseAmount('3', '1.25'), 3.75);
});

test('calculateDashboardRevenueMetrics excludes outstanding balances from dashboard revenue and profit', () => {
  const menu = [
    { name: 'Burger', costPrice: 5 }
  ];

  const transactions = [
    {
      date: '2024-10-01T10:00:00.000Z',
      total: 100,
      amountPaid: 40,
      balance: -60,
      items: [{ name: 'Burger', qty: 1, price: 100 }]
    },
    {
      date: '2024-10-02T10:00:00.000Z',
      total: 80,
      amountPaid: 80,
      balance: 0,
      items: [{ name: 'Burger', qty: 1, price: 80 }]
    }
  ];

  const summary = calculateDashboardRevenueMetrics({ transactions, menu });

  assert.equal(summary.totalRevenue, 120);
  assert.equal(summary.totalCost, 7);
  assert.equal(summary.netProfit, 113);
});

test('calculateDashboardRevenueMetrics includes adjustments in settled revenue once', () => {
  const summary = calculateDashboardRevenueMetrics({
    transactions: [{
      total: 300000,
      amountPaid: 0,
      adjustments: [{ amount: 100000 }]
    }]
  });

  assert.equal(summary.totalRevenue, 100000);
});

test('chunked dashboard revenue metrics match synchronous totals and stop when cancelled', async () => {
  const options = {
    menu: [{ name: 'Coffee', costPrice: 3 }],
    transactions: [
      { total: 20, amountPaid: 10, items: [{ name: 'Coffee', qty: 2 }] },
      { total: 15, amountPaid: 15, items: [{ name: 'Coffee', qty: 1 }] }
    ]
  };
  let yields = 0;
  const summary = await calculateDashboardRevenueMetricsInChunks({
    ...options,
    chunkSize: 1,
    yieldControl: async () => { yields += 1; }
  });

  assert.deepEqual(summary, calculateDashboardRevenueMetrics(options));
  assert.ok(yields > 0);
  assert.equal(await calculateDashboardRevenueMetricsInChunks({
    ...options,
    shouldCancel: () => true
  }), null);
});

test('dashboard revenue metrics resolve product costs from an index and keep the first matching product', () => {
  const summary = calculateDashboardRevenueMetrics({
    menu: [
      { name: 'Coffee', costPrice: 3 },
      { name: 'Coffee', costPrice: 9 }
    ],
    transactions: [{
      total: 20,
      amountPaid: 20,
      items: [{ name: 'Coffee', qty: 2 }]
    }]
  });

  assert.equal(summary.totalCost, 6);
});

test('calculateDashboardPaymentMethodTotals separates cash and digital collections using settled payment data', () => {
  const summary = calculateDashboardPaymentMethodTotals({
    transactions: [
      {
        total: 100,
        amountPaid: 100,
        paymentMethod: 'Cash'
      },
      {
        total: 200,
        amountPaid: 120,
        paymentMethod: 'Mobile Payment',
        balance: -80
      },
      {
        total: 150,
        amountPaid: 0,
        paymentMethod: 'On Account'
      },
      {
        total: 75,
        amountPaid: 75,
        paymentMethod: 'Card'
      }
    ]
  });

  assert.equal(summary.cash, 100);
  assert.equal(summary.digital, 195);
});

test('calculateDashboardPaymentMethodTotals deducts internal purchases by payment mode only', () => {
  const summary = calculateDashboardPaymentMethodTotals({
    transactions: [
      { total: 100, amountPaid: 100, paymentMethod: 'Cash' },
      { total: 200, amountPaid: 200, paymentMethod: 'Digital Pay' }
    ],
    purchases: [
      { purchaseSource: 'internal', paymentMethod: 'Cash', purchaseAmount: 25 },
      { purchaseSource: 'internal', paymentMethod: 'Digital Pay', purchaseAmount: 40 },
      { purchaseSource: 'internal', purchaseAmount: 5 },
      { purchaseSource: 'external', paymentMethod: 'Cash', purchaseAmount: 15 }
    ]
  });

  assert.equal(summary.cash, 70);
  assert.equal(summary.digital, 160);
});

test('calculateInternalFundsAvailability returns net daily, month-to-date, and lifetime funds by payment mode', () => {
  const availability = calculateInternalFundsAvailability({
    now: new Date('2026-10-20T12:00:00'),
    paymentMethod: 'Cash',
    transactions: [
      { date: '2026-10-20T09:00:00', total: 100, amountPaid: 100, paymentMethod: 'Cash' },
      { date: '2026-10-05T09:00:00', total: 200, amountPaid: 200, paymentMethod: 'Cash' },
      { date: '2026-09-10T09:00:00', total: 300, amountPaid: 300, paymentMethod: 'Cash' }
    ],
    adjustments: [{ id: 'customer-payment-1', date: '2026-10-20T10:00:00', amount: 40, method: 'Cash' }],
    purchases: [
      { date: '2026-10-20', purchaseSource: 'internal', paymentMethod: 'Cash', purchaseAmount: 20 },
      { date: '2026-10-06', purchaseSource: 'internal', paymentMethod: 'Cash', purchaseAmount: 50 },
      { date: '2026-09-11', purchaseSource: 'internal', paymentMethod: 'Cash', purchaseAmount: 60 },
      { date: '2026-10-20', purchaseSource: 'internal', paymentMethod: 'Digital Pay', purchaseAmount: 500 },
      { date: '2026-10-20', purchaseSource: 'external', paymentMethod: 'Cash', purchaseAmount: 500 }
    ]
  });

  assert.deepEqual(availability, { today: 120, month: 270, allTime: 510 });
});

test('calculateInternalFundsAvailability dates adjustments on their receipt date', () => {
  const availability = calculateInternalFundsAvailability({
    now: new Date('2026-10-20T12:00:00'),
    paymentMethod: 'Digital Pay',
    transactions: [{
      date: '2026-09-30T09:00:00',
      total: 100,
      amountPaid: 50,
      adjustmentsAppliedToAmountPaid: true,
      adjustments: [{ id: 'tx-adjustment-1', date: '2026-10-20T10:00:00', amount: 50, method: 'Mobile Money' }]
    }],
    adjustments: [
      { id: 'tx-adjustment-1', date: '2026-10-20T10:00:00', amount: 50, method: 'Mobile Money' },
      { id: 'customer-adjustment-1', date: '2026-10-01T10:00:00', amount: 20, method: 'Card' }
    ],
    purchases: []
  });

  assert.deepEqual(availability, { today: 50, month: 70, allTime: 70 });
});

test('calculateDashboardPaymentMethodTotals assigns transaction adjustments to their own payment method', () => {
  const summary = calculateDashboardPaymentMethodTotals({
    transactions: [{
      total: 200,
      amountPaid: 75,
      paymentMethod: 'On Account',
      adjustments: [{ id: 'mobile-adjustment', amount: 125, method: 'Mobile Money' }]
    }]
  });

  assert.equal(summary.cash, 0);
  assert.equal(summary.digital, 125);
});

test('calculateDashboardPaymentMethodTotals counts debit and credit card adjustments as digital payments', () => {
  const summary = calculateDashboardPaymentMethodTotals({
    adjustments: [
      { id: 'debit-adjustment', amount: 80, method: 'Debit Card' },
      { id: 'credit-adjustment', amount: 120, method: 'Credit Card' }
    ]
  });

  assert.equal(summary.cash, 0);
  assert.equal(summary.digital, 200);
});

test('calculateDashboardPaymentMethodTotals includes filtered customer adjustments without double-counting transaction adjustments', () => {
  const transactionAdjustment = { id: 'cash-adjustment', amount: 40, method: 'Cash' };
  const summary = calculateDashboardPaymentMethodTotals({
    transactions: [{
      total: 100,
      amountPaid: 100,
      paymentMethod: 'On Account',
      adjustmentsAppliedToAmountPaid: true,
      adjustments: [transactionAdjustment]
    }],
    adjustments: [
      transactionAdjustment,
      { id: 'filtered-customer-adjustment', amount: 60, method: 'Cash' }
    ]
  });

  assert.equal(summary.cash, 100);
  assert.equal(summary.digital, 0);
});

test('chunked dashboard payment totals match synchronous totals and cancel stale work', async () => {
  const options = {
    transactions: [
      { total: 120, amountPaid: 70, paymentMethod: 'Cash' },
      { total: 40, amountPaid: 40, paymentMethod: 'Cash' }
    ],
    adjustments: [{ id: 'receipt-1', amount: 50, method: 'Mobile Money' }],
    purchases: [{ purchaseSource: 'internal', paymentMethod: 'Cash', purchaseAmount: 20 }]
  };
  let yields = 0;
  const summary = await calculateDashboardPaymentMethodTotalsInChunks({
    ...options,
    chunkSize: 1,
    yieldControl: async () => { yields += 1; }
  });

  assert.deepEqual(summary, calculateDashboardPaymentMethodTotals(options));
  assert.ok(yields > 0);
  assert.equal(await calculateDashboardPaymentMethodTotalsInChunks({
    ...options,
    shouldCancel: () => true
  }), null);
});

test('chunked dashboard invoice and list summaries preserve dashboard totals', async () => {
  const customers = [{ id: 'customer-1', name: 'Morgan' }];
  const transactions = [
    { customerId: 'customer-1', total: 100, amountPaid: 60 },
    { customerId: 'customer-1', total: 50, amountPaid: 50 }
  ];
  const expectedDebt = summarizeDebtInvoices({
    customers,
    transactions,
    invoiceRows: buildInvoiceListItems({ customers, transactions })
  });
  const invoiceSummary = await summarizeDashboardInvoicesInChunks({
    customers,
    transactions,
    chunkSize: 1,
    yieldControl: async () => {}
  });
  const listSummary = await summarizeDashboardListsInChunks({
    expenses: [{ amount: 30 }],
    purchases: [
      { amount: 20, purchaseSource: 'internal', purchaseType: 'stock' },
      { purchaseAmount: 5, purchaseSource: 'external', purchaseType: 'service' }
    ],
    wastage: [{ cost: 4 }],
    adjustments: [{ amount: 7 }],
    chunkSize: 1,
    yieldControl: async () => {}
  });

  assert.deepEqual(invoiceSummary, {
    totalInvoices: expectedDebt.invoiceRows.length,
    outstandingDebt: expectedDebt.outstandingDebt,
    pendingInvoices: expectedDebt.pendingInvoices
  });
  assert.deepEqual(listSummary, {
    operatingExpenses: 30,
    totalPurchases: 25,
    internalRevenueDeduction: 20,
    serviceExpense: 5,
    stockValueIncrease: 20,
    totalWastageLoss: 4,
    filteredPurchasesTotal: 25,
    adjustedAmounts: 7
  });
  assert.equal(await summarizeDashboardInvoicesInChunks({
    customers,
    transactions,
    shouldCancel: () => true
  }), null);
});

test('summarizePurchaseImpact separates purchase totals, internal deductions, stock value impact, and service expense', () => {
  const purchases = [
    { amount: 1000, purchaseType: 'stock', purchaseSource: 'internal' },
    { amount: 250, purchaseType: 'stock', purchaseSource: 'external' },
    { amount: 150, purchaseType: 'service', purchaseSource: 'internal' },
    { amount: 80, purchaseType: 'new-item', purchaseSource: 'external' }
  ];

  const summary = summarizePurchaseImpact(purchases);

  assert.equal(summary.totalPurchases, 1480);
  assert.equal(summary.internalRevenueDeduction, 1150);
  assert.equal(summary.serviceExpense, 150);
  assert.equal(summary.stockValueIncrease, 1250);
});

test('summarizeDebtInvoices matches pending invoice totals from transaction balances', () => {
  const customer = {
    id: 'cust-3',
    name: 'Carol',
    balance: 0,
    lastTransactionDate: '2024-10-05T10:00:00.000Z'
  };

  const transactions = [
    {
      id: 'tx-5',
      date: '2024-10-05T10:00:00.000Z',
      customerId: 'cust-3',
      customerNameReal: 'Carol',
      total: 120,
      amountPaid: 20,
      paymentMethod: 'On Account'
    },
    {
      id: 'tx-6',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-3',
      customerNameReal: 'Carol',
      total: 80,
      amountPaid: 0,
      paymentMethod: 'On Account'
    }
  ];

  const summary = summarizeDebtInvoices({ customers: [customer], transactions });

  assert.equal(summary.pendingInvoices, 2);
  assert.equal(summary.outstandingDebt, 180);
});

test('buildInvoiceListItems excludes walk-in customer invoices', () => {
  const transactions = [
    {
      id: 'tx-4',
      date: '2024-10-04T10:00:00.000Z',
      customerNameReal: 'Walk-in Customer',
      total: 90,
      amountPaid: 0,
      paymentMethod: 'On Account'
    }
  ];

  const rows = buildInvoiceListItems({ customers: [], transactions });

  assert.equal(rows.length, 0);
});

test('buildInvoiceListItems excludes manually entered customer names without a system customer link', () => {
  const transactions = [
    {
      id: 'tx-5',
      date: '2024-10-05T10:00:00.000Z',
      customerNameReal: 'Jane',
      total: 60,
      amountPaid: 60,
      paymentMethod: 'On Account'
    }
  ];

  const rows = buildInvoiceListItems({ customers: [], transactions });

  assert.equal(rows.length, 0);
});

test('buildInvoiceListItems keeps a paid invoice number from the linked customer record', () => {
  const customer = {
    id: 'cust-3',
    name: 'Charlie',
    invoiceNumber: 'INV-0999',
    lastInvoiceNumber: 'INV-0999',
    balance: 0
  };

  const transactions = [
    {
      id: 'tx-6',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-3',
      customerNameReal: 'Charlie',
      total: 80,
      amountPaid: 120,
      paymentMethod: 'Cash'
    }
  ];

  const rows = buildInvoiceListItems({ customers: [customer], transactions });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].invoiceNumber, 'INV-0999');
  assert.equal(rows[0].balance, 0);
});

test('buildInvoiceListItems uses only transaction adjustments for the matching invoice date', () => {
  const customer = {
    id: 'cust-4',
    name: 'Dana',
    adjustments: [{ amount: 20, method: 'Cash', date: '2024-10-08T10:00:00.000Z' }],
    balance: -20
  };

  const transactions = [
    {
      id: 'tx-7',
      date: '2024-10-08T10:00:00.000Z',
      customerId: 'cust-4',
      customerNameReal: 'Dana',
      total: 100,
      amountPaid: 80,
      adjustments: [{ amount: 10, method: 'Mobile Money', date: '2024-10-08T10:00:00.000Z' }]
    }
  ];

  const rows = buildInvoiceListItems({ customers: [customer], transactions });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].previewData.adjustments.length, 1);
  assert.equal(rows[0].previewData.lastAdjustment.amount, 10);
  assert.equal(rows[0].previewData.lastAdjustment.method, 'Mobile Money');
});

test('buildInvoiceListItems ignores customer adjustments on later invoice dates', () => {
  const customer = {
    id: 'cust-5',
    name: 'Eve',
    adjustments: [{ amount: 2000, method: 'Cash', date: '2024-10-09T10:00:00.000Z' }],
    balance: -2000
  };

  const transactions = [
    {
      id: 'tx-8',
      date: '2024-10-08T10:00:00.000Z',
      customerId: 'cust-5',
      customerNameReal: 'Eve',
      total: 10000,
      amountPaid: 8000,
      balance: -2000
    },
    {
      id: 'tx-9',
      date: '2024-10-10T10:00:00.000Z',
      customerId: 'cust-5',
      customerNameReal: 'Eve',
      total: 10000,
      amountPaid: 8000,
      balance: -2000
    }
  ];

  const rows = buildInvoiceListItems({ customers: [customer], transactions });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].previewData.adjustments.length, 0);
  assert.equal(rows[1].previewData.adjustments.length, 0);
});

test('buildInvoiceListItems ignores customer adjustments entirely for invoice previews', () => {
  const customer = {
    id: 'cust-6',
    name: 'Frank',
    adjustments: [{ amount: 25, method: 'Cash', date: '2024-07-01T15:56:41.000Z' }],
    balance: -25
  };

  const transactions = [
    {
      id: 'tx-10',
      date: '2024-07-01T15:56:41.000Z',
      customerId: 'cust-6',
      customerNameReal: 'Frank',
      total: 100,
      amountPaid: 75
    },
    {
      id: 'tx-11',
      date: '2024-07-08T08:44:22.000Z',
      customerId: 'cust-6',
      customerNameReal: 'Frank',
      total: 100,
      amountPaid: 75
    }
  ];

  const rows = buildInvoiceListItems({ customers: [customer], transactions });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].previewData.adjustments.length, 0);
  assert.equal(rows[1].previewData.adjustments.length, 0);
  assert.equal(rows[1].previewData.lastAdjustment, null);
});

test('mergeTransactionsPreservingDuplicates keeps separate transactions that share a date', () => {
  const existing = [
    {
      id: 'tx-existing',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-001',
      total: 100,
      amountPaid: 0
    }
  ];

  const incoming = [
    {
      id: 'tx-new',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-002',
      total: 80,
      amountPaid: 80
    }
  ];

  const merged = mergeTransactionsPreservingDuplicates(existing, incoming);

  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map(tx => tx.invoiceNumber), ['INV-001', 'INV-002']);
});

test('mergeTransactionsPreservingDuplicates collapses duplicate invoices already present in the archive', () => {
  const existing = [
    {
      id: 'tx-existing',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-001',
      total: 100,
      amountPaid: 0
    },
    {
      id: 'tx-duplicate',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-001',
      total: 100,
      amountPaid: 0
    }
  ];

  const merged = mergeTransactionsPreservingDuplicates(existing, []);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].invoiceNumber, 'INV-001');
});

test('invoice numbers shared by different customers are kept as separate invoices', () => {
  const alice = {
    id: 'sale-alice',
    date: '2024-10-06T10:00:00.000Z',
    customerId: 'cust-alice',
    customerNameReal: 'Alice',
    invoiceNumber: 'INV-001',
    total: 100,
    amountPaid: 0
  };
  const bob = {
    id: 'sale-bob',
    date: '2024-10-06T10:00:00.000Z',
    customerId: 'cust-bob',
    customerNameReal: 'Bob',
    invoiceNumber: 'INV-001',
    total: 80,
    amountPaid: 80
  };

  assert.equal(mergeTransactionsPreservingDuplicates([alice], [bob]).length, 2);
  assert.equal(deduplicateTransactions([alice, bob]).length, 2);
  assert.notEqual(getTransactionDuplicateKey(alice), getTransactionDuplicateKey(bob));
});

test('mergeTransactionsPreservingDuplicates collapses same-sale refreshes without invoice ids', () => {
  const existing = [
    {
      id: 'tx-local',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      total: 100,
      amountPaid: 100,
      paymentMethod: 'Cash',
      items: [{ name: 'Coffee', qty: 1, price: 100, notes: '' }]
    }
  ];

  const incoming = [
    {
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      total: 100,
      amountPaid: 100,
      paymentMethod: 'Cash',
      items: [{ name: 'Coffee', qty: 1, price: 100, notes: '' }]
    }
  ];

  const merged = mergeTransactionsPreservingDuplicates(existing, incoming);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].total, 100);
  assert.equal(merged[0].paymentMethod, 'Cash');
});

test('deduplicateTransactions collapses same-sale refreshes without invoice ids', () => {
  const transactions = [
    {
      id: 'tx-local',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      total: 100,
      amountPaid: 100,
      paymentMethod: 'Cash',
      items: [{ name: 'Coffee', qty: 1, price: 100, notes: '' }]
    },
    {
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      total: 100,
      amountPaid: 100,
      paymentMethod: 'Cash',
      items: [{ name: 'Coffee', qty: 1, price: 100, notes: '' }]
    }
  ];

  const deduped = deduplicateTransactions(transactions);

  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].total, 100);
});

test('getTransactionDuplicateKey keeps separate sales with different items even when the rest matches', () => {
  const firstSale = {
    date: '2024-10-06T10:00:00.000Z',
    customerId: 'cust-1',
    customerNameReal: 'Alice',
    total: 100,
    amountPaid: 100,
    paymentMethod: 'Cash',
    items: [{ name: 'Coffee', qty: 1, price: 100, notes: '' }]
  };

  const secondSale = {
    date: '2024-10-06T10:00:00.000Z',
    customerId: 'cust-1',
    customerNameReal: 'Alice',
    total: 100,
    amountPaid: 100,
    paymentMethod: 'Cash',
    items: [{ name: 'Tea', qty: 1, price: 100, notes: '' }]
  };

  assert.notEqual(getTransactionDuplicateKey(firstSale), getTransactionDuplicateKey(secondSale));
});

test('deduplicateTransactions removes repeated sales while preserving the latest record', () => {
  const transactions = [
    {
      id: 'tx-a',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-001',
      total: 100,
      amountPaid: 0,
      synced: false
    },
    {
      id: 'tx-b',
      date: '2024-10-06T10:00:00.000Z',
      customerId: 'cust-1',
      customerNameReal: 'Alice',
      invoiceNumber: 'INV-001',
      total: 100,
      amountPaid: 0,
      synced: true
    },
    {
      id: 'tx-c',
      date: '2024-10-07T10:00:00.000Z',
      customerId: 'cust-2',
      customerNameReal: 'Bob',
      invoiceNumber: 'INV-002',
      total: 80,
      amountPaid: 80,
      synced: true
    }
  ];

  const deduped = deduplicateTransactions(transactions);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].invoiceNumber, 'INV-002');
  assert.equal(deduped[0].duplicateCount, 0);
  assert.equal(deduped[1].invoiceNumber, 'INV-001');
  assert.equal(deduped[1].duplicateCount, 1);
});

test('deduplicateTransactionsInChunks matches synchronous results and yields between batches', async () => {
  const transactions = Array.from({ length: 5 }, (_, index) => ({
    id: `tx-${Math.floor(index / 2)}`,
    date: new Date(2024, 0, index + 1).toISOString(),
    total: index
  }));
  let yields = 0;

  const chunked = await deduplicateTransactionsInChunks(transactions, {
    chunkSize: 2,
    yieldControl: async () => { yields += 1; }
  });

  assert.deepEqual(chunked, deduplicateTransactions(transactions));
  assert.equal(yields, 2);
});

test('deduplicateTransactionsInChunks stops when its caller cancels the work', async () => {
  let cancelled = false;
  const result = await deduplicateTransactionsInChunks(
    Array.from({ length: 10 }, (_, index) => ({ id: `tx-${index}`, date: '2024-01-01' })),
    {
      chunkSize: 2,
      shouldCancel: () => cancelled,
      yieldControl: async () => { cancelled = true; }
    }
  );

  assert.equal(result, null);
});
