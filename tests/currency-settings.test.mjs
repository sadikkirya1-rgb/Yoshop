import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Philippine peso selection updates the shared app currency displays', () => {
  const appSource = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.match(appSource, /"₱": "PHP \(Philippine Peso\)"/);
  assert.match(
    appSource,
    /select\.onchange = \(\) => \{\s*settings\.currency = select\.value;\s*updateCurrencyDisplay\(\);\s*\};/
  );
  assert.match(appSource, /function getCurrencySymbol\(\) \{\s*return settings\?\.currency \|\| '\$';/);
  assert.match(appSource, /document\.querySelectorAll\('\.currency-symbol'\)\.forEach/);
});
