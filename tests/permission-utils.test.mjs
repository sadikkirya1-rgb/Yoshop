import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PERMISSION_TOKENS, normalizePermissions, hasPermission, canModifyTransaction, canAccessWaterStationWorkspace, canWriteWaterStationAction, getEffectivePermissions, getFirstAllowedTab, ACTION_PERMISSION_TOKENS } from '../permission-utils.mjs';

test('normalizePermissions collapses duplicates and filters empty values', () => {
  assert.deepEqual(normalizePermissions(['menuTab', '', 'menuTab', 'reportsTab']), ['menuTab', 'reportsTab']);
});

test('hasPermission allows AppAdmin and ShopAdmin without explicit permission lists', () => {
  assert.equal(hasPermission('appAdmin', [], 'reports'), true);
  assert.equal(hasPermission('shopAdmin', [], 'inventory'), true);
});

test('hasPermission maps old manager data to ShopAdmin for compatibility', () => {
  assert.equal(hasPermission('manager', [], 'inventory'), true);
});

test('hasPermission respects staff permissions with feature aliases', () => {
  assert.equal(hasPermission('staff', ['inventoryTab'], 'inventory'), true);
  assert.equal(hasPermission('staff', ['menuTab'], 'reports'), false);
  assert.equal(hasPermission('staff', ['kioskMenuTab'], 'kioskMenu'), true);
  assert.equal(hasPermission('staff', ['kioskmenu.write'], 'kioskmenu'), true);
});

test('getEffectivePermissions returns a normalized permission list for staff', () => {
  assert.deepEqual(getEffectivePermissions('staff', ['menuTab', 'reportsTab', 'menuTab']), ['menuTab', 'reportsTab']);
});

test('getFirstAllowedTab picks the first allowed tab safely', () => {
  assert.equal(getFirstAllowedTab('staff', ['reportsTab', 'menuTab'], 'menuTab'), 'reportsTab');
  assert.equal(getFirstAllowedTab('staff', ['healthcareTab'], 'menuTab'), 'healthcareTab');
  assert.equal(getFirstAllowedTab('staff', [], 'menuTab'), 'menuTab');
  assert.ok(DEFAULT_PERMISSION_TOKENS.includes('healthcareTab'));
});

test('action permission tokens support section-specific staff actions', () => {
  assert.ok(ACTION_PERMISSION_TOKENS.includes('sales.edit'));
  assert.equal(hasPermission('staff', ['sales.edit'], 'sales.edit'), true);
  assert.equal(hasPermission('staff', ['sales.edit'], 'sales.delete'), false);
});

test('Healthcare and prescription permissions are unique and separately grantable', () => {
  const healthcarePermissions = [
    'healthcare.read',
    'healthcare.write',
    'healthcare.appointments.write',
    'healthcare.providers.write',
    'healthcare.services.write',
    'healthcare.billing.read',
    'healthcare.reports.read',
    'healthcare.audit.read',
    'pharmacy.prescriptions.read',
    'pharmacy.prescriptions.write',
    'pharmacy.prescriptions.review',
    'pharmacy.prescriptions.dispense'
  ];
  assert.equal(new Set(ACTION_PERMISSION_TOKENS).size, ACTION_PERMISSION_TOKENS.length);
  healthcarePermissions.forEach(permission => {
    assert.ok(ACTION_PERMISSION_TOKENS.includes(permission));
    assert.equal(hasPermission('staff', [permission], permission), true);
  });
  assert.equal(hasPermission('staff', ['pharmacy.prescriptions.review'], 'pharmacy.prescriptions.dispense'), false);
});

test('water station permissions expose separately restrictable section actions', () => {
  for (const permission of [
    'waterstation.read',
    'waterstation.write',
    'waterstation.checkout.write',
    'waterstation.containers.write',
    'waterstation.deliveries.write',
    'waterstation.stock.write',
    'waterstation.quality.write',
    'waterstation.maintenance.write',
    'waterstation.daily_close.write'
  ]) {
    assert.ok(ACTION_PERMISSION_TOKENS.includes(permission));
    assert.equal(hasPermission('staff', [permission], permission), true);
  }
  assert.equal(getFirstAllowedTab('staff', ['waterstation.read']), 'waterStationTab');
});

