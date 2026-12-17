// ฟังก์ชันช่วยทั่วไป: วันที่ (เวลาไทย), โค้ดรายวัน, การแฮชรูปภาพแบบ perceptual hash เบา ๆ

const TZ = "Asia/Bangkok";

/** วันที่ปัจจุบันตามเวลาไทย ในรูปแบบ YYYY-MM-DD */
export function todayStr(date = new Date()) {
  return date.toLocaleDateString("sv-SE", { timeZone: TZ }); // sv-SE locale = YYYY-MM-DD
}

/** เวลา HH:MM ตามเวลาไทย จาก Date หรือ Firestore Timestamp */
export function timeHHMM(date) {
  const d = date?.toDate ? date.toDate() : date;
  return d.toLocaleTimeString("th-TH", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatDateTime(date) {
  const d = date?.toDate ? date.toDate() : date;
  return d.toLocaleString("th-TH", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" });
}

/** true ถ้าเวลา HH:MM อยู่ในช่วง start..end (ทั้งคู่เป็น "HH:MM") */
export function withinWindow(hhmm, start, end) {
  if (!start || !end) return true;
  return hhmm >= start && hhmm <= end;
}

const DAY_SHORT_TO_KEY = { Sun: "sun", Mon: "mon", Tue: "tue", Wed: "wed", Thu: "thu", Fri: "fri", Sat: "sat" };
export const DAY_LABELS_TH = { mon: "จันทร์", tue: "อังคาร", wed: "พุธ", thu: "พฤหัสบดี", fri: "ศุกร์", sat: "เสาร์", sun: "อาทิตย์" };
export const DAY_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** วันในสัปดาห์ปัจจุบันตามเวลาไทย เป็นคีย์ภาษาอังกฤษสั้นๆ เช่น "mon" (ใช้จับคู่กับตารางสอนของวิชา) */
export function dayKey(date = new Date()) {
  const short = date.toLocaleDateString("en-US", { timeZone: TZ, weekday: "short" });
  return DAY_SHORT_TO_KEY[short] || "mon";
}

/** วิชาที่มีคาบเรียน "วันนี้" ทั้งหมด (ไม่ว่าจะถึงเวลาหรือยัง) พร้อมคาบของวันนี้โดยเฉพาะ เรียงตามเวลาเริ่ม */
export function subjectsToday(subjects, date = new Date()) {
  const dk = dayKey(date);
  return subjects
    .map((subj) => {
      const todaySlots = (subj.schedule || []).filter((slot) => slot.day === dk).sort((a, b) => a.start.localeCompare(b.start));
      return todaySlots.length ? { ...subj, todaySlots } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.todaySlots[0].start.localeCompare(b.todaySlots[0].start));
}

/**
 * โค้ดประจำวัน: สุ่มแบบ deterministic จากวันที่ + salt ของโรงเรียน
 * ไม่ต้องมีเซิร์ฟเวอร์ คำนวณฝั่ง client ได้ แต่ยังเดาโค้ดวันถัดไปไม่ได้ถ้าไม่รู้ salt
 */
export async function dailyCode(dateStr, salt) {
  const enc = new TextEncoder().encode(`${dateStr}|${salt}`);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  // แปลงเป็นโค้ดอ่านง่าย 2 ตัวอักษร + 3 ตัวเลข เช่น "KX-482"
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const n = parseInt(hex.slice(0, 8), 16);
  const l1 = letters[n % letters.length];
  const l2 = letters[Math.floor(n / letters.length) % letters.length];
  const digits = (parseInt(hex.slice(8, 14), 16) % 1000).toString().padStart(3, "0");
  return `${l1}${l2}-${digits}`;
}

/** สุ่ม salt ใหม่ (ใช้ตอนตั้งค่าระบบครั้งแรก) */
export function randomSalt() {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** แฮช SHA-256 ของข้อความ -> hex string (ใช้กับ PIN ของนักเรียน ไม่เก็บ PIN จริงไว้ที่ไหนเลย) */
export async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** สุ่ม PIN 4 หลัก สำหรับแจกนักเรียน (เก็บแค่แฮชไว้ในระบบ ตัวเลขจริงแสดงให้ครูครั้งเดียวตอนสร้าง) */
export function randomPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

/**
 * ย่อรูปจาก dataURL ต้นฉบับให้เล็กลง (จำกัดความกว้าง + บีบคุณภาพ JPEG)
 * เพื่อให้เก็บเป็น base64 ใน Firestore ได้โดยไม่เกินขนาดเอกสาร (1 MiB)
 */
export function resizeImage(dataUrl, maxWidth = 480, quality = 0.6) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      resolve({ dataUrl: canvas.toDataURL("image/jpeg", quality), canvas, ctx, width: w, height: h });
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/**
 * average hash (aHash) 8x8 ของรูป -> string 64 บิต (hex 16 ตัวอักษร)
 * ใช้เทียบรูปซ้ำ/คล้ายกันแบบง่าย ๆ โดยไม่ต้องพึ่งไลบรารีภายนอก
 */
export function averageHash(canvas) {
  const small = document.createElement("canvas");
  small.width = 8;
  small.height = 8;
  const ctx = small.getContext("2d");
  ctx.drawImage(canvas, 0, 0, 8, 8);
  const { data } = ctx.getImageData(0, 0, 8, 8);
  const gray = [];
  for (let i = 0; i < data.length; i += 4) {
    gray.push((data[i] + data[i + 1] + data[i + 2]) / 3);
  }
  const avg = gray.reduce((a, b) => a + b, 0) / gray.length;
  let bits = "";
  for (const g of gray) bits += g >= avg ? "1" : "0";
  // bits (64 chars of 0/1) -> hex
  let hex = "";
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

/** ระยะแฮมมิงระหว่างแฮช 2 ตัว (hex string เท่ากัน) ยิ่งน้อยยิ่งคล้ายกัน (0-64) */
export function hammingDistance(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== hexB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    let x = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    while (x) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

/** ต่อเนื่องกี่วัน ถ้าเช็คอินวันนี้ (dateStr) ต่อจาก lastCheckinDate เดิม (oldStreak) */
export function nextStreak(lastCheckinDate, oldStreak, dateStr = todayStr()) {
  const yesterday = todayStr(new Date(new Date(dateStr + "T00:00:00").getTime() - 86400000));
  return lastCheckinDate === yesterday ? (oldStreak || 0) + 1 : 1;
}

export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : "id-" + Math.random().toString(36).slice(2) + Date.now();
}

/**
 * กันปุ่มค้างตลอดไปตอนเน็ตช้า/หลุด (Firestore เขียนค้างไว้โดยไม่ reject ถ้าออฟไลน์)
 * ถ้า promise ไม่เสร็จภายใน ms จะ reject ด้วยข้อความที่อ่านง่าย ให้ผู้ใช้กดลองใหม่ได้
 * (งานเดิมที่ค้างอยู่ยังทำต่อเบื้องหลังตามปกติ ไม่ได้ถูกยกเลิกจริง)
 */
export function withTimeout(promise, ms = 15000, message = "เครือข่ายช้าเกินไป กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง") {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * ขอพิกัด GPS ปัจจุบันของเครื่องครั้งเดียว (ใช้ตอนเช็คชื่อเท่านั้น ไม่เก็บ/ขอซ้ำแบบติดตามต่อเนื่อง)
 * คืนค่า null ถ้าไม่รองรับ/ไม่ได้รับอนุญาต/หมดเวลา แทนที่จะโยน error กันไม่ให้ไปบล็อกการเช็คชื่อทั้งขั้นตอน
 */
export function getCurrentLocation(timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    );
  });
}

/** ระยะทางตรงระหว่างสองพิกัด (หน่วยเมตร) ด้วยสูตร Haversine */
export function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
