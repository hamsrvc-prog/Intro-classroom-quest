import {
  auth, db, doc, getDoc, addDoc, updateDoc, collection, query, where,
  getDocs, serverTimestamp, increment, setDoc, runTransaction, getFcmToken, onForegroundPush,
} from "./db.js?v=2026121721";
import { renderTopbar, slot, toast, openModal, closeModal, rememberStudentId, goto } from "./app.js?v=2026121721";
import {
  todayStr, formatDateTime, dailyCode, resizeImage,
  averageHash, escapeHtml, sha256Hex, nextStreak, withTimeout,
  getCurrentLocation, distanceMeters,
} from "./utils.js?v=2026121721";

/** ------------------------------------------------------------------ onboarding */

export async function renderOnboarding() {
  const wrap = document.createElement("div");
  wrap.appendChild(renderTopbar());

  const tpl = document.getElementById("tpl-onboarding");
  const node = tpl.content.cloneNode(true);
  const form = node.querySelector('[data-form="lookup"]');
  const errEl = slot(node, "lookup-error");
  const confirmBlock = slot(node, "confirm-block");
  const confirmNameEl = slot(node, "confirm-name");
  const confirmClassEl = slot(node, "confirm-class");
  const pinForm = node.querySelector('[data-form="pin"]');
  const pinErrEl = slot(node, "pin-error");
  let foundId = null;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.textContent = "";
    confirmBlock.style.display = "none";
    const fd = new FormData(form);
    const studentId = String(fd.get("studentId") || "").trim();
    if (!studentId) return;

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "กำลังตรวจสอบ…";
    try {
      const snap = await withTimeout(getDoc(doc(db, "students", studentId)));
      if (!snap.exists()) {
        errEl.textContent = "ไม่พบรหัสนี้ในระบบ กรุณาตรวจสอบอีกครั้งหรือติดต่อครู";
        return;
      }
      const data = snap.data();
      foundId = studentId;
      const classSnap = await withTimeout(getDoc(doc(db, "classes", data.classId)));
      confirmNameEl.textContent = data.name;
      confirmClassEl.textContent = classSnap.exists() ? classSnap.data().name : "—";
      pinErrEl.textContent = "";
      pinForm.reset();
      confirmBlock.style.display = "block";
      pinForm.querySelector('[name="pin"]').focus();
    } catch (err) {
      errEl.textContent = "เกิดข้อผิดพลาด: " + err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = "ตรวจสอบรหัส";
    }
  });

  node.querySelector('[data-action="not-me"]').addEventListener("click", () => {
    confirmBlock.style.display = "none";
    form.reset();
    form.querySelector('[name="studentId"]').focus();
  });

  pinForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    pinErrEl.textContent = "";
    const fd = new FormData(pinForm);
    const pin = String(fd.get("pin") || "").trim();
    const btn = pinForm.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "กำลังเข้าสู่ระบบ…";
    try {
      const uid = auth.currentUser.uid;
      const pinAttemptHash = await sha256Hex(pin + ":" + foundId);
      await withTimeout(
        updateDoc(doc(db, "studentAuth", foundId), {
          claimedUid: uid,
          claimedAt: serverTimestamp(),
          pinAttemptHash,
        })
      );
      rememberStudentId(uid, foundId);
      goto("");
    } catch (err) {
      pinErrEl.textContent = err.message.includes("เครือข่าย")
        ? err.message
        : "เข้าสู่ระบบไม่สำเร็จ: PIN ไม่ถูกต้อง หรือรหัสนี้ถูกใช้ที่เครื่องอื่นไปแล้ว กรุณาตรวจสอบกับครู";
      btn.disabled = false;
      btn.textContent = "เข้าสู่ระบบ";
    }
  });

  wrap.appendChild(node);
  return wrap;
}

/** ------------------------------------------------------------------ student home */

