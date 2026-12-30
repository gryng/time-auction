import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { initializeFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyBxeQAWpXniMkHRx04jDDXtbOmiiKxr0LY',
  authDomain: 'party-games-1e3e2.firebaseapp.com',
  projectId: 'party-games-1e3e2',
  storageBucket: 'party-games-1e3e2.firebasestorage.app',
  messagingSenderId: '1002975119878',
  appId: '1:1002975119878:web:448a39c846a461e56d9187',
  measurementId: 'G-8D83S7GF4T',
};

export const firebaseApp = initializeApp(firebaseConfig);
export const db = initializeFirestore(firebaseApp, {
  experimentalAutoDetectLongPolling: true,
});
export const auth = getAuth(firebaseApp);

let authPromise: Promise<string> | null = null;

/**
 * Ensures the browser has a Firebase Anonymous Auth session and returns its UID.
 */
export async function ensureAnonymousAuth(): Promise<string> {
  if (auth.currentUser) {
    return auth.currentUser.uid;
  }
  if (!authPromise) {
    authPromise = signInAnonymously(auth)
      .then((cred) => cred.user.uid)
      .catch((err: unknown) => {
        authPromise = null;
        const code = (err as { code?: string })?.code ?? '';
        if (code === 'auth/admin-restricted-operation' || code === 'auth/operation-not-allowed') {
          throw new Error(
            'Firebase Console の「Authentication ＞ Sign-in method」で「匿名（Anonymous）」を有効にしてください。',
          );
        }
        throw err;
      });
  }
  return authPromise;
}
