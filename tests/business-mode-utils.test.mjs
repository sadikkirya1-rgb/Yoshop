import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BUSINESS_CATEGORIES,
  BUSINESS_MODULES,
  BUSINESS_PROFILES,
  getBusinessCapabilities,
  getBusinessConfigurationConflict,
  getDefaultBusinessModules,
  getBusinessModulesForCategory,
  getBusinessModeConflict,
  getBusinessModeFlags,
  getBusinessProfilesForCategory,
  isBusinessInventoryEnabled,
  normalizeBusinessMode,
  normalizeBusinessModeSettings
} from '../business-mode-utils.mjs';

test('business mode migration preserves existing pharmacy settings and defaults to shop', () => {
  assert.equal(normalizeBusinessMode({ pharmacyMode: true }), 'pharmacy');
  assert.equal(normalizeBusinessMode({ businessMode: 'shop', pharmacyMode: true }), 'pharmacy');
  assert.equal(normalizeBusinessMode({}), 'shop');
  const migratedSettings = normalizeBusinessModeSettings({ pharmacyMode: true });
  assert.equal(migratedSettings.businessCategory, 'healthcare-pharmacy');
  assert.equal(migratedSettings.businessProfile, 'healthcare');
  assert.deepEqual(migratedSettings.enabledModules, ['inventory', 'pharmacy']);
  assert.equal(migratedSettings.businessMode, 'pharmacy');
  assert.equal(migratedSettings.pharmacyMode, true);
  assert.equal(migratedSettings.inventoryEnabled, true);
});

test('legacy service mode migrates to service capability with optional inventory disabled', () => {
  const migratedSettings = normalizeBusinessModeSettings({ serviceMode: true });

  assert.equal(migratedSettings.businessCategory, 'services-repair');
  assert.equal(migratedSettings.businessProfile, 'service-business');
  assert.deepEqual(migratedSettings.enabledModules, ['service-workflow']);
  assert.equal(migratedSettings.serviceMode, true);
  assert.equal(migratedSettings.inventoryEnabled, false);
  assert.deepEqual(normalizeBusinessModeSettings(migratedSettings).enabledModules, ['service-workflow']);
});

test('mode flags support clinic, pharmacy, and combined operations', () => {
  assert.deepEqual(getBusinessModeFlags('clinic'), {
    businessMode: 'clinic',
    pharmacyMode: false,
    clinicMode: true
  });
  assert.deepEqual(getBusinessModeFlags('pharmacy-clinic'), {
    businessMode: 'pharmacy-clinic',
    pharmacyMode: true,
    clinicMode: true
  });
});

test('incompatible inventory and service workflows are rejected without blocking clinic services', () => {
  assert.match(getBusinessModeConflict({ businessMode: 'pharmacy', serviceMode: true }), /stock tracking/);
  assert.match(getBusinessModeConflict({ businessMode: 'clinic', waterRefillingMode: true }), /Water Refilling/);
  assert.equal(getBusinessModeConflict({ businessMode: 'clinic', serviceMode: true }), '');
});

test('business types use internal categories and expose only supported profiles', () => {
  assert.deepEqual(BUSINESS_CATEGORIES.map(category => category.id), [
    'retail-wholesale',
    'food-hospitality',
    'services-repair',
    'healthcare-pharmacy',
    'refilling-dispensing',
    'other'
  ]);
  assert.equal(
    BUSINESS_CATEGORIES.find(category => category.id === 'healthcare-pharmacy')?.label,
    'Healthcare'
  );
  assert.deepEqual(getBusinessProfilesForCategory('healthcare-pharmacy').map(profile => profile.id), [
    'healthcare'
  ]);
  assert.deepEqual(getBusinessProfilesForCategory('refilling-dispensing').map(profile => profile.id), [
    'refilling-station'
  ]);
  assert.equal(BUSINESS_PROFILES.some(profile => ['pharmacy', 'clinic', 'pharmacy-clinic'].includes(profile.id)), false);
  assert.deepEqual(getDefaultBusinessModules('retail-shop'), ['inventory']);
  assert.deepEqual(getDefaultBusinessModules('restaurant'), ['restaurant', 'inventory']);
  assert.ok(getBusinessModulesForCategory('retail-wholesale').some(module => module.id === 'restaurant'));
  assert.deepEqual(getBusinessModulesForCategory('services-repair').map(module => module.id), [
    'service-workflow',
    'inventory'
  ]);
  assert.deepEqual(getBusinessModulesForCategory('refilling-dispensing', 'fuel').map(module => module.id), [
    'inventory'
  ]);
});

test('legacy combined profiles migrate to one business type with both workflows enabled', () => {
  const migratedSettings = normalizeBusinessModeSettings({
    businessMode: 'pharmacy-clinic',
    pharmacyMode: true,
    clinicMode: true
  });

  assert.equal(migratedSettings.businessProfile, 'healthcare');
  assert.deepEqual(migratedSettings.enabledModules, ['inventory', 'pharmacy', 'clinic']);
  assert.equal(normalizeBusinessMode(migratedSettings), 'pharmacy-clinic');
});

test('refilling subtypes keep generic inventory and only enable water-specific operations for water', () => {
  const fuelSettings = normalizeBusinessModeSettings({
    businessConfigVersion: 1,
    businessProfile: 'refilling-station',
    dispensingType: 'fuel',
    enabledModules: ['inventory', 'water-refilling']
  });
  const previousWaterSettings = normalizeBusinessModeSettings({
    businessConfigVersion: 1,
    businessProfile: 'water-refilling',
    enabledModules: ['inventory', 'water-refilling']
  });

  assert.equal(fuelSettings.dispensingType, 'fuel');
  assert.deepEqual(fuelSettings.enabledModules, ['inventory']);
  assert.equal(fuelSettings.waterRefillingMode, false);
  assert.equal(previousWaterSettings.businessProfile, 'refilling-station');
  assert.equal(previousWaterSettings.dispensingType, 'water');
  assert.equal(previousWaterSettings.waterRefillingMode, true);
});

