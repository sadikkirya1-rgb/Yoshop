import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('service worker leaves GitHub preview requests to the preview server', async () => {
  const serviceWorkerSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const self = {
    location: {
      hostname: 'curly-sniffle-5500.app.github.dev',
      origin: 'https://curly-sniffle-5500.app.github.dev'
    },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting: () => {}
  };

  vm.runInNewContext(serviceWorkerSource, { self, URL });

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

test('service worker serves a cached app-shell file while refreshing it in the background', async () => {
  const serviceWorkerSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const cachedResponse = { source: 'cache' };
  const refreshedResponse = {
    ok: true,
    type: 'basic',
    source: 'network',
    clone() {
      return this;
    }
  };
  const cacheWrites = [];
  let resolveNetwork;
  const networkPromise = new Promise((resolve) => {
    resolveNetwork = resolve;
  });
  let responsePromise;
  let backgroundWork;
  const self = {
    location: { hostname: 'yoshop.netlify.app', origin: 'https://yoshop.netlify.app' },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting: () => {}
  };
  const cache = {
    put: async (key) => cacheWrites.push(key)
  };

  vm.runInNewContext(serviceWorkerSource, {
    self,
    URL,
    caches: {
      match: async () => cachedResponse,
      open: async () => cache
    },
    fetch: () => networkPromise
  });

  listeners.get('fetch')({
    request: {
      method: 'GET',
      url: 'https://yoshop.netlify.app/app.js?v=test',
      mode: 'cors'
    },
    waitUntil: (promise) => { backgroundWork = promise; },
    respondWith: (promise) => { responsePromise = promise; }
  });

  assert.equal(await responsePromise, cachedResponse);
  resolveNetwork(refreshedResponse);
  await backgroundWork;
  assert.deepEqual(cacheWrites, ['/app.js']);
});

test('service worker falls back to the cached app page when navigation is slow', async () => {
  const serviceWorkerSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const cachedPage = { source: 'cached-page' };
  let responsePromise;
  let backgroundWork;
  let networkRequested = false;
  const self = {
    location: { hostname: 'yoshop.netlify.app', origin: 'https://yoshop.netlify.app' },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting: () => {}
  };
  vm.runInNewContext(serviceWorkerSource, {
    self,
    URL,
    caches: {
      match: async (key) => key === '/index.html' ? cachedPage : null
    },
    fetch: () => {
      networkRequested = true;
      return new Promise(() => {});
    },
    setTimeout: (callback) => {
      callback();
      return 1;
    },
    clearTimeout: () => {}
  });

  listeners.get('fetch')({
    request: {
      method: 'GET',
      url: 'https://yoshop.netlify.app/index.html',
      mode: 'navigate',
      destination: 'document'
    },
    waitUntil: (promise) => { backgroundWork = promise; },
    respondWith: (promise) => { responsePromise = promise; }
  });

  assert.equal(await responsePromise, cachedPage);
  await backgroundWork;
  assert.equal(networkRequested, true);
});

test('dashboard network health reports when GitHub preview probes are unsupported', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const probeStart = appSource.indexOf('function measureDashboardNetworkLatency()');
  const probeEnd = appSource.indexOf('\nfunction refreshDashboardNetworkHealth()', probeStart);
  const probeSource = appSource.slice(probeStart, probeEnd);

  assert.match(probeSource, /if \(window\.location\.hostname\.endsWith\('\.github\.dev'\)\) \{[\s\S]*dashboardNetworkProbeStatus = 'not-supported'/);
  assert.match(appSource, /'Not measured in this preview'/);
});
