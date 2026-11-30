import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('business ID allocation scans existing users only to initialize its counter', () => {
  const functionsSource = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');

  assert.match(
    functionsSource,
    /if \(allocatorData\.initialized !== true \|\| allocatedNumber === null\) \{\s*const usersSnap = await transaction\.get\(db\.collection\("users"\)\.select\("businessId", "shopId"\)\);/
  );
  assert.match(functionsSource, /lastAllocated: businessId,\s*initialized: true,/);
});