test('service workflows can be combined with inventory while pharmacy requires inventory', () => {
  const combinedCapabilities = getBusinessCapabilities({
    businessConfigVersion: 1,
    businessCategory: 'services-repair',
    businessProfile: 'service-business',
    enabledModules: ['service-workflow', 'inventory']
  });
  assert.equal(combinedCapabilities.serviceWorkflow, true);
  assert.equal(combinedCapabilities.inventory, true);
  assert.equal(isBusinessInventoryEnabled(combinedCapabilities), true);
  assert.equal(getBusinessConfigurationConflict(combinedCapabilities), '');
  assert.equal(isBusinessInventoryEnabled({ serviceMode: true }), false);
  assert.equal(isBusinessInventoryEnabled({ serviceMode: true, inventoryEnabled: true }), true);
  assert.match(getBusinessConfigurationConflict({
    businessConfigVersion: 1,
    businessCategory: 'healthcare-pharmacy',
    businessProfile: 'pharmacy',
    enabledModules: ['pharmacy']
  }), /requires inventory/);
});

test('business type controls have their own settings accordion outside Business Details', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const detailsStart = html.indexOf('id="restaurantDetailsSettings"');
  const modeStart = html.indexOf('id="businessModeSettings"');
  const securityStart = html.indexOf('id="securitySettingsGroup"', modeStart);
  const detailsSection = html.slice(detailsStart, modeStart);
  const modeSection = html.slice(modeStart, securityStart);

  assert.ok(detailsStart >= 0 && modeStart > detailsStart && securityStart > modeStart);
  assert.match(detailsSection, /class="business-details-fields"/);
  const businessDetailsFields = detailsSection.match(/<div class="business-details-fields">([\s\S]*?)<\/div>\s*<h4>/)?.[1] || '';
  assert.ok(businessDetailsFields);
  assert.doesNotMatch(businessDetailsFields, /<label\b/);
  assert.match(businessDetailsFields, /id="companyName"[^>]*aria-label="Company Name"[^>]*placeholder="Company Name"/);
  assert.match(businessDetailsFields, /id="customerEmailSender"[^>]*placeholder="Customer Email Sender"/);
  assert.match(businessDetailsFields, /id="defaultMarkup"[^>]*placeholder="Default Markup \(%\)"/);
  assert.match(businessDetailsFields, /id="invoiceDateFormat"[^>]*aria-label="Invoice\/Bill Date Format"/);
  assert.doesNotMatch(businessDetailsFields, /invoiceCustomDateFormat/);
  assert.doesNotMatch(detailsSection, /id="(?:businessType|businessCategory|businessProfile|serviceMode|waterRefillingMode)"/);
  assert.match(modeSection, /class="settings-header">Business Type &amp; Workflows<\/h4>/);
  assert.match(modeSection, /id="businessType"/);
  assert.match(modeSection, /id="dispensingType"/);
  assert.match(modeSection, /id="businessModuleOptions"/);
  assert.doesNotMatch(modeSection, /id="(?:serviceMode|waterRefillingMode)"/);
  assert.match(modeSection, /Retail needs products and stock—not ingredients/);
  assert.match(modeSection, /specialized fuel-pump, tank, milk-batch, and cold-chain workflows are not included/);
  assert.match(detailsSection, /class="btn business-mode-save" type="button" onclick="saveSettings\(\)">Save Settings<\/button>/);
  assert.match(modeSection, /class="btn business-mode-save" type="button" onclick="saveSettings\(\)">Save Business Type &amp; Workflows<\/button>/);
  assert.ok(modeSection.indexOf('id="businessModuleOptions"') < modeSection.indexOf('Save Business Type &amp; Workflows'));
  assert.ok(modeSection.indexOf('Refilling businesses can use general sales') < modeSection.indexOf('Save Business Type &amp; Workflows'));

  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /placeholder\.textContent = 'Currency'/);
  assert.match(app, /recipeBuilder\.hidden = !hasBusinessModule\('restaurant'\)/);
  assert.match(app, /dispensingTypeRow\.style\.display = isRefillingStation \? '' : 'none'/);
  const accordionStart = app.indexOf('function setupSettingsAccordion()');
  const accordionEnd = app.indexOf('// ===== Inventory Management (Settings Tab) =====', accordionStart);
  const accordionSetup = app.slice(accordionStart, accordionEnd);
  const paddingAssignment = accordionSetup.indexOf('content.style.padding = "20px"');
  const heightMeasurement = accordionSetup.indexOf('content.style.maxHeight = content.scrollHeight + "px"');
  assert.ok(accordionStart >= 0 && accordionEnd > accordionStart);
  assert.ok(paddingAssignment >= 0 && heightMeasurement > paddingAssignment);

  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /#restaurantDetailsSettings \.business-details-fields\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit/s);
  assert.match(css, /#restaurantDetailsSettings \.business-details-fields input,\s*#restaurantDetailsSettings \.business-details-fields select\s*\{[^}]*flex:\s*0 0 30px;[^}]*height:\s*30px;[^}]*min-height:\s*30px;[^}]*padding:\s*2px 8px;/s);
  assert.match(css, /\.business-mode-save\s*\{[^}]*position:\s*sticky/s);
});
