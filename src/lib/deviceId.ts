const DEVICE_ID_KEY = 've_device_id_v1';
const SESSION_ID_KEY = 've_session_id_v1';

function makeRandomId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    // fallback below
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const next = makeRandomId('dev');
    localStorage.setItem(DEVICE_ID_KEY, next);
    return next;
  } catch {
    return makeRandomId('dev');
  }
}

export function getOrCreateSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const next = makeRandomId('sess');
    sessionStorage.setItem(SESSION_ID_KEY, next);
    return next;
  } catch {
    return makeRandomId('sess');
  }
}
