import {
  auth, db, doc, getDoc, setDoc, onAuthStateChanged, signInAnonymously, signOut,
  configLooksUnset,
} from "./db.js?v=2026121719";
import { renderOnboarding, renderStudentHome } from "./student.js?v=2026121719";
import { renderTeacherLogin, renderTeacherDash } from "./teacher.js?v=2026121719";
import { withTimeout } from "./utils.js?v=2026121719";

const appEl = document.getElementById("app");

/** ------- helpers used across modules ------- */
export function toast(msg, ms = 2600) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

export function openModal(templateId) {
  const tpl = document.getElementById(templateId);
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.appendChild(tpl.content.cloneNode(true));
  document.body.appendChild(backdrop);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal(backdrop);
  });
  backdrop.querySelectorAll('[data-action="close-modal"]').forEach((b) =>
    b.addEventListener("click", () => closeModal(backdrop))
  );
  return backdrop;
}
export function closeModal(backdrop) {
  backdrop?.remove();
}

export function slot(root, name) {
  return root.querySelector(`[data-slot="${name}"]`);
}

export function renderTopbar(actionsHtml = "") {
  const tpl = document.getElementById("tpl-topbar");
  const node = tpl.content.cloneNode(true);
  slot(node, "actions").innerHTML = actionsHtml;
  return node;
}

function setContent(node, { wide = false } = {}) {
  appEl.classList.toggle("app-shell--wide", wide);
  appEl.innerHTML = "";
  appEl.appendChild(node);
}

/** ------- boot ------- */
async function boot() {
  if (configLooksUnset()) {
    setContent(buildConfigWarning());
    return;
  }

  window.addEventListener("hashchange", route);

  // กันค้างที่หน้า "กำลังโหลด..." ตลอดไปถ้าเน็ตช้า/หลุดตอนเริ่มเชื่อมต่อ Firebase ครั้งแรก
  // (onAuthStateChanged อาจไม่ยิง callback แรกเลยถ้าเครือข่ายมีปัญหาตั้งแต่ต้น)
  let authResolved = false;
  const bootTimeout = setTimeout(() => {
    if (!authResolved) {
      setContent(buildErrorState("เชื่อมต่อระบบไม่สำเร็จ (เครือข่ายช้าเกินไป) กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่"));
    }
  }, 15000);

  onAuthStateChanged(auth, async (user) => {
    authResolved = true;
    clearTimeout(bootTimeout);
    if (!user) {
      try {
        await withTimeout(
          signInAnonymously(auth),
          15000,
          "เชื่อมต่อระบบไม่สำเร็จ (เครือข่ายช้าเกินไป) กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่"
        );
      } catch (e) {
        setContent(buildErrorState("เชื่อมต่อระบบไม่สำเร็จ: " + e.message));
      }
      return; // onAuthStateChanged will fire again once signed in
    }
    route();
  });
}

async function route() {
  const hash = location.hash.replace("#", "");
  const user = auth.currentUser;
  if (!user) return;

  if (hash === "teacher") {
    if (user.isAnonymous) {
      setContent(await renderTeacherLogin());
    } else {
      const teacherDoc = await getDoc(doc(db, "teachers", user.uid));
      if (teacherDoc.exists()) {
        setContent(await renderTeacherDash(), { wide: true });
      } else {
        toast("บัญชีนี้ไม่มีสิทธิ์ครู");
        await signOut(auth);
        location.hash = "";
      }
    }
    return;
  }

  // student area — if a non-anonymous (teacher) session is active, send to dashboard
  if (!user.isAnonymous) {
    location.hash = "teacher";
    return;
  }

  const studentId = await findMyStudentId(user.uid);
  if (studentId) {
    setContent(await renderStudentHome(studentId));
  } else {
    setContent(await renderOnboarding());
  }
}

/**
 * หาว่าเครื่องนี้เคยล็อกอินเป็นนักเรียนคนไหนไว้ (จาก localStorage เท่านั้น)
 * ข้อมูลการเคลมบัญชีจริงอยู่ใน studentAuth ซึ่งนักเรียนอ่านเองไม่ได้ (กัน PIN หลุด)
 * จึงไม่มีทาง query ย้อนกลับได้ถ้า localStorage ถูกล้าง - ต้องกรอกรหัส+PIN ใหม่ (ตั้งใจ)
 */
export async function findMyStudentId(uid) {
  const cached = localStorage.getItem("cq_studentId_" + uid);
  if (cached) {
    const d = await getDoc(doc(db, "students", cached));
    if (d.exists()) return cached;
    localStorage.removeItem("cq_studentId_" + uid);
  }
  return null;
}

export function rememberStudentId(uid, studentId) {
  localStorage.setItem("cq_studentId_" + uid, studentId);
}

export function goto(hash) {
  location.hash = hash;
  route();
}

function buildConfigWarning() {
  const div = document.createElement("div");
  div.className = "card";
  div.style.maxWidth = "520px";
  div.style.margin = "40px auto 0";
  div.innerHTML = `
    <h2>ยังไม่ได้ตั้งค่า Firebase</h2>
    <p class="text-sm muted">กรุณาแก้ไขไฟล์ <code>js/firebase-config.js</code> ให้เป็นค่าจาก Firebase project ของคุณ
    ดูขั้นตอนใน <code>README.md</code></p>`;
  return div;
}
function buildErrorState(msg) {
  const div = document.createElement("div");
  div.className = "card empty-state";
  div.style.maxWidth = "420px";
  div.style.margin = "40px auto 0";
  const p = document.createElement("p");
  p.textContent = msg;
  const btn = document.createElement("button");
  btn.className = "btn btn-primary";
  btn.textContent = "ลองใหม่อีกครั้ง";
  btn.addEventListener("click", () => location.reload());
  div.appendChild(p);
  div.appendChild(btn);
  return div;
}

boot();
