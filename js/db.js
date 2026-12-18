// การเชื่อมต่อ Firebase กลาง: auth + firestore instance, ใช้ร่วมกันทั้งแอป
import { firebaseConfig, vapidKey } from "./firebase-config.js?v=2026121718";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getMessaging, getToken } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js";
import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  increment,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  increment,
  runTransaction,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
};

/** คืนค่า true ถ้า config ยังไม่ได้ถูกแก้จาก placeholder */
export function configLooksUnset() {
  return firebaseConfig.apiKey.includes("วาง-");
}

/**
 * ขอ permission แจ้งเตือน + ลงทะเบียน service worker + ขอ FCM token
 * คืนค่า token (string) หรือ null ถ้าไม่สำเร็จ/ไม่รองรับ/ยังไม่ได้ตั้งค่า vapidKey (ไม่ throw - เป็นฟีเจอร์เสริม ไม่บล็อกอะไร)
 */
export async function getFcmToken() {
  try {
    if (!vapidKey || !("Notification" in window) || !("serviceWorker" in navigator)) return null;
    let permission = Notification.permission;
    if (permission === "default") permission = await Notification.requestPermission();
    if (permission !== "granted") return null;

    const registration = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
    const messaging = getMessaging(app);
    const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
    return token || null;
  } catch {
    return null;
  }
}
