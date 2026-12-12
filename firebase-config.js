import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

// Locked Super Admin Email
export const ADMIN_EMAIL = "sakharepurva83@gmail.com";

const firebaseConfig = {
  apiKey: "AIzaSyDKsENcCgp_vwW_dS23nbDLeFTEerRztjI",
  authDomain: "ansh-host.firebaseapp.com",
  projectId: "ansh-host",
  storageBucket: "ansh-host.firebasestorage.app",
  messagingSenderId: "253833479695",
  appId: "1:253833479695:web:8f69889b0d9df2e4a6457a",
  measurementId: "G-X42Y9N9JKH"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const db = getFirestore(app);
export const storage = getStorage(app);