export async function renderStudentHome(studentId) {
  const studentRef = doc(db, "students", studentId);
  const studentSnap = await getDoc(studentRef);
  const student = studentSnap.data();

  updateDoc(studentRef, { lastActiveAt: serverTimestamp() }).catch(() => {});

  const classSnap = await getDoc(doc(db, "classes", student.classId));
  const className = classSnap.exists() ? classSnap.data().name : "—";

  const subjectsSnap = await getDocs(query(collection(db, "subjects"), where("classId", "==", student.classId)));
  const classSubjects = subjectsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const wrap = document.createElement("div");
  wrap.appendChild(renderTopbar());

  const tpl = document.getElementById("tpl-student-home");
  const node = tpl.content.cloneNode(true);
  slot(node, "name").textContent = student.name;
  slot(node, "class").textContent = className;
  slot(node, "points").textContent = student.totalPoints ?? 0;
  slot(node, "streak").textContent = (student.streak ?? 0) + "🔥";
  slot(node, "fire").textContent = (student.fireCount ?? 0) + "🔥";

  node.querySelector('[data-action="open-reward-shop"]').addEventListener("click", () => {
    openRewardShop(student, studentId, studentRef);
  });

  await renderCheckinCard(slot(node, "checkin-card"), studentRef, student, studentId, classSubjects);
  await renderMissionList(slot(node, "missions"), student, studentId, studentRef);

  registerPushToken(studentId, student.classId); // ทำเงียบๆ เบื้องหลัง ไม่บล็อกหน้าเว็บ ไม่มี token ก็ใช้แอปได้ปกติ

  wrap.appendChild(node);
  return wrap;
}

/** ขอ permission แจ้งเตือน + บันทึก FCM token ไว้ให้ครูยิงแจ้งเตือนมาถึงได้ (เปิดเช็คชื่อ/มอบหมายภารกิจใหม่) */
let foregroundPushListenerAttached = false;

async function registerPushToken(studentId, classId) {
  const token = await getFcmToken();
  if (!token) return;
  try {
    await setDoc(doc(db, "pushTokens", token), {
      uid: auth.currentUser.uid,
      studentId,
      classId,
      updatedAt: serverTimestamp(),
    });
  } catch {
    /* ไม่ได้บันทึกก็ไม่เป็นไร แค่จะไม่ได้รับแจ้งเตือน */
  }

  // ถ้าเปิดแอปค้างไว้อยู่พอดีตอนแจ้งเตือนมา (foreground) service worker จะไม่โชว์ให้เอง ต้องดักเองตรงนี้
  if (!foregroundPushListenerAttached) {
    foregroundPushListenerAttached = true;
    onForegroundPush((payload) => {
      const title = payload.notification?.title || "แจ้งเตือน";
      const body = payload.notification?.body || "";
      toast(body ? `${title}: ${body}` : title);
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    });
  }
}

/** ------------------------------------------------------------------ reward shop (แลกไฟเป็นของรางวัล) */

