import test from 'node:test';
import assert from 'node:assert/strict';
import checkoutUtils from '../functions/checkout-utils.js';

const { normalizeCheckoutRequest } = checkoutUtils;

test('checkout request normalizes stable IDs and combines repeated product deductions', () => {
  const checkout = normalizeCheckoutRequest({
    transaction: {
      id: 'sale-1',
      recordId: 'sale-1',
      total: 25,
      items: [{ name: 'Tea', qty: 2, price: 12.5 }]
    },
    stockDeductions: [
      { productId: 'product-1', productName: 'Tea', quantity: 1 },
      { productId: 'product-1', productName: 'Tea', quantity: 1 }
    ]
  });

  assert.equal(checkout.transaction.id, 'sale-1');
  assert.deepEqual(checkout.stockDeductions, [{
    productId: 'product-1',
    productName: 'Tea',
    quantity: 2,
    batchAllocations: []
  }]);
});

test('checkout request verifies pharmacy allocations and rejects invalid identities', () => {
  assert.deepEqual(
    normalizeCheckoutRequest({
      transaction: { id: 'sale-2', total: 10, items: [{ name: 'Medicine', qty: 1 }] },
      stockDeductions: [{
        productId: 'medicine-1',
        quantity: 1,
        batchAllocations: [{
          batchId: 'batch-1',
          batchNumber: 'LOT-1',
          expiryDate: '2027-01-01',
          quantity: 1
        }]
      }]
    }).stockDeductions[0].batchAllocations,
    [{ batchId: 'batch-1', batchNumber: 'LOT-1', expiryDate: '2027-01-01', quantity: 1 }]
  );

  assert.throws(() => normalizeCheckoutRequest({
    transaction: { id: 'sale/invalid', total: 10, items: [{ qty: 1 }] }
  }), /valid, matching transaction ID/);
  assert.throws(() => normalizeCheckoutRequest({
    transaction: { id: 'sale-3', total: 10, items: [{ qty: 1 }] },
    stockDeductions: [{
      productId: 'medicine-1',
      quantity: 2,
      batchAllocations: [{ batchId: 'batch-1', quantity: 1 }]
    }]
  }), /must equal the stock deduction/);
});
