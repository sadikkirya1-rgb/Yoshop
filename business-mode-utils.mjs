export const BUSINESS_CATEGORIES = Object.freeze([
  { id: 'retail-wholesale', label: 'Retail & Wholesale' },
  { id: 'food-hospitality', label: 'Food & Hospitality' },
  { id: 'services-repair', label: 'Services & Repair' },
  { id: 'healthcare-pharmacy', label: 'Healthcare' },
  { id: 'refilling-dispensing', label: 'Refilling & Dispensing' },
  { id: 'other', label: 'Other / Custom Business' }
]);

export const BUSINESS_PROFILES = Object.freeze([
  { id: 'retail-shop', category: 'retail-wholesale', label: 'Retail Shop', defaultModules: ['inventory'] },
  { id: 'restaurant', category: 'food-hospitality', label: 'Restaurant', defaultModules: ['restaurant', 'inventory'] },
  { id: 'service-business', category: 'services-repair', label: 'Service Business', defaultModules: ['service-workflow'] },
  { id: 'healthcare', category: 'healthcare-pharmacy', label: 'Healthcare', defaultModules: ['inventory', 'pharmacy', 'clinic'] },
  { id: 'refilling-station', category: 'refilling-dispensing', label: 'Refilling / Dispensing Station', defaultModules: ['inventory', 'water-refilling'] },
  { id: 'other-business', category: 'other', label: 'Other / Custom Business', defaultModules: ['inventory'] }
]);

export const BUSINESS_MODULES = Object.freeze([
  { id: 'inventory', label: 'Inventory & stock tracking', description: 'Track products, supplies, or parts.' },
  { id: 'restaurant', label: 'Recipes & components', description: 'Track ingredients or components used to prepare or assemble products.' },
  { id: 'service-workflow', label: 'Service jobs & status tracking', description: 'Track service orders, status, pickup, or delivery.' },
  { id: 'pharmacy', label: 'Pharmacy', description: 'Enable medicine stock, batches, expiry, and prescription capture.' },
  { id: 'clinic', label: 'Clinic', description: 'Enable patient registration and basic appointments.' },
  { id: 'water-refilling', label: 'Water station operations', description: 'Enable water refills, container tracking, and station records.' }
]);

const CATEGORY_IDS = new Set(BUSINESS_CATEGORIES.map(category => category.id));
const PROFILE_BY_ID = new Map(BUSINESS_PROFILES.map(profile => [profile.id, profile]));
const PROFILE_ALIASES = Object.freeze({
  pharmacy: 'healthcare',
  clinic: 'healthcare',
  'pharmacy-clinic': 'healthcare',
  'water-refilling': 'refilling-station'
});
const MODULE_IDS = new Set(BUSINESS_MODULES.map(module => module.id));
const DISPENSING_TYPES = new Set(['water', 'fuel', 'milk', 'other']);
const AVAILABLE_MODULES_BY_CATEGORY = Object.freeze({
  'retail-wholesale': ['inventory', 'service-workflow', 'restaurant'],
  'food-hospitality': ['restaurant', 'inventory', 'service-workflow'],
  'services-repair': ['service-workflow', 'inventory'],
  'healthcare-pharmacy': ['pharmacy', 'clinic', 'inventory'],
  'refilling-dispensing': ['inventory', 'water-refilling'],
  other: ['inventory', 'restaurant', 'service-workflow', 'pharmacy', 'clinic', 'water-refilling']
});
const LEGACY_BUSINESS_MODES = Object.freeze(['shop', 'pharmacy', 'clinic', 'pharmacy-clinic']);

export function getBusinessProfilesForCategory(category = 'retail-wholesale') {
  return BUSINESS_PROFILES.filter(profile => profile.category === category);
}

