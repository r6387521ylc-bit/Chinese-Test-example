// ==========================================================================
// 日日讀成語｜國中國文成語測驗平台 (app.js)
// Firebase v10 Modular SDK (Google Auth + Realtime Database)
// ==========================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  update,
  remove,
  push,
  onValue
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// ==================== Firebase 設定（已填入您的金鑰） ====================
const firebaseConfig = {
  apiKey: "AIzaSyBpq_H3TblFwvnvz62hMhKL2AxRprOVqDc",
  authDomain: "chinese-test-example.firebaseapp.com",
  databaseURL: "https://chinese-test-example-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "chinese-test-example",
  storageBucket: "chinese-test-example.firebasestorage.app",
  messagingSenderId: "166692888997",
  appId: "1:166692888997:web:0f9440450d2d07c9fc084c"
};

const TEACHER_EMAIL_DOMAIN = "@mail.sljh.ylc.edu.tw";

// 初始化 Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// ==================== 全域狀態管理 ====================
const state = {
  authUser: null,
  profile: null,
  role: null,
  classes: [],
  users: [],
  exams: [],
  submissions: [],
  gradingQueue: [],

  selectedHistoryIds: new Set(),
  activeExamSession: null,

  currentTeacherTab: "students",
  statsMode: "class",
  editorQuestions: [],

  gradingInitialLoaded: false,
  knownPendingIds: new Set(),
  rtQueue: [],
  activeRtItemId: null,

  activeDetailSubmission: null,
  unsubscribers: []
};

// ==================== DOM 與通用工具函式 ====================
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((item) => item !== null && item !== undefined);
  if (typeof val === "object") return Object.values(val).filter((item) => item !== null && item !== undefined);
  return [];
}

function roundScore(num) {
  const n = Number(num);
  if (Number.isNaN(n)) return 0;
  return Math.round(n * 100) / 100;
}

function formatScore(num) {
  const r = roundScore(num);
  return Number.isInteger(r) ? String(r) : r.toFixed(1).replace(/\.0$/, "");
}

function formatDateTime(ts) {
  if (!ts) return "--";
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
}

function normalizeText(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/\u3000/g, " ")
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isFillAnswerMatch(studentAns, standardAns) {
  const normalizedStudent = normalizeText(studentAns);
  if (!normalizedStudent) return false;
  const variants = String(standardAns || "")
    .split(/[|｜]/)
    .map((v) => normalizeText(v))
    .filter(Boolean);
  return variants.includes(normalizedStudent);
}

