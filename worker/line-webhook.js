/**
 * Cloudflare Worker: (1) รับ webhook จาก LINE Official Account แล้วตอบกลับสรุปเช็คชื่อ ด้วย LINE Reply API
 * (ฟรี ไม่จำกัด ไม่เสียโควต้า ต่างจาก Push API) และ (2) รับคำขอจากหน้าเว็บของครู (path /notify) ให้ส่ง
 * push notification (Firebase Cloud Messaging) ไปหานักเรียนตอนเปิดเช็คชื่อ/มอบหมายภารกิจใหม่
 *
 * วิธีติดตั้ง: ดู README.md หัวข้อ "เชื่อมต่อไลน์กลุ่มผู้ปกครอง"
 *
 * ต้องตั้งค่า Variables ใน Cloudflare dashboard (Settings > Variables, ติ๊ก "Encrypt" ทุกตัว):
 *   LINE_CHANNEL_ACCESS_TOKEN  - จาก LINE Developers Console > Messaging API > Channel access token
 *   LINE_CHANNEL_SECRET        - จาก LINE Developers Console > Basic settings > Channel secret
 *   FIREBASE_CLIENT_EMAIL      - จากไฟล์ Service Account JSON ที่ดาวน์โหลดจาก Firebase Console (ฟิลด์ client_email)
 *   FIREBASE_PRIVATE_KEY       - จากไฟล์เดียวกัน (ฟิลด์ private_key) วางทั้งก้อน รวม -----BEGIN/END PRIVATE KEY-----
 *   FIREBASE_PROJECT_ID        - classroom-quest-1a291
 */

const TZ = "Asia/Bangkok";
const SITE_URL = "https://hamsrvc-prog.github.io/Intro-classroom-quest/";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/notify")) {
      // ต้องมี CORS เพราะเรียกจากหน้าเว็บของครู (browser fetch ข้ามโดเมนมาที่ Worker) - LINE webhook ด้านล่างไม่ต้องมี
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: CORS_HEADERS });
      }
      return handleNotifyRequest(request, env);
    }

    if (url.pathname.startsWith("/photos")) {
      // หน้าดูรูปเช็คอินแบบไม่ต้องล็อกอิน เปิดจากลิงก์ที่บอทแนบไว้ในข้อความ "สรุปวันนี้"
      return handlePhotosPage(url, env);
    }

    if (url.pathname.startsWith("/photo.jpg")) {
      // รูปเช็คอินรูปเดียว (ไฟล์จริง) ให้ LINE ดึงไปแสดงเป็น image message ในแชท
      return handlePhotoImage(url, env);
    }

    if (request.method !== "POST") {
      return new Response("Classroom Quest LINE webhook is running.", { status: 200 });
    }

    const rawBody = await request.text();
    const signature = request.headers.get("x-line-signature") || "";
    const validSignature = await verifyLineSignature(rawBody, signature, env.LINE_CHANNEL_SECRET);
    if (!validSignature) {
      return new Response("invalid signature", { status: 401 });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return new Response("OK", { status: 200 });
    }

    const events = payload.events || [];
    // ตอบ 200 เสมอแม้ event ไหนพลาด กัน LINE ปิด webhook อัตโนมัติเพราะ error ถี่เกินไป
    for (const event of events) {
      try {
        await handleEvent(event, env, url.origin);
      } catch (err) {
        console.error("handleEvent error", err);
      }
    }
    return new Response("OK", { status: 200 });
  },
};

/* --------------------------------------------------------------------- push notifications (FCM) */

async function handleNotifyRequest(request, env) {
  if (request.method !== "POST") return new Response("OK", { status: 200, headers: CORS_HEADERS });
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("bad request", { status: 400, headers: CORS_HEADERS });
  }
  try {
    await processNotify(body, env);
  } catch (err) {
    console.error("notify error", err);
  }
  return new Response("OK", { status: 200, headers: CORS_HEADERS });
}

