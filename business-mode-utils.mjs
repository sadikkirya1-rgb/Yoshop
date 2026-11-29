export const BUSINESS_MODES = Object.freeze([
  'shop',
  'pharmacy',
  'clinic',
  'pharmacy-clinic'
]);

export function normalizeBusinessMode(settings = {}) {
  const savedMode = String(settings.businessMode || '').trim().toLowerCase();
  if (BUSINESS_MODES.includes(savedMode) && (savedMode !== 'shop'
    || (settings.pharmacyMode !== true && settings.clinicMode !== true))) {
    return savedMode;
  }

  if (settings.pharmacyMode === true && settings.clinicMode === true) return 'pharmacy-clinic';
  if (settings.clinicMode === true) return 'clinic';
  if (settings.pharmacyMode === true) return 'pharmacy';
  return 'shop';
}

export function getBusinessModeFlags(mode = 'shop') {
  const businessMode = BUSINESS_MODES.includes(mode) ? mode : 'shop';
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
  return {
    ...settings,
    ...getBusinessModeFlags(normalizeBusinessMode(settings))
  };
}
