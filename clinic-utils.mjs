const APPOINTMENT_STATUS_TRANSITIONS = new Map([
  ['scheduled', ['checked_in', 'cancelled']],
  ['checked_in', ['completed', 'cancelled']]
]);

export function isValidPatientBirthDate(value, today = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return false;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(year, month - 1, day);
  const currentDate = new Date(today);
  currentDate.setHours(0, 0, 0, 0);
  return date.getFullYear() === year
    && date.getMonth() === month - 1
    && date.getDate() === day
    && date <= currentDate;
}

export function createClinicAppointment({
  id,
  patientId,
  dateTime,
  providerName = '',
  providerId = '',
  serviceId = '',
  serviceName = '',
  durationMinutes = 30,
  now = new Date().toISOString()
} = {}) {
  const parsedDateTime = new Date(dateTime);
  if (!id || !patientId) throw new Error('An appointment ID and patient are required.');
  if (!dateTime || Number.isNaN(parsedDateTime.getTime())) throw new Error('Enter a valid appointment date and time.');
  if (!Number.isInteger(Number(durationMinutes)) || Number(durationMinutes) <= 0) {
    throw new Error('Appointment duration must be a positive whole number of minutes.');
  }

  return {
    id,
    patientId,
    dateTime: parsedDateTime.toISOString(),
    providerName: String(providerName || '').trim(),
    providerId: String(providerId || '').trim(),
    serviceId: String(serviceId || '').trim(),
    serviceName: String(serviceName || '').trim(),
    durationMinutes: Number(durationMinutes),
    status: 'scheduled',
    createdAt: now,
    updatedAt: now
  };
}

export function transitionClinicAppointment(appointment, nextStatus, updatedAt = new Date().toISOString()) {
  if (!APPOINTMENT_STATUS_TRANSITIONS.get(appointment?.status)?.includes(nextStatus)) {
    throw new Error('This appointment status change is not allowed.');
  }
  return { ...appointment, status: nextStatus, updatedAt };
}