async function openRewardShop(student, studentId, studentRef) {
  const backdrop = openModal("tpl-reward-shop");
  const modal = backdrop.querySelector(".modal");

  // อ่านค่าไฟสดจาก Firestore (ไม่ใช้ค่าที่โหลดไว้ตอนเปิดหน้า เผื่อเพิ่งทำภารกิจเสร็จไป)
  const freshSnap = await getDoc(studentRef);
  const freshStudent = freshSnap.data() || student;
  let myFire = freshStudent.fireCount ?? 0;
  slot(modal, "my-fire").textContent = myFire;

  const rewardsSnap = await getDocs(query(collection(db, "rewards"), where("classId", "==", student.classId)));
  const rewards = rewardsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const listEl = slot(modal, "reward-list");

  function renderList() {
    if (rewards.length === 0) {
      listEl.innerHTML = `<div class="empty-state">ครูยังไม่ได้เพิ่มของรางวัลไว้</div>`;
      return;
    }
    listEl.innerHTML = rewards
      .map((r) => {
        const canAfford = myFire >= r.fireCost;
        return `<div class="card-row" style="padding:10px 0;border-bottom:1px solid var(--border);">
          <div>
            <strong class="text-sm">${escapeHtml(r.name)}</strong>
            <div class="text-sm muted">🔥 ${r.fireCost} ไฟ</div>
          </div>
          <button class="btn btn-sm ${canAfford ? "btn-primary" : ""}" data-redeem="${r.id}" ${canAfford ? "" : "disabled"}>
            ${canAfford ? "แลกเลย" : `ขาดอีก ${r.fireCost - myFire}🔥`}
          </button>
        </div>`;
      })
      .join("");

    listEl.querySelectorAll("[data-redeem]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const reward = rewards.find((r) => r.id === btn.dataset.redeem);
        if (!confirm(`ยืนยันแลก "${reward.name}" ด้วย 🔥 ${reward.fireCost} ไฟ?`)) return;
        btn.disabled = true;
        btn.textContent = "กำลังแลก…";
        try {
          await runTransaction(db, async (tx) => {
            const freshSnap2 = await tx.get(studentRef);
            const currentFire = freshSnap2.data()?.fireCount ?? 0;
            if (currentFire < reward.fireCost) throw new Error("ไฟไม่พอแล้ว (อาจมีการใช้ไปจากที่อื่น) ลองรีเฟรชหน้าใหม่");
            tx.update(studentRef, { fireCount: increment(-reward.fireCost) });
            const redemptionRef = doc(collection(db, "redemptions"));
            tx.set(redemptionRef, {
              uid: auth.currentUser.uid,
              studentId,
              classId: student.classId,
              rewardId: reward.id,
              rewardName: reward.name,
              fireCost: reward.fireCost,
              redeemedAt: serverTimestamp(),
              fulfilled: false,
            });
          });
          toast(`แลก "${reward.name}" สำเร็จ! รอครูมอบของรางวัลให้`);
          myFire -= reward.fireCost;
          slot(modal, "my-fire").textContent = myFire;
          renderList();
        } catch (err) {
          toast(err.message || "แลกไม่สำเร็จ");
          btn.disabled = false;
          btn.textContent = "แลกเลย";
        }
      });
    });
  }

  renderList();
}

/** ------------------------------------------------------------------ check-in card */

/** ดึงรายการเช็คอินทั้งหมดของวันนี้ของนักเรียนคนนี้ (ทุกวิชา) */
async function getTodayCheckins(studentId) {
  const today = todayStr();
  const q = query(
    collection(db, "checkins"),
    where("uid", "==", auth.currentUser.uid),
    where("studentId", "==", studentId),
    where("dateStr", "==", today)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data());
}

async function renderCheckinCard(container, studentRef, student, studentId, classSubjects) {
  const openSubjects = classSubjects.filter((s) => s.isOpen && s.openSessionId);
  const todayCheckins = await getTodayCheckins(studentId);
  container.innerHTML = "";

  if (openSubjects.length === 0) {
    container.innerHTML = `<div class="card-row"><span class="muted text-sm">ยังไม่มีวิชาเปิดให้เช็คชื่อตอนนี้ รอครูเปิดระบบ</span></div>`;
    return;
  }

  for (const subj of openSubjects) {
    const c = todayCheckins.find((x) => x.sessionId === subj.openSessionId);
    if (c) {
      const tpl = document.getElementById("tpl-checkin-done");
      const node = tpl.content.cloneNode(true);
      const thumbEl = slot(node, "thumb");
      if (c.photo) thumbEl.src = c.photo;
      else thumbEl.style.display = "none";
      slot(node, "title").textContent = `เช็คชื่อแล้ว: ${subj.name}`;
      slot(node, "time").textContent = c.timestamp ? formatDateTime(c.timestamp) : "วันนี้";
      const statusEl = slot(node, "status");
      if (c.manualByTeacher) {
        statusEl.textContent = "✅ ครูเช็คให้";
        statusEl.className = "pill pill-neutral";
      } else {
        statusEl.textContent = c.flagged ? "⚠️ รอตรวจสอบ" : "✅ สำเร็จ";
        statusEl.className = "pill " + (c.flagged ? "pill-warn" : "pill-good");
      }
      container.appendChild(node);
      continue;
    }

    const tpl = document.getElementById("tpl-checkin-todo");
    const node = tpl.content.cloneNode(true);
    slot(node, "title").textContent = `เช็คชื่อ: ${subj.name}`;
    slot(node, "sub").textContent = "ถ่ายรูปยืนยันตัวตน พร้อมโค้ดประจำวัน";
    slot(node, "btn").textContent = "📸 เช็คชื่อ";
    node.querySelector('[data-action="open-checkin"]').addEventListener("click", () => {
      openCheckinFlow(studentRef, student, studentId, subj);
    });
    container.appendChild(node);
  }
}

