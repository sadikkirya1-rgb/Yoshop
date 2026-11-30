import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('Healthcare workspace has separate accessible overview, patients, and appointments views', () => {
  const healthcareSection = html.match(/<section id="healthcareTab"[\s\S]*?<\/section>/)?.[0] || '';
  assert.ok(healthcareSection);

  for (const view of ['overview', 'patients', 'appointments']) {
    assert.match(healthcareSection, new RegExp(`data-healthcare-view="${view}"`));
    assert.match(healthcareSection, new RegExp(`id="healthcareView${view[0].toUpperCase()}${view.slice(1)}"`));
  }
  assert.match(healthcareSection, /id="healthcareOverviewSummary"/);
  assert.match(healthcareSection, /id="healthcarePatientsSummary"/);
  assert.match(healthcareSection, /id="healthcareAppointmentsSummary"/);
  assert.match(app, /function setHealthcareView\(view, tabButton\)/);
  assert.match(app, /if \(panel\) panel\.hidden = name !== view;/);
});