test('water station-specific grants override broad Sales access for station actions', () => {
  assert.equal(canAccessWaterStationWorkspace('staff', ['waterstation.read']), true);
  assert.equal(canAccessWaterStationWorkspace('staff', ['sales.write', 'waterstation.read']), true);
  assert.equal(canWriteWaterStationAction('staff', ['sales.write'], 'containers'), true);
  assert.equal(canWriteWaterStationAction('staff', ['sales.write', 'waterstation.read'], 'containers'), false);
  assert.equal(canWriteWaterStationAction('staff', ['sales.write', 'waterstation.containers.write'], 'containers'), true);
  assert.equal(canWriteWaterStationAction('staff', ['waterstation.containers.write'], 'deliveries'), false);
  assert.equal(canWriteWaterStationAction('staff', ['waterstation.write'], 'daily_close'), true);
  assert.equal(canWriteWaterStationAction('shopAdmin', [], 'daily_close'), true);
});

test('invoice adjustment is a distinct action and invoice write implies it', () => {
  assert.ok(ACTION_PERMISSION_TOKENS.includes('invoices.adjust'));
  assert.equal(hasPermission('staff', ['invoices.adjust'], 'invoices.adjust'), true);
  assert.equal(hasPermission('staff', ['invoices.edit'], 'invoices.adjust'), false);
  assert.equal(hasPermission('staff', ['invoices.write'], 'invoices.adjust'), true);
});

test('explicit transaction action grants override the owner and edit-window restriction', () => {
  assert.equal(canModifyTransaction('staff', ['invoices.adjust'], {
    ownsTransaction: false,
    withinEditWindow: false,
    actionPermission: 'invoices.adjust'
  }), true);
  assert.equal(canModifyTransaction('staff', [], {
    ownsTransaction: false,
    withinEditWindow: false,
    actionPermission: 'invoices.adjust'
  }), false);
  assert.equal(canModifyTransaction('staff', [], {
    ownsTransaction: true,
    withinEditWindow: true
  }), true);
  assert.equal(canModifyTransaction('staff', ['invoices.write'], {
    ownsTransaction: false,
    withinEditWindow: false,
    actionPermission: 'invoices.adjust'
  }), true);
});

test('section read and write permissions are distinct and write implies actions', () => {
  assert.equal(hasPermission('staff', ['products.read'], 'products.read'), true);
  assert.equal(hasPermission('staff', ['products.read'], 'products.edit'), false);
  assert.equal(hasPermission('staff', ['products.write'], 'products.read'), true);
  assert.equal(hasPermission('staff', ['products.write'], 'products.edit'), true);
});

test('invoice section access accepts invoice read/write permissions and legacy tab grants', () => {
  assert.equal(hasPermission('staff', ['invoices.read'], 'invoices'), true);
  assert.equal(hasPermission('staff', ['invoices.write'], 'invoices'), true);
  assert.equal(hasPermission('staff', ['invoices.edit'], 'invoices'), false);
  assert.equal(hasPermission('staff', ['invoicesTab'], 'invoices'), true);
  assert.ok(DEFAULT_PERMISSION_TOKENS.includes('invoicesTab'));
  assert.equal(getFirstAllowedTab('staff', ['invoices.read']), 'invoicesTab');
});

test('audit-only permissions resolve to the audit report tab and stay visible to permitted staff', () => {
  assert.equal(hasPermission('staff', ['audit.report.read'], 'audit.report.read'), true);
  assert.equal(getFirstAllowedTab('staff', ['audit.report.read'], 'menuTab'), 'auditReportTab');
  assert.equal(getFirstAllowedTab('staff', ['auditReportTab'], 'menuTab'), 'auditReportTab');
});

test('purchase and expense permissions resolve to the Purchase / Expense section', () => {
  assert.ok(DEFAULT_PERMISSION_TOKENS.includes('purchaseTab'));
  assert.ok(ACTION_PERMISSION_TOKENS.includes('purchases.create'));
  assert.ok(ACTION_PERMISSION_TOKENS.includes('purchases.edit'));
  assert.ok(ACTION_PERMISSION_TOKENS.includes('purchases.delete'));
  assert.equal(hasPermission('staff', ['purchases.read'], 'purchases.read'), true);
  assert.equal(hasPermission('staff', ['purchases.write'], 'purchases.delete'), true);
  assert.equal(hasPermission('staff', ['purchases.read'], 'purchases.create'), false);
  assert.equal(hasPermission('staff', ['purchaseTab'], 'expenses'), true);
  assert.equal(getFirstAllowedTab('staff', ['purchases.read']), 'purchaseTab');
  assert.equal(getFirstAllowedTab('staff', ['expenses.write']), 'purchaseTab');
});
