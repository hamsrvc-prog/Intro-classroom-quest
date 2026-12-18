// Service worker สำหรับรับ push notification ตอนที่เว็บไม่ได้เปิดอยู่ (background)
// ต้องอยู่ชื่อนี้ที่รากเว็บไซต์ (ไม่ใช่ในโฟลเดอร์ js/) ตามข้อกำหนดของ Firebase Cloud Messaging
// ใช้ compat SDK แบบ importScripts เพราะ service worker แบบ module ยังรองรับไม่ทั่วถึงทุกเบราว์เซอร์/iOS

importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

// ค่าเดียวกับ js/firebase-config.js (คัดลอกมาเพราะไฟล์นี้ import ผ่าน ES module ไม่ได้)
// ถ้าเปลี่ยนโปรเจกต์ Firebase ต้องแก้ทั้ง 2 ที่
firebase.initializeApp({
  apiKey: "AIzaSyA7WrDNxpyrCcTJ-gKRDzGEoQ57janPf5M",
  authDomain: "classroom-quest-1a291.firebaseapp.com",
  projectId: "classroom-quest-1a291",
  storageBucket: "classroom-quest-1a291.firebasestorage.app",
  messagingSenderId: "622465897314",
  appId: "1:622465897314:web:8533bfd38f46faca6f923b",
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || "ภารกิจประจำวัน";
  self.registration.showNotification(title, {
    body: payload.notification?.body || "",
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    vibrate: [200, 100, 200], // สั่น (ใช้ได้เฉพาะ Android - iPhone/Safari ไม่รองรับการสั่นจาก web push ไม่ว่าจะตั้งยังไง เป็นข้อจำกัดของ iOS เอง)
  });
});
