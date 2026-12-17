import {
  auth, db, doc, getDoc, addDoc, updateDoc, collection, query, where,
  getDocs, serverTimestamp, increment, setDoc,
} from "./db.js?v=2026121705";
import { renderTopbar, slot, toast, openModal, closeModal, rememberStudentId, goto } from "./app.js?v=2026121705";
import {
  todayStr, timeHHMM, formatDateTime, withinWindow, dailyCode, resizeImage,
  averageHash, escapeHtml, sha256Hex, nextStreak, withTimeout,
} from "./utils.js?v=2026121705";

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

  const wrap = document.createElement("div");
  wrap.appendChild(renderTopbar());

  const tpl = document.getElementById("tpl-student-home");
  const node = tpl.content.cloneNode(true);
  slot(node, "name").textContent = student.name;
  slot(node, "class").textContent = className;
  slot(node, "points").textContent = student.totalPoints ?? 0;
  slot(node, "streak").textContent = (student.streak ?? 0) + "🔥";

  await renderCheckinCard(slot(node, "checkin-card"), studentRef, student, studentId);
  await renderMissionList(slot(node, "missions"), student, studentId, studentRef);

  wrap.appendChild(node);
  return wrap;
}

/** ------------------------------------------------------------------ check-in card */

const MAX_SESSIONS_PER_DAY = 2;

/** ดึงรายการเช็คอินทั้งหมดของวันนี้ (อาจมีได้สูงสุด 2 ครั้ง สำหรับวิชาที่เรียน 2 คาบ/วัน) */
async function getTodaySessions(studentId) {
  const today = todayStr();
  const q = query(
    collection(db, "checkins"),
    where("uid", "==", auth.currentUser.uid),
    where("studentId", "==", studentId),
    where("dateStr", "==", today)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data()).sort((a, b) => (a.sessionNo || 1) - (b.sessionNo || 1));
}

async function renderCheckinCard(container, studentRef, student, studentId) {
  const sessions = await getTodaySessions(studentId);
  container.innerHTML = "";

  for (const c of sessions) {
    const tpl = document.getElementById("tpl-checkin-done");
    const node = tpl.content.cloneNode(true);
    const thumbEl = slot(node, "thumb");
    if (c.photo) thumbEl.src = c.photo;
    else thumbEl.style.display = "none";
    slot(node, "title").textContent =
      sessions.length > 1 ? `เช็คชื่อแล้ว (คาบที่ ${c.sessionNo || 1})` : "เช็คชื่อวันนี้แล้ว";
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
  }

  if (sessions.length < MAX_SESSIONS_PER_DAY) {
    const tpl = document.getElementById("tpl-checkin-todo");
    const node = tpl.content.cloneNode(true);
    if (sessions.length > 0) {
      const nextSessionNo = sessions.length + 1;
      slot(node, "title").textContent = `เช็คชื่อคาบที่ ${nextSessionNo}`;
      slot(node, "sub").textContent = "บางวิชาเรียน 2 คาบ/วัน ถ่ายรูปยืนยันตัวตนอีกครั้งพร้อมโค้ดประจำวัน";
      slot(node, "btn").textContent = `📸 เช็คชื่อคาบที่ ${nextSessionNo}`;
    }
    node.querySelector('[data-action="open-checkin"]').addEventListener("click", () => {
      openCheckinFlow(studentRef, student, studentId);
    });
    container.appendChild(node);
  }
}

async function openCheckinFlow(studentRef, student, studentId) {
  let cfg = { checkinSalt: "classroom-quest-default", checkinStart: null, checkinEnd: null };
  try {
    const cfgSnap = await getDoc(doc(db, "config", "app"));
    if (cfgSnap.exists()) cfg = { ...cfg, ...cfgSnap.data() };
  } catch {
    /* ignore, use defaults */
  }
  const code = await dailyCode(todayStr(), cfg.checkinSalt);
  openCameraModal(code, cfg, studentRef, student, studentId);
}