async function openCheckinFlow(studentRef, student, studentId, subject) {
  // ขอพิกัดไว้ตั้งแต่ตอนนี้ (ขนานไปกับเปิดกล้อง) เพื่อไม่ให้รอนาน ไม่ได้ขอซ้ำระหว่างถ่ายรูป/ยืนยัน
  const locationPromise = getCurrentLocation();
  let cfg = { checkinSalt: "classroom-quest-default" };
  try {
    const cfgSnap = await getDoc(doc(db, "config", "app"));
    if (cfgSnap.exists()) cfg = { ...cfg, ...cfgSnap.data() };
  } catch {
    /* ignore, use defaults */
  }
  const code = await dailyCode(todayStr(), cfg.checkinSalt);
  openCameraModal(code, cfg, studentRef, student, studentId, subject, locationPromise);
}

function openCameraModal(code, cfg, studentRef, student, studentId, subject, locationPromise) {
  const backdrop = openModal("tpl-checkin-modal");
  const modal = backdrop.querySelector(".modal");
  slot(modal, "code").textContent = code;
  slot(modal, "fallback-code").textContent = code;
  const video = slot(modal, "video");
  let stream = null;

  navigator.mediaDevices
    ?.getUserMedia?.({ video: { facingMode: "user" }, audio: false })
    .then((s) => {
      stream = s;
      video.srcObject = s;
    })
    .catch(() => {
      slot(modal, "frame").style.display = "none";
      modal.querySelector('[data-action="capture"]').style.display = "none";
      slot(modal, "fallback").style.display = "block";
    });

  const fileInput = slot(modal, "file-input");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    const { dataUrl, hash } = await captureFromFile(file, code);
    stopStream(stream);
    closeModal(backdrop);
    openPreview(dataUrl, hash, code, cfg, studentRef, student, studentId, subject, locationPromise);
  });

  modal.querySelector('[data-action="capture"]').addEventListener("click", async () => {
    if (!video.videoWidth) {
      toast("กล้องยังไม่พร้อม รอสักครู่แล้วลองใหม่");
      return;
    }
    const { dataUrl, hash } = await captureFromVideo(video, code);
    stopStream(stream);
    closeModal(backdrop);
    openPreview(dataUrl, hash, code, cfg, studentRef, student, studentId, subject, locationPromise);
  });

  modal.querySelector('[data-action="close-modal"]').addEventListener("click", () => stopStream(stream));
}

function stopStream(stream) {
  stream?.getTracks().forEach((t) => t.stop());
}

function openPreview(dataUrl, hash, code, cfg, studentRef, student, studentId, subject, locationPromise) {
  const backdrop = openModal("tpl-checkin-preview");
  const modal = backdrop.querySelector(".modal");
  slot(modal, "preview").src = dataUrl;

  modal.querySelector('[data-action="retake"]').addEventListener("click", () => {
    closeModal(backdrop);
    openCameraModal(code, cfg, studentRef, student, studentId, subject, locationPromise);
  });

  modal.querySelector('[data-action="confirm-checkin"]').addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "กำลังบันทึก…";
    try {
      const location = await locationPromise;
      const { flagged, newStreak, isFirstCheckinToday } = await withTimeout(
        writeCheckin(studentRef, studentId, student, dataUrl, hash, code, subject, location, cfg),
        30000,
        "เครือข่ายช้าเกินไป (อัปโหลดรูปใช้เวลานาน) กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง"
      );
      closeModal(backdrop);
      toast(
        flagged
          ? `บันทึกแล้ว แต่ระบบตั้งข้อสังเกตไว้ให้ครูตรวจสอบ (🔥 ${newStreak} วัน)`
          : isFirstCheckinToday
            ? `เช็คชื่อ ${subject.name} สำเร็จ! 🔥 ต่อเนื่อง ${newStreak} วัน · +5 คะแนน`
            : `เช็คชื่อ ${subject.name} สำเร็จ! +5 คะแนน`
      );
      goto("");
    } catch (err) {
      toast("บันทึกไม่สำเร็จ: " + err.message);
      btn.disabled = false;
      btn.textContent = "ยืนยันเช็คชื่อ";
    }
  });
}

