import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  addDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { AuditLogItem, ProjectItem } from '../types';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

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

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export async function signInCloudSync() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutCloudSync() {
  return signOut(auth);
}

export async function ensureAdminRegistryInCloud() {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Avval Google hisobi bilan ulaning.');
  }
  const path = `admins/${user.uid}`;
  try {
    await setDoc(
      doc(db, 'admins', user.uid),
      {
        ownerId: user.uid,
        email: user.email,
        createdAt: serverTimestamp(),
      },
      { merge: false }
    );
  } catch (error) {
    // Document may already exist (update is forbidden on admins), verify read
    try {
      await getDocFromServer(doc(db, 'admins', user.uid));
    } catch {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}

export async function syncProjectsSnapshotToCloud(projects: ProjectItem[], recentLogs: AuditLogItem[]) {
  const user = auth.currentUser;
  if (!user) throw new Error('Bulutli sinxronlash uchun Google hisobiga kiring.');

  await ensureAdminRegistryInCloud();

  for (const p of projects.slice(0, 20)) {
    const docId = `vc_proj_${p.id}`;
    const path = `syncedProjects/${docId}`;
    try {
      await setDoc(doc(db, 'syncedProjects', docId), {
        ownerId: user.uid,
        localProjectId: p.id,
        name: p.name.slice(0, 120),
        type: p.type,
        apiBaseUrl: p.apiBaseUrl.slice(0, 500),
        status: p.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  for (const log of recentLogs.slice(0, 5)) {
    const path = 'syncedAuditLogs';
    try {
      await addDoc(collection(db, 'syncedAuditLogs'), {
        ownerId: user.uid,
        action: log.action.slice(0, 80),
        severity: log.severity,
        status: log.status,
        actorIp: log.actor_ip.slice(0, 64),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}

export async function fetchCloudSyncedProjectsCount(): Promise<number> {
  const user = auth.currentUser;
  if (!user) return 0;
  const path = 'syncedProjects';
  try {
    const q = query(collection(db, path), where('ownerId', '==', user.uid), limit(50));
    const snap = await getDocs(q);
    return snap.size;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
