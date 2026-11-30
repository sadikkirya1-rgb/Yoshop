const DEFAULT_PERMISSION_TOKENS = [
  'dashboardTab',
  'menuTab',
  'kioskMenuTab',
  'addDishTab',
  'categoryTab',
  'unitTab',
  'staffTab',
  'customerTab',
  'healthcareTab',
  'stockTab',
  'purchaseTab',
  'transactionsTab',
  'invoicesTab',
  'reportsTab',
  'auditReportTab',
  'settingsTab',
  'lockPin',
  'logoutAccount',
  'expensesTab',
  'printingTab',
  'exportTab',
  'deleteTab',
  'discountApproval',
  'priceOverride'
];

const ACTION_PERMISSION_TOKENS = [
  'dashboard.read', 'dashboard.write',
  'sales.read', 'sales.write',
  'waterstation.read', 'waterstation.write',
  'waterstation.checkout.write', 'waterstation.containers.write',
  'waterstation.deliveries.write', 'waterstation.stock.write',
  'waterstation.quality.write', 'waterstation.maintenance.write', 'waterstation.daily_close.write',
  'healthcare.read', 'healthcare.write', 'healthcare.appointments.write',
  'healthcare.providers.write', 'healthcare.services.write', 'healthcare.billing.read',
  'healthcare.reports.read', 'healthcare.audit.read',
  'pharmacy.prescriptions.read', 'pharmacy.prescriptions.write',
  'pharmacy.prescriptions.review', 'pharmacy.prescriptions.dispense',
  'products.read', 'products.write',
  'categories.read', 'categories.write',
  'units.read', 'units.write',
  'staff.read', 'staff.write',
  'customers.read', 'customers.write',
  'purchases.read', 'purchases.write',
  'inventory.read', 'inventory.write',
  'reports.read', 'reports.write',
  'settings.read', 'settings.write',
  'kioskmenu.read', 'kioskmenu.write',
  'invoices.read', 'invoices.write',
  'audit.report.read', 'audit.report.write', 'audit.report.export',
  'products.create', 'products.edit', 'products.delete',
  'categories.create', 'categories.edit', 'categories.delete',
  'units.create', 'units.edit', 'units.delete',
  'staff.create', 'staff.edit', 'staff.delete', 'staff.permissions',
  'customers.create', 'customers.edit', 'customers.delete',
  'purchases.create', 'purchases.edit', 'purchases.delete',
  'sales.create', 'sales.edit', 'sales.delete',
  'invoices.adjust', 'invoices.edit', 'invoices.delete', 'inventory.create', 'inventory.edit', 'inventory.delete',
  'settings.edit', 'reports.export', 'printing.use'
];

const FEATURE_ALIASES = {
  dashboard: 'dashboardTab',
  shop: 'menuTab',
  kioskmenu: 'kioskMenuTab',
  products: 'addDishTab',
  categories: 'categoryTab',
  units: 'unitTab',
  staff: 'staffTab',
  customers: 'customerTab',
  healthcare: 'healthcareTab',
  purchase: 'purchaseTab',
  purchases: 'purchaseTab',
  expense: 'purchaseTab',
  expenses: 'purchaseTab',
  stock: 'stockTab',
  sales: 'transactionsTab',
  invoice: 'invoicesTab',
  invoices: 'invoicesTab',
  reports: 'reportsTab',
  audit: 'auditReportTab',
  auditreport: 'auditReportTab',
  settings: 'settingsTab',
  pin: 'lockPin',
  lock: 'lockPin',
  logout: 'logoutAccount',
  inventory: 'stockTab',
  printing: 'printingTab',
  export: 'exportTab',
  delete: 'deleteTab',
  discount: 'discountApproval',
  price: 'priceOverride'
};
const FEATURE_LEGACY_ALIASES = {
  inventory: ['inventoryTab'],
  stock: ['inventoryTab']
};

function normalizeRole(role = '') {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'appadmin') return 'appAdmin';
  if (normalized === 'shopadmin') return 'shopAdmin';
  if (normalized === 'admin') return 'shopAdmin'; // old data fallback
  if (normalized === 'manager') return 'shopAdmin'; // old data fallback
  if (normalized === 'staff') return 'staff';
  return normalized || 'staff';
}

function normalizePermissions(permissions = [], fallback = []) {
  const base = Array.isArray(permissions) ? permissions : [];
  const fallbackPermissions = Array.isArray(fallback) ? fallback : [];

  return [...new Set([...base, ...fallbackPermissions])]
    .filter(Boolean)
    .map(permission => String(permission).trim())
    .filter(permission => permission && permission !== 'undefined');
}