/** วาดเฟรมปัจจุบันจากวิดีโอ (ย่อขนาด) ลง canvas ตรงตามที่เห็นในพรีวิว (ไม่กลับด้าน) คืนแฮชของภาพก่อนประทับโค้ด แล้วค่อยประทับโค้ด */
async function captureFromVideo(video, code) {
  const targetW = 480;
  const scale = targetW / video.videoWidth;
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const hash = averageHash(canvas);
  burnCode(ctx, canvas, code);
  return { dataUrl: canvas.toDataURL("image/jpeg", 0.6), hash };
}

async function captureFromFile(file, code) {
  const sourceUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  const { canvas, ctx } = await resizeImage(sourceUrl, 480, 0.8);
  const hash = averageHash(canvas);
  burnCode(ctx, canvas, code);
  return { dataUrl: canvas.toDataURL("image/jpeg", 0.6), hash };
}

function burnCode(ctx, canvas, code) {
  const barH = 42;
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(0, 10, canvas.width, barH);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 22px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(code, canvas.width / 2, 10 + barH / 2);
}

async function writeCheckin(studentRef, studentId, student, photoDataUrl, hash, code, subject, location, cfg) {
  const dateStr = todayStr();
  const classId = student.classId;
  const flagReasons = [];

  const todaySoFar = await getTodayCheckins(studentId);
  if (todaySoFar.some((c) => c.sessionId === subject.openSessionId)) {
    throw new Error(`เช็คชื่อวิชา ${subject.name} รอบนี้ไปแล้ว`);
  }
  const isFirstCheckinToday = todaySoFar.length === 0;

  const hashRef = doc(db, "checkinHashes", hash);
  const hashSnap = await getDoc(hashRef);
  if (hashSnap.exists()) {
    flagReasons.push("ภาพซ้ำกับที่เคยส่งมาก่อน (ของตนเองหรือคนอื่น)");
  }

  // เช็คว่าตำแหน่งตอนเช็คชื่ออยู่ในรัศมีวิทยาลัยหรือไม่ (กันถ่ายรูปไว้ก่อนแล้วมาเช็คอินจากที่อื่น)
  let distance = null;
  const hasCampusConfig = cfg?.campusLat != null && cfg?.campusLng != null;
  if (!location) {
    flagReasons.push("ไม่พบพิกัดตำแหน่ง (ไม่ได้อนุญาตให้เข้าถึงตำแหน่งที่ตั้ง หรืออุปกรณ์ไม่รองรับ)");
  } else if (hasCampusConfig) {
    distance = distanceMeters(location.lat, location.lng, cfg.campusLat, cfg.campusLng);
    const radius = cfg.campusRadiusM ?? 800;
    if (distance > radius) {
      flagReasons.push(`เช็คอินห่างจากวิทยาลัย ${(distance / 1000).toFixed(2)} กม. (เกินรัศมีที่กำหนด ${(radius / 1000).toFixed(1)} กม.)`);
    }
  }

  const checkinRef = await addDoc(collection(db, "checkins"), {
    uid: auth.currentUser.uid,
    studentId,
    classId,
    subjectId: subject.id,
    sessionId: subject.openSessionId,
    dateStr,
    timestamp: serverTimestamp(),
    photo: photoDataUrl,
    code,
    imageHash: hash,
    location: location ? { lat: location.lat, lng: location.lng, accuracy: location.accuracy ?? null } : null,
    distanceMeters: distance,
    flagged: flagReasons.length > 0,
    flagReasons,
  });

  if (!hashSnap.exists()) {
    try {
      await setDoc(hashRef, { studentId, dateStr, checkinId: checkinRef.id });
    } catch {
      /* ignore race */
    }
  }

  if (flagReasons.length > 0) {
    await updateDoc(checkinRef, { flagged: true, flagReasons });
  }

  const newStreak = isFirstCheckinToday
    ? nextStreak(student.lastCheckinDate, student.streak, dateStr)
    : student.streak || 0;
  const updates = { totalPoints: increment(5), lastActiveAt: serverTimestamp() };
  if (isFirstCheckinToday) {
    updates.lastCheckinDate = dateStr;
    updates.streak = newStreak;
  }
  await updateDoc(studentRef, updates);

  return { flagged: flagReasons.length > 0, newStreak, isFirstCheckinToday };
}

