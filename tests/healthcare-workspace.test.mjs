import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('Healthcare workspace has separate accessible operational views', () => {
  const healthcareSection = html.match(/<section id="healthcareTab"[\s\S]*?<\/section>/)?.[0] || '';
  assert.ok(healthcareSection);

  for (const view of [
    'overview', 'patients', 'appointments', 'providers', 'services',
    'billing', 'prescriptions', 'reports', 'privacy'
  ]) {
    assert.match(healthcareSection, new RegExp(`data-healthcare-view="${view}"`));
    assert.match(healthcareSection, new RegExp(`id="healthcareView${view[0].toUpperCase()}${view.slice(1)}"`));
  }
  assert.match(healthcareSection, /id="healthcareOverviewSummary"/);
  assert.match(healthcareSection, /id="healthcarePatientsSummary"/);
  assert.match(healthcareSection, /id="healthcareAppointmentsSummary"/);
  assert.match(app, /function setHealthcareView\(view, tabButton\)/);
  assert.match(app, /if \(panel\) panel\.hidden = name !== view;/);
  assert.match(app, /settings\?\.pharmacyMode === true && \([\s\S]*?pharmacy\.prescriptions\.read/);
  for (const handler of [
    'selectPharmacyPrescriptionRecord',
    'toggleHealthcarePatientForm',
    'saveHealthcarePatient',
    'toggleHealthcareProviderForm',
    'saveHealthcareProvider',
    'toggleHealthcareServiceForm',
    'saveHealthcareService',
    'toggleHealthcarePrescriptionForm',
    'saveHealthcarePrescription',
    'updateHealthcarePrescription'
  ]) {
    assert.match(app, new RegExp(`window\\.${handler} = ${handler};`));
  }
});

test('every Healthcare section has four summary cards and a shared date-range filter', () => {
  const views = [
    'overview', 'patients', 'appointments', 'providers', 'services',
    'billing', 'prescriptions', 'reports', 'privacy'
  ];
  for (const view of views) {
    const summaryId = `healthcare${view[0].toUpperCase()}${view.slice(1)}Summary`;
    const summaryCall = app.match(new RegExp(`renderHealthcareSummary\\('${summaryId}', \\[([\\s\\S]*?)\\]\\);`));
    assert.ok(summaryCall, `${summaryId} is rendered`);
    assert.equal([...summaryCall[1].matchAll(/\{ icon:/g)].length, 4, `${summaryId} has four cards`);
    assert.match(html, new RegExp(`id="healthcare${view[0].toUpperCase()}${view.slice(1)}DateFilters" class="healthcare-date-filters"`));
  }
  assert.match(app, /All Time/);
  assert.match(app, /Last week/);
  assert.match(app, /Last Month/);
  assert.match(app, /data-healthcare-apply-range/);
});

test('appointment scheduling button appears above its appointment fields form', () => {
  const form = html.match(/<form id="clinicAppointmentForm"[\s\S]*?<\/form>/)?.[0] || '';
  assert.ok(form);
  assert.ok(form.indexOf('Schedule appointment') < form.indexOf('clinicAppointmentPatient'));
  assert.match(form, /onsubmit="scheduleClinicAppointment\(event\)"/);
  assert.match(form, /healthcare-appointment-fields/);
});
