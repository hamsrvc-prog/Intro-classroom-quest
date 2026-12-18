import {
  auth, db, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, collection, query,
  where, getDocs, serverTimestamp, increment, signInWithEmailAndPassword, signOut,
} from "./db.js?v=2026121722";
import { renderTopbar, slot, toast, openModal, goto } from "./app.js?v=2026121722";
import {
  todayStr, timeHHMM, withinWindow, dailyCode, randomSalt, randomPin, sha256Hex, nextStreak, escapeHtml,
  DAY_LABELS_TH, DAY_ORDER, uuid,
} from "./utils.js?v=2026121722";

let currentData = null;
let currentTab = "overview";

/** วิชาที่สรุปไว้จากตารางสอน (ภาคเรียนที่ 2/2569) ให้เพิ่มแบบกดปุ่มเดียวแทนการพิมพ์เอง */
const PRESET_SUBJECTS = [
  {
    name: "ศิลปะการขาย",
    code: "20202_2005",
    schedule: [
      { day: "wed", start: "10:00", end: "12:00" },
      { day: "wed", start: "13:00", end: "15:00" },
    ],
  },
  {
    name: "การส่งเสริมการตลาด",
    code: "20202_2009",
    schedule: [
      { day: "tue", start: "10:00", end: "12:00" },
      { day: "fri", start: "09:00", end: "10:00" },
    ],
  },
  {
    name: "การจัดซื้อเบื้องต้น",
    code: "20202_2014",
    schedule: [
      { day: "tue", start: "13:00", end: "15:00" },
      { day: "thu", start: "11:00", end: "13:00" },
    ],
  },
];

/** ------------------------------------------------------------------ login */

export async function renderTeacherLogin() {
  const wrap = document.createElement("div");
  wrap.appendChild(renderTopbar());

  const tpl = document.getElementById("tpl-teacher-login");
  const node = tpl.content.cloneNode(true);
  node.querySelector('[data-nav="student"]').addEventListener("click", (e) => {
    e.preventDefault();
    goto("");
  });

  const form = node.querySelector('[data-form="teacher-login"]');
  const errEl = slot(node, "error");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.textContent = "";
    const fd = new FormData(form);
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "กำลังเข้าสู่ระบบ…";
    try {
      await signInWithEmailAndPassword(auth, fd.get("email"), fd.get("password"));
      goto("teacher");
    } catch (err) {
      errEl.textContent = "เข้าสู่ระบบไม่สำเร็จ: อีเมลหรือรหัสผ่านไม่ถูกต้อง";
      btn.disabled = false;
      btn.textContent = "เข้าสู่ระบบ";
    }
  });

  wrap.appendChild(node);
  return wrap;
}

/** ------------------------------------------------------------------ dashboard shell */

const tabRenderers = {
  overview: renderOverviewPanel,
  attendance: renderAttendancePanel,
  photos: renderPhotosPanel,
  history: renderHistoryPanel,
  alerts: renderAlertsPanel,
  classes: renderClassesPanel,
  missions: renderMissionsPanel,
  rewards: renderRewardsPanel,
  line: renderLinePanel,
  settings: renderSettingsPanel,
};

export async function renderTeacherDash() {
  const wrap = document.createElement("div");
  wrap.appendChild(renderTopbar(`<button class="btn btn-ghost btn-sm" data-action="logout">ออกจากระบบ</button>`));
  wrap.querySelector('[data-action="logout"]').addEventListener("click", async () => {
    await signOut(auth);
    goto("");
  });

  const tpl = document.getElementById("tpl-teacher-dash");
  const node = tpl.content.cloneNode(true);
  const panel = slot(node, "panel");
  const tabsEl = slot(node, "tabs");
  panel.innerHTML = `<div class="empty-state">กำลังโหลดข้อมูล…</div>`;

  tabsEl.querySelectorAll(".tab").forEach((tabEl) => {
    tabEl.classList.toggle("active", tabEl.dataset.tab === currentTab);
    tabEl.addEventListener("click", async () => {
      tabsEl.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      tabEl.classList.add("active");
      currentTab = tabEl.dataset.tab;
      if (!currentData) currentData = await loadData();
      tabRenderers[currentTab](panel, currentData);
    });
  });

  wrap.appendChild(node);

  currentData = await loadData();
  tabRenderers[currentTab](panel, currentData);

  return wrap;
}

async function refreshAndRerender(tabName) {
  currentTab = tabName;
  currentData = await loadData();
  const panel = document.querySelector('[data-slot="panel"]');
  if (panel) tabRenderers[currentTab](panel, currentData);
}

async function loadData() {
  const [classesSnap, studentsSnap, missionsSnap, subjectsSnap, submissionsSnap, rewardsSnap, redemptionsSnap] =
    await Promise.all([
      getDocs(collection(db, "classes")),
      getDocs(collection(db, "students")),
      getDocs(collection(db, "missions")),
      getDocs(collection(db, "subjects")),
      getDocs(collection(db, "submissions")),
      getDocs(collection(db, "rewards")),
      getDocs(collection(db, "redemptions")),
    ]);
  const classes = classesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const students = studentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const missions = missionsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const subjects = subjectsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const submissions = submissionsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.completedAt?.seconds || 0) - (a.completedAt?.seconds || 0));
  const rewards = rewardsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const redemptions = redemptionsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.redeemedAt?.seconds || 0) - (a.redeemedAt?.seconds || 0));

  const authSnap = await getDocs(collection(db, "studentAuth"));
  const authMap = {};
  authSnap.forEach((d) => {
    authMap[d.id] = d.data();
  });

  const today = todayStr();
  const todaySnap = await getDocs(query(collection(db, "checkins"), where("dateStr", "==", today)));
  const todayCheckins = {};
  todaySnap.forEach((d) => {
    const data = { id: d.id, ...d.data() };
    (todayCheckins[data.studentId] ??= []).push(data);
  });

  const flagsSnap = await getDocs(query(collection(db, "checkins"), where("flagged", "==", true)));
  const flags = flagsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0))
    .slice(0, 60);

  const allCheckinsSnap = await getDocs(collection(db, "checkins"));
  const attendanceCounts = {}; // key: `${studentId}__${subjectId || "none"}`
  allCheckinsSnap.forEach((d) => {
    const c = d.data();
    const key = `${c.studentId}__${c.subjectId || "none"}`;
    attendanceCounts[key] = (attendanceCounts[key] || 0) + 1;
  });

  const cfgRef = doc(db, "config", "app");
  const cfgSnap = await getDoc(cfgRef);
  let cfg;
  if (cfgSnap.exists()) {
    cfg = cfgSnap.data();
  } else {
    cfg = {
      checkinSalt: randomSalt(),
      inactivityDays: 3,
      minAttendancePct: 80,
      campusLat: 14.8803594,
      campusLng: 103.5034849,
      campusRadiusM: 800,
    };
    await setDoc(cfgRef, cfg);
  }

  return {
    classes,
    students,
    missions,
    subjects,
    submissions,
    rewards,
    redemptions,
    flags,
    todayCheckins,
    attendanceCounts,
    cfg,
    authMap,
  };
}