/** ------------------------------------------------------------------ mission list */

async function renderMissionList(container, student, studentId, studentRef) {
  const missionsSnap = await getDocs(
    query(collection(db, "missions"), where("classId", "==", student.classId), where("active", "==", true))
  );
  const subsSnap = await getDocs(
    query(
      collection(db, "submissions"),
      where("uid", "==", auth.currentUser.uid),
      where("studentId", "==", studentId)
    )
  );

  const today = todayStr();
  const doneOnce = new Set();
  const doneDaily = new Set();
  subsSnap.forEach((d) => {
    const s = d.data();
    doneOnce.add(s.missionId);
    doneDaily.add(`${s.missionId}_${s.dateStr}`);
  });

  if (missionsSnap.empty) {
    container.innerHTML = `<div class="empty-state">ยังไม่มีภารกิจในห้องนี้ รอครูเพิ่มเติม</div>`;
    return;
  }

  const icons = { quiz: "📝", reading: "📖", challenge: "⭐" };
  const tpl = document.getElementById("tpl-mission-item");

  missionsSnap.docs
    .sort((a, b) => (a.data().createdAt?.seconds || 0) - (b.data().createdAt?.seconds || 0))
    .forEach((docSnap) => {
      const mission = { id: docSnap.id, ...docSnap.data() };
      const isDaily = mission.repeat === "daily";
      const isDone = isDaily ? doneDaily.has(`${mission.id}_${today}`) : doneOnce.has(mission.id);

      const node = tpl.content.cloneNode(true);
      const item = node.querySelector(".mission-item");
      if (isDone) item.classList.add("done");
      slot(node, "icon").textContent = icons[mission.type] || "•";
      slot(node, "title").textContent = mission.title;
      slot(node, "sub").textContent = `${mission.points} คะแนน${isDaily ? " · ทำได้ทุกวัน" : ""}`;

      const actionEl = slot(node, "action");
      if (isDone) {
        actionEl.innerHTML = `<span class="pill pill-good">เสร็จแล้ว ✓</span>`;
      } else {
        const btn = document.createElement("button");
        btn.className = "btn btn-sm btn-primary";
        btn.textContent = "เริ่มทำ";
        btn.addEventListener("click", () => {
          if (mission.type === "quiz") openQuizMission(mission, studentId, studentRef);
          else if (mission.type === "reading") openReadingMission(mission, studentId, studentRef);
          else openChallengeMission(mission, studentId, studentRef);
        });
        actionEl.appendChild(btn);
      }
      container.appendChild(node);
    });
}

async function submitMission(mission, studentId, studentRef, pointsAwarded, data, tabInfo = {}) {
  const fireAwarded = mission.fireValue ?? 0;
  await addDoc(collection(db, "submissions"), {
    uid: auth.currentUser.uid,
    studentId,
    classId: mission.classId,
    missionId: mission.id,
    type: mission.type,
    completedAt: serverTimestamp(),
    dateStr: todayStr(),
    pointsAwarded,
    fireAwarded,
    data,
    tabSwitchCount: tabInfo.hiddenCount ?? 0,
    tabAwaySec: tabInfo.awaySec ?? 0,
  });
  await updateDoc(studentRef, {
    totalPoints: increment(pointsAwarded),
    fireCount: increment(fireAwarded),
    lastActiveAt: serverTimestamp(),
  });
}

