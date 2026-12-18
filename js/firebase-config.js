// วางค่า config จาก Firebase Console ที่นี่
// Firebase Console > Project settings > General > Your apps > SDK setup and configuration
// ค่าพวกนี้เป็น public config (ไม่ใช่ความลับ) ความปลอดภัยจริงอยู่ที่ Firestore Security Rules (firestore.rules)
export const firebaseConfig = {
  apiKey: "AIzaSyA7WrDNxpyrCcTJ-gKRDzGEoQ57janPf5M",
  authDomain: "classroom-quest-1a291.firebaseapp.com",
  projectId: "classroom-quest-1a291",
  storageBucket: "classroom-quest-1a291.firebasestorage.app",
  messagingSenderId: "622465897314",
  appId: "1:622465897314:web:8533bfd38f46faca6f923b",
};

// สำหรับแจ้งเตือน (Push Notifications) เท่านั้น: Firebase Console > Project settings > Cloud Messaging
// > Web configuration > Web Push certificates > Generate key pair (เป็น public key เช่นกัน ไม่ใช่ความลับ)
// ถ้ายังไม่ได้สร้าง ปล่อยเป็นค่าว่างไว้ได้ - ระบบจะข้ามการขอ permission แจ้งเตือนไปเฉยๆ
export const vapidKey = "";