function relativeTime(ms) {
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "เมื่อสักครู่";
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ชม.ที่แล้ว`;
  const days = Math.floor(hrs / 24);
  return `${days} วันที่แล้ว`;
}

/**
 * ข้อความสรุปเช็คชื่อวันนี้ของห้อง สำหรับให้ครูคัดลอกไปวางส่งเองในไลน์กลุ่มผู้ปกครอง
 * (ตั้งใจให้ครูกดคัดลอกแล้ว "วาง" ส่งเองผ่านไลน์ปกติ ไม่ได้ยิงเข้าไลน์อัตโนมัติ เพราะการส่งอัตโนมัติผ่าน LINE Official Account
 * ต้องใช้โควต้าข้อความ/อาจมีค่าใช้จ่าย และต้องตั้งค่าบัญชี LINE Developers ต่างหากซึ่งนอกเหนือขอบเขตเว็บแอปนี้)
 */
function buildLineSummary(cls, list, activeSubjects, todayCheckins) {
  const lines = [`📋 สรุปเช็คชื่อ ${cls.name}`, `วันที่ ${todayStr()}`, ""];

  if (activeSubjects.length === 0) {
    lines.push("วันนี้ยังไม่มีวิชาเปิดเช็คชื่อ");
  } else {
    activeSubjects.forEach((subj) => {
      const present = [];
      const absent = [];
      list.forEach((s) => {
        const sessions = todayCheckins[s.id] || [];
        const c = sessions.find((x) => x.subjectId === subj.id);
        if (c) present.push(s.name);
        else absent.push(s.name);
      });
      lines.push(`วิชา ${subj.name}: เช็คชื่อแล้ว ${present.length}/${list.length} คน`);
      if (absent.length > 0) lines.push(`ขาด/ยังไม่เช็คชื่อ: ${absent.join(", ")}`);
      lines.push("");
    });
  }

  lines.push("(ส่งจากระบบภารกิจประจำวัน)");
  return lines.join("\n");
}

/** คัดลอกข้อความลงคลิปบอร์ด คืน true/false ว่าสำเร็จไหม (รองรับทั้งเบราว์เซอร์ใหม่และเก่า) */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** ------------------------------------------------------------------ overview */

function renderOverviewPanel(panel, data) {
  const { classes, students, todayCheckins, subjects } = data;

  if (classes.length === 0) {
    panel.innerHTML = `<div class="empty-state">ยังไม่มีห้องเรียน ไปที่แท็บ "ห้องเรียน" เพื่อสร้างห้องแรก</div>`;
    return;
  }

  panel.innerHTML = classes
    .map((cls) => {
      const classSubjects = subjects.filter((s) => s.classId === cls.id);
      const list = students.filter((s) => s.classId === cls.id);

      // คอลัมน์เช็คอินวันนี้โชว์เฉพาะวิชาที่เปิดอยู่ หรือมีคนเช็คชื่อไปแล้ววันนี้ (กันตารางรกถ้ามีวิชาเก่าที่ไม่ได้ใช้วันนี้)
      const referencedSubjectIds = new Set();
      list.forEach((s) => (todayCheckins[s.id] || []).forEach((c) => c.subjectId && referencedSubjectIds.add(c.subjectId)));
      const activeSubjects = classSubjects.filter((s) => s.isOpen || referencedSubjectIds.has(s.id));

      const subjectBar =
        classSubjects.length === 0
          ? `<p class="text-sm muted">ยังไม่มีวิชา ไปที่แท็บ "ห้องเรียน" เพื่อเพิ่มวิชาที่สอนก่อน</p>`
          : `<div class="flex-gap" style="flex-wrap:wrap;margin-bottom:10px;">${classSubjects
              .map((subj) => {
                const statusPill = subj.isOpen
                  ? '<span class="pill pill-good">🟢 เปิดอยู่</span>'
                  : '<span class="pill pill-neutral">ปิดอยู่</span>';
                const toggleBtn = subj.isOpen
                  ? `<button class="btn btn-sm btn-danger" data-toggle-subject="${subj.id}" data-open="false">ปิด</button>`
                  : `<button class="btn btn-sm btn-primary" data-toggle-subject="${subj.id}" data-open="true">เปิดเช็คชื่อ</button>`;
                return `<div class="card-row" style="gap:8px;align-items:center;border:1px solid var(--border);border-radius:10px;padding:6px 10px;">
                  <span class="text-sm" style="font-weight:600;">${escapeHtml(subj.name)}</span>
                  ${statusPill}
                  ${toggleBtn}
                </div>`;
              })
              .join("")}</div>`;

      const rows = list
        .map((s) => {
          const sessions = todayCheckins[s.id] || [];
          let cellsHtml;
          if (activeSubjects.length === 0) {
            cellsHtml = `<span class="muted text-sm">วันนี้ยังไม่มีวิชาเปิดเช็คชื่อ</span>`;
          } else {
            cellsHtml = activeSubjects
              .map((subj) => {
                const c = sessions.find((x) => x.subjectId === subj.id);
                let pill;
                if (!c) pill = `<span class="pill pill-bad">ยังไม่เช็คอิน</span>`;
                else if (c.flagged) pill = `<span class="pill pill-warn">⚠️ น่าสงสัย</span>`;
                else if (c.manualByTeacher) pill = `<span class="pill pill-neutral">✅ ครูเช็คให้</span>`;
                else pill = `<span class="pill pill-good">✅ สำเร็จ</span>`;
                const manualBtn = !c
                  ? `<button class="btn btn-sm" data-manual-checkin="${s.id}" data-subject-id="${subj.id}" data-name="${escapeHtml(s.name)}" data-subject-name="${escapeHtml(subj.name)}">เช็คแทน</button>`
                  : "";
                return `<div class="card-row" style="padding:3px 0;gap:6px;"><span class="text-sm">${escapeHtml(subj.name)}</span><span class="flex-gap" style="align-items:center;">${pill} ${manualBtn}</span></div>`;
              })
              .join("");
          }

          const lastMs = s.lastActiveAt?.seconds ? s.lastActiveAt.seconds * 1000 : null;

          return `<tr>
            <td>${escapeHtml(s.name)}</td>
            <td>${s.totalPoints ?? 0}</td>
            <td>${s.streak ?? 0}🔥</td>
            <td>${lastMs ? relativeTime(lastMs) : "—"}</td>
            <td>${cellsHtml}</td>
          </tr>`;
        })
        .join("");

      return `<div class="card">
        <div class="card-row" style="align-items:center;">
          <h2 style="margin:0;">${escapeHtml(cls.name)}</h2>
          <button class="btn btn-sm" data-copy-line-summary="${cls.id}">📋 คัดลอกสรุปส่งไลน์</button>
        </div>
        <p class="text-sm muted">${list.length} คน</p>
        ${subjectBar}
        <div class="table-wrap"><table class="data">
          <thead><tr><th>ชื่อ</th><th>คะแนน</th><th>ต่อเนื่อง</th><th>ใช้งานล่าสุด</th><th>เช็คอินวันนี้</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" class="muted">ยังไม่มีนักเรียนในห้องนี้</td></tr>'}</tbody>
        </table></div>
      </div>`;
    })
    .join("");

  panel.querySelectorAll("[data-copy-line-summary]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cls = classes.find((c) => c.id === btn.dataset.copyLineSummary);
      const classSubjects = subjects.filter((s) => s.classId === cls.id);
      const list = students.filter((s) => s.classId === cls.id);
      const referencedSubjectIds = new Set();
      list.forEach((s) => (todayCheckins[s.id] || []).forEach((c) => c.subjectId && referencedSubjectIds.add(c.subjectId)));
      const activeSubjects = classSubjects.filter((s) => s.isOpen || referencedSubjectIds.has(s.id));
      const text = buildLineSummary(cls, list, activeSubjects, todayCheckins);
      const ok = await copyText(text);
      toast(ok ? "คัดลอกสรุปแล้ว ไปวางในไลน์กลุ่มผู้ปกครองได้เลย" : "คัดลอกไม่สำเร็จ ลองกดอีกครั้ง");
    });
  });

  panel.querySelectorAll("[data-toggle-subject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const subjectId = btn.dataset.toggleSubject;
      const open = btn.dataset.open === "true";
      btn.disabled = true;
      try {
        await toggleSubjectOpen(subjectId, open);
        toast(open ? "เปิดเช็คชื่อแล้ว นักเรียนจะเห็นปุ่มเช็คชื่อวิชานี้ทันที" : "ปิดเช็คชื่อแล้ว");
        refreshAndRerender("overview");
      } catch (err) {
        toast("ทำรายการไม่สำเร็จ: " + err.message);
        btn.disabled = false;
      }
    });
  });

  panel.querySelectorAll("[data-manual-checkin]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const studentId = btn.dataset.manualCheckin;
      const subjectId = btn.dataset.subjectId;
      const name = btn.dataset.name;
      const subjectName = btn.dataset.subjectName;
      if (!confirm(`เช็คชื่อแทน "${name}" วิชา "${subjectName}" สำหรับวันนี้? ใช้เมื่อนักเรียนไม่มีมือถือ/เครื่องมีปัญหาเท่านั้น`)) return;
      btn.disabled = true;
      try {
        await manualCheckin(studentId, students.find((s) => s.id === studentId), subjectId);
        toast(`เช็คชื่อแทน ${name} (${subjectName}) แล้ว`);
        refreshAndRerender("overview");
      } catch (err) {
        toast("เช็คชื่อแทนไม่สำเร็จ: " + err.message);
        btn.disabled = false;
      }
    });
  });
}

/** เปิด/ปิดการเช็คชื่อของวิชา เปิดทีไรสุ่ม openSessionId ใหม่ทุกครั้ง เพื่อแยกแต่ละคาบที่เปิดออกจากกัน (วิชาเดียวเปิด 2 รอบ/วันก็นับคนละรอบ) */
async function toggleSubjectOpen(subjectId, open) {
  if (open) {
    await updateDoc(doc(db, "subjects", subjectId), { isOpen: true, openSessionId: uuid(), openedAt: serverTimestamp() });
    triggerNotify({ type: "subject-open", subjectId });
  } else {
    await updateDoc(doc(db, "subjects", subjectId), { isOpen: false });
  }
}

/**
 * ยิงไปบอก Cloudflare Worker ให้ส่งแจ้งเตือน (push) ถึงนักเรียน - ไม่บังคับ ถ้ายังไม่ได้ตั้งค่า Worker URL
 * (แท็บ LINE) ก็แค่ข้ามไปเฉยๆ ไม่กระทบการทำงานหลักของระบบ Worker จะอ่าน Firestore เองเพื่อยืนยันว่า
 * เหตุการณ์ที่อ้างถึงเป็นจริง (เช่น subject ที่ว่าเปิดอยู่จริงไหม) ก่อนส่ง ไม่ได้เชื่อข้อมูลจาก request ตรงๆ
 */
async function triggerNotify(payload) {
  const workerUrl = currentData?.cfg?.workerUrl;
  if (!workerUrl) return;
  try {
    await fetch(workerUrl.replace(/\/$/, "") + "/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    /* แจ้งเตือนไม่สำเร็จก็ไม่เป็นไร เป็นฟีเจอร์เสริม ไม่กระทบการทำงานหลัก */
  }
}

/**
 * เช็คชื่อแทนนักเรียน 1 คน วิชาเดียว สำหรับ "วันที่" ที่ระบุ (ใช้ได้ทั้งวันนี้ และย้อนหลังตอนนำเข้าจากใบกระดาษ)
 * เช็คได้ครั้งเดียวต่อวิชาต่อวัน (ไม่ใช่นับจำนวนครั้งแบบเดิม) สตรีคนับจาก "เช็คชื่อครั้งแรกของวันนั้น" ไม่ว่าวิชาไหน
 * ไม่แตะ lastActiveAt เพราะเป็นครูที่กดแทน ไม่ใช่เด็กเข้าแอปเอง
 * (ไม่งั้นจะไปบดบังการแจ้งเตือน "ไม่ใช้งาน" ที่ควรสะท้อนพฤติกรรมจริงของเด็ก)
 */
async function manualCheckinForDate(studentId, student, dateStr, subjectId) {
  // การเช็คแทนของครูใช้ sessionId แบบตายตัวต่อวิชา+วัน (ไม่ผูกกับ openSessionId จริง) เพื่อให้เช็คซ้ำวิชาเดียวกันวันเดียวกันไม่ได้
  const sessionId = `manual:${subjectId}:${dateStr}`;
  const q = query(collection(db, "checkins"), where("studentId", "==", studentId), where("dateStr", "==", dateStr));
  const snap = await getDocs(q);
  if (snap.docs.some((d) => d.data().subjectId === subjectId)) {
    return { skipped: true };
  }
  const isFirstOfDay = snap.empty;
  const authData = currentData?.authMap?.[studentId];
  await addDoc(collection(db, "checkins"), {
    uid: authData?.claimedUid || auth.currentUser.uid,
    studentId,
    classId: student.classId,
    subjectId,
    sessionId,
    dateStr,
    timestamp: serverTimestamp(),
    photo: null,
    code: null,
    imageHash: null,
    flagged: false,
    flagReasons: [],
    manualByTeacher: true,
  });

  const updates = { totalPoints: increment(5) };
  // อัปเดตสตรีค/วันที่เช็คชื่อล่าสุดเฉพาะตอนวันที่นี้ไม่เก่ากว่าที่บันทึกไว้แล้ว
  // กันไม่ให้การนำเข้าย้อนหลัง (ถ้าทำไม่เรียงวัน) ไปทำให้สตรีคปัจจุบันของเด็กผิดเพี้ยน
  const isNewestSoFar = !student.lastCheckinDate || dateStr >= student.lastCheckinDate;
  if (isFirstOfDay && isNewestSoFar) {
    updates.lastCheckinDate = dateStr;
    updates.streak = nextStreak(student.lastCheckinDate, student.streak, dateStr);
  }
  await updateDoc(doc(db, "students", studentId), updates);
  return { skipped: false };
}

async function manualCheckin(studentId, student, subjectId) {
  const result = await manualCheckinForDate(studentId, student, todayStr(), subjectId);
  if (result.skipped) {
    throw new Error("เช็คชื่อวิชานี้ของวันนี้ไปแล้ว");
  }
}

/** ------------------------------------------------------------------ attendance */

function renderAttendancePanel(panel, data) {
  const { classes, students, subjects, attendanceCounts, cfg } = data;
  const minPct = cfg.minAttendancePct ?? 80;

  if (subjects.length === 0) {
    panel.innerHTML = `<div class="empty-state">ยังไม่มีวิชา ไปที่แท็บ "ห้องเรียน" เพื่อเพิ่มวิชาที่สอนก่อน (ต้องมีตารางสอนถึงจะคำนวณ % เข้าเรียนได้)</div>`;
    return;
  }

  panel.innerHTML = subjects
    .map((subj) => {
      const cls = classes.find((c) => c.id === subj.classId);
      const termWeeks = cls?.termWeeks ?? 18;
      const sessionsPerWeek = (subj.schedule || []).length;
      const expected = termWeeks * sessionsPerWeek;
      const list = students.filter((s) => s.classId === subj.classId);
      const rows = list
        .map((s) => {
          const actual = attendanceCounts[`${s.id}__${subj.id}`] || 0;
          const pct = expected > 0 ? Math.round((actual / expected) * 100) : 0;
          const below = pct < minPct;
          return `<tr>
            <td>${escapeHtml(s.name)}</td>
            <td>${actual} / ${expected}</td>
            <td>
              <span class="pill ${below ? "pill-bad" : "pill-good"}">${pct}%</span>
              ${below ? '<span class="text-sm" style="color:var(--bad);">⚠️ ต่ำกว่าเกณฑ์</span>' : ""}
            </td>
          </tr>`;
        })
        .join("");

      return `<div class="card">
        <h2>${escapeHtml(subj.name)} <span class="text-sm muted">· ${escapeHtml(cls?.name || "—")}</span></h2>
        <p class="text-sm muted">เทอมนี้ ${termWeeks} สัปดาห์ × ${sessionsPerWeek} ครั้ง/สัปดาห์ = คาดหวัง ${expected} ครั้ง · เกณฑ์ขั้นต่ำ ${minPct}%</p>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>ชื่อ</th><th>เช็คชื่อแล้ว / คาดหวัง</th><th>% เข้าเรียน</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="3" class="muted">ยังไม่มีนักเรียนในห้องนี้</td></tr>'}</tbody>
        </table></div>
      </div>`;
    })
    .join("");
}

/** ------------------------------------------------------------------ photos */

// เก็บตัวกรองไว้ข้ามการ re-render ของแท็บนี้ (ไม่ต้องรีเซ็ตทุกครั้งที่สลับแท็บไปมา)
const photosFilters = { dateStr: todayStr(), classId: "", subjectId: "", start: "", end: "" };

function renderPhotosPanel(panel, data) {
  const { classes, subjects, students, cfg } = data;
  const studentMap = Object.fromEntries(students.map((s) => [s.id, s]));
  const subjectMap = Object.fromEntries(subjects.map((s) => [s.id, s]));

  const subjOptionsFor = (classId) => {
    const list = subjects.filter((s) => !classId || s.classId === classId);
    return (
      `<option value="">ทุกวิชา</option>` +
      list.map((s) => `<option value="${s.id}" ${photosFilters.subjectId === s.id ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")
    );
  };
  // ถ้าวิชาที่เลือกไว้ไม่ได้อยู่ในห้องที่เลือก (หรือห้องถูกล้าง) ให้เคลียร์ทิ้ง กันเงื่อนไขขัดแย้งกันเอง
  if (photosFilters.subjectId) {
    const subj = subjectMap[photosFilters.subjectId];
    if (!subj || (photosFilters.classId && subj.classId !== photosFilters.classId)) photosFilters.subjectId = "";
  }

  panel.innerHTML = `
    <div class="card">
      <h2>รูปเช็คอิน</h2>
      <p class="text-sm muted">ดูรูปถ่ายตอนเช็คชื่อย้อนหลังได้ เลือกวันที่ / ห้อง / วิชา (และช่วงเวลาถ้าอยากดูเฉพาะคาบใดคาบหนึ่ง)</p>
      <div class="flex-gap" style="align-items:flex-end;">
        <label class="field" style="margin-bottom:0;"><span>วันที่</span><input class="input" type="date" data-filter="dateStr" value="${photosFilters.dateStr}"></label>
        <label class="field" style="margin-bottom:0;"><span>ห้อง</span><select class="input" data-filter="classId">
          <option value="">ทุกห้อง</option>
          ${classes.map((c) => `<option value="${c.id}" ${photosFilters.classId === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
        </select></label>
        <label class="field" style="margin-bottom:0;" data-slot="subject-field"><span>วิชา</span><select class="input" data-filter="subjectId">${subjOptionsFor(photosFilters.classId)}</select></label>
        <label class="field" style="margin-bottom:0;"><span>ตั้งแต่เวลา</span><input class="input" type="time" data-filter="start" value="${photosFilters.start}"></label>
        <label class="field" style="margin-bottom:0;"><span>ถึงเวลา</span><input class="input" type="time" data-filter="end" value="${photosFilters.end}"></label>
      </div>
      <div class="section-gap" data-slot="results"><div class="empty-state">กำลังโหลด…</div></div>
    </div>
  `;

  const resultsEl = slot(panel, "results");

  async function loadAndRenderResults() {
    resultsEl.innerHTML = `<div class="empty-state">กำลังโหลด…</div>`;
    let list;
    try {
      const snap = await getDocs(query(collection(db, "checkins"), where("dateStr", "==", photosFilters.dateStr)));
      list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      resultsEl.innerHTML = `<div class="empty-state">โหลดไม่สำเร็จ: ${escapeHtml(err.message)}</div>`;
      return;
    }

    if (photosFilters.classId) list = list.filter((c) => c.classId === photosFilters.classId);
    if (photosFilters.subjectId) list = list.filter((c) => c.subjectId === photosFilters.subjectId);
    if (photosFilters.start || photosFilters.end) {
      list = list.filter((c) => {
        if (!c.timestamp) return false;
        const hhmm = timeHHMM(c.timestamp);
        return withinWindow(hhmm, photosFilters.start || "00:00", photosFilters.end || "23:59");
      });
    }
    list.sort((a, b) => (a.timestamp?.seconds || 0) - (b.timestamp?.seconds || 0));

    if (list.length === 0) {
      resultsEl.innerHTML = `<div class="empty-state">ไม่มีเช็คอินตรงกับเงื่อนไขที่เลือก</div>`;
      return;
    }

    resultsEl.innerHTML = `
      <p class="text-sm muted" style="margin-bottom:10px;">พบ ${list.length} รายการ</p>
      <div class="photo-grid">
        ${list
          .map((c) => {
            const s = studentMap[c.studentId];
            const subj = subjectMap[c.subjectId];
            const timeStr = c.timestamp ? timeHHMM(c.timestamp) : "—";
            let pill;
            if (c.flagged) pill = '<span class="pill pill-warn">⚠️ น่าสงสัย</span>';
            else if (c.manualByTeacher) pill = '<span class="pill pill-neutral">✅ ครูเช็คให้</span>';
            else pill = '<span class="pill pill-good">✅ สำเร็จ</span>';
            const photoHtml = c.photo
              ? `<img class="photo-thumb" data-img src="${c.photo}" alt="รูปเช็คอิน">`
              : `<div class="empty-state" style="height:140px;display:flex;align-items:center;justify-content:center;padding:0;">ไม่มีรูป</div>`;

            let locationHtml;
            if (c.location) {
              const mapUrl = `https://www.google.com/maps?q=${c.location.lat},${c.location.lng}`;
              if (c.distanceMeters != null) {
                const km = (c.distanceMeters / 1000).toFixed(2);
                const outOfRange = c.distanceMeters > (cfg?.campusRadiusM ?? 800);
                locationHtml = `<div class="text-sm" style="margin-top:4px;${outOfRange ? "color:var(--bad);font-weight:600;" : "color:var(--text-dim);"}">📍 ห่างจากวิทยาลัย ${km} กม. · <a href="${mapUrl}" target="_blank" rel="noopener">ดูแผนที่</a></div>`;
              } else {
                locationHtml = `<div class="text-sm muted" style="margin-top:4px;">📍 <a href="${mapUrl}" target="_blank" rel="noopener">ดูตำแหน่งบนแผนที่</a></div>`;
              }
            } else {
              locationHtml = `<div class="text-sm muted" style="margin-top:4px;">📍 ไม่มีข้อมูลตำแหน่ง</div>`;
            }

            return `<div class="photo-card">
              ${photoHtml}
              <div style="margin-top:8px;">
                <strong class="text-sm">${escapeHtml(s?.name || "(ไม่พบชื่อ)")}</strong>
                <div class="text-sm muted">${escapeHtml(subj?.name || "—")} · ${timeStr} น.</div>
                <div style="margin-top:4px;">${pill}</div>
                ${locationHtml}
              </div>
            </div>`;
          })
          .join("")}
      </div>
    `;

    resultsEl.querySelectorAll("[data-img]").forEach((img) => {
      img.addEventListener("click", () => {
        const backdrop = openModal("tpl-image-preview");
        slot(backdrop, "full").src = img.src;
      });
    });
  }

  panel.querySelectorAll("[data-filter]").forEach((el) => {
    el.addEventListener("change", () => {
      photosFilters[el.dataset.filter] = el.value;
      if (el.dataset.filter === "classId") {
        if (photosFilters.subjectId) {
          const subj = subjectMap[photosFilters.subjectId];
          if (!subj || (photosFilters.classId && subj.classId !== photosFilters.classId)) photosFilters.subjectId = "";
        }
        slot(panel, "subject-field").querySelector("select").innerHTML = subjOptionsFor(photosFilters.classId);
      }
      loadAndRenderResults();
    });
  });

  loadAndRenderResults();
}

/** ------------------------------------------------------------------ mission history (tab-switch behavior) */

const historyFilters = { studentId: "" };

/** โชว์คำตอบจริงที่เด็กส่งมา ตามประเภทภารกิจ (ให้ครู/ผู้ปกครองเห็นเนื้อหาทั้งหมด ไม่ใช่แค่สถานะ) */
function renderSubmissionAnswers(sub, mission) {
  let html = "";
  if (sub.type === "quiz") {
    const qs = mission?.content?.questions || [];
    const answers = sub.data?.answers || [];
    if (qs.length > 0) {
      html += `<div style="margin-top:4px;">
        ${qs
          .map((q, i) => {
            const picked = answers[i];
            const correct = picked === q.correctIndex;
            const pickedText = picked != null && q.choices?.[picked] != null ? q.choices[picked] : "(ไม่ได้ตอบ)";
            return `<div class="text-sm" style="padding:4px 0;">
              ${correct ? "✅" : "❌"} ${i + 1}. ${escapeHtml(q.q)}<br>
              <span class="muted">ตอบ: ${escapeHtml(pickedText)}${!correct ? ` (เฉลย: ${escapeHtml(q.choices?.[q.correctIndex] ?? "—")})` : ""}</span>
            </div>`;
          })
          .join("")}
      </div>`;
    }
  } else if (sub.type === "reading") {
    const reflection = sub.data?.reflection || "";
    if (reflection) {
      html += `<div class="text-sm" style="margin-top:4px;background:var(--surface-2);border-radius:8px;padding:8px 10px;white-space:pre-wrap;">${escapeHtml(reflection)}</div>`;
    }
  } else if (sub.type === "challenge") {
    const note = sub.data?.note || "";
    if (note) {
      html += `<div class="text-sm" style="margin-top:4px;background:var(--surface-2);border-radius:8px;padding:8px 10px;white-space:pre-wrap;">${escapeHtml(note)}</div>`;
    }
  }

  if (sub.data?.photo) {
    html += `<img src="${sub.data.photo}" data-img style="width:90px;height:90px;object-fit:cover;border-radius:8px;margin-top:6px;cursor:zoom-in;" alt="รูปที่แนบมากับภารกิจ">`;
  }
  return html;
}

function renderHistoryPanel(panel, data) {
  const { classes, students, missions, submissions } = data;
  const missionMap = Object.fromEntries(missions.map((m) => [m.id, m]));
  const classMap = Object.fromEntries(classes.map((c) => [c.id, c]));
  const icons = { quiz: "📝", reading: "📖", challenge: "⭐" };

  if (students.length === 0) {
    panel.innerHTML = `<div class="empty-state">ยังไม่มีนักเรียน</div>`;
    return;
  }

  const sortedStudents = students.slice().sort((a, b) => a.name.localeCompare(b.name, "th"));
  if (!historyFilters.studentId || !students.some((s) => s.id === historyFilters.studentId)) {
    historyFilters.studentId = sortedStudents[0].id;
  }

  panel.innerHTML = `
    <div class="card">
      <h2>ประวัติทำภารกิจ & การออกจากหน้าระหว่างทำ</h2>
      <p class="text-sm muted">
        ตอนนักเรียนทำแบบทดสอบ/ภารกิจ ระบบจะนับไว้ว่าสลับออกจากหน้านี้ (เปลี่ยนแท็บ/สลับไปแอปอื่น) กี่ครั้งระหว่างทำ
        เป็นข้อมูลประกอบการพิจารณาเท่านั้น ไม่ได้บล็อกการสลับ — เลือกนักเรียนด้านล่างเพื่อดูประวัติทีละคน
        (หน้านี้เปิดโชว์ให้ผู้ปกครองดูตรงๆ ได้เลย)
      </p>
      <label class="field"><span>เลือกนักเรียน</span>
        <select class="input" data-filter="studentId">
          ${sortedStudents
            .map(
              (s) =>
                `<option value="${s.id}" ${historyFilters.studentId === s.id ? "selected" : ""}>${escapeHtml(s.name)} (${escapeHtml(classMap[s.classId]?.name || "—")})</option>`
            )
            .join("")}
        </select>
      </label>
      <div class="section-gap" data-slot="results"></div>
    </div>
  `;

  function renderResults() {
    const list = submissions
      .filter((s) => s.studentId === historyFilters.studentId)
      .sort((a, b) => (b.completedAt?.seconds || 0) - (a.completedAt?.seconds || 0));
    const totalSwitches = list.reduce((sum, s) => sum + (s.tabSwitchCount || 0), 0);

    const summaryHtml = `
      <div class="stat-grid" style="margin-bottom:16px;">
        <div class="stat-tile"><div class="num">${list.length}</div><div class="label">ภารกิจที่ทำแล้ว</div></div>
        <div class="stat-tile"><div class="num">${totalSwitches}</div><div class="label">จำนวนครั้งที่ออกจากหน้ารวม</div></div>
      </div>
    `;

    const rowsHtml = list.length
      ? list
          .map((sub) => {
            const mission = missionMap[sub.missionId];
            const switches = sub.tabSwitchCount || 0;
            const awaySec = sub.tabAwaySec || 0;
            const switchHtml =
              switches > 0
                ? `<span class="pill pill-warn">⚠️ ออกจากหน้า ${switches} ครั้ง${awaySec ? ` (~${awaySec} วิ)` : ""}</span>`
                : `<span class="pill pill-good">ไม่ออกจากหน้าเลย</span>`;
            return `<div class="card-row" style="padding:10px 0;border-bottom:1px solid var(--border);flex-direction:column;align-items:stretch;">
              <div class="card-row" style="align-items:center;">
                <div>
                  <strong class="text-sm">${icons[sub.type] || "•"} ${escapeHtml(mission?.title || "(ลบภารกิจนี้ไปแล้ว)")}</strong>
                  <div class="text-sm muted">${sub.dateStr}${sub.completedAt ? ` · ${timeHHMM(sub.completedAt)} น.` : ""} · ${sub.pointsAwarded ?? 0} คะแนน</div>
                </div>
                <div class="flex-gap" style="align-items:center;">
                  ${switchHtml}
                  <button class="btn btn-sm btn-danger" data-reset-sub="${sub.id}" data-student="${sub.studentId}"
                    data-points="${sub.pointsAwarded ?? 0}" data-fire="${sub.fireAwarded ?? 0}">รีเซ็ตให้ทำใหม่</button>
                </div>
              </div>
              ${renderSubmissionAnswers(sub, mission)}
            </div>`;
          })
          .join("")
      : `<div class="empty-state">นักเรียนคนนี้ยังไม่ได้ส่งภารกิจเลย</div>`;

    slot(panel, "results").innerHTML = summaryHtml + rowsHtml;

    slot(panel, "results")
      .querySelectorAll("[data-img]")
      .forEach((img) => {
        img.addEventListener("click", () => {
          const backdrop = openModal("tpl-image-preview");
          slot(backdrop, "full").src = img.src;
        });
      });

    slot(panel, "results")
      .querySelectorAll("[data-reset-sub]")
      .forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (
            !confirm(
              "รีเซ็ตภารกิจนี้ให้นักเรียนทำใหม่ได้? ระบบจะลบงานที่ส่งไปแล้วและดึงคะแนน/ไฟที่ได้จากครั้งนี้คืน " +
                "(ถ้าเป็นภารกิจทำครั้งเดียว นักเรียนจะกลับไปเห็นปุ่ม \"เริ่มทำ\" อีกครั้ง)"
            )
          )
            return;
          btn.disabled = true;
          try {
            const points = Number(btn.dataset.points) || 0;
            const fire = Number(btn.dataset.fire) || 0;
            await deleteDoc(doc(db, "submissions", btn.dataset.resetSub));
            await updateDoc(doc(db, "students", btn.dataset.student), {
              totalPoints: increment(-points),
              fireCount: increment(-fire),
            });
            toast("รีเซ็ตแล้ว นักเรียนทำภารกิจนี้ใหม่ได้เลย");
            refreshAndRerender("history");
          } catch (err) {
            toast("รีเซ็ตไม่สำเร็จ: " + err.message);
            btn.disabled = false;
          }
        });
      });
  }

  panel.querySelector('[data-filter="studentId"]').addEventListener("change", (e) => {
    historyFilters.studentId = e.target.value;
    renderResults();
  });

  renderResults();
}

/** ------------------------------------------------------------------ alerts */

function renderAlertsPanel(panel, data) {
  const { students, cfg, flags } = data;
  const inactivityDays = cfg.inactivityDays || 3;
  const now = Date.now();
  const studentMap = Object.fromEntries(students.map((s) => [s.id, s]));

  const inactiveList = students
    .filter((s) => {
      const ms = s.lastActiveAt?.seconds ? s.lastActiveAt.seconds * 1000 : null;
      return ms && (now - ms) / 86400000 >= inactivityDays;
    })
    .sort((a, b) => (a.lastActiveAt?.seconds || 0) - (b.lastActiveAt?.seconds || 0));

  const inactiveHtml = inactiveList.length
    ? inactiveList
        .map(
          (s) => `
    <div class="card-row" style="padding:8px 0;border-bottom:1px solid var(--border);">
      <span>${escapeHtml(s.name)}</span>
      <span class="pill pill-bad">ไม่ใช้งาน ${Math.floor((now - s.lastActiveAt.seconds * 1000) / 86400000)} วัน</span>
    </div>`
        )
        .join("")
    : `<p class="muted text-sm">ไม่มีใครเงียบหายเกินกำหนด</p>`;

  const flagsHtml = flags.length
    ? flags
        .map((f) => {
          const s = studentMap[f.studentId];
          const mapLink = f.location
            ? ` · <a href="https://www.google.com/maps?q=${f.location.lat},${f.location.lng}" target="_blank" rel="noopener">ดูตำแหน่งบนแผนที่</a>`
            : "";
          return `<div class="card-row" style="padding:10px 0;border-bottom:1px solid var(--border);">
        <div class="flex-gap" style="align-items:center;">
          <img class="flag-thumb" data-img src="${f.photo}" alt="รูปเช็คอิน">
          <div>
            <strong>${escapeHtml(s?.name || "(ไม่พบชื่อนักเรียน)")}</strong>
            <div class="text-sm muted">${f.dateStr} · ${(f.flagReasons || []).map(escapeHtml).join(", ")}${mapLink}</div>
          </div>
        </div>
        <button class="btn btn-sm btn-danger" data-del-flag="${f.id}" data-name="${escapeHtml(s?.name || "")}">ลบ (ยกเลิกเช็คอินนี้)</button>
      </div>`;
        })
        .join("")
    : `<p class="muted text-sm">ไม่มีรูปที่น่าสงสัยตอนนี้</p>`;

  panel.innerHTML = `
    <div class="card"><h2>⏰ ไม่ได้ใช้งานเกิน ${inactivityDays} วัน</h2>${inactiveHtml}</div>
    <div class="card"><h2>🚩 เช็คอินที่ถูกตั้งข้อสังเกต</h2>${flagsHtml}</div>
  `;

  panel.querySelectorAll("[data-img]").forEach((img) => {
    img.addEventListener("click", () => {
      const backdrop = openModal("tpl-image-preview");
      slot(backdrop, "full").src = img.src;
    });
  });

  panel.querySelectorAll("[data-del-flag]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const name = btn.dataset.name || "นักเรียนคนนี้";
      if (
        !confirm(
          `ลบเช็คอินนี้ของ "${name}" ออกจากระบบ? การลบจะทำให้ไม่นับเช็คอินครั้งนี้ในสรุปการเช็คชื่อ ` +
            `แต่คะแนน/สตรีคที่ให้ไปแล้วจะไม่ถูกดึงคืนอัตโนมัติ (ถ้าต้องการ ให้ไปปรับคะแนนนักเรียนเอง)`
        )
      )
        return;
      btn.disabled = true;
      try {
        await deleteDoc(doc(db, "checkins", btn.dataset.delFlag));
        toast("ลบเช็คอินที่น่าสงสัยแล้ว");
        refreshAndRerender("alerts");
      } catch (err) {
        toast("ลบไม่สำเร็จ: " + err.message);
        btn.disabled = false;
      }
    });
  });
}

/** ------------------------------------------------------------------ classes */

function renderClassesPanel(panel, data) {
  const { classes, students, subjects } = data;
  const dayOptions = DAY_ORDER.map((d) => `<option value="${d}">${DAY_LABELS_TH[d]}</option>`).join("");
  panel.innerHTML = `
    <div class="card">
      <h2>เพิ่มห้องเรียน</h2>
      <form data-form="add-class">
        <label class="field"><span>ชื่อห้อง</span><input class="input" name="name" required placeholder="เช่น ม.1/1"></label>
        <label class="field"><span>จำนวนสัปดาห์ในเทอม</span><input class="input" type="number" name="termWeeks" min="1" value="18" placeholder="ปวช=18, ปวส=15" required></label>
        <button class="btn btn-primary" type="submit">เพิ่มห้อง</button>
      </form>
    </div>
    <div class="card">
      <h2>ห้องเรียนทั้งหมด</h2>
      <p class="text-sm muted">ห้องเรียน = กลุ่มนักเรียน 1 กลุ่ม (รายชื่อเดียวกัน) ส่วนวิชาที่สอนให้ห้องนี้ ไปตั้งที่การ์ด "วิชาที่สอน" ด้านล่าง</p>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>ชื่อห้อง</th><th>จำนวนนักเรียน</th><th>สัปดาห์/เทอม</th><th></th></tr></thead>
        <tbody>${
          classes
            .map((c) => {
              const count = students.filter((s) => s.classId === c.id).length;
              return `<tr>
            <td>${escapeHtml(c.name)}</td><td>${count}</td>
            <td><input class="input" type="number" min="1" style="width:70px;" data-term-weeks="${c.id}" value="${c.termWeeks ?? 18}"></td>
            <td class="flex-gap">
              <button class="btn btn-sm" data-save-term="${c.id}">บันทึก</button>
              <button class="btn btn-sm btn-danger" data-del-class="${c.id}" data-count="${count}">ลบ</button>
            </td>
          </tr>`;
            })
            .join("") || '<tr><td colspan="4" class="muted">ยังไม่มีห้องเรียน</td></tr>'
        }</tbody>
      </table></div>
    </div>

    <div class="card">
      <h2>วิชาที่สอน</h2>
      <p class="text-sm muted">ตั้งชื่อวิชา + วัน-เวลาสอน (ใช้คำนวณ % เข้าเรียนที่คาดหวังเฉยๆ) วิชาเดียวสอนได้หลายวัน/หลายคาบ กด "+ เพิ่มคาบ" เพิ่มได้เรื่อยๆ<br>
      ส่วนการ<strong>เปิด/ปิดให้เช็คชื่อจริง</strong> ไปกดที่แท็บ "ภาพรวม" ตอนถึงคาบเรียนจริง นักเรียนจะเช็คชื่อได้เฉพาะตอนที่เปิดอยู่เท่านั้น</p>
      ${
        classes.length > 0
          ? `<div style="background:var(--surface-2);border-radius:10px;padding:12px;margin-bottom:16px;">
        <strong class="text-sm">เพิ่มอัตโนมัติจากตารางสอนที่เคยส่งมา</strong>
        <p class="text-sm muted" style="margin:4px 0 10px;">กดทีละปุ่มเพื่อเพิ่มวิชาที่สรุปไว้จากตารางสอนของคุณ (กดซ้ำไม่ซ้ำ ถ้าเพิ่มไปแล้วปุ่มจะปิดเอง)</p>
        <label class="field"><span>ห้องเรียนที่จะเพิ่มวิชาให้</span>
          <select class="input" data-slot="preset-class">
            ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
          </select>
        </label>
        <div class="flex-gap" data-slot="preset-buttons"></div>
      </div>`
          : ""
      }
      <form data-form="add-subject">
        <label class="field"><span>ห้องเรียน</span>
          <select class="input" name="classId" ${classes.length ? "required" : "disabled"}>
            ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>ชื่อวิชา</span><input class="input" name="name" required placeholder="เช่น ศิลปะการขาย" ${classes.length ? "" : "disabled"}></label>
        <label class="field"><span>รหัสวิชา (ถ้ามี)</span><input class="input" name="code" placeholder="เช่น 20202_2005"></label>
        <div data-slot="schedule-rows"></div>
        <button type="button" class="btn btn-sm" data-action="add-schedule-row" ${classes.length ? "" : "disabled"}>+ เพิ่มคาบ</button>
        <button class="btn btn-primary btn-block" type="submit" style="margin-top:10px;" ${classes.length ? "" : "disabled"}>เพิ่มวิชา</button>
      </form>
      <div class="table-wrap section-gap"><table class="data">
        <thead><tr><th>วิชา</th><th>ห้อง</th><th>ตารางสอน</th><th>สถานะ</th><th></th></tr></thead>
        <tbody>${
          subjects
            .map((s) => {
              const cls = classes.find((c) => c.id === s.classId);
              const sched = (s.schedule || [])
                .map((sl) => `${DAY_LABELS_TH[sl.day] || sl.day} ${sl.start}-${sl.end}`)
                .join(", ") || "—";
              return `<tr>
            <td>${escapeHtml(s.name)}${s.code ? ` <span class="text-sm muted">(${escapeHtml(s.code)})</span>` : ""}</td>
            <td>${escapeHtml(cls?.name || "—")}</td>
            <td class="text-sm">${escapeHtml(sched)}</td>
            <td>${s.isOpen ? '<span class="pill pill-good">🟢 เปิดเช็คชื่ออยู่</span>' : '<span class="pill pill-neutral">ปิดอยู่</span>'}</td>
            <td><button class="btn btn-sm btn-danger" data-del-subject="${s.id}">ลบ</button></td>
          </tr>`;
            })
            .join("") || '<tr><td colspan="5" class="muted">ยังไม่มีวิชา</td></tr>'
        }</tbody>
      </table></div>
    </div>

    <div class="card">
      <h2>เพิ่ม/อัปเดตรายชื่อนักเรียน (ล็อกอินด้วยรหัส + PIN)</h2>
      <p class="text-sm muted">วาง 1 คนต่อบรรทัด รูปแบบ <code>รหัสนักเรียน,ชื่อ-นามสกุล</code> หรือใส่ PIN เองท้ายบรรทัดก็ได้ <code>รหัสนักเรียน,ชื่อ-นามสกุล,PIN</code><br>
      วางจาก Excel/Google ชีตตรงๆ ก็ได้เหมือนกัน (คั่นด้วย tab อัตโนมัติ) ไม่ต้องแก้เป็น comma เอง<br>
      ถ้าไม่ใส่ PIN ระบบจะสุ่มให้ 4 หลัก และโชว์ให้คัดลอกไปแจกหลังกดเพิ่ม (ดูย้อนหลังไม่ได้ เก็บไว้ให้ดี)</p>
      <form data-form="add-roster">
        <label class="field"><span>ห้องเรียน</span>
          <select class="input" name="classId" ${classes.length ? "required" : "disabled"}>
            ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>รายชื่อ</span>
          <textarea class="input" name="roster" rows="6" required placeholder="64010123,สมชาย ใจดี&#10;64010124,สมหญิง ดีใจ,5821" ${classes.length ? "" : "disabled"}></textarea>
        </label>
        <button class="btn btn-primary" type="submit" ${classes.length ? "" : "disabled"}>เพิ่ม/อัปเดตรายชื่อ</button>
      </form>
      <div data-slot="roster-result" class="section-gap"></div>
    </div>

    <div class="card">
      <h2>นำเข้าเช็คชื่อย้อนหลัง (จากใบรายชื่อกระดาษ)</h2>
      <p class="text-sm muted">ใช้ <strong>ครั้งเดียว</strong> ตอนเริ่มระบบ เพื่อย้อนกรอกการเช็คชื่อที่เคยจดในกระดาษไว้ก่อนหน้านี้ ให้ % การเข้าเรียนถูกต้องตั้งแต่สัปดาห์แรก
      เลือกห้อง + วิชา + วันที่เรียนจริง แล้วติ๊กว่าใครมาเรียนวันนั้นบ้าง — ถ้าวันนั้นมีหลายวิชา ให้ทำฟอร์มนี้ซ้ำอีกครั้งสำหรับอีกวิชา (เลือกวันที่เดิม)<br>
      <strong>ครั้งต่อไปหลังจากนี้ ให้นักเรียนเช็คชื่อด้วยตัวเองผ่านแอปตามปกติ ไม่ต้องใช้ฟอร์มนี้แล้ว</strong></p>
      <form data-form="backfill-attendance">
        <label class="field"><span>ห้องเรียน</span>
          <select class="input" name="classId" ${classes.length ? "required" : "disabled"}>
            ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>วิชา</span>
          <select class="input" name="subjectId" data-slot="backfill-subject" ${subjects.length ? "required" : "disabled"}></select>
        </label>
        <label class="field"><span>วันที่เรียน</span><input class="input" type="date" name="dateStr" max="${todayStr()}" required ${classes.length ? "" : "disabled"}></label>
        <div data-slot="backfill-roster" class="section-gap"></div>
        <div class="flex-gap" style="margin-bottom:10px;">
          <button type="button" class="btn btn-ghost btn-sm" data-action="select-all">เลือกทั้งหมด</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="select-none">ไม่เลือกเลย</button>
        </div>
        <button class="btn btn-primary" type="submit" ${classes.length ? "" : "disabled"}>บันทึกเช็คชื่อย้อนหลัง</button>
      </form>
    </div>

    <div class="card">
      <h2>รายชื่อนักเรียนทั้งหมด</h2>
      <p class="text-sm muted">กันคนอื่นเข้าใช้ด้วยรหัสของเพื่อน: ต้องรู้ทั้งรหัสนักเรียน <strong>และ</strong> PIN ที่ครูแจกให้เท่านั้น แต่ละรหัสผูกกับเครื่องแรกที่ล็อกอินสำเร็จ</p>
      ${
        classes.length > 0
          ? `<div class="card-row" style="background:var(--bad-dim);border-radius:10px;padding:12px;margin-bottom:14px;align-items:center;">
        <div>
          <strong class="text-sm" style="color:var(--bad);">รีเซ็ต PIN นักเรียนทุกคน${classes.length > 1 ? "ในห้อง" : ""}</strong>
          <p class="text-sm muted" style="margin:4px 0 0;">สุ่ม PIN ใหม่ให้ทุกคน${classes.length > 1 ? "ในห้องที่เลือก" : "ในห้อง " + escapeHtml(classes[0].name)}พร้อมกัน ทุกคนจะต้องล็อกอินใหม่ด้วย PIN ใหม่ (อุปกรณ์เดิมที่เคยผูกไว้จะหลุดหมด) ใช้เมื่อสงสัยว่า PIN ชุดเดิมหลุด/ถูกแชร์กันเท่านั้น</p>
        </div>
        <div class="flex-gap" style="align-items:center;">
          ${
            classes.length > 1
              ? `<select class="input" data-slot="bulk-reset-class" style="min-width:140px;">
                  ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
                </select>`
              : ""
          }
          <button class="btn btn-sm btn-danger" data-action="bulk-reset-pin">รีเซ็ต PIN ทุกคน</button>
        </div>
      </div>`
          : ""
      }
      <div class="table-wrap"><table class="data">
        <thead><tr><th>รหัส</th><th>ชื่อ</th><th>ห้อง</th><th>สถานะ</th><th></th></tr></thead>
        <tbody>${
          students
            .map((s) => {
              const cls = classes.find((c) => c.id === s.classId);
              const claimed = !!data.authMap[s.id]?.claimedUid;
              const status = claimed
                ? '<span class="pill pill-good">เข้าใช้งานแล้ว</span>'
                : '<span class="pill pill-neutral">ยังไม่เข้าใช้</span>';
              return `<tr>
            <td>${escapeHtml(s.id)}</td><td>${escapeHtml(s.name)}</td><td>${escapeHtml(cls?.name || "—")}</td>
            <td>${status}</td>
            <td class="flex-gap">
              ${claimed ? `<button class="btn btn-sm" data-reset-claim="${s.id}">รีเซ็ตอุปกรณ์</button>` : ""}
              <button class="btn btn-sm btn-ghost" data-reset-pin="${s.id}" data-name="${escapeHtml(s.name)}">รีเซ็ต PIN</button>
            </td>
          </tr>`;
            })
            .join("") || '<tr><td colspan="5" class="muted">ยังไม่มีรายชื่อนักเรียน</td></tr>'
        }</tbody>
      </table></div>
    </div>
  `;

  panel.querySelector('[data-form="add-class"]').addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await addDoc(collection(db, "classes"), {
      name: fd.get("name").trim(),
      termWeeks: Number(fd.get("termWeeks")) || 18,
      createdAt: serverTimestamp(),
    });
    toast("เพิ่มห้องเรียนแล้ว");
    refreshAndRerender("classes");
  });

  panel.querySelectorAll("[data-save-term]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const classId = btn.dataset.saveTerm;
      const weeksInput = panel.querySelector(`[data-term-weeks="${classId}"]`);
      btn.disabled = true;
      try {
        await updateDoc(doc(db, "classes", classId), {
          termWeeks: Number(weeksInput.value) || 18,
        });
        toast("บันทึกค่าห้องเรียนแล้ว");
        refreshAndRerender("classes");
      } catch (err) {
        toast("บันทึกไม่สำเร็จ: " + err.message);
        btn.disabled = false;
      }
    });
  });

  panel.querySelectorAll("[data-del-class]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (Number(btn.dataset.count) > 0) {
        toast("ลบไม่ได้ ยังมีนักเรียนอยู่ในห้องนี้");
        return;
      }
      if (!confirm("ยืนยันลบห้องเรียนนี้?")) return;
      await deleteDoc(doc(db, "classes", btn.dataset.delClass));
      toast("ลบห้องเรียนแล้ว");
      refreshAndRerender("classes");
    });
  });

  const presetClassSelect = panel.querySelector('[data-slot="preset-class"]');
  const presetButtonsEl = panel.querySelector('[data-slot="preset-buttons"]');
  if (presetClassSelect && presetButtonsEl) {
    const renderPresetButtons = () => {
      const classId = presetClassSelect.value;
      presetButtonsEl.innerHTML = PRESET_SUBJECTS.map((p, i) => {
        const exists = subjects.some((s) => s.classId === classId && s.name === p.name);
        return `<button type="button" class="btn btn-sm ${exists ? "btn-ghost" : "btn-primary"}" data-preset-add="${i}" ${exists ? "disabled" : ""}>${exists ? "✓ " : "+ "}${escapeHtml(p.name)}</button>`;
      }).join("");
      presetButtonsEl.querySelectorAll("[data-preset-add]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const preset = PRESET_SUBJECTS[Number(btn.dataset.presetAdd)];
          btn.disabled = true;
          btn.textContent = "กำลังเพิ่ม…";
          try {
            await addDoc(collection(db, "subjects"), {
              classId: presetClassSelect.value,
              name: preset.name,
              code: preset.code,
              schedule: preset.schedule,
              isOpen: false,
              openSessionId: null,
              createdAt: serverTimestamp(),
            });
            toast(`เพิ่มวิชา ${preset.name} แล้ว`);
            refreshAndRerender("classes");
          } catch (err) {
            toast("เพิ่มไม่สำเร็จ: " + err.message);
            btn.disabled = false;
            btn.textContent = "+ " + preset.name;
          }
        });
      });
    };
    renderPresetButtons();
    presetClassSelect.addEventListener("change", renderPresetButtons);
  }

  const subjectForm = panel.querySelector('[data-form="add-subject"]');
  const scheduleRowsEl = slot(panel, "schedule-rows");
  let schedCount = 0;
  function addScheduleRow() {
    const idx = schedCount++;
    const row = document.createElement("div");
    row.className = "flex-gap";
    row.dataset.schedRow = String(idx);
    row.style.alignItems = "center";
    row.innerHTML = `
      <select class="input" name="sched${idx}_day" style="flex:1;">${dayOptions}</select>
      <input class="input" type="time" name="sched${idx}_start" required style="flex:1;">
      <span>–</span>
      <input class="input" type="time" name="sched${idx}_end" required style="flex:1;">
      <button type="button" class="btn btn-sm btn-ghost" data-action="remove-sched-row">ลบ</button>
    `;
    row.querySelector('[data-action="remove-sched-row"]').addEventListener("click", () => row.remove());
    scheduleRowsEl.appendChild(row);
  }
  addScheduleRow();
  subjectForm?.querySelector('[data-action="add-schedule-row"]').addEventListener("click", addScheduleRow);

  subjectForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(subjectForm);
    const schedule = [];
    scheduleRowsEl.querySelectorAll("[data-sched-row]").forEach((row) => {
      const idx = row.dataset.schedRow;
      const day = fd.get(`sched${idx}_day`);
      const start = fd.get(`sched${idx}_start`);
      const end = fd.get(`sched${idx}_end`);
      if (day && start && end) schedule.push({ day, start, end });
    });
    if (schedule.length === 0) {
      toast("ใส่วัน-เวลาสอนอย่างน้อย 1 คาบ");
      return;
    }
    await addDoc(collection(db, "subjects"), {
      classId: fd.get("classId"),
      name: fd.get("name").trim(),
      code: (fd.get("code") || "").trim(),
      schedule,
      isOpen: false,
      openSessionId: null,
      createdAt: serverTimestamp(),
    });
    toast("เพิ่มวิชาแล้ว");
    refreshAndRerender("classes");
  });

  panel.querySelectorAll("[data-del-subject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("ยืนยันลบวิชานี้? ข้อมูลเช็คชื่อเก่าของวิชานี้จะยังอยู่ แต่จะไม่โชว์ในสรุปการเช็คชื่ออีก")) return;
      await deleteDoc(doc(db, "subjects", btn.dataset.delSubject));
      toast("ลบวิชาแล้ว");
      refreshAndRerender("classes");
    });
  });

  const rosterForm = panel.querySelector('[data-form="add-roster"]');
  rosterForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(rosterForm);
    const classId = fd.get("classId");
    const lines = String(fd.get("roster") || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    let added = 0;
    let updated = 0;
    let skipped = 0;
    const generatedPins = []; // {studentId, name, pin}
    const btn = rosterForm.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "กำลังบันทึก…";
    try {
      for (const line of lines) {
        // รองรับทั้งคั่นด้วย comma (รูปแบบเอกสาร) และ tab (วางมาจาก Excel/Google ชีตตรงๆ)
        // ถ้าไม่มีทั้งคู่เลย (คั่นด้วยช่องว่างธรรมดา) ให้ตัดแค่คำแรกเป็นรหัส ที่เหลือทั้งหมดเป็นชื่อ
        // เพื่อไม่ให้ชื่อที่มีช่องว่างคั่นคำ (เช่น "ชื่อ  นามสกุล") ถูกตัดแบ่งผิดพลาด
        let parts;
        if (line.includes("\t") || line.includes(",")) {
          parts = line
            .split(/\t|,/)
            .map((p) => p.trim())
            .filter(Boolean);
        } else {
          const m = line.match(/^(\S+)\s+(.+)$/);
          parts = m ? [m[1], m[2].trim()] : [line];
        }
        const [studentId, name, providedPin] = parts;
        if (!studentId || !name) {
          skipped++;
          continue;
        }
        const ref = doc(db, "students", studentId);
        const existing = await getDoc(ref);

        if (existing.exists()) {
          await updateDoc(ref, { name, classId });
          updated++;
          if (providedPin) {
            const pinHash = await sha256Hex(providedPin + ":" + studentId);
            await setDoc(
              doc(db, "studentAuth", studentId),
              { pinHash, claimedUid: null, claimedAt: null },
              { merge: true }
            );
            generatedPins.push({ studentId, name, pin: providedPin });
          }
        } else {
          await setDoc(ref, {
            name,
            classId,
            totalPoints: 0,
            streak: 0,
            lastCheckinDate: null,
            lastActiveAt: null,
            createdAt: serverTimestamp(),
          });
          const pin = providedPin || randomPin();
          const pinHash = await sha256Hex(pin + ":" + studentId);
          await setDoc(doc(db, "studentAuth", studentId), { pinHash, claimedUid: null, claimedAt: null });
          generatedPins.push({ studentId, name, pin });
          added++;
        }
      }
      toast(`เพิ่มใหม่ ${added} คน · อัปเดต ${updated} คน${skipped ? " · ข้าม " + skipped + " บรรทัดที่รูปแบบไม่ถูกต้อง" : ""}`);

      const resultEl = panel.querySelector('[data-slot="roster-result"]');
      if (resultEl && generatedPins.length) {
        resultEl.innerHTML = `
          <div class="card" style="background:var(--accent-dim);border-color:var(--accent);">
            <h2>⚠️ คัดลอก PIN เหล่านี้ไปแจกตอนนี้เลย (ดูย้อนหลังไม่ได้อีก)</h2>
            <div class="table-wrap"><table class="data">
              <thead><tr><th>รหัส</th><th>ชื่อ</th><th>PIN</th></tr></thead>
              <tbody>${generatedPins
                .map((g) => `<tr><td>${escapeHtml(g.studentId)}</td><td>${escapeHtml(g.name)}</td><td style="font-weight:700;">${escapeHtml(g.pin)}</td></tr>`)
                .join("")}</tbody>
            </table></div>
          </div>`;
      } else {
        refreshAndRerender("classes");
      }
    } catch (err) {
      toast("เกิดข้อผิดพลาด: " + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "เพิ่ม/อัปเดตรายชื่อ";
    }
  });

  const backfillForm = panel.querySelector('[data-form="backfill-attendance"]');
  if (backfillForm) {
    const backfillClassSelect = backfillForm.querySelector('[name="classId"]');
    const backfillSubjectSelect = slot(backfillForm, "backfill-subject");
    const backfillRosterEl = slot(panel, "backfill-roster");

    const renderBackfillSubjects = () => {
      const subjList = subjects.filter((s) => s.classId === backfillClassSelect.value);
      backfillSubjectSelect.innerHTML = subjList.length
        ? subjList.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("")
        : `<option value="">(ห้องนี้ยังไม่มีวิชา)</option>`;
    };
    const renderBackfillRoster = () => {
      const list = students.filter((s) => s.classId === backfillClassSelect.value);
      backfillRosterEl.innerHTML = list.length
        ? list
            .map(
              (s) =>
                `<label style="display:flex;align-items:center;gap:8px;padding:4px 0;">
                  <input type="checkbox" name="present" value="${s.id}" checked> ${escapeHtml(s.name)}
                </label>`
            )
            .join("")
        : `<p class="muted text-sm">ห้องนี้ยังไม่มีรายชื่อนักเรียน</p>`;
    };
    backfillClassSelect?.addEventListener("change", () => {
      renderBackfillSubjects();
      renderBackfillRoster();
    });
    if (classes.length) {
      renderBackfillSubjects();
      renderBackfillRoster();
    }

    panel.querySelector('[data-action="select-all"]')?.addEventListener("click", () => {
      backfillRosterEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = true));
    });
    panel.querySelector('[data-action="select-none"]')?.addEventListener("click", () => {
      backfillRosterEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = false));
    });

    backfillForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(backfillForm);
      const dateStr = fd.get("dateStr");
      const subjectId = fd.get("subjectId");
      const presentIds = fd.getAll("present");
      if (!dateStr) return;
      if (!subjectId) {
        toast("ห้องนี้ยังไม่มีวิชา ไปเพิ่มวิชาก่อน");
        return;
      }
      if (presentIds.length === 0) {
        toast("ยังไม่ได้ติ๊กว่าใครมาเรียนเลย");
        return;
      }
      const btn = backfillForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = "กำลังบันทึก…";
      let added = 0;
      let skipped = 0;
      try {
        for (const studentId of presentIds) {
          const student = students.find((s) => s.id === studentId);
          if (!student) continue;
          const result = await manualCheckinForDate(studentId, student, dateStr, subjectId);
          if (result.skipped) skipped++;
          else added++;
        }
        toast(
          `บันทึกเช็คชื่อย้อนหลังวันที่ ${dateStr} แล้ว ${added} คน` +
            (skipped ? ` · ข้าม ${skipped} คน (เช็คชื่อวิชานี้วันนั้นไปแล้ว)` : "")
        );
        refreshAndRerender("classes");
      } catch (err) {
        toast("เกิดข้อผิดพลาด: " + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "บันทึกเช็คชื่อย้อนหลัง";
      }
    });
  }

  panel.querySelectorAll("[data-reset-claim]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("รีเซ็ตอุปกรณ์ของนักเรียนคนนี้? เขาจะต้องกรอกรหัส+PIN เดิมใหม่อีกครั้งในเครื่องใหม่")) return;
      await updateDoc(doc(db, "studentAuth", btn.dataset.resetClaim), { claimedUid: null, claimedAt: null });
      toast("รีเซ็ตอุปกรณ์แล้ว");
      refreshAndRerender("classes");
    });
  });

  panel.querySelectorAll("[data-reset-pin]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const studentId = btn.dataset.resetPin;
      if (!confirm(`สุ่ม PIN ใหม่ให้ ${btn.dataset.name}? อุปกรณ์เดิม (ถ้าเคยล็อกอินแล้ว) จะต้องล็อกอินใหม่ด้วย PIN นี้`)) return;
      const pin = randomPin();
      const pinHash = await sha256Hex(pin + ":" + studentId);
      await setDoc(doc(db, "studentAuth", studentId), { pinHash, claimedUid: null, claimedAt: null });
      window.prompt(`PIN ใหม่ของ ${btn.dataset.name} (คัดลอกไปแจกตอนนี้เลย ดูย้อนหลังไม่ได้)`, pin);
      refreshAndRerender("classes");
    });
  });

  const bulkResetBtn = panel.querySelector('[data-action="bulk-reset-pin"]');
  if (bulkResetBtn) {
    bulkResetBtn.addEventListener("click", async () => {
      const classId = panel.querySelector('[data-slot="bulk-reset-class"]')?.value || classes[0]?.id;
      const cls = classes.find((c) => c.id === classId);
      const targetStudents = students.filter((s) => s.classId === classId);
      if (targetStudents.length === 0) {
        toast("ห้องนี้ยังไม่มีนักเรียน");
        return;
      }
      if (
        !confirm(
          `ยืนยันรีเซ็ต PIN ของนักเรียนทุกคนในห้อง "${cls?.name}" (${targetStudents.length} คน)?\n\n` +
            `ทุกคนจะต้องล็อกอินใหม่ด้วย PIN ใหม่ อุปกรณ์เดิมที่เคยผูกไว้จะหลุดหมด และคุณต้องแจก PIN ชุดใหม่ให้ทุกคนอีกครั้ง`
        )
      )
        return;

      bulkResetBtn.disabled = true;
      bulkResetBtn.textContent = "กำลังรีเซ็ต…";
      const generated = [];
      try {
        for (const s of targetStudents) {
          const pin = randomPin();
          const pinHash = await sha256Hex(pin + ":" + s.id);
          await setDoc(doc(db, "studentAuth", s.id), { pinHash, claimedUid: null, claimedAt: null });
          generated.push({ studentId: s.id, name: s.name, pin });
        }
        toast(`รีเซ็ต PIN ของ ${generated.length} คนแล้ว`);
        const resultEl = panel.querySelector('[data-slot="roster-result"]');
        if (resultEl) {
          resultEl.innerHTML = `
            <div class="card" style="background:var(--accent-dim);border-color:var(--accent);">
              <h2>⚠️ PIN ใหม่ทั้งหมดของ "${escapeHtml(cls?.name || "")}" — คัดลอกไปแจกตอนนี้เลย (ดูย้อนหลังไม่ได้อีก)</h2>
              <div class="table-wrap"><table class="data">
                <thead><tr><th>รหัส</th><th>ชื่อ</th><th>PIN ใหม่</th></tr></thead>
                <tbody>${generated
                  .map((g) => `<tr><td>${escapeHtml(g.studentId)}</td><td>${escapeHtml(g.name)}</td><td style="font-weight:700;">${escapeHtml(g.pin)}</td></tr>`)
                  .join("")}</tbody>
              </table></div>
            </div>`;
          resultEl.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      } catch (err) {
        toast("เกิดข้อผิดพลาดระหว่างรีเซ็ต: " + err.message);
      } finally {
        bulkResetBtn.disabled = false;
        bulkResetBtn.textContent = "รีเซ็ต PIN ทุกคน";
      }
    });
  }
}

/** ------------------------------------------------------------------ missions */

function renderMissionsPanel(panel, data) {
  const { classes, missions } = data;
  if (classes.length === 0) {
    panel.innerHTML = `<div class="empty-state">สร้างห้องเรียนก่อนในแท็บ "ห้องเรียน"</div>`;
    return;
  }

  panel.innerHTML = `
    <div class="card">
      <h2>เพิ่มภารกิจใหม่</h2>
      <form data-form="add-mission">
        <label class="field"><span>ห้องเรียน</span>
          <select class="input" name="classId" required>
            ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>ชื่อภารกิจ</span><input class="input" name="title" required></label>
        <label class="field"><span>ประเภท</span>
          <select class="input" name="type" data-field="type">
            <option value="quiz">แบบทดสอบ (ให้คะแนนอัตโนมัติ)</option>
            <option value="reading">งานอ่าน + สะท้อนความคิด</option>
            <option value="challenge">ภารกิจ/เช็คลิสต์ทำเอง</option>
          </select>
        </label>
        <label class="field"><span>ความถี่</span>
          <select class="input" name="repeat">
            <option value="once">ทำครั้งเดียว</option>
            <option value="daily">ทำได้ทุกวัน</option>
          </select>
        </label>
        <label class="field"><span>🔥 จำนวนไฟที่ได้ (เหมือนภารกิจเติมไฟ สะสมไว้แลกของรางวัล)</span>
          <input class="input" type="number" name="fireValue" value="1" min="0">
        </label>
        <label class="field" style="display:flex;align-items:center;gap:8px;flex-direction:row;">
          <input type="checkbox" name="requirePhoto" style="width:auto;">
          <span>📷 ต้องแนบรูปถ่ายตอนส่งงานด้วย (เช่น รูปสมุด/ชิ้นงาน/ของที่ทำเสร็จ)</span>
        </label>

        <div data-type-fields="quiz">
          <div data-slot="questions"></div>
          <button type="button" class="btn btn-sm" data-action="add-question">+ เพิ่มคำถาม</button>
        </div>
        <div data-type-fields="reading" style="display:none;">
          <label class="field"><span>เนื้อหาให้อ่าน</span><textarea class="input" name="readingText" rows="5"></textarea></label>
          <label class="field"><span>คำถามให้สะท้อนความคิด</span><input class="input" name="readingPrompt" placeholder="เช่น คิดว่าอย่างไรกับเรื่องนี้"></label>
          <label class="field"><span>ความยาวขั้นต่ำ (ตัวอักษร)</span><input class="input" type="number" name="minLength" value="40"></label>
          <label class="field"><span>คะแนน</span><input class="input" type="number" name="readingPoints" value="10"></label>
        </div>
        <div data-type-fields="challenge" style="display:none;">
          <label class="field"><span>รายละเอียดภารกิจ</span><textarea class="input" name="challengeDesc" rows="3"></textarea></label>
          <label class="field"><span>คะแนน</span><input class="input" type="number" name="challengePoints" value="10"></label>
        </div>

        <button class="btn btn-primary btn-block" type="submit" style="margin-top:10px;">สร้างภารกิจ</button>
      </form>
    </div>
    <div class="card">
      <h2>ภารกิจทั้งหมด</h2>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>ห้อง</th><th>ชื่อ</th><th>ประเภท</th><th>คะแนน</th><th>🔥 ไฟ</th><th>สถานะ</th><th></th></tr></thead>
        <tbody>${
          missions
            .map((m) => {
              const cls = classes.find((c) => c.id === m.classId);
              const typeLabel = { quiz: "แบบทดสอบ", reading: "งานอ่าน", challenge: "ภารกิจ" }[m.type] || m.type;
              return `<tr>
            <td>${escapeHtml(cls?.name || "—")}</td>
            <td>${escapeHtml(m.title)}${m.requirePhoto ? ' <span class="pill pill-neutral" title="ต้องแนบรูปถ่าย">📷</span>' : ""}</td>
            <td>${typeLabel}</td>
            <td>${m.points}</td>
            <td>${m.fireValue ?? 0}</td>
            <td>${m.active ? '<span class="pill pill-good">เปิดใช้</span>' : '<span class="pill pill-neutral">ปิด</span>'}</td>
            <td class="flex-gap">
              <button class="btn btn-sm" data-toggle-mission="${m.id}" data-active="${m.active}">${m.active ? "ปิด" : "เปิด"}</button>
              <button class="btn btn-sm btn-danger" data-del-mission="${m.id}">ลบ</button>
            </td>
          </tr>`;
            })
            .join("") || '<tr><td colspan="7" class="muted">ยังไม่มีภารกิจ</td></tr>'
        }</tbody>
      </table></div>
    </div>
  `;

  const form = panel.querySelector('[data-form="add-mission"]');
  const questionsWrap = form.querySelector('[data-slot="questions"]');
  let qCount = 0;

  function addQuestionRow() {
    const idx = qCount++;
    const row = document.createElement("div");
    row.className = "card";
    row.style.background = "var(--surface-2)";
    row.dataset.qrow = String(idx);
    row.innerHTML = `
      <div class="card-row"><strong>คำถามที่ ${idx + 1}</strong><button type="button" class="btn btn-sm btn-ghost" data-action="remove-question">ลบ</button></div>
      <label class="field"><span>คำถาม</span><input class="input" name="q${idx}_text" required></label>
      ${[0, 1, 2, 3]
        .map(
          (ci) => `
        <label class="field" style="display:flex;align-items:center;gap:8px;">
          <input type="radio" name="q${idx}_correct" value="${ci}" ${ci === 0 ? "required" : ""}>
          <input class="input" name="q${idx}_choice${ci}" placeholder="ตัวเลือกที่ ${ci + 1}" ${ci < 2 ? "required" : ""} style="flex:1;">
        </label>`
        )
        .join("")}
      <label class="field"><span>คะแนนข้อนี้</span><input class="input" type="number" name="q${idx}_points" value="1" min="1"></label>
    `;
    row.querySelector('[data-action="remove-question"]').addEventListener("click", () => row.remove());
    questionsWrap.appendChild(row);
  }
  addQuestionRow();
  form.querySelector('[data-action="add-question"]').addEventListener("click", addQuestionRow);

  function syncTypeFieldsVisibility(selectedType) {
    form.querySelectorAll("[data-type-fields]").forEach((el) => {
      const isShown = el.dataset.typeFields === selectedType;
      el.style.display = isShown ? "" : "none";
      // ต้องปิด (disabled) ช่องกรอกที่ซ่อนไว้ด้วย ไม่งั้นช่อง required ของประเภทอื่น (เช่นคำถามแบบทดสอบ)
      // จะค้างบล็อกการ submit ทั้งฟอร์ม เพราะเบราว์เซอร์ validate required field แม้ถูกซ่อนด้วย display:none
      el.querySelectorAll("input, textarea, select").forEach((field) => {
        field.disabled = !isShown;
      });
    });
  }

  form.querySelector('[data-field="type"]').addEventListener("change", (e) => {
    syncTypeFieldsVisibility(e.target.value);
  });
  syncTypeFieldsVisibility(form.querySelector('[data-field="type"]').value);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const type = fd.get("type");
    const classId = fd.get("classId");
    const title = fd.get("title").trim();
    const repeat = fd.get("repeat");
    const fireValue = Number(fd.get("fireValue")) || 0;
    const requirePhoto = fd.get("requirePhoto") === "on";
    let content = {};
    let points = 0;

    if (type === "quiz") {
      const questions = [];
      questionsWrap.querySelectorAll("[data-qrow]").forEach((row) => {
        const idx = row.dataset.qrow;
        const qText = fd.get(`q${idx}_text`);
        if (!qText) return;
        const choices = [0, 1, 2, 3].map((ci) => fd.get(`q${idx}_choice${ci}`)).filter(Boolean);
        const correctIndex = Number(fd.get(`q${idx}_correct`));
        const qp = Number(fd.get(`q${idx}_points`)) || 1;
        questions.push({ q: qText, choices, correctIndex, points: qp });
        points += qp;
      });
      if (questions.length === 0) {
        toast("เพิ่มอย่างน้อย 1 คำถาม");
        return;
      }
      content = { questions };
    } else if (type === "reading") {
      points = Number(fd.get("readingPoints")) || 10;
      content = {
        text: fd.get("readingText") || "",
        prompt: fd.get("readingPrompt") || "",
        minLength: Number(fd.get("minLength")) || 40,
      };
    } else {
      points = Number(fd.get("challengePoints")) || 10;
      content = { description: fd.get("challengeDesc") || "" };
    }

    const missionRef = await addDoc(collection(db, "missions"), {
      classId,
      title,
      type,
      repeat,
      points,
      fireValue,
      requirePhoto,
      content,
      active: true,
      createdAt: serverTimestamp(),
    });
    triggerNotify({ type: "mission-new", missionId: missionRef.id });
    toast("สร้างภารกิจแล้ว");
    refreshAndRerender("missions");
  });

  panel.querySelectorAll("[data-toggle-mission]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const active = btn.dataset.active === "true";
      await updateDoc(doc(db, "missions", btn.dataset.toggleMission), { active: !active });
      refreshAndRerender("missions");
    });
  });
  panel.querySelectorAll("[data-del-mission]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("ยืนยันลบภารกิจนี้?")) return;
      await deleteDoc(doc(db, "missions", btn.dataset.delMission));
      refreshAndRerender("missions");
    });
  });
}

/** ------------------------------------------------------------------ rewards (ไฟ + ของรางวัล) */

function renderRewardsPanel(panel, data) {
  const { classes, students, rewards, redemptions } = data;

  if (classes.length === 0) {
    panel.innerHTML = `<div class="empty-state">สร้างห้องเรียนก่อนในแท็บ "ห้องเรียน"</div>`;
    return;
  }

  const studentMap = Object.fromEntries(students.map((s) => [s.id, s]));
  const rewardMap = Object.fromEntries(rewards.map((r) => [r.id, r]));

  panel.innerHTML = `
    <div class="card">
      <h2>เพิ่มของรางวัลใหม่</h2>
      <p class="text-sm muted">นักเรียนสะสม 🔥 ไฟ จากการทำภารกิจ (กำหนดจำนวนไฟต่อภารกิจได้ในแท็บ "ภารกิจ") แล้วเอามาแลกของรางวัลที่นี่ได้เมื่อไฟครบ</p>
      <form data-form="add-reward">
        <label class="field"><span>ห้องเรียน</span>
          <select class="input" name="classId" required>
            ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>ชื่อของรางวัล</span><input class="input" name="name" required placeholder="เช่น บัตรแลกขนม, งดการบ้าน 1 ครั้ง"></label>
        <label class="field"><span>🔥 ใช้ไฟกี่หน่วย</span><input class="input" type="number" name="fireCost" value="10" min="1" required></label>
        <button class="btn btn-primary btn-block" type="submit" style="margin-top:10px;">เพิ่มของรางวัล</button>
      </form>
    </div>
    <div class="card">
      <h2>ของรางวัลทั้งหมด</h2>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>ห้อง</th><th>ชื่อ</th><th>🔥 ไฟที่ใช้</th><th></th></tr></thead>
        <tbody>${
          rewards
            .map((r) => {
              const cls = classes.find((c) => c.id === r.classId);
              return `<tr>
                <td>${escapeHtml(cls?.name || "—")}</td>
                <td>${escapeHtml(r.name)}</td>
                <td>${r.fireCost}</td>
                <td><button class="btn btn-sm btn-danger" data-del-reward="${r.id}">ลบ</button></td>
              </tr>`;
            })
            .join("") || '<tr><td colspan="4" class="muted">ยังไม่มีของรางวัล</td></tr>'
        }</tbody>
      </table></div>
    </div>
    <div class="card">
      <h2>คำขอแลกของรางวัล</h2>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>นักเรียน</th><th>ของรางวัล</th><th>🔥 ไฟ</th><th>เวลา</th><th>สถานะ</th><th></th></tr></thead>
        <tbody>${
          redemptions
            .map((rd) => {
              const student = studentMap[rd.studentId];
              const when = rd.redeemedAt ? `${timeHHMM(rd.redeemedAt)} น.` : "—";
              return `<tr>
                <td>${escapeHtml(student?.name || "(ลบนักเรียนนี้ไปแล้ว)")}</td>
                <td>${escapeHtml(rd.rewardName || rewardMap[rd.rewardId]?.name || "—")}</td>
                <td>${rd.fireCost ?? 0}</td>
                <td>${when}</td>
                <td>${rd.fulfilled ? '<span class="pill pill-good">มอบแล้ว ✅</span>' : '<span class="pill pill-warn">รอรับของ</span>'}</td>
                <td>${rd.fulfilled ? "" : `<button class="btn btn-sm btn-primary" data-fulfill-redemption="${rd.id}">มอบของแล้ว</button>`}</td>
              </tr>`;
            })
            .join("") || '<tr><td colspan="6" class="muted">ยังไม่มีคำขอแลกของรางวัล</td></tr>'
        }</tbody>
      </table></div>
    </div>
  `;

  panel.querySelector('[data-form="add-reward"]').addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await addDoc(collection(db, "rewards"), {
      classId: fd.get("classId"),
      name: fd.get("name").trim(),
      fireCost: Number(fd.get("fireCost")) || 1,
      createdAt: serverTimestamp(),
    });
    toast("เพิ่มของรางวัลแล้ว");
    refreshAndRerender("rewards");
  });

  panel.querySelectorAll("[data-del-reward]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("ยืนยันลบของรางวัลนี้?")) return;
      await deleteDoc(doc(db, "rewards", btn.dataset.delReward));
      refreshAndRerender("rewards");
    });
  });

  panel.querySelectorAll("[data-fulfill-redemption]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await updateDoc(doc(db, "redemptions", btn.dataset.fulfillRedemption), {
          fulfilled: true,
          fulfilledAt: serverTimestamp(),
        });
        refreshAndRerender("rewards");
      } catch (err) {
        toast("อัปเดตไม่สำเร็จ: " + err.message);
        btn.disabled = false;
      }
    });
  });
}

/** ------------------------------------------------------------------ line */

function randomPairingCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function renderLinePanel(panel, data) {
  const { classes, cfg } = data;

  panel.innerHTML = `
    <div class="card">
      <h2>Cloudflare Worker (ใช้ร่วมกันทั้งไลน์และแจ้งเตือน)</h2>
      <p class="text-sm muted">
        วาง URL ของ Worker ที่สร้างไว้ตามขั้นตอนใน README.md ที่นี่ ใช้ทั้งเชื่อมกลุ่มไลน์ผู้ปกครองด้านล่าง
        และส่งแจ้งเตือน (push notification) ตอนเปิดเช็คชื่อ/มอบหมายภารกิจใหม่ ถ้ายังไม่ได้สร้าง ข้ามไปก่อนได้
        (ฟีเจอร์พวกนี้เป็นส่วนเสริม ไม่กระทบการใช้งานหลัก)
      </p>
      <form data-form="worker-url">
        <label class="field"><span>Worker URL</span>
          <input class="input" name="workerUrl" placeholder="https://ชื่อ-worker.ชื่อบัญชี.workers.dev" value="${escapeHtml(cfg?.workerUrl || "")}">
        </label>
        <button class="btn btn-primary" type="submit">บันทึก</button>
      </form>
    </div>
    <div class="card">
      <h2>เชื่อมต่อไลน์กลุ่มผู้ปกครอง</h2>
      <p class="text-sm muted">
        เมื่อเชื่อมต่อแล้ว ใครก็ได้ในกลุ่มพิมพ์ <strong>"สรุปการเข้าแถววันนี้"</strong> ในกลุ่มเมื่อไหร่ก็ได้
        ระบบจะตอบกลับสรุปทันที (ฟรี ไม่เสียโควต้า ไม่ว่ากลุ่มจะมีกี่คน) หรือพิมพ์ <strong>"สรุป 25/11/2026"</strong>
        เพื่อขอสรุปของวันย้อนหลังก็ได้ — ต้องตั้งค่า LINE Official Account + Cloudflare Worker ก่อนครั้งเดียว
        (ดูขั้นตอนใน README.md หัวข้อ "เชื่อมต่อไลน์กลุ่มผู้ปกครอง")
      </p>
    </div>
    ${classes.length === 0 ? `<div class="empty-state">ยังไม่มีห้องเรียน ไปที่แท็บ "ห้องเรียน" เพื่อสร้างห้องก่อน</div>` : `<div class="section-gap" data-slot="class-cards"></div>`}
  `;

  panel.querySelector('[data-form="worker-url"]').addEventListener("submit", async (e) => {
    e.preventDefault();
    const workerUrl = new FormData(e.target).get("workerUrl").trim();
    await setDoc(doc(db, "config", "app"), { workerUrl }, { merge: true });
    toast("บันทึก Worker URL แล้ว");
    refreshAndRerender("line");
  });

  if (classes.length === 0) return;

  function renderClassCards() {
    const container = panel.querySelector('[data-slot="class-cards"]');
    container.innerHTML = classes
      .map((cls) => {
        const connected = !!cls.lineGroupId;
        return `<div class="card">
          <div class="card-row" style="align-items:center;">
            <h2 style="margin:0;">${escapeHtml(cls.name)}</h2>
            ${
              connected
                ? '<span class="pill pill-good">เชื่อมต่อแล้ว ✅</span>'
                : '<span class="pill pill-neutral">ยังไม่เชื่อมต่อ</span>'
            }
          </div>
          <div class="flex-gap" style="margin-top:10px;">
            ${
              connected
                ? `<button class="btn btn-sm btn-danger" data-disconnect-line="${cls.id}">ยกเลิกการเชื่อมต่อ</button>`
                : `<button class="btn btn-sm btn-primary" data-gen-pairing="${cls.id}">สร้างรหัสผูกกลุ่ม</button>`
            }
          </div>
          <div data-slot="pairing-result-${cls.id}"></div>
        </div>`;
      })
      .join("");

    container.querySelectorAll("[data-gen-pairing]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const classId = btn.dataset.genPairing;
        const cls = classes.find((c) => c.id === classId);
        btn.disabled = true;
        try {
          const code = randomPairingCode();
          await setDoc(doc(db, "pairingCodes", code), { classId, createdAt: serverTimestamp() });
          const resultEl = container.querySelector(`[data-slot="pairing-result-${classId}"]`);
          resultEl.innerHTML = `<div class="card" style="background:var(--accent-dim);border-color:var(--accent);margin-top:10px;">
            <p class="text-sm">เชิญบอทไลน์เข้ากลุ่มผู้ปกครองของห้อง "${escapeHtml(cls.name)}" ก่อน (ถ้ายังไม่เชิญ) แล้วให้ใครก็ได้ในกลุ่มพิมพ์ข้อความนี้ในกลุ่ม:</p>
            <p style="font-size:1.4em;font-weight:700;letter-spacing:2px;margin:8px 0;">ผูกรหัส ${code}</p>
            <p class="text-sm muted">รหัสนี้ใช้ได้ 15 นาที เมื่อผูกสำเร็จ บอทจะตอบยืนยันในกลุ่มเอง</p>
          </div>`;
        } catch (err) {
          toast("สร้างรหัสไม่สำเร็จ: " + err.message);
        } finally {
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll("[data-disconnect-line]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const classId = btn.dataset.disconnectLine;
        if (!confirm("ยกเลิกการเชื่อมต่อกลุ่มไลน์ของห้องนี้? (ต้องผูกรหัสใหม่ถึงจะใช้ได้อีกครั้ง)")) return;
        btn.disabled = true;
        try {
          await updateDoc(doc(db, "classes", classId), { lineGroupId: null });
          refreshAndRerender("line");
        } catch (err) {
          toast("ยกเลิกไม่สำเร็จ: " + err.message);
          btn.disabled = false;
        }
      });
    });
  }

  renderClassCards();
}

/** ------------------------------------------------------------------ settings */

function renderSettingsPanel(panel, data) {
  const cfg = data.cfg || {};
  panel.innerHTML = `
    <div class="card">
      <h2>การตั้งค่าทั่วไป</h2>
      <p class="text-sm muted">การเปิด/ปิดเช็คชื่อตอนนี้ครูเป็นคนกดเปิดเองที่แท็บ "ภาพรวม" ทีละวิชา (ไม่มีการตั้งช่วงเวลารวมแล้ว)</p>
      <form data-form="settings-window">
        <label class="field"><span>แจ้งเตือนถ้าไม่ใช้งานเกิน (วัน)</span><input class="input" type="number" name="inactivityDays" value="${cfg.inactivityDays || 3}" min="1"></label>
        <label class="field"><span>เกณฑ์เข้าเรียนขั้นต่ำ (%)</span><input class="input" type="number" name="minAttendancePct" value="${cfg.minAttendancePct ?? 80}" min="1" max="100"></label>
        <button class="btn btn-primary" type="submit">บันทึก</button>
      </form>
    </div>
    <div class="card">
      <h2>ตรวจสอบตำแหน่งตอนเช็คชื่อ</h2>
      <p class="text-sm muted">ตอนนักเรียนเช็คชื่อ ระบบจะขอพิกัด GPS ของเครื่องครั้งเดียว (ไม่เก็บไว้ติดตามต่อ) แล้วเทียบระยะห่างจากพิกัดวิทยาลัยด้านล่าง ถ้าห่างเกินรัศมีที่กำหนด จะตั้งข้อสังเกตให้ไปตรวจในแท็บ "แจ้งเตือน" (ไม่ได้บล็อกทันที เพราะ GPS ในอาคารบางทีคลาดเคลื่อนได้)</p>
      <form data-form="settings-campus">
        <label class="field"><span>ละติจูด (lat)</span><input class="input" type="text" name="campusLat" value="${cfg.campusLat ?? ""}" placeholder="เช่น 14.8803594" required></label>
        <label class="field"><span>ลองจิจูด (lng)</span><input class="input" type="text" name="campusLng" value="${cfg.campusLng ?? ""}" placeholder="เช่น 103.5034849" required></label>
        <label class="field"><span>รัศมีที่ยอมรับ (เมตร)</span><input class="input" type="number" name="campusRadiusM" value="${cfg.campusRadiusM ?? 800}" min="50" step="50" required></label>
        <button class="btn btn-primary" type="submit">บันทึกพิกัดวิทยาลัย</button>
      </form>
    </div>
    <div class="card">
      <h2>โค้ดเช็คอินของวันนี้</h2>
      <p class="text-sm muted">โค้ดนี้เปลี่ยนทุกวันอัตโนมัติ ใช้เทียบกับรูปที่นักเรียนส่งมาตอนตรวจสอบในแท็บ "แจ้งเตือน"</p>
      <p style="font-family:var(--font-display);font-size:1.8rem;font-weight:700;" data-slot="today-code">…</p>
    </div>
  `;

  panel.querySelector('[data-form="settings-window"]').addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await setDoc(
      doc(db, "config", "app"),
      {
        inactivityDays: Number(fd.get("inactivityDays")) || 3,
        minAttendancePct: Number(fd.get("minAttendancePct")) || 80,
        checkinSalt: cfg.checkinSalt,
      },
      { merge: true }
    );
    toast("บันทึกการตั้งค่าแล้ว");
    refreshAndRerender("settings");
  });

  panel.querySelector('[data-form="settings-campus"]').addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const lat = Number(fd.get("campusLat"));
    const lng = Number(fd.get("campusLng"));
    const radius = Number(fd.get("campusRadiusM"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radius)) {
      toast("กรอกพิกัด/รัศมีเป็นตัวเลขให้ครบ");
      return;
    }
    await setDoc(doc(db, "config", "app"), { campusLat: lat, campusLng: lng, campusRadiusM: radius }, { merge: true });
    toast("บันทึกพิกัดวิทยาลัยแล้ว");
    refreshAndRerender("settings");
  });

  dailyCode(todayStr(), cfg.checkinSalt || "").then((code) => {
    const codeEl = panel.querySelector('[data-slot="today-code"]');
    if (codeEl) codeEl.textContent = code;
  });
}
