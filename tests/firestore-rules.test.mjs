import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

let testEnv;
const emulatorAvailable = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

test.before(async () => {
  if (!emulatorAvailable) return;
  testEnv = await initializeTestEnvironment({
    projectId: 'yoshop-rules-test',
    firestore: {
      rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8')
    }
  });
});

test.after(async () => {
  await testEnv?.cleanup();
});

test('tenant owner can read and write private shop data', { skip: !emulatorAvailable }, async () => {
  const ownerDb = testEnv.authenticatedContext('shop-owner').firestore();
  const profileRef = doc(ownerDb, 'users', 'shop-owner', 'data', 'shop_profile');

  await assertSucceeds(setDoc(profileRef, { settings: { name: 'Uganda Shop' } }, { merge: true }));
  await assertSucceeds(getDoc(profileRef));
});

test('anonymous users cannot read or write private shop data', { skip: !emulatorAvailable }, async () => {
  const guestDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(guestDb, 'users', 'shop-owner', 'data', 'shop_profile')));
});

test('one authenticated tenant cannot read another tenant data', { skip: !emulatorAvailable }, async () => {
  const db = testEnv.authenticatedContext('shop-a').firestore();
  await assertFails(getDoc(doc(db, 'users', 'shop-b', 'data', 'shop_profile')));
});
