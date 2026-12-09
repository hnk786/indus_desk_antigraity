import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
const configuredDbId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
export const db = configuredDbId ? getFirestore(app, configuredDbId) : getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

// Strictly in-memory OAuth access token cache for Google Drive (never persisted to localStorage/sessionStorage)
let inMemoryDriveAccessToken: string | null = null;
let inMemoryDriveTokenExpiresAtMs = 0;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    inMemoryDriveAccessToken = null;
    inMemoryDriveTokenExpiresAtMs = 0;
  }
});

export function getDriveAccessToken(): string | null {
  if (!inMemoryDriveAccessToken) return null;
  if (Date.now() >= inMemoryDriveTokenExpiresAtMs) {
    inMemoryDriveAccessToken = null;
    inMemoryDriveTokenExpiresAtMs = 0;
    return null;
  }
  return inMemoryDriveAccessToken;
}

export function clearDriveAccessToken(): void {
  inMemoryDriveAccessToken = null;
  inMemoryDriveTokenExpiresAtMs = 0;
}

export function hasActiveDriveToken(): boolean {
  return Boolean(getDriveAccessToken());
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

let firestoreQuotaExhaustedFlag = false;

export function isFirestoreQuotaExhausted(): boolean {
  return firestoreQuotaExhaustedFlag;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes("resource-exhausted") || msg.includes("Quota") || msg.includes("quota")) {
    firestoreQuotaExhaustedFlag = true;
    console.warn("Firestore daily write quota exceeded. Operating on local memory/storage state.");
    throw new Error(msg);
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export async function signInWithGoogleDesk() {
  return signInWithPopup(auth, googleProvider);
}

/**
 * Prompts the owner to grant least-privilege Google Drive (`drive.file`) access via
 * Firebase Auth GoogleAuthProvider. Caches the resulting OAuth access token strictly in memory.
 */
export async function connectGoogleDriveDesk(): Promise<{
  accessToken: string | null;
  email: string | null;
}> {
  const driveProvider = new GoogleAuthProvider();
  driveProvider.addScope(GOOGLE_DRIVE_FILE_SCOPE);
  driveProvider.setCustomParameters({ prompt: 'consent' });
  const result = await signInWithPopup(auth, driveProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken ?? null;
  if (accessToken) {
    inMemoryDriveAccessToken = accessToken;
    // Standard Google OAuth access tokens remain valid ~55 minutes
    inMemoryDriveTokenExpiresAtMs = Date.now() + 55 * 60 * 1000;
  }
  return {
    accessToken,
    email: result.user.email ?? null,
  };
}

export async function signOutDesk() {
  clearDriveAccessToken();
  return signOut(auth);
}

