import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('service worker leaves GitHub preview requests to the preview server', async () => {
  const serviceWorkerSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const self = {
    location: { hostname: 'curly-sniffle-5500.app.github.dev' },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting: () => {}
  };

  vm.runInNewContext(serviceWorkerSource, { self });

  let installTask;
  listeners.get('install')({ waitUntil: task => { installTask = task; } });
  await installTask;

  let intercepted = false;
  listeners.get('fetch')({
    request: { method: 'GET' },
    respondWith: () => { intercepted = true; }
  });

  assert.equal(intercepted, false);
});

test('dashboard network health probe skips GitHub preview tunnels', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const probeStart = appSource.indexOf('function measureDashboardNetworkLatency()');
  const probeEnd = appSource.indexOf('\nfunction refreshDashboardNetworkHealth()', probeStart);
  const probeSource = appSource.slice(probeStart, probeEnd);

  assert.match(probeSource, /if \(window\.location\.hostname\.endsWith\('\.github\.dev'\)\) return;/);
});