function openCameraModal(code, cfg, studentRef, student, studentId) {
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
    openPreview(dataUrl, hash, code, cfg, studentRef, student, studentId);
  });

  modal.querySelector('[data-action="capture"]').addEventListener("click", async () => {
    if (!video.videoWidth) {
      toast("กล้องยังไม่พร้อม รอสักครู่แล้วลองใหม่");
      return;
    }
    const { dataUrl, hash } = await captureFromVideo(video, code);
    stopStream(stream);
    closeModal(backdrop);
    openPreview(dataUrl, hash, code, cfg, studentRef, student, studentId);
  });

  modal.querySelector('[data-action="close-modal"]').addEventListener("click", () => stopStream(stream));
}

function stopStream(stream) {
  stream?.getTracks().forEach((t) => t.stop());
}

function openPreview(dataUrl, hash, code, cfg, studentRef, student, studentId) {
  const backdrop = openModal("tpl-checkin-preview");
  const modal = backdrop.querySelector(".modal");
  slot(modal, "preview").src = dataUrl;

  modal.querySelector('[data-action="retake"]').addEventListener("click", () => {
    closeModal(backdrop);
    openCameraModal(code, cfg, studentRef, student, studentId);
  });

  modal.querySelector('[data-action="confirm-checkin"]').addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "กำลังบันทึก…";
    try {
      const { flagged, newStreak, sessionNo, isFirstSessionToday } = await withTimeout(
        writeCheckin(studentRef, studentId, student, dataUrl, hash, code, cfg),
        30000,
        "เครือข่ายช้าเกินไป (อัปโหลดรูปใช้เวลานาน) กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง"
      );
      closeModal(backdrop);
      const sessionLabel = sessionNo > 1 ? `คาบที่ ${sessionNo} ` : "";
      toast(
        flagged
          ? `บันทึกแล้ว แต่ระบบตั้งข้อสังเกตไว้ให้ครูตรวจสอบ (${sessionLabel}🔥 ${newStreak} วัน)`
          : isFirstSessionToday
            ? `เช็คชื่อสำเร็จ! 🔥 ต่อเนื่อง ${newStreak} วัน · +5 คะแนน`
            : `เช็คชื่อ${sessionLabel}สำเร็จ! +5 คะแนน`
      );
      goto("");
    } catch (err) {
      toast("บันทึกไม่สำเร็จ: " + err.message);
      btn.disabled = false;
      btn.textContent = "ยืนยันเช็คชื่อ";
    }
  });
}

