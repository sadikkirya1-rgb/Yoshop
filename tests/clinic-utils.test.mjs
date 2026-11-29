import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createClinicAppointment,
  isValidPatientBirthDate,
  transitionClinicAppointment
} from '../clinic-utils.mjs';

test('patient date of birth validation rejects invalid and future dates', () => {
  const today = new Date(2026, 10, 29);
  assert.equal(isValidPatientBirthDate('2000-02-29', today), true);
  assert.equal(isValidPatientBirthDate('2026-02-30', today), false);
  assert.equal(isValidPatientBirthDate('2026-11-30', today), false);
});

test('clinic appointments require a patient and normalize their timestamp', () => {
  const appointment = createClinicAppointment({
    id: 'appointment-1',
    patientId: 'patient-1',
    dateTime: '2026-11-29T14:30',
    providerName: '  Dr. Example  ',
    now: '2026-11-29T13:00:00.000Z'
  });

  assert.equal(appointment.id, 'appointment-1');
  assert.equal(appointment.patientId, 'patient-1');
  assert.equal(appointment.providerName, 'Dr. Example');
  assert.equal(appointment.status, 'scheduled');
  assert.throws(() => createClinicAppointment({ dateTime: 'invalid' }), /appointment ID and patient/);
  assert.throws(() => createClinicAppointment({
    id: 'appointment-2',
    patientId: 'patient-1',
    dateTime: 'invalid'
  }), /valid appointment date and time/);
});

test('clinic appointment status changes follow the check-in workflow', () => {
  const scheduled = {
    id: 'appointment-1',
    status: 'scheduled'
  };
  const checkedIn = transitionClinicAppointment(scheduled, 'checked_in', '2026-11-29T14:31:00.000Z');
  assert.equal(checkedIn.status, 'checked_in');
  assert.equal(checkedIn.updatedAt, '2026-11-29T14:31:00.000Z');
  assert.equal(transitionClinicAppointment(checkedIn, 'completed').status, 'completed');
  assert.throws(() => transitionClinicAppointment(checkedIn, 'scheduled'), /not allowed/);
  assert.throws(() => transitionClinicAppointment({ status: 'completed' }, 'cancelled'), /not allowed/);
});
