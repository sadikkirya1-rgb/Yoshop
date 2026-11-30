function normalizeText(value, label) {
  const text = String(value || '').trim();
  if (!text) throw new Error(`${label} is required.`);
  return text;
}

export function createHealthcareProvider({ id, name, specialty = '', availability = '' } = {}) {
  return {
    id: normalizeText(id, 'Provider ID'),
    name: normalizeText(name, 'Provider name'),
    specialty: String(specialty || '').trim(),
    availability: String(availability || '').trim(),
    active: true
  };
}

export function createHealthcareService({ id, name, durationMinutes, fee } = {}) {
  const duration = Number(durationMinutes);
  const standardFee = Number(fee);
  if (!Number.isInteger(duration) || duration < 5 || duration > 1440) {
    throw new Error('Service duration must be between 5 and 1440 whole minutes.');
  }
  if (!Number.isFinite(standardFee) || standardFee < 0) {
    throw new Error('Enter a valid non-negative service fee.');
  }
  return {
    id: normalizeText(id, 'Service ID'),
    name: normalizeText(name, 'Service name'),
    durationMinutes: duration,
    fee: standardFee,
    active: true
  };
}

export function hasProviderScheduleConflict(appointments, {
  providerId,
  dateTime,
  durationMinutes = 30,
  ignoreAppointmentId = ''
} = {}) {
  if (!providerId) return false;
  const start = new Date(dateTime).getTime();
  if (!Number.isFinite(start)) throw new Error('Enter a valid appointment date and time.');
  const duration = Number(durationMinutes);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Appointment duration must be greater than zero.');
  const end = start + duration * 60_000;

  return (Array.isArray(appointments) ? appointments : []).some(appointment => {
    if (!appointment || appointment.id === ignoreAppointmentId
      || appointment.providerId !== providerId
      || !['scheduled', 'checked_in'].includes(appointment.status)) return false;
    const appointmentStart = new Date(appointment.dateTime).getTime();
    if (!Number.isFinite(appointmentStart)) return false;
    const appointmentEnd = appointmentStart + (Number(appointment.durationMinutes) || 30) * 60_000;
    return start < appointmentEnd && appointmentStart < end;
  });
}

export function createHealthcarePrescription({
  id,
  patientId,
  patientName,
  prescriberName,
  date,
  reference = '',
  medicineProductId,
  medicineName,
  prescribedQuantity,
  directions,
  createdAt = new Date().toISOString(),
  createdBy = ''
} = {}) {
  const quantity = Number(prescribedQuantity);
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error('Prescribed quantity must be a positive whole number.');
  }
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))
    ? new Date(`${date}T00:00:00.000Z`)
    : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new Error('Enter a valid prescription date.');
  }
  if (date > String(createdAt).slice(0, 10)) throw new Error('Prescription date cannot be in the future.');

  return {
    id: normalizeText(id, 'Prescription ID'),
    patientId: normalizeText(patientId, 'Patient'),
    patientName: normalizeText(patientName, 'Patient'),
    prescriberName: normalizeText(prescriberName, 'Prescriber name'),
    date,
    reference: String(reference || '').trim(),
    medicineProductId: normalizeText(medicineProductId, 'Medicine'),
    medicineName: normalizeText(medicineName, 'Medicine'),
    prescribedQuantity: quantity,
    dispensedQuantity: 0,
    directions: normalizeText(directions, 'Prescriber directions'),
    status: 'pending',
    reviewHistory: [],
    dispensingHistory: [],
    createdAt,
    createdBy
  };
}

const PRESCRIPTION_TRANSITIONS = {
  pending: ['verified', 'cancelled'],
  verified: ['cancelled'],
  partially_dispensed: ['cancelled'],
  dispensed: [],
  cancelled: []
};

export function transitionHealthcarePrescription(prescription, nextStatus, {
  updatedAt = new Date().toISOString(),
  updatedBy = '',
  note = ''
} = {}) {
  if (!PRESCRIPTION_TRANSITIONS[prescription?.status]?.includes(nextStatus)) {
    throw new Error('This prescription status change is not allowed.');
  }
  const reviewHistory = [...(Array.isArray(prescription.reviewHistory) ? prescription.reviewHistory : [])];
  reviewHistory.push({ status: nextStatus, updatedAt, updatedBy, note: String(note || '').trim() });
  return { ...prescription, status: nextStatus, reviewHistory, updatedAt, updatedBy };
}

export function recordHealthcarePrescriptionDispense(prescription, {
  quantity,
  allocations = [],
  saleId = '',
  dispensedAt = new Date().toISOString(),
  dispensedBy = ''
} = {}) {
  if (!['verified', 'partially_dispensed'].includes(prescription?.status)) {
    throw new Error('Only verified prescriptions can be dispensed.');
  }
  const dispenseQuantity = Number(quantity);
  if (!Number.isInteger(dispenseQuantity) || dispenseQuantity <= 0) {
    throw new Error('Dispensed quantity must be a positive whole number.');
  }
  const nextDispensedQuantity = Number(prescription.dispensedQuantity || 0) + dispenseQuantity;
  if (nextDispensedQuantity > Number(prescription.prescribedQuantity)) {
    throw new Error('Dispensed quantity cannot exceed the prescribed quantity.');
  }
  const dispensingHistory = [...(Array.isArray(prescription.dispensingHistory) ? prescription.dispensingHistory : [])];
  dispensingHistory.push({
    quantity: dispenseQuantity,
    allocations: allocations.map(allocation => ({ ...allocation })),
    saleId,
    dispensedAt,
    dispensedBy
  });
  return {
    ...prescription,
    dispensedQuantity: nextDispensedQuantity,
    status: nextDispensedQuantity === Number(prescription.prescribedQuantity)
      ? 'dispensed'
      : 'partially_dispensed',
    dispensingHistory,
    updatedAt: dispensedAt,
    updatedBy: dispensedBy
  };
}
