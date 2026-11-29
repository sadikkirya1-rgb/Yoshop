import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  getBusinessModeConflict,
  getBusinessModeFlags,
  normalizeBusinessMode,
  normalizeBusinessModeSettings
} from '../business-mode-utils.mjs';

test('business mode migration preserves existing pharmacy settings and defaults to shop', () => {
  assert.equal(normalizeBusinessMode({ pharmacyMode: true }), 'pharmacy');
  assert.equal(normalizeBusinessMode({ businessMode: 'shop', pharmacyMode: true }), 'pharmacy');
  assert.equal(normalizeBusinessMode({}), 'shop');
  assert.deepEqual(normalizeBusinessModeSettings({ pharmacyMode: true }), {
    pharmacyMode: true,
    businessMode: 'pharmacy',
    clinicMode: false
  });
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

test('business mode controls have their own settings accordion outside Business Details', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const detailsStart = html.indexOf('id="restaurantDetailsSettings"');
  const modeStart = html.indexOf('id="businessModeSettings"');
  const securityStart = html.indexOf('id="securitySettingsGroup"', modeStart);
  const detailsSection = html.slice(detailsStart, modeStart);
  const modeSection = html.slice(modeStart, securityStart);

  assert.ok(detailsStart >= 0 && modeStart > detailsStart && securityStart > modeStart);
  assert.doesNotMatch(detailsSection, /id="(?:businessMode|serviceMode|waterRefillingMode)"/);
  assert.match(modeSection, /class="settings-header">Business Mode<\/h4>/);
  for (const mode of ['shop', 'pharmacy', 'clinic', 'pharmacy-clinic']) {
    assert.match(modeSection, new RegExp(`name="businessMode" value="${mode}"`));
  }
  assert.match(modeSection, /id="serviceMode"/);
  assert.match(modeSection, /id="waterRefillingMode"/);
  assert.match(modeSection, /onclick="saveSettings\(\)">Save Settings<\/button>/);
});
