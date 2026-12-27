import { auth } from './firebase';
import { getOrCreateDeviceId } from './deviceId';

/**
 * Wrapper around fetch() that attaches the signed-in Firebase user's ID token
 * and persistent device ID header (`x-device-id`) for single-device enforcement.
 */
export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers ?? {});
  if (!headers.has('Content-Type') && init?.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('x-device-id')) {
    headers.set('x-device-id', getOrCreateDeviceId());
  }
  try {
    const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  } catch {
    // proceed without header if token refresh fails; server will return 401 cleanly
  }
  return fetch(input, { ...init, headers });
}
