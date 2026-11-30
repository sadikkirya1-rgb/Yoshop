import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHealthcarePrescription,
  hasProviderScheduleConflict,
  recordHealthcarePrescriptionDispense,
  transitionHealthcarePrescription
} from '../healthcare-utils.mjs';

const prescription = () => createHealthcarePrescription({
  id: 'rx-1',
  patientId: 'patient-1',
  patientName: 'Patient One',
  prescriberName: 'Provider One',
  date: '2025-01-01',
  medicineProductId: 'medicine-1',
  medicineName: 'Medicine One',
  prescribedQuantity: 5,
  directions: 'As written by prescriber',
  createdAt: '2025-01-02T00:00:00.000Z'
});

test('provider conflict detection checks overlapping active appointments only', () => {
  const appointments = [{
    id: 'appointment-1',
    providerId: 'provider-1',
    dateTime: '2025-02-01T10:00:00.000Z',
    durationMinutes: 30,
    status: 'scheduled'
  }];
  assert.equal(hasProviderScheduleConflict(appointments, {
    providerId: 'provider-1',
    dateTime: '2025-02-01T10:15:00.000Z',
    durationMinutes: 30
  }), true);
  assert.equal(hasProviderScheduleConflict(appointments, {
    providerId: 'provider-1',
    dateTime: '2025-02-01T10:30:00.000Z',
    durationMinutes: 30
  }), false);
  assert.equal(hasProviderScheduleConflict(appointments.map(item => ({ ...item, status: 'cancelled' })), {
    providerId: 'provider-1',
    dateTime: '2025-02-01T10:15:00.000Z'
  }), false);
});

test('prescription dispensing tracks partial and complete quantities with batch history', () => {
  const verified = transitionHealthcarePrescription(prescription(), 'verified', {
    updatedAt: '2025-01-02T01:00:00.000Z',
    updatedBy: 'staff-1'
  });
  const partial = recordHealthcarePrescriptionDispense(verified, {
    quantity: 2,
    allocations: [{ batchId: 'batch-1', quantity: 2 }],
    saleId: 'sale-1',
    dispensedAt: '2025-01-03T00:00:00.000Z',
    dispensedBy: 'staff-2'
  });
  assert.equal(partial.status, 'partially_dispensed');
  assert.equal(partial.dispensedQuantity, 2);
  assert.deepEqual(partial.dispensingHistory[0].allocations, [{ batchId: 'batch-1', quantity: 2 }]);

  const complete = recordHealthcarePrescriptionDispense(partial, {
    quantity: 3,
    allocations: [{ batchId: 'batch-2', quantity: 3 }]
  });
  assert.equal(complete.status, 'dispensed');
  assert.equal(complete.dispensedQuantity, 5);
  assert.throws(() => recordHealthcarePrescriptionDispense(complete, { quantity: 1 }), /Only verified prescriptions/);
});

test('prescription transitions reject dispensing beyond the prescribed quantity', () => {
  const verified = transitionHealthcarePrescription(prescription(), 'verified');
  assert.throws(() => recordHealthcarePrescriptionDispense(verified, { quantity: 6 }), /cannot exceed/);
  assert.throws(() => transitionHealthcarePrescription(prescription(), 'dispensed'), /not allowed/);
});