/** วาดเฟรมปัจจุบันจากวิดีโอ (ย่อขนาด + กลับด้านแบบกระจก) ลง canvas, คืนแฮชของภาพก่อนประทับโค้ด แล้วค่อยประทับโค้ด */
async function captureFromVideo(video, code) {
  const targetW = 480;
  const scale = targetW / video.videoWidth;
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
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

async function writeCheckin(studentRef, studentId, student, photoDataUrl, hash, code, cfg) {
  const dateStr = todayStr();
  const classId = student.classId;
  const flagReasons = [];

  const sessionsSoFar = (await getTodaySessions(studentId)).length;
  if (sessionsSoFar >= MAX_SESSIONS_PER_DAY) {
    throw new Error(`เช็คชื่อครบ ${MAX_SESSIONS_PER_DAY} คาบของวันนี้แล้ว`);
  }
  const sessionNo = sessionsSoFar + 1;
  const isFirstSessionToday = sessionsSoFar === 0;

  const hashRef = doc(db, "checkinHashes", hash);
  const hashSnap = await getDoc(hashRef);
  if (hashSnap.exists()) {
    flagReasons.push("ภาพซ้ำกับที่เคยส่งมาก่อน (ของตนเองหรือคนอื่น)");
  }

  const checkinRef = await addDoc(collection(db, "checkins"), {
    uid: auth.currentUser.uid,
    studentId,
    classId,
    dateStr,
    sessionNo,
    timestamp: serverTimestamp(),
    photo: photoDataUrl,
    code,
    imageHash: hash,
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

  let withinTime = true;
  try {
    const resolved = await getDoc(checkinRef);
    const ts = resolved.data()?.timestamp;
    if (ts && cfg.checkinStart && cfg.checkinEnd) {
      const hhmm = timeHHMM(ts);
      withinTime = withinWindow(hhmm, cfg.checkinStart, cfg.checkinEnd);
      if (!withinTime) flagReasons.push(`เช็คอินนอกช่วงเวลาที่กำหนด (${cfg.checkinStart}-${cfg.checkinEnd})`);
    }
  } catch {
    /* ignore */
  }

  if (flagReasons.length > 0) {
    await updateDoc(checkinRef, { flagged: true, flagReasons });
  }

  const newStreak = isFirstSessionToday
    ? nextStreak(student.lastCheckinDate, student.streak, dateStr)
    : student.streak || 0;
  const updates = { totalPoints: increment(5), lastActiveAt: serverTimestamp() };
  if (isFirstSessionToday) {
    updates.lastCheckinDate = dateStr;
    updates.streak = newStreak;
  }
  await updateDoc(studentRef, updates);

  return { flagged: flagReasons.length > 0, newStreak, sessionNo, isFirstSessionToday };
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

async function submitMission(mission, studentId, studentRef, pointsAwarded, data) {
  await addDoc(collection(db, "submissions"), {
    uid: auth.currentUser.uid,
    studentId,
    classId: mission.classId,
    missionId: mission.id,
    type: mission.type,
    completedAt: serverTimestamp(),
    dateStr: todayStr(),
    pointsAwarded,
    data,
  });
  await updateDoc(studentRef, { totalPoints: increment(pointsAwarded), lastActiveAt: serverTimestamp() });
}

function openQuizMission(mission, studentId, studentRef) {
  const backdrop = openModal("tpl-mission-quiz");
  const modal = backdrop.querySelector(".modal");
  slot(modal, "title").textContent = mission.title;
  const form = modal.querySelector('[data-form="quiz"]');
  const qs = mission.content?.questions || [];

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
      .join("") + `<button class="btn btn-primary btn-block" type="submit">ส่งคำตอบ</button>`;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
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
    await submitMission(mission, studentId, studentRef, earned, { answers, score: earned, max: total });
    closeModal(backdrop);
    toast(`ส่งคำตอบแล้ว ได้ ${earned}/${total} คะแนน 🎉`);
    goto("");
  });
}

function openReadingMission(mission, studentId, studentRef) {
  const backdrop = openModal("tpl-mission-reading");
  const modal = backdrop.querySelector(".modal");
  slot(modal, "title").textContent = mission.title;
  slot(modal, "passage").textContent = mission.content?.text || "";
  slot(modal, "prompt").textContent = mission.content?.prompt || "สะท้อนความคิดเห็นของคุณ";
  const form = modal.querySelector('[data-form="reading"]');
  const minLen = mission.content?.minLength || 40;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const reflection = String(fd.get("reflection") || "").trim();
    if (reflection.length < minLen) {
      toast(`เขียนอย่างน้อย ${minLen} ตัวอักษร (ตอนนี้เขียนได้ ${reflection.length} ตัวอักษร)`);
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    await submitMission(mission, studentId, studentRef, mission.points, { reflection });
    closeModal(backdrop);
    toast(`ส่งงานแล้ว +${mission.points} คะแนน 🎉`);
    goto("");
  });
}

function openChallengeMission(mission, studentId, studentRef) {
  const backdrop = openModal("tpl-mission-challenge");
  const modal = backdrop.querySelector(".modal");
  slot(modal, "title").textContent = mission.title;
  slot(modal, "desc").textContent = mission.content?.description || "";
  const form = modal.querySelector('[data-form="challenge"]');

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const note = String(fd.get("note") || "").trim();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    await submitMission(mission, studentId, studentRef, mission.points, { note });
    closeModal(backdrop);
    toast(`ทำสำเร็จ! +${mission.points} คะแนน 🎉`);
    goto("");
  });
}