function parseClassListInput(raw) {
  const tokens = String(raw || "")
    .split(/[,，、;；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(tokens));
}

function sortClassesByName(list) {
  return [...list].sort((a, b) =>
    String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant", { numeric: true })
  );
}

function sortStudents(list) {
  return [...list].sort((a, b) => {
    const classCmp = String(a.className || "").localeCompare(String(b.className || ""), "zh-Hant", {
      numeric: true
    });
    if (classCmp !== 0) return classCmp;
    return (Number(a.seat) || 0) - (Number(b.seat) || 0);
  });
}

function showLoading(text = "資料同步中，請稍候") {
  $("loading-text").textContent = text;
  $("loading-overlay").classList.remove("hidden");
}

function hideLoading() {
  $("loading-overlay").classList.add("hidden");
}

function showToast(message, type = "info", duration = 3400) {
  const iconMap = {
    success: "fa-circle-check",
    error: "fa-circle-exclamation",
    warn: "fa-triangle-exclamation",
    info: "fa-circle-info"
  };
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<i class="fa-solid ${iconMap[type] || iconMap.info}"></i><span>${escapeHtml(message)}</span>`;
  $("toast-container").appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-8px)";
    toast.style.transition = "opacity 0.25s ease, transform 0.25s ease";
    setTimeout(() => toast.remove(), 260);
  }, duration);
}

function openModal(id) {
  const el = $(id);
  if (el) el.classList.remove("hidden");
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.add("hidden");
}

function showView(viewId, showHeader = false) {
  const views = [
    "view-login",
    "view-student-register",
    "view-student-pending",
    "view-teacher-register",
    "view-student-dashboard",
    "view-student-exam",
    "view-teacher-dashboard"
  ];
  views.forEach((id) => {
    const el = $(id);
    if (el) el.classList.toggle("hidden", id !== viewId);
  });
  $("app-header").classList.toggle("hidden", !showHeader);
  window.scrollTo({ top: 0, behavior: "instant" });
}

function clearAllListeners() {
  state.unsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch (err) {
      console.warn("解除監聽時發生問題：", err);
    }
  });
  state.unsubscribers = [];
  state.gradingInitialLoaded = false;
  state.knownPendingIds.clear();
  state.rtQueue = [];
  state.activeRtItemId = null;
}

function isTeacherEmail(email) {
  return String(email || "").toLowerCase().endsWith(TEACHER_EMAIL_DOMAIN);
}

// ==================== Firebase 登入與身分分流 ====================
async function handleGoogleLogin() {
  try {
    showLoading("正在連接 Google 帳號登入");
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    hideLoading();
    if (err.code === "auth/popup-closed-by-user") {
      showToast("已取消 Google 登入。", "info");
    } else if (err.code === "auth/popup-blocked") {
      showToast("瀏覽器封鎖了登入視窗，請允許彈出視窗後再試一次。", "warn");
    } else {
      console.error("登入錯誤：", err);
      showToast("登入失敗：" + (err.message || "請稍後再試"), "error");
    }
  }
}

async function handleLogout() {
  clearAllListeners();
  try {
    await signOut(auth);
  } catch (err) {
    console.error("登出失敗：", err);
  }
  state.authUser = null;
  state.profile = null;
  state.role = null;
  state.classes = [];
  state.users = [];
  state.exams = [];
  state.submissions = [];
  state.gradingQueue = [];
  state.selectedHistoryIds.clear();
  state.activeExamSession = null;
  closeModal("modal-realtime-grading");
  closeModal("modal-exam-detail");
  closeModal("modal-exam-editor");
  closeModal("modal-edit-student");
  closeModal("modal-edit-class");
  showView("view-login", false);
  showToast("您已安全登出。", "info");
}

function updateHeaderUI() {
  const nameEl = $("header-user-name");
  const badgeEl = $("header-role-badge");
  const bellEl = $("btn-nav-grading-bell");

  if (state.role === "teacher") {
    nameEl.textContent = state.profile?.name || state.authUser?.displayName || "老師";
    badgeEl.textContent = "教師";
    badgeEl.classList.add("is-teacher");
    bellEl.classList.remove("hidden");
  } else {
    nameEl.textContent = state.profile?.name || state.authUser?.displayName || "學生";
    badgeEl.textContent = "學生";
    badgeEl.classList.remove("is-teacher");
    bellEl.classList.add("hidden");
  }
}

onAuthStateChanged(auth, async (user) => {
  clearAllListeners();
  if (!user) {
    state.authUser = null;
    state.profile = null;
    state.role = null;
    hideLoading();
    showView("view-login", false);
    return;
  }

  state.authUser = user;
  const email = String(user.email || "").toLowerCase();
  state.role = isTeacherEmail(email) ? "teacher" : "student";

  showLoading("正在驗證帳號身分");
  try {
    const profileSnap = await get(ref(db, `users/${user.uid}`));
    const existingProfile = profileSnap.exists() ? profileSnap.val() : null;

    if (state.role === "teacher") {
      if (!existingProfile || existingProfile.role !== "teacher") {
        $("tea-reg-email").value = user.email || "";
        $("tea-reg-name").value = user.displayName || "";
        $("tea-reg-school").value = "";
        $("tea-reg-classes").value = "";
        hideLoading();
        showView("view-teacher-register", false);
      } else {
        state.profile = existingProfile;
        enterTeacherDashboard();
      }
    } else {
      if (!existingProfile) {
        await loadClassesOnce();
        populateStudentRegisterClasses();
        $("stu-reg-email").value = user.email || "";
        $("stu-reg-name").value = user.displayName || "";
        $("stu-reg-seat").value = "";
        hideLoading();
        showView("view-student-register", false);
      } else {
        state.profile = existingProfile;
        if (existingProfile.status === "approved") {
          enterStudentDashboard();
        } else {
          renderStudentPendingView(existingProfile);
          subscribeStudentStatus(user.uid);
          hideLoading();
          showView("view-student-pending", false);
        }
      }
    }
  } catch (err) {
    hideLoading();
    console.error("讀取帳號資料失敗：", err);
    showToast("讀取帳號資料失敗，請確認 Firebase Realtime Database 規則設定。", "error", 5000);
    showView("view-login", false);
  }
});

async function loadClassesOnce() {
  const snap = await get(ref(db, "classes"));
  const raw = snap.exists() ? snap.val() : {};
  const list = Object.entries(raw).map(([id, data]) => ({
    id,
    name: typeof data === "string" ? data : data.name || "",
    createdAt: data?.createdAt || 0
  }));
  state.classes = sortClassesByName(list.filter((c) => c.name));
}

function populateStudentRegisterClasses(selectedValue = "") {
  const select = $("stu-reg-class");
  const customInput = $("stu-reg-class-custom");
  select.innerHTML = `<option value="">請選擇班級</option>`;

  state.classes.forEach((cls) => {
    const opt = document.createElement("option");
    opt.value = cls.name;
    opt.textContent = `${cls.name} 班`;
    select.appendChild(opt);
  });

  const otherOpt = document.createElement("option");
  otherOpt.value = "__custom__";
  otherOpt.textContent = "其他（自行輸入班級）";
  select.appendChild(otherOpt);

  if (selectedValue) {
    const found = state.classes.some((c) => c.name === selectedValue);
    if (found) {
      select.value = selectedValue;
      customInput.classList.add("hidden");
      customInput.required = false;
    } else {
      select.value = "__custom__";
      customInput.classList.remove("hidden");
      customInput.required = true;
      customInput.value = selectedValue;
    }
  } else if (state.classes.length === 0) {
    select.value = "__custom__";
    customInput.classList.remove("hidden");
    customInput.required = true;
  } else {
    customInput.classList.add("hidden");
    customInput.required = false;
    customInput.value = "";
  }
}

// ==================== 初次註冊與審核流程 ====================
async function handleTeacherRegisterSubmit(e) {
  e.preventDefault();
  if (!state.authUser) return;

  const name = $("tea-reg-name").value.trim();
  const school = $("tea-reg-school").value.trim();
  const classesRaw = $("tea-reg-classes").value.trim();
  const classNames = parseClassListInput(classesRaw);

  if (!name || !school || classNames.length === 0) {
    showToast("請完整填寫姓名、服務學校與至少一個任教班級。", "warn");
    return;
  }

  showLoading("正在建立教師資料與班級清單");
  try {
    await loadClassesOnce();
    const existingNames = new Set(state.classes.map((c) => c.name));
    const updates = {};
    const now = Date.now();

    const teacherProfile = {
      uid: state.authUser.uid,
      role: "teacher",
      email: state.authUser.email,
      name,
      school,
      status: "approved",
      createdAt: now,
      updatedAt: now
    };
    updates[`users/${state.authUser.uid}`] = teacherProfile;

    classNames.forEach((clsName) => {
      if (!existingNames.has(clsName)) {
        const newClassKey = push(ref(db, "classes")).key;
        updates[`classes/${newClassKey}`] = {
          name: clsName,
          createdAt: now,
          createdBy: state.authUser.uid
        };
      }
    });

    await update(ref(db), updates);
    state.profile = teacherProfile;
    showToast("教師設定完成，已自動建立任教班級清單！", "success");
    enterTeacherDashboard();
  } catch (err) {
    hideLoading();
    console.error("教師註冊錯誤：", err);
    showToast("儲存教師資料失敗：" + err.message, "error");
  }
}

async function handleStudentRegisterSubmit(e) {
  e.preventDefault();
  if (!state.authUser) return;

  const name = $("stu-reg-name").value.trim();
  const classSelectVal = $("stu-reg-class").value;
  const className =
    classSelectVal === "__custom__" ? $("stu-reg-class-custom").value.trim() : classSelectVal.trim();
  const seat = Number($("stu-reg-seat").value);

  if (!name || !className || !seat || seat < 1 || seat > 60) {
    showToast("請填寫正確的姓名、班級與座號（1～60）。", "warn");
    return;
  }

  showLoading("正在送出註冊申請");
  try {
    const now = Date.now();
    const studentProfile = {
      uid: state.authUser.uid,
      role: "student",
      email: state.authUser.email,
      name,
      className,
      seat,
      status: "pending",
      createdAt: now,
      updatedAt: now
    };

    await set(ref(db, `users/${state.authUser.uid}`), studentProfile);
    state.profile = studentProfile;
    renderStudentPendingView(studentProfile);
    subscribeStudentStatus(state.authUser.uid);
    hideLoading();
    showView("view-student-pending", false);
    showToast("註冊申請已送出，請等待老師審核核准！", "success");
  } catch (err) {
    hideLoading();
    console.error("學生註冊錯誤：", err);
    showToast("送出申請失敗：" + err.message, "error");
  }
}

function renderStudentPendingView(profile) {
  const iconEl = $("pending-icon");
  const titleEl = $("pending-title");
  const descEl = $("pending-desc");
  const infoBox = $("pending-stu-info");
  const reapplyBtn = $("btn-reapply");

  if (profile.status === "rejected") {
    iconEl.className = "status-icon rejected";
    iconEl.innerHTML = `<i class="fa-solid fa-circle-xmark"></i>`;
    titleEl.textContent = "申請未通過審核";
    descEl.textContent = "老師已退回您的註冊資料。請確認姓名、班級與座號無誤後，點擊下方按鈕修改並重新申請。";
    reapplyBtn.classList.remove("hidden");
  } else {
    iconEl.className = "status-icon pending";
    iconEl.innerHTML = `<i class="fa-regular fa-hourglass-half"></i>`;
    titleEl.textContent = "等待老師審核中";
    descEl.textContent = "您的註冊申請已送出。請靜候國文老師於後台按「核准」，開通後重新進入即可開始使用測驗功能。";
    reapplyBtn.classList.add("hidden");
  }

  infoBox.innerHTML = `
    <span><strong>姓名：</strong>${escapeHtml(profile.name)}</span>
    <span><strong>班級：</strong>${escapeHtml(profile.className)} 班</span>
    <span><strong>座號：</strong>${escapeHtml(profile.seat)} 號</span>
    <span><strong>信箱：</strong>${escapeHtml(profile.email)}</span>
  `;
}

function subscribeStudentStatus(uid) {
  const unsub = onValue(ref(db, `users/${uid}`), (snap) => {
    if (!snap.exists()) return;
    const latest = snap.val();
    state.profile = latest;
    if (latest.status === "approved") {
      clearAllListeners();
      showToast("老師已核准您的帳號！歡迎進入日日讀成語。", "success");
      enterStudentDashboard();
    } else {
      renderStudentPendingView(latest);
    }
  });
  state.unsubscribers.push(unsub);
}

async function handleCheckApproval() {
  if (!state.authUser) return;
  showLoading("正在確認審核狀態");
  try {
    const snap = await get(ref(db, `users/${state.authUser.uid}`));
    hideLoading();
    if (!snap.exists()) {
      showToast("找不到您的申請資料，請重新填寫。", "warn");
      return;
    }
    const latest = snap.val();
    state.profile = latest;
    if (latest.status === "approved") {
      clearAllListeners();
      showToast("帳號已開通！", "success");
      enterStudentDashboard();
    } else if (latest.status === "rejected") {
      renderStudentPendingView(latest);
      showToast("申請已被退回，請修改資料後重新送出。", "warn");
    } else {
      renderStudentPendingView(latest);
      showToast("目前仍在等待老師審核中，請稍候再試。", "info");
    }
  } catch (err) {
    hideLoading();
    showToast("確認失敗：" + err.message, "error");
  }
}

async function handleReapplyStudent() {
  await loadClassesOnce();
  populateStudentRegisterClasses(state.profile?.className || "");
  $("stu-reg-email").value = state.authUser?.email || "";
  $("stu-reg-name").value = state.profile?.name || "";
  $("stu-reg-seat").value = state.profile?.seat || "";
  showView("view-student-register", false);
}
