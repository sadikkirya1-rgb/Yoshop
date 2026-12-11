import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateNetworkQuality, getAdaptiveSyncConcurrency } from '../network-utils.mjs';

test('network quality does not infer slow bandwidth from latency', () => {
  assert.equal(estimateNetworkQuality({ online: true }), null);
  assert.equal(estimateNetworkQuality({ online: true, effectiveType: '4g', downlink: 20 }), 92.5);
  assert.equal(estimateNetworkQuality({ online: true, effectiveType: '4g', downlink: 3.15 }), 74);
  assert.equal(estimateNetworkQuality({ online: true, downlink: 3.15 }), 63);
  assert.equal(estimateNetworkQuality({ online: true, effectiveType: '4g', downlink: 20, rtt: 2500 }), 92.5);
  assert.equal(estimateNetworkQuality({ online: false, effectiveType: '4g', downlink: 20 }), 0);
});

test('sync concurrency adapts to browser-reported network quality and data saver', () => {
  assert.equal(getAdaptiveSyncConcurrency({ effectiveType: 'slow-2g' }), 1);
  assert.equal(getAdaptiveSyncConcurrency({ effectiveType: '2g' }), 3);
  assert.equal(getAdaptiveSyncConcurrency({ effectiveType: '3g' }), 6);
  assert.equal(getAdaptiveSyncConcurrency({ downlink: 0.3 }), 1);
  assert.equal(getAdaptiveSyncConcurrency({ downlink: 2 }), 6);
  assert.equal(getAdaptiveSyncConcurrency({ downlink: 12 }), 12);
  assert.equal(getAdaptiveSyncConcurrency({ saveData: true, downlink: 20 }), 1);
});
