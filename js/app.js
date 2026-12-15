import {
  auth, db, doc, getDoc, setDoc, onAuthStateChanged, signInAnonymously, signOut,
  configLooksUnset, collection, query, where, limit, getDocs,
} from "./db.js";
import { renderOnboarding, renderStudentHome } from "./student.js";
import { renderTeacherLogin, renderTeacherDash } from "./teacher.js";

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

function setContent(node) {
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

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      try {
        await signInAnonymously(auth);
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
        setContent(await renderTeacherDash());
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

export async function findMyStudentId(uid) {
  const cached = localStorage.getItem("cq_studentId_" + uid);
  if (cached) {
    const d = await getDoc(doc(db, "students", cached));
    if (d.exists() && d.data().claimedUid === uid) return cached;
    localStorage.removeItem("cq_studentId_" + uid);
  }
  const q = query(collection(db, "students"), where("claimedUid", "==", uid), limit(1));
  const snap = await getDocs(q);
  if (!snap.empty) {
    const id = snap.docs[0].id;
    rememberStudentId(uid, id);
    return id;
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
  div.textContent = msg;
  return div;
}

boot();