export function getBusinessModulesForCategory(category = 'retail-wholesale', dispensingType = 'water') {
  const availableIds = AVAILABLE_MODULES_BY_CATEGORY[category] || AVAILABLE_MODULES_BY_CATEGORY.other;
  return availableIds
    .filter(id => category !== 'refilling-dispensing' || id !== 'water-refilling' || dispensingType === 'water')
    .map(id => BUSINESS_MODULES.find(module => module.id === id))
    .filter(Boolean);
}

export function getDefaultBusinessModules(profileId = 'retail-shop') {
  const profile = PROFILE_BY_ID.get(profileId) || PROFILE_BY_ID.get('retail-shop');
  return [...profile.defaultModules];
}

function getLegacyProfile(settings = {}) {
  if (settings.waterRefillingMode === true) return PROFILE_BY_ID.get('refilling-station');
  if (settings.pharmacyMode === true || settings.clinicMode === true) return PROFILE_BY_ID.get('healthcare');
  if (settings.serviceMode === true) return PROFILE_BY_ID.get('service-business');

  const savedMode = String(settings.businessMode || '').trim().toLowerCase();
  if (['pharmacy-clinic', 'clinic', 'pharmacy'].includes(savedMode)) return PROFILE_BY_ID.get('healthcare');

  const category = String(settings.businessCategory || '').trim().toLowerCase();
  return getBusinessProfilesForCategory(CATEGORY_IDS.has(category) ? category : 'retail-wholesale')[0]
    || PROFILE_BY_ID.get('retail-shop');
}

function getLegacyModules(settings = {}, profile) {
  const savedMode = String(settings.businessMode || '').trim().toLowerCase();
  const hasPharmacy = settings.pharmacyMode === true || savedMode === 'pharmacy' || savedMode === 'pharmacy-clinic';
  const hasClinic = settings.clinicMode === true || savedMode === 'clinic' || savedMode === 'pharmacy-clinic';

  if (hasPharmacy && hasClinic) return ['inventory', 'pharmacy', 'clinic'];
  if (hasPharmacy) return ['inventory', 'pharmacy'];
  if (hasClinic) return ['clinic'];
  return [...profile.defaultModules];
}

export function normalizeBusinessConfiguration(settings = {}) {
  const savedProfileId = String(settings.businessProfile || '').trim().toLowerCase();
  const canonicalProfileId = PROFILE_ALIASES[savedProfileId] || savedProfileId;
  const hasSavedConfiguration = Number(settings.businessConfigVersion) >= 1;
  let profile = hasSavedConfiguration ? PROFILE_BY_ID.get(canonicalProfileId) : null;

  if (!profile && hasSavedConfiguration) {
    const category = String(settings.businessCategory || '').trim().toLowerCase();
    profile = getBusinessProfilesForCategory(CATEGORY_IDS.has(category) ? category : 'retail-wholesale')[0];
  }
  if (!profile) profile = getLegacyProfile(settings);

  const dispensingType = DISPENSING_TYPES.has(settings.dispensingType)
    ? settings.dispensingType
    : 'water';
  const availableModuleIds = new Set(getBusinessModulesForCategory(profile.category, dispensingType).map(module => module.id));
  let moduleSource;
  if (hasSavedConfiguration && Array.isArray(settings.enabledModules)) {
    moduleSource = settings.enabledModules;
  } else if (hasSavedConfiguration) {
    const legacyProfileDefaults = {
      pharmacy: ['inventory', 'pharmacy'],
      clinic: ['clinic'],
      'pharmacy-clinic': ['inventory', 'pharmacy', 'clinic']
    };
    moduleSource = legacyProfileDefaults[savedProfileId] || profile.defaultModules;
  } else {
    moduleSource = getLegacyModules(settings, profile);
  }
  const enabledModules = [...new Set(moduleSource
    .map(module => String(module || '').trim().toLowerCase())
    .filter(module => MODULE_IDS.has(module) && availableModuleIds.has(module)))];

  return {
    businessConfigVersion: 1,
    businessCategory: profile.category,
    businessProfile: profile.id,
    dispensingType,
    enabledModules
  };
}

