/**
 * Firebase Web App Configuration
 *
 * Replace the placeholder values below with your project's Firebase Web App config
 * from Firebase Console -> Project Settings -> Your apps -> Web app.
 *
 * Note: Firebase Web API keys are public client identifiers (not secret keys).
 * Real data protection is enforced by Firebase Authentication + firestore.rules.
 */
export const firebaseConfig = {
  apiKey: "AIzaSyClo-K7FEmyOBGy0ZvH0G80HpFCl4KfzRo",
  authDomain: "holdem-club.firebaseapp.com",
  projectId: "holdem-club",
  storageBucket: "holdem-club.firebasestorage.app",
  messagingSenderId: "1098752299185",
  appId: "1:1098752299185:web:f972d7ec7e2a4a58211290",
  measurementId: "G-72TPXQYTFR",
};

export function isFirebaseConfigured() {
  return (
    Boolean(firebaseConfig.apiKey) &&
    !firebaseConfig.apiKey.startsWith("REPLACE_WITH") &&
    Boolean(firebaseConfig.projectId) &&
    !firebaseConfig.projectId.startsWith("REPLACE_WITH")
  );
}
