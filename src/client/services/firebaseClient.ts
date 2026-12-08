import type { FirebaseApp } from 'firebase/app';
import type { Firestore } from 'firebase/firestore';
import { ReliefOrder } from '../../shared/types';

let appInstance: FirebaseApp | null = null;
let firestoreInstance: Firestore | null = null;

function readFirebaseConfig() {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (!apiKey || !authDomain || !projectId) return null;

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim(),
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim(),
    appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim(),
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID?.trim(),
  };
}

/**
 * Lazily initializes the optional Google Firebase SDK (App + Firestore + browser-safe Analytics)
 * from VITE_FIREBASE_* environment variables without blocking initial page load or test runs.
 */
export async function initFirebaseClient(): Promise<{ enabled: boolean; projectId?: string }> {
  const config = readFirebaseConfig();
  if (!config) return { enabled: false };

  const enableFirestore = import.meta.env.VITE_ENABLE_FIRESTORE_CLIENT === 'true';
  const enableAnalytics = import.meta.env.VITE_ENABLE_FIREBASE_ANALYTICS === 'true';
  if (!enableFirestore && !enableAnalytics) {
    return { enabled: true, projectId: config.projectId };
  }

  try {
    const { getApps, initializeApp } = await import('firebase/app');
    appInstance = getApps().length > 0 ? getApps()[0]! : initializeApp(config);

    if (enableFirestore) {
      const { getFirestore } = await import('firebase/firestore');
      firestoreInstance = getFirestore(appInstance);
    }

    if (enableAnalytics && typeof window !== 'undefined' && config.measurementId) {
      const analyticsModule = await import('firebase/analytics');
      const supported = await analyticsModule.isSupported().catch(() => false);
      if (supported) {
        analyticsModule.getAnalytics(appInstance);
      }
    }

    return { enabled: true, projectId: config.projectId };
  } catch {
    return { enabled: false };
  }
}

/**
 * Mirrors dispatched relief orders to Google Cloud Firestore when available,
 * gracefully ignoring network or unprovisioned-database states so local operations never block.
 */
export async function syncOrderToFirestore(order: ReliefOrder): Promise<boolean> {
  if (!firestoreInstance) return false;

  try {
    const { doc, setDoc } = await import('firebase/firestore');
    await Promise.race([
      setDoc(doc(firestoreInstance, 'relief_orders', order.id), {
        id: order.id,
        targetZoneId: order.targetZoneId,
        targetZoneName: order.targetZoneName,
        urgency: order.urgency,
        priorityScore: order.priorityScore,
        status: order.status,
        aiProviderUsed: order.aiProviderUsed,
        routesCount: order.routes.length,
        createdAt: order.createdAt,
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Firestore sync timeout')), 2500)),
    ]);
    return true;
  } catch {
    return false;
  }
}
