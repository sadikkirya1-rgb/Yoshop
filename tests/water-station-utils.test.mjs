import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateWaterContainerBalances,
  calculateWaterStationInventoryContainerCount,
  calculateWaterStockBalances,
  filterWaterStationRecordsByDate,
  getWaterStationInvoiceDetails,
  getWaterStationInventoryItems,
  mergeWaterStationRecords,
  summarizeWaterStation
} from '../water-station-utils.mjs';

test('water station invoice details are only added to water sales and include saved refill and delivery data', () => {
  assert.deepEqual(getWaterStationInvoiceDetails({ total: 25 }), []);
  assert.deepEqual(getWaterStationInvoiceDetails({
    waterStation: {
      volumeLitres: 20,
      containersIssued: 1,
      containersReturned: 1,
      isDelivery: true,
      deliveryAddress: '  12 Market Road  ',
      deliveryDriver: '  Asha  '
    }
  }), [
    ['Refill volume', '20 L'],
    ['Containers issued', '1'],
    ['Containers returned', '1'],
    ['Delivery', 'Yes'],
    ['Delivery address', '12 Market Road'],
    ['Driver / rider', 'Asha']
  ]);
});

test('date filters include the selected local days and support calendar and custom ranges', () => {
  const now = new Date(2026, 10, 29, 12);
  const records = [
    { id: 'today-start', createdAt: '2026-11-29T00:00:00' },
    { id: 'today-end', createdAt: '2026-11-29T23:59:59' },
    { id: 'week-start', createdAt: '2026-11-23T12:00:00' },
    { id: 'month-start', createdAt: '2026-10-01T12:00:00' },
    { id: 'this-month', createdAt: '2026-11-01T12:00:00' },
    { id: 'older', createdAt: '2026-09-30T12:00:00' }
  ];

  assert.deepEqual(filterWaterStationRecordsByDate(records, { preset: 'today' }, now).map(record => record.id), ['today-start', 'today-end']);
  assert.deepEqual(filterWaterStationRecordsByDate(records, { preset: 'last_week' }, now).map(record => record.id), ['today-start', 'today-end', 'week-start']);
  assert.deepEqual(filterWaterStationRecordsByDate(records, { preset: 'last_month' }, now).map(record => record.id), ['month-start']);
  assert.deepEqual(filterWaterStationRecordsByDate(records, {
    preset: 'custom',
    startDate: '2026-11-23',
    endDate: '2026-11-29'
  }, now).map(record => record.id), ['today-start', 'today-end', 'week-start']);
});

test('container ledger balances issued, returned, lost containers and deposits per customer', () => {
  const balances = calculateWaterContainerBalances([
    { type: 'container_movement', customerId: 'c1', customerName: 'Amina', containersIssued: 3, depositCharged: 30 },
    { type: 'container_movement', customerId: 'c1', customerName: 'Amina', containersReturned: 1, depositRefunded: 10 },
    { type: 'refill_sale', customerId: 'c1', customerName: 'Amina', containersLost: 1 }
  ]);
  assert.deepEqual(balances, [{
    customerId: 'c1',
    customerName: 'Amina',
    containersWithCustomer: 1,
    containersLost: 1,
    depositBalance: 20
  }]);
});

test('stock balances aggregate adjustments case-insensitively', () => {
  const balances = calculateWaterStockBalances([
    { type: 'stock_adjustment', itemName: 'Empty Containers', unit: 'pcs', quantityDelta: 12 },
    { type: 'stock_adjustment', itemName: 'empty containers', unit: 'pcs', quantityDelta: -2 }
  ]);
  assert.deepEqual(balances, [{ itemName: 'Empty Containers', unit: 'pcs', quantity: 10 }]);
});

test('water station inventory uses tracked Main Stock items and counts matching empty containers', () => {
  const inventory = [
    { name: 'Empty 20L containers', stock: 12 },
    { name: 'Returned bottles', stock: 3 },
    { name: 'Refill water', stock: 40 },
    { name: 'Untracked item' }
  ];
  assert.deepEqual(getWaterStationInventoryItems(inventory), inventory.slice(0, 3));
  assert.equal(calculateWaterStationInventoryContainerCount(inventory), 15);
});

test('record merging deduplicates by ID and prefers the newest version', () => {
  const merged = mergeWaterStationRecords(
    [{ id: 'delivery-1', status: 'pending', updatedAt: '2026-01-01T00:00:00Z' }],
    [
      { id: 'delivery-1', status: 'delivered', updatedAt: '2026-01-02T00:00:00Z' },
      { id: 'quality-1', type: 'water_quality', updatedAt: '2026-01-02T00:00:00Z' }
    ]
  );
  assert.equal(merged.length, 2);
  assert.equal(merged.find(record => record.id === 'delivery-1').status, 'delivered');
});

test('station summary counts refill volume, open deliveries, container debt and empty stock', () => {
  assert.deepEqual(summarizeWaterStation([
    { type: 'refill_sale', volumeLitres: 40, containersIssued: 2, containersReturned: 1, customerId: 'c1' },
    { type: 'delivery', status: 'out_for_delivery' },
    { type: 'delivery', status: 'delivered' },
    { type: 'stock_adjustment', itemName: 'Empty Containers', quantityDelta: 8 }
  ]), {
    refillLitres: 40,
    pendingDeliveries: 1,
    outstandingContainers: 1,
    containersInStock: 8
  });
});