/**
 * นับจำนวนครั้ง/เวลาที่สลับออกจากแท็บนี้ระหว่างทำภารกิจ (สลับแอป/เปิดแท็บอื่น/ล็อกเครื่อง ฯลฯ)
 * เป็นแค่สัญญาณประกอบให้ครู/ผู้ปกครองดูพฤติกรรม ไม่ใช่การบล็อก - เด็กยังสลับได้ปกติ แค่ระบบนับไว้
 */
function createTabSwitchTracker() {
  let hiddenCount = 0;
  let hiddenSince = null;
  let awayMs = 0;
  let stopped = false;
  const onVisibility = () => {
    if (document.hidden) {
      hiddenCount++;
      hiddenSince = Date.now();
    } else if (hiddenSince) {
      awayMs += Date.now() - hiddenSince;
      hiddenSince = null;
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  return {
    stop() {
      if (stopped) return { hiddenCount, awaySec: Math.round(awayMs / 1000) };
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (hiddenSince) {
        awayMs += Date.now() - hiddenSince;
        hiddenSince = null;
      }
      return { hiddenCount, awaySec: Math.round(awayMs / 1000) };
    },
  };
}

/** หยุดนับอัตโนมัติถ้าปิด modal โดยไม่ส่งงาน (ปุ่มปิด/คลิกฉากหลัง) กันลิสเนอร์ค้างไปนับภารกิจถัดไปด้วย */
function attachTrackerCleanup(backdrop, tracker) {
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) tracker.stop();
  });
  backdrop.querySelectorAll('[data-action="close-modal"]').forEach((b) => b.addEventListener("click", () => tracker.stop()));
}

/** อ่านไฟล์รูปที่เลือก/ถ่าย ย่อขนาดให้เล็กลง คืนเป็น dataURL (ใช้แนบกับภารกิจ ไม่ใช่รูปเช็คอินที่ต้องกันโกง) */
async function readAndResizeFile(file) {
  const sourceUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  const { canvas } = await resizeImage(sourceUrl, 480, 0.8);
  return canvas.toDataURL("image/jpeg", 0.6);
}

/**
 * แสดง/ซ่อนช่องแนบรูปใน modal ภารกิจ ตาม mission.requirePhoto
 * คืนฟังก์ชันให้ดึงรูปที่แนบ (getPhoto) และเช็คว่าแนบแล้วหรือยัง (hasPhoto) ไปใช้ตอน submit
 */
function wirePhotoField(modal, mission) {
  if (!mission.requirePhoto) return { getPhoto: () => null, hasPhoto: () => true };
  const field = modal.querySelector('[data-slot="photo-field"]');
  if (!field) return { getPhoto: () => null, hasPhoto: () => true };
  field.style.display = "";
  const input = field.querySelector('[data-slot="photo-input"]');
  const preview = field.querySelector('[data-slot="photo-preview"]');
  let photoDataUrl = null;
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    photoDataUrl = await readAndResizeFile(file);
    preview.src = photoDataUrl;
    preview.style.display = "";
  });
  return { getPhoto: () => photoDataUrl, hasPhoto: () => !!photoDataUrl };
}