/**
 * ไม่เชื่อ payload จาก request ตรงๆ ว่าเหตุการณ์เป็นจริง - อ่าน Firestore เองทุกครั้งเพื่อยืนยันก่อนส่งแจ้งเตือนจริง
 * (เช่น subject ที่อ้างว่าเปิดอยู่ ต้อง isOpen === true จริงใน Firestore) และกันส่งซ้ำด้วย field "notified*"
 */
async function processNotify(body, env) {
  const token = await getAccessToken(env);
  const projectId = env.FIREBASE_PROJECT_ID;

  if (body.type === "subject-open" && body.subjectId) {
    const subject = await firestoreGetDoc(token, projectId, "subjects", body.subjectId);
    if (!subject || !subject.isOpen) return;
    if (subject.notifiedSessionId && subject.notifiedSessionId === subject.openSessionId) return;

    const pushTokens = await firestoreQuery(token, projectId, "pushTokens", [["classId", "EQUAL", subject.classId]]);
    await sendFcmToTokens(token, projectId, pushTokens, "เปิดเช็คชื่อแล้ว", `วิชา ${subject.name} เปิดให้เช็คชื่อแล้ว เข้าไปเช็คอินได้เลย`);
    await firestorePatchDoc(token, projectId, "subjects", body.subjectId, { notifiedSessionId: subject.openSessionId });
    return;
  }

  if (body.type === "mission-new" && body.missionId) {
    const mission = await firestoreGetDoc(token, projectId, "missions", body.missionId);
    if (!mission || !mission.active || mission.notified) return;

    const pushTokens = await firestoreQuery(token, projectId, "pushTokens", [["classId", "EQUAL", mission.classId]]);
    const fireText = mission.fireValue ? ` (🔥 ${mission.fireValue})` : "";
    await sendFcmToTokens(token, projectId, pushTokens, "มีภารกิจใหม่", `ครูมอบหมายภารกิจใหม่: ${mission.title}${fireText}`);
    await firestorePatchDoc(token, projectId, "missions", body.missionId, { notified: true });
  }
}

async function sendFcmToTokens(accessToken, projectId, pushTokenDocs, title, bodyText) {
  await Promise.all(
    pushTokenDocs.map(async (t) => {
      try {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            message: {
              token: t.id,
              notification: { title, body: bodyText },
              webpush: { fcm_options: { link: SITE_URL } },
            },
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          const status = data?.error?.status;
          if (status === "UNREGISTERED" || status === "NOT_FOUND" || status === "INVALID_ARGUMENT") {
            // token เก่า/ใช้ไม่ได้แล้ว (ถอนแอป/เปลี่ยนเครื่อง) - ลบทิ้งกันสะสม
            await firestoreDeleteDoc(accessToken, projectId, "pushTokens", t.id);
          }
        }
      } catch (err) {
        console.error("fcm send error", err);
      }
    })
  );
}

/* --------------------------------------------------------------------- LINE webhook handling */

async function verifyLineSignature(body, signatureB64, channelSecret) {
  if (!channelSecret || !signatureB64) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(channelSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const expected = base64FromBytes(new Uint8Array(sigBuf));
  return timingSafeEqual(expected, signatureB64);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function handleEvent(event, env, origin) {
  if (event.type !== "message" || event.message?.type !== "text") return;
  const text = (event.message.text || "").trim();
  const replyToken = event.replyToken;
  const sourceType = event.source?.type;
  const groupId = event.source?.groupId || event.source?.roomId || null;

  // 1) จับคู่กลุ่มไลน์กับห้องเรียน: "ผูกรหัส 123456"
  const pairMatch = text.match(/^ผูกรหัส\s*(\d{6})$/);
  if (pairMatch) {
    await handlePairing(pairMatch[1], groupId, sourceType, replyToken, env);
    return;
  }

  // 2) สรุปวันนี้
  if (text === "สรุปการเข้าแถววันนี้" || text === "สรุปวันนี้") {
    await handleSummary(groupId, todayStr(), replyToken, env, origin);
    return;
  }

  // 3) สรุปวันที่ย้อนหลัง: "สรุป 25/11/2026" (dd/mm/yyyy ปีค.ศ.)
  const dateMatch = text.match(/^สรุป\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dateMatch) {
    const [, d, m, y] = dateMatch;
    const dateStr = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    await handleSummary(groupId, dateStr, replyToken, env, origin);
    return;
  }
}

function todayStr() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: TZ });
}