export function getBusinessCapabilities(settings = {}) {
  const configuration = normalizeBusinessConfiguration(settings);
  const enabledModules = new Set(configuration.enabledModules);
  return {
    ...configuration,
    inventory: enabledModules.has('inventory'),
    restaurant: enabledModules.has('restaurant'),
    serviceWorkflow: enabledModules.has('service-workflow'),
    pharmacy: enabledModules.has('pharmacy'),
    clinic: enabledModules.has('clinic'),
    waterRefilling: enabledModules.has('water-refilling')
  };
}

export function isBusinessInventoryEnabled(settings = {}) {
  return typeof settings.inventoryEnabled === 'boolean'
    ? settings.inventoryEnabled
    : settings.serviceMode !== true;
}

export function getBusinessConfigurationConflict(settings = {}) {
  const capabilities = getBusinessCapabilities(settings);
  if (capabilities.pharmacy && !capabilities.inventory) {
    return 'Pharmacy requires inventory and stock tracking. Enable Inventory & stock tracking to continue.';
  }
  if (capabilities.waterRefilling && !capabilities.inventory) {
    return 'Water Refilling requires inventory and stock tracking. Enable Inventory & stock tracking to continue.';
  }
  return '';
}

export function normalizeBusinessMode(settings = {}) {
  if (Number(settings.businessConfigVersion) >= 1 && Array.isArray(settings.enabledModules)) {
    const modules = new Set(settings.enabledModules);
    if (modules.has('pharmacy') && modules.has('clinic')) return 'pharmacy-clinic';
    if (modules.has('pharmacy')) return 'pharmacy';
    if (modules.has('clinic')) return 'clinic';
    return 'shop';
  }

  const savedMode = String(settings.businessMode || '').trim().toLowerCase();
  if (LEGACY_BUSINESS_MODES.includes(savedMode) && (savedMode !== 'shop'
    || (settings.pharmacyMode !== true && settings.clinicMode !== true))) {
    return savedMode;
  }

  if (settings.pharmacyMode === true && settings.clinicMode === true) return 'pharmacy-clinic';
  if (settings.clinicMode === true) return 'clinic';
  if (settings.pharmacyMode === true) return 'pharmacy';
  return 'shop';
}

export function getBusinessModeFlags(mode = 'shop') {
  const businessMode = LEGACY_BUSINESS_MODES.includes(mode) ? mode : 'shop';
  return {
    businessMode,
    pharmacyMode: businessMode === 'pharmacy' || businessMode === 'pharmacy-clinic',
    clinicMode: businessMode === 'clinic' || businessMode === 'pharmacy-clinic'
  };
}

export function getBusinessModeConflict({
  businessMode = 'shop',
  serviceMode = false,
  waterRefillingMode = false
} = {}) {
  const flags = getBusinessModeFlags(businessMode);
  if (serviceMode && flags.pharmacyMode) {
    return 'Pharmacy inventory requires stock tracking and cannot be combined with the service-only workflow.';
  }
  if (waterRefillingMode && (flags.pharmacyMode || flags.clinicMode || serviceMode)) {
    return 'Water Refilling Mode cannot be combined with Pharmacy or Clinic mode or the service-only workflow.';
  }
  return '';
}

export function normalizeBusinessModeSettings(settings = {}) {
  const configuration = normalizeBusinessConfiguration(settings);
  const capabilities = getBusinessCapabilities(configuration);
  const businessMode = capabilities.pharmacy && capabilities.clinic
    ? 'pharmacy-clinic'
    : capabilities.pharmacy
      ? 'pharmacy'
      : capabilities.clinic
        ? 'clinic'
        : 'shop';

  return {
    ...settings,
    ...configuration,
    dispensingType: configuration.dispensingType,
    businessMode,
    inventoryEnabled: capabilities.inventory,
    serviceMode: capabilities.serviceWorkflow,
    pharmacyMode: capabilities.pharmacy,
    clinicMode: capabilities.clinic,
    waterRefillingMode: capabilities.waterRefilling
  };
}