function openQuizMission(mission, studentId, studentRef) {
  const backdrop = openModal("tpl-mission-quiz");
  const tracker = createTabSwitchTracker();
  attachTrackerCleanup(backdrop, tracker);
  const modal = backdrop.querySelector(".modal");
  slot(modal, "title").textContent = mission.title;
  const form = modal.querySelector('[data-form="quiz"]');
  const qs = mission.content?.questions || [];
  const photoFieldHtml = mission.requirePhoto
    ? `<div class="field" data-slot="photo-field">
        <span>📷 แนบรูปถ่าย (บังคับ)</span>
        <div class="card-row" style="align-items:center;gap:10px;">
          <img data-slot="photo-preview" style="width:72px;height:72px;border-radius:8px;object-fit:cover;display:none;" alt="รูปที่แนบ">
          <input type="file" accept="image/*" capture="environment" data-slot="photo-input">
        </div>
      </div>`
    : "";

  form.innerHTML =
    qs
      .map(
        (q, i) => `
      <div class="card" style="background:var(--surface-2);margin-bottom:10px;">
        <p style="font-weight:600;">${i + 1}. ${escapeHtml(q.q)}</p>
        ${q.choices
          .map(
            (c, ci) => `
          <label style="display:flex;gap:8px;align-items:center;padding:6px 0;cursor:pointer;">
            <input type="radio" name="q${i}" value="${ci}" required>
            <span>${escapeHtml(c)}</span>
          </label>`
          )
          .join("")}
      </div>`
      )
      .join("") + photoFieldHtml + `<button class="btn btn-primary btn-block" type="submit">ส่งคำตอบ</button>`;

  const photoCtl = wirePhotoField(modal, mission);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (mission.requirePhoto && !photoCtl.hasPhoto()) {
      toast("กรุณาแนบรูปถ่ายก่อนส่ง");
      return;
    }
    const fd = new FormData(form);
    let earned = 0;
    let total = 0;
    const answers = [];
    qs.forEach((q, i) => {
      const picked = Number(fd.get("q" + i));
      answers.push(picked);
      const pts = q.points ?? 1;
      total += pts;
      if (picked === q.correctIndex) earned += pts;
    });
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    const tabInfo = tracker.stop();
    await submitMission(
      mission,
      studentId,
      studentRef,
      earned,
      { answers, score: earned, max: total, photo: photoCtl.getPhoto() },
      tabInfo
    );
    closeModal(backdrop);
    toast(`ส่งคำตอบแล้ว ได้ ${earned}/${total} คะแนน 🎉`);
    goto("");
  });
}

function openReadingMission(mission, studentId, studentRef) {
  const backdrop = openModal("tpl-mission-reading");
  const tracker = createTabSwitchTracker();
  attachTrackerCleanup(backdrop, tracker);
  const modal = backdrop.querySelector(".modal");
  slot(modal, "title").textContent = mission.title;
  slot(modal, "passage").textContent = mission.content?.text || "";
  slot(modal, "prompt").textContent = mission.content?.prompt || "สะท้อนความคิดเห็นของคุณ";
  const form = modal.querySelector('[data-form="reading"]');
  const minLen = mission.content?.minLength || 40;
  const photoCtl = wirePhotoField(modal, mission);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const reflection = String(fd.get("reflection") || "").trim();
    if (reflection.length < minLen) {
      toast(`เขียนอย่างน้อย ${minLen} ตัวอักษร (ตอนนี้เขียนได้ ${reflection.length} ตัวอักษร)`);
      return;
    }
    if (mission.requirePhoto && !photoCtl.hasPhoto()) {
      toast("กรุณาแนบรูปถ่ายก่อนส่ง");
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    const tabInfo = tracker.stop();
    await submitMission(mission, studentId, studentRef, mission.points, { reflection, photo: photoCtl.getPhoto() }, tabInfo);
    closeModal(backdrop);
    toast(`ส่งงานแล้ว +${mission.points} คะแนน 🎉`);
    goto("");
  });
}

function openChallengeMission(mission, studentId, studentRef) {
  const backdrop = openModal("tpl-mission-challenge");
  const tracker = createTabSwitchTracker();
  attachTrackerCleanup(backdrop, tracker);
  const modal = backdrop.querySelector(".modal");
  slot(modal, "title").textContent = mission.title;
  slot(modal, "desc").textContent = mission.content?.description || "";
  const form = modal.querySelector('[data-form="challenge"]');
  const photoCtl = wirePhotoField(modal, mission);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (mission.requirePhoto && !photoCtl.hasPhoto()) {
      toast("กรุณาแนบรูปถ่ายก่อนส่ง");
      return;
    }
    const fd = new FormData(form);
    const note = String(fd.get("note") || "").trim();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    const tabInfo = tracker.stop();
    await submitMission(mission, studentId, studentRef, mission.points, { note, photo: photoCtl.getPhoto() }, tabInfo);
    closeModal(backdrop);
    toast(`ทำสำเร็จ! +${mission.points} คะแนน 🎉`);
    goto("");
  });
}