async function handlePairing(code, groupId, sourceType, replyToken, env) {
  if (sourceType !== "group" && sourceType !== "room") {
    await replyText(replyToken, "คำสั่งนี้ใช้ได้เฉพาะในกลุ่มไลน์เท่านั้นครับ", env);
    return;
  }
  const token = await getAccessToken(env);
  const projectId = env.FIREBASE_PROJECT_ID;

  const pairingDoc = await firestoreGetDoc(token, projectId, "pairingCodes", code);
  if (!pairingDoc) {
    await replyText(replyToken, "รหัสไม่ถูกต้องหรือถูกใช้ไปแล้ว ให้ครูสร้างรหัสใหม่จากหน้าเว็บแล้วลองอีกครั้งครับ", env);
    return;
  }
  const createdMs = pairingDoc.createdAt ? new Date(pairingDoc.createdAt).getTime() : 0;
  if (!createdMs || Date.now() - createdMs > 15 * 60 * 1000) {
    await firestoreDeleteDoc(token, projectId, "pairingCodes", code);
    await replyText(replyToken, "รหัสหมดอายุแล้ว (ใช้ได้ 15 นาทีหลังสร้าง) ให้ครูสร้างรหัสใหม่ครับ", env);
    return;
  }

  const classDoc = await firestoreGetDoc(token, projectId, "classes", pairingDoc.classId);
  await firestorePatchDoc(token, projectId, "classes", pairingDoc.classId, { lineGroupId: groupId });
  await firestoreDeleteDoc(token, projectId, "pairingCodes", code);
  await replyText(
    replyToken,
    `เชื่อมต่อกลุ่มนี้กับห้อง "${classDoc?.name || ""}" เรียบร้อยแล้ว ✅\nต่อไปพิมพ์ "สรุปการเข้าแถววันนี้" ในกลุ่มนี้ได้เลย (ฟรี ไม่เสียโควต้า)`,
    env
  );
}

async function handleSummary(groupId, dateStr, replyToken, env, origin) {
  if (!groupId) {
    await replyText(replyToken, "คำสั่งนี้ใช้ได้เฉพาะในกลุ่มที่เชื่อมต่อกับห้องเรียนแล้วเท่านั้นครับ", env);
    return;
  }
  const token = await getAccessToken(env);
  const projectId = env.FIREBASE_PROJECT_ID;

  const matchedClasses = await firestoreQuery(token, projectId, "classes", [["lineGroupId", "EQUAL", groupId]]);
  const cls = matchedClasses[0];
  if (!cls) {
    await replyText(replyToken, "กลุ่มนี้ยังไม่ได้เชื่อมต่อกับห้องเรียน ให้ครูสร้างรหัสผูกกลุ่มจากหน้าเว็บ (แท็บ LINE) ก่อนครับ", env);
    return;
  }

  const [students, subjects, checkins] = await Promise.all([
    firestoreQuery(token, projectId, "students", [["classId", "EQUAL", cls.id]]),
    firestoreQuery(token, projectId, "subjects", [["classId", "EQUAL", cls.id]]),
    firestoreQuery(token, projectId, "checkins", [
      ["classId", "EQUAL", cls.id],
      ["dateStr", "EQUAL", dateStr],
    ]),
  ]);

  const isToday = dateStr === todayStr();
  const referencedSubjectIds = new Set(checkins.map((c) => c.subjectId).filter(Boolean));
  const activeSubjects = subjects.filter((s) => (isToday && s.isOpen) || referencedSubjectIds.has(s.id));

  const lines = [`📋 สรุปเช็คชื่อ ${cls.name}`, `วันที่ ${dateStr}`, ""];
  if (activeSubjects.length === 0) {
    lines.push(isToday ? "วันนี้ยังไม่มีวิชาเปิดเช็คชื่อ" : "วันนั้นไม่มีข้อมูลการเช็คชื่อ");
  } else {
    for (const subj of activeSubjects) {
      const present = [];
      const absent = [];
      for (const s of students) {
        const has = checkins.some((c) => c.studentId === s.id && c.subjectId === subj.id);
        (has ? present : absent).push(s.name);
      }
      lines.push(`วิชา ${subj.name}: เช็คชื่อแล้ว ${present.length}/${students.length} คน`);
      if (absent.length > 0) lines.push(`ขาด/ยังไม่เช็คชื่อ: ${absent.join(", ")}`);
      lines.push("");
    }
  }
  lines.push("(ส่งจากระบบภารกิจประจำวัน)");

  const messages = [];
  if (origin) {
    const photoUrl = `${origin}/photos?classId=${encodeURIComponent(cls.id)}&date=${encodeURIComponent(dateStr)}`;
    lines.push("", `📸 ดูรูปเช็คอินทั้งหมดของวันนี้ (ไม่ต้องล็อกอิน): ${photoUrl}`);

    // แปะรูปเด่นให้เห็นในแชทเลยสูงสุด 4 รูป (รวมกับข้อความสรุปแล้วไม่เกิน 5 ชิ้น/ครั้ง ตามลิมิตฟรีของ LINE Reply API)
    // เลือกรูปที่ถูกตั้งข้อสังเกตก่อน (ต้องให้ครู/ผู้ปกครองเห็นไว) ที่เหลือเติมด้วยรูปล่าสุด
    // ส่งรูปต้นฉบับตรงๆ ไม่มีการประมวลผลภาพใดๆ (ไม่ย่อ/ไม่รวมภาพ) จึงไม่เสียค่าใช้จ่ายและไม่ชน
    // ลิมิตเวลาประมวลผล (CPU time) ของ Cloudflare Workers แผนฟรี ต่างจากการรวมภาพเป็น collage ที่หนักเกินไป
    const flagged = checkins.filter((c) => c.photo && c.flagged);
    const rest = checkins
      .filter((c) => c.photo && !c.flagged)
      .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    const highlight = [...flagged, ...rest].slice(0, 4);
    for (const c of highlight) {
      const imgUrl = `${origin}/photo.jpg?checkinId=${encodeURIComponent(c.id)}`;
      messages.push({ type: "image", originalContentUrl: imgUrl, previewImageUrl: imgUrl });
    }
  }
  messages.unshift({ type: "text", text: lines.join("\n").slice(0, 4900) });
  await replyMessages(replyToken, messages, env);
}

/**
 * คืนรูปเช็คอินต้นฉบับ (ไฟล์จริง ไม่ผ่านการประมวลผลใดๆ) ให้ LINE ดึงไปแสดงเป็นรูปในแชทได้
 * ใช้สำหรับ URL ที่แนบไปกับ image message ใน handleSummary เท่านั้น
 */
async function handlePhotoImage(url, env) {
  const checkinId = url.searchParams.get("checkinId");
  if (!checkinId) return new Response("missing checkinId", { status: 400 });
  try {
    const token = await getAccessToken(env);
    const projectId = env.FIREBASE_PROJECT_ID;
    const checkin = await firestoreGetDoc(token, projectId, "checkins", checkinId);
    const match = /^data:([^;]+);base64,(.+)$/.exec(checkin?.photo || "");
    if (!match) return new Response("not found", { status: 404 });
    const [, mime, b64] = match;
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return new Response(bytes, { status: 200, headers: { "Content-Type": mime, "Cache-Control": "public, max-age=86400" } });
  } catch (err) {
    return new Response("error: " + err.message, { status: 500 });
  }
}

/**
 * หน้าดูรูปเช็คอินของห้อง+วันที่หนึ่งๆ แบบไม่ต้องล็อกอิน (เปิดจากลิงก์ในข้อความสรุป)
 * เป็นการตั้งใจแลกความสะดวกกับความปลอดภัย: ใครมีลิงก์นี้ก็ดูได้โดยไม่ต้องยืนยันตัวตน (เหมือน pairing code)
 * เหมาะกับบริบทโรงเรียนที่ลิงก์อยู่ในกลุ่มไลน์ปิดของผู้ปกครองเท่านั้น ไม่ควรแชร์ลิงก์ต่อสาธารณะ
 */
async function handlePhotosPage(url, env) {
  const classId = url.searchParams.get("classId");
  const dateStr = url.searchParams.get("date");
  if (!classId || !dateStr) {
    return htmlResponse("<p>ลิงก์ไม่ถูกต้อง</p>", 400);
  }

  try {
    const token = await getAccessToken(env);
    const projectId = env.FIREBASE_PROJECT_ID;

    const [cls, students, subjects, checkins] = await Promise.all([
      firestoreGetDoc(token, projectId, "classes", classId),
      firestoreQuery(token, projectId, "students", [["classId", "EQUAL", classId]]),
      firestoreQuery(token, projectId, "subjects", [["classId", "EQUAL", classId]]),
      firestoreQuery(token, projectId, "checkins", [
        ["classId", "EQUAL", classId],
        ["dateStr", "EQUAL", dateStr],
      ]),
    ]);

    const studentMap = Object.fromEntries(students.map((s) => [s.id, s]));
    const subjectMap = Object.fromEntries(subjects.map((s) => [s.id, s]));
    const sorted = checkins.slice().sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));

    const cardsHtml = sorted.length
      ? sorted
          .map((c) => {
            const student = studentMap[c.studentId];
            const subject = subjectMap[c.subjectId];
            const time = c.timestamp
              ? new Date(c.timestamp).toLocaleTimeString("th-TH", { timeZone: TZ, hour: "2-digit", minute: "2-digit" })
              : "";
            const mapLink = c.location
              ? `<a href="https://www.google.com/maps?q=${c.location.lat},${c.location.lng}" target="_blank" rel="noopener">📍 ดูตำแหน่ง</a>`
              : "";
            return `<div class="card">
              ${c.photo ? `<img src="${escapeAttr(c.photo)}" alt="รูปเช็คอิน">` : `<div class="no-photo">ไม่มีรูป</div>`}
              <div class="info">
                <strong>${escapeHtmlW(student?.name || "(ไม่พบชื่อ)")}</strong>
                <div class="muted">${escapeHtmlW(subject?.name || "")} · ${time} น.${c.flagged ? ' <span class="flag">⚠️ ถูกตั้งข้อสังเกต</span>' : ""}</div>
                ${mapLink}
              </div>
            </div>`;
          })
          .join("")
      : `<p class="empty">ยังไม่มีรูปเช็คอินของวันนี้</p>`;

    const html = `<!DOCTYPE html>
<html lang="th"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>รูปเช็คอิน ${escapeHtmlW(cls?.name || "")} - ${dateStr}</title>
<style>
  body { font-family: -apple-system, system-ui, "Segoe UI", sans-serif; background: #f4f5f7; margin: 0; padding: 16px; color: #1a1a2e; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .sub { color: #666; font-size: 14px; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
  .card { background: #fff; border-radius: 10px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
  .card img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; }
  .no-photo { width: 100%; aspect-ratio: 1; display: flex; align-items: center; justify-content: center; background: #eee; color: #999; font-size: 13px; }
  .info { padding: 8px 10px; font-size: 13px; }
  .muted { color: #777; font-size: 12px; margin-top: 2px; }
  .flag { color: #c0392b; }
  a { display: inline-block; margin-top: 4px; font-size: 12px; color: #2563eb; text-decoration: none; }
  .empty { color: #999; text-align: center; padding: 40px 0; }
</style></head>
<body>
  <h1>📸 รูปเช็คอิน ${escapeHtmlW(cls?.name || "")}</h1>
  <div class="sub">วันที่ ${dateStr} · พบ ${sorted.length} รายการ</div>
  <div class="grid">${cardsHtml}</div>
</body></html>`;

    return htmlResponse(html, 200);
  } catch (err) {
    return htmlResponse(`<p>เกิดข้อผิดพลาด: ${escapeHtmlW(err.message)}</p>`, 500);
  }
}

function htmlResponse(html, status) {
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}
function escapeHtmlW(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function escapeAttr(s) {
  return String(s ?? "").replace(/"/g, "&quot;");
}

async function replyMessages(replyToken, messages, env) {
  await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ replyToken, messages }),
  });
}

async function replyText(replyToken, text, env) {
  await replyMessages(replyToken, [{ type: "text", text: text.slice(0, 4900) }], env);
}

/* --------------------------------------------------------------------- Google service-account OAuth2 + Firestore REST */

let cachedToken = null; // { token, exp } กันขอ access token ใหม่ทุกครั้งที่มี event

async function getAccessToken(env) {
  if (cachedToken && cachedToken.exp > Date.now() + 30000) return cachedToken.token;

  const privateKey = (env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n");
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claim = {
    iss: env.FIREBASE_CLIENT_EMAIL,
    scope: "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  const signingInput = `${base64urlFromString(JSON.stringify(header))}.${base64urlFromString(JSON.stringify(claim))}`;

  const key = await importPrivateKey(privateKey);
  const sigBuf = await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, key, new TextEncoder().encode(signingInput));
  const jwt = `${signingInput}.${base64urlFromBytes(new Uint8Array(sigBuf))}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error("ขอ access token จาก Google ไม่สำเร็จ: " + JSON.stringify(data));
  cachedToken = { token: data.access_token, exp: Date.now() + (data.expires_in - 60) * 1000 };
  return cachedToken.token;
}

async function importPrivateKey(pem) {
  const body = pem
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s+/g, "");
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", der.buffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

function base64FromBytes(bytes) {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}
function base64urlFromBytes(bytes) {
  return base64FromBytes(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function base64urlFromString(str) {
  return base64urlFromBytes(new TextEncoder().encode(str));
}

const firestoreBase = (projectId) => `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;

function fsDecodeValue(v) {
  if (v == null) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return parseInt(v.integerValue, 10);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("mapValue" in v) return fsDecodeFields(v.mapValue.fields || {});
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fsDecodeValue);
  return null;
}
function fsDecodeFields(fields) {
  const out = {};
  for (const k in fields) out[k] = fsDecodeValue(fields[k]);
  return out;
}
function fsEncodeValue(v) {
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (v == null) return { nullValue: null };
  return { stringValue: String(v) };
}

async function firestoreGetDoc(token, projectId, collectionName, id) {
  const res = await fetch(`${firestoreBase(projectId)}/${collectionName}/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  const data = await res.json();
  if (!data.fields) return null;
  return { id, ...fsDecodeFields(data.fields) };
}

async function firestoreDeleteDoc(token, projectId, collectionName, id) {
  await fetch(`${firestoreBase(projectId)}/${collectionName}/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function firestorePatchDoc(token, projectId, collectionName, id, fields) {
  const updateMask = Object.keys(fields)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join("&");
  const body = { fields: {} };
  for (const k in fields) body.fields[k] = fsEncodeValue(fields[k]);
  await fetch(`${firestoreBase(projectId)}/${collectionName}/${id}?${updateMask}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function firestoreQuery(token, projectId, collectionId, filters) {
  const where =
    filters.length === 1
      ? fieldFilter(filters[0])
      : { compositeFilter: { op: "AND", filters: filters.map(fieldFilter) } };
  const body = { structuredQuery: { from: [{ collectionId }], where } };
  const res = await fetch(`${firestoreBase(projectId)}:runQuery`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const rows = await res.json();
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => r.document)
    .map((r) => {
      const name = r.document.name;
      const id = name.substring(name.lastIndexOf("/") + 1);
      return { id, ...fsDecodeFields(r.document.fields || {}) };
    });
}

function fieldFilter([field, op, value]) {
  return { fieldFilter: { field: { fieldPath: field }, op, value: fsEncodeValue(value) } };
}