function hasPermission(role, permissions = [], feature = '') {
  const normalizedRole = normalizeRole(role);
  if (normalizedRole === 'appAdmin' || normalizedRole === 'shopAdmin') return true;

  const normalizedPermissions = normalizePermissions(permissions, []);
  const featureKey = String(feature || '').trim();
  const featureName = featureKey.toLowerCase();
  const alias = FEATURE_ALIASES[featureName];
  const legacyAliases = FEATURE_LEGACY_ALIASES[featureName] || [];
  const targets = [featureKey, alias, ...legacyAliases].filter(Boolean);

  const directMatch = targets.length === 0
    ? normalizedPermissions.length > 0
    : targets.some(permission => normalizedPermissions.includes(permission));
  if (directMatch) return true;

  const featureParts = featureKey.toLowerCase().split('.');
  const section = featureParts[0];
  const permissionPath = featureParts.slice(0, -1).join('.') || section;
  const requestedAction = featureParts[featureParts.length - 1] || '';
  if (!section) return false;

  if (requestedAction === 'read' || requestedAction === 'create' || requestedAction === 'edit' || requestedAction === 'delete' || requestedAction === 'permissions' || requestedAction === 'adjust') {
    if (normalizedPermissions.includes(`${permissionPath}.write`)) return true;
    if (requestedAction === 'read' && normalizedPermissions.includes(`${permissionPath}.read`)) return true;
    return false;
  }

  if (featureParts.length === 1) {
    return normalizedPermissions.includes(`${section}.read`) ||
      normalizedPermissions.includes(`${section}.write`);
  }

  if (featureParts.length > 2 && normalizedPermissions.includes(`${permissionPath}.write`)) {
    return true;
  }

  return false;
}

function canModifyTransaction(role, permissions = [], options = {}) {
  const { ownsTransaction = false, withinEditWindow = false, actionPermission = '' } = options;
  if (['appAdmin', 'shopAdmin'].includes(normalizeRole(role))) return true;
  if (actionPermission && hasPermission(role, permissions, actionPermission)) return true;
  return ownsTransaction && withinEditWindow;
}

function hasWaterStationSpecificPermissions(permissions = []) {
  return normalizePermissions(permissions).some(permission => permission.startsWith('waterstation.'));
}

function canAccessWaterStationWorkspace(role, permissions = []) {
  const normalizedRole = normalizeRole(role);
  if (normalizedRole === 'appAdmin' || normalizedRole === 'shopAdmin') return true;
  const normalizedPermissions = normalizePermissions(permissions);
  if (hasWaterStationSpecificPermissions(normalizedPermissions)) {
    return hasPermission(role, normalizedPermissions, 'waterstation.read')
      || hasPermission(role, normalizedPermissions, 'waterstation.write')
      || normalizedPermissions.some(permission => (
        permission.startsWith('waterstation.') && permission.endsWith('.write')
      ));
  }
  return hasPermission(role, normalizedPermissions, 'sales.read')
    || hasPermission(role, normalizedPermissions, 'sales.write')
    || normalizedPermissions.includes('menuTab')
    || normalizedPermissions.includes('transactionsTab')
    || normalizedPermissions.includes('waterStationTab');
}

function canWriteWaterStationAction(role, permissions = [], action = '') {
  const normalizedRole = normalizeRole(role);
  if (normalizedRole === 'appAdmin' || normalizedRole === 'shopAdmin') return true;
  const normalizedPermissions = normalizePermissions(permissions);
  if (hasWaterStationSpecificPermissions(normalizedPermissions)) {
    return hasPermission(role, normalizedPermissions, 'waterstation.write')
      || hasPermission(role, normalizedPermissions, `waterstation.${action}.write`);
  }
  return hasPermission(role, normalizedPermissions, 'sales.write');
}

function getEffectivePermissions(role, permissions = []) {
  const normalizedRole = normalizeRole(role);
  if (normalizedRole === 'appAdmin' || normalizedRole === 'shopAdmin') return [];
  return normalizePermissions(permissions, []);
}

function getFirstAllowedTab(role, permissions = [], fallback = 'menuTab') {
  const normalizedRole = normalizeRole(role);
  if (normalizedRole === 'appAdmin' || normalizedRole === 'shopAdmin') return fallback;

  const normalizedPermissions = normalizePermissions(permissions, []);
  const sectionTabs = {
    dashboard: 'dashboardTab', sales: 'menuTab', products: 'addDishTab', categories: 'categoryTab',
    units: 'unitTab', staff: 'staffTab', customers: 'customerTab', inventory: 'stockTab',
    purchase: 'purchaseTab', purchases: 'purchaseTab', expense: 'purchaseTab', expenses: 'purchaseTab',
    reports: 'reportsTab', audit: 'auditReportTab', auditreport: 'auditReportTab',
    waterstation: 'waterStationTab', healthcare: 'healthcareTab', patients: 'healthcareTab',
    settings: 'settingsTab', kioskmenu: 'kioskMenuTab', invoice: 'invoicesTab', invoices: 'invoicesTab'
  };
  const directTab = normalizedPermissions.find(permission => permission.endsWith('Tab'));
  if (directTab) return directTab;
  const sectionPermission = normalizedPermissions.find(permission => /\.(read|write)$/.test(permission));
  return sectionPermission ? (sectionTabs[sectionPermission.split('.')[0]] || fallback) : fallback;
}

export {
  DEFAULT_PERMISSION_TOKENS,
  ACTION_PERMISSION_TOKENS,
  FEATURE_ALIASES,
  normalizePermissions,
  hasPermission,
  canModifyTransaction,
  hasWaterStationSpecificPermissions,
  canAccessWaterStationWorkspace,
  canWriteWaterStationAction,
  getEffectivePermissions,
  getFirstAllowedTab
};