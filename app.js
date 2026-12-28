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
      createdAt: state.profile?.createdAt || now,
      updatedAt: now
    };

    await set(ref(db, `users/${state.authUser.uid}`), studentProfile);
    state.profile = studentProfile;
    clearAllListeners();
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


// ==================== 學生端儀表板 ====================
function enterStudentDashboard() {
  clearAllListeners();
  updateHeaderUI();
  renderStudentProfile();
  showView("view-student-dashboard", true);

  let loadedFlags = { exams: false, submissions: false };
  const checkReady = () => {
    if (loadedFlags.exams && loadedFlags.submissions) {
      hideLoading();
    }
  };

  // 監聽自身帳號資料變動（如老師更動班級、座號或移除帳號）
  const unsubProfile = onValue(ref(db, `users/${state.authUser.uid}`), (snap) => {
    if (!snap.exists()) {
      clearAllListeners();
      showToast("您的學生帳號資料已被移除，請重新登入或洽詢老師。", "warn", 5000);
      handleLogout();
      return;
    }
    const latest = snap.val();
    state.profile = latest;
    if (latest.status !== "approved") {
      clearAllListeners();
      renderStudentPendingView(latest);
      subscribeStudentStatus(state.authUser.uid);
      showView("view-student-pending", false);
      return;
    }
    updateHeaderUI();
    renderStudentProfile();
    renderStudentOpenExams();
  });
  state.unsubscribers.push(unsubProfile);

  // 監聽考卷清單
  const unsubExams = onValue(
    ref(db, "exams"),
    (snap) => {
      const raw = snap.exists() ? snap.val() : {};
      state.exams = Object.entries(raw)
        .map(([id, data]) => ({
          ...data,
          id,
          targetClasses: toArray(data?.targetClasses),
          questions: toArray(data?.questions)
        }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      loadedFlags.exams = true;
      renderStudentOpenExams();
      checkReady();
    },
    (err) => {
      loadedFlags.exams = true;
      checkReady();
      console.error("讀取考卷失敗：", err);
      showToast("讀取測驗清單失敗：" + err.message, "error");
    }
  );
  state.unsubscribers.push(unsubExams);

  // 監聽作答紀錄（僅篩選本人紀錄）
  const unsubSubs = onValue(
    ref(db, "submissions"),
    (snap) => {
      const raw = snap.exists() ? snap.val() : {};
      state.submissions = Object.entries(raw)
        .map(([id, data]) => ({
          ...data,
          id,
          answers: toArray(data?.answers)
        }))
        .filter((s) => s.studentUid === state.authUser?.uid)
        .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));

      // 清理已不存在的選取項目
      const validIds = new Set(state.submissions.map((s) => s.id));
      Array.from(state.selectedHistoryIds).forEach((id) => {
        if (!validIds.has(id)) state.selectedHistoryIds.delete(id);
      });

      loadedFlags.submissions = true;
      renderStudentProfile();
      renderStudentOpenExams();
      renderStudentHistory();

      // 若詳情視窗正開啟，同步更新內容（例如老師剛批改完填充題）
      if (state.activeDetailSubmission && !$("modal-exam-detail").classList.contains("hidden")) {
        const updated = state.submissions.find((s) => s.id === state.activeDetailSubmission.id);
        if (updated) openExamDetailModal(updated);
      }
      checkReady();
    },
    (err) => {
      loadedFlags.submissions = true;
      checkReady();
      console.error("讀取作答紀錄失敗：", err);
      showToast("讀取作答紀錄失敗：" + err.message, "error");
    }
  );
  state.unsubscribers.push(unsubSubs);
}

function renderStudentProfile() {
  if (!state.profile) return;
  const name = state.profile.name || "學生";
  $("stu-avatar").textContent = name.charAt(0) || "讀";
  $("stu-card-name").textContent = name;
  $("stu-card-class").textContent = state.profile.className || "--";
  $("stu-card-seat").textContent = state.profile.seat || "--";

  const subs = state.submissions || [];
  $("stu-stat-count").textContent = String(subs.length);

  if (subs.length === 0) {
    $("stu-stat-avg").textContent = "--";
    $("stu-stat-best").textContent = "--";
  } else {
    const scores = subs.map((s) => Number(s.score) || 0);
    const avg = scores.reduce((sum, v) => sum + v, 0) / scores.length;
    const best = Math.max(...scores);
    $("stu-stat-avg").textContent = formatScore(avg);
    $("stu-stat-best").textContent = formatScore(best);
  }
}

function renderStudentOpenExams() {
  const container = $("stu-open-exams-list");
  if (!container || !state.profile) return;

  const myClass = state.profile.className;
  const openExams = state.exams.filter(
    (exam) => exam.isOpen && toArray(exam.targetClasses).includes(myClass)
  );

  if (openExams.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i class="fa-regular fa-bell-slash"></i>
        <p>目前沒有開放給 ${escapeHtml(myClass)} 班的成語測驗，請等待老師發佈。</p>
      </div>
    `;
    return;
  }

  container.innerHTML = openExams
    .map((exam) => {
      const qCount = exam.questions.length;
      const totalPts = exam.totalPoints || exam.questions.reduce((s, q) => s + (Number(q.points) || 0), 0);
      const myAttempts = state.submissions.filter((s) => s.examId === exam.id && !s.isRetry);
      const statusBadge =
        myAttempts.length > 0
          ? `<span class="badge badge-success"><i class="fa-solid fa-check"></i> 已作答 ${myAttempts.length} 次</span>`
          : `<span class="badge badge-accent"><i class="fa-solid fa-circle-dot"></i> 開放中</span>`;
      const btnText = myAttempts.length > 0 ? "再次作答" : "開始作答";

      return `
        <article class="exam-card">
          <div>
            <div class="exam-card-head">
              <h4 class="exam-card-title">${escapeHtml(exam.title)}</h4>
              ${statusBadge}
            </div>
            ${exam.description ? `<p class="exam-card-desc">${escapeHtml(exam.description)}</p>` : ""}
            <div class="exam-card-meta">
              <span><i class="fa-solid fa-list-ol"></i> 共 ${qCount} 題</span>
              <span><i class="fa-solid fa-star"></i> 滿分 ${formatScore(totalPts)} 分</span>
              ${
                myAttempts.length > 0
                  ? `<span><i class="fa-solid fa-award"></i> 最近得分 ${formatScore(myAttempts[0].score)} 分</span>`
                  : ""
              }
            </div>
          </div>
          <div class="exam-card-footer">
            <button type="button" class="btn btn-primary btn-sm" data-start-exam="${escapeHtml(exam.id)}">
              <i class="fa-solid fa-pen-nib"></i> ${btnText}
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderStudentHistory() {
  const tbody = $("stu-history-tbody");
  const emptyEl = $("stu-history-empty");
  if (!tbody || !emptyEl) return;

  if (state.submissions.length === 0) {
    tbody.innerHTML = "";
    emptyEl.classList.remove("hidden");
    $("stu-history-select-all").checked = false;
    $("stu-history-select-all").disabled = true;
    updateStudentHistorySelectionUI();
    return;
  }

  emptyEl.classList.add("hidden");
  $("stu-history-select-all").disabled = false;

  tbody.innerHTML = state.submissions
    .map((sub) => {
      const checked = state.selectedHistoryIds.has(sub.id);
      const total = Number(sub.totalPoints) || 100;
      const score = Number(sub.score) || 0;
      const isLow = total > 0 && score / total < 0.6;
      const pendingCount = Number(sub.pendingManualCount) || 0;
      const statusHtml =
        sub.gradingStatus === "pending_manual" || pendingCount > 0
          ? `<span class="badge badge-warn"><i class="fa-regular fa-clock"></i> 待師批改 (${pendingCount}題)</span>`
          : `<span class="badge badge-success"><i class="fa-solid fa-check"></i> 批改完成</span>`;
      const retryBadge = sub.isRetry
        ? `<span class="badge badge-accent" style="margin-left: 6px;">錯題重測</span>`
        : "";

      return `
        <tr class="${checked ? "row-selected" : ""}">
          <td style="text-align: center;">
            <input type="checkbox" class="stu-history-checkbox" data-sub-id="${escapeHtml(sub.id)}" ${
              checked ? "checked" : ""
            } aria-label="選取 ${escapeHtml(sub.examTitle)}" />
          </td>
          <td><strong>${escapeHtml(sub.examTitle)}</strong>${retryBadge}</td>
          <td>${escapeHtml(formatDateTime(sub.submittedAt))}</td>
          <td>
            <span class="score-pill ${isLow ? "is-low" : ""}">
              ${formatScore(score)}<span class="score-max"> / ${formatScore(total)}</span>
            </span>
          </td>
          <td>${statusHtml}</td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-ghost btn-sm" data-view-submission="${escapeHtml(sub.id)}">
              <i class="fa-regular fa-eye"></i> 詳情
            </button>
          </td>
        </tr>
      `;
    })
    .join("");

  updateStudentHistorySelectionUI();
}

function updateStudentHistorySelectionUI() {
  const count = state.selectedHistoryIds.size;
  const total = state.submissions.length;
  const hintEl = $("stu-selected-count");
  const detailBtn = $("btn-stu-view-detail");
  const retryBtn = $("btn-stu-wrong-retry");
  const selectAllEl = $("stu-history-select-all");

  if (count > 0) {
    hintEl.textContent = `已選取 ${count} 筆`;
    hintEl.classList.remove("hidden");
  } else {
    hintEl.classList.add("hidden");
  }

  detailBtn.disabled = count !== 1;
  retryBtn.disabled = count < 1;

  if (total > 0) {
    selectAllEl.checked = count === total;
    selectAllEl.indeterminate = count > 0 && count < total;
  } else {
    selectAllEl.checked = false;
    selectAllEl.indeterminate = false;
  }
}

function handleStudentViewSelectedDetail() {
  if (state.selectedHistoryIds.size !== 1) {
    showToast("請先勾選「單次」測驗紀錄以查看詳情或匯出 PDF。", "info");
    return;
  }
  const [subId] = Array.from(state.selectedHistoryIds);
  const sub = state.submissions.find((s) => s.id === subId);
  if (sub) openExamDetailModal(sub);
}

function handleStudentWrongRetry() {
  if (state.selectedHistoryIds.size === 0) {
    showToast("請先勾選至少一次測驗紀錄。", "warn");
    return;
  }

  const selectedSubs = state.submissions.filter((s) => state.selectedHistoryIds.has(s.id));
  const seenKeys = new Set();
  const wrongQuestions = [];

  selectedSubs.forEach((sub) => {
    toArray(sub.answers).forEach((ans) => {
      if (ans.status === "wrong" || ans.status === "partial") {
        const key = `${ans.type}|${normalizeText(ans.prompt)}|${normalizeText(ans.correctAnswer)}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          wrongQuestions.push({
            id: `retry_${wrongQuestions.length + 1}_${Date.now()}`,
            type: ans.type || "fill",
            prompt: ans.prompt || "",
            options: toArray(ans.options),
            answer: ans.correctAnswer || "",
            points: Number(ans.maxPoints) || 10
          });
        }
      }
    });
  });

  if (wrongQuestions.length === 0) {
    showToast("所選測驗中沒有錯題（或尚在等待老師批改），太棒了！", "success");
    return;
  }

  const totalPoints = roundScore(wrongQuestions.reduce((sum, q) => sum + (Number(q.points) || 0), 0));
  const virtualExam = {
    id: `retry_${Date.now()}`,
    title: `專屬錯題重測（共 ${wrongQuestions.length} 題）`,
    description: `自動彙整自已選取的 ${selectedSubs.length} 份測驗錯題，重新練習以加深成語記憶。`,
    questions: wrongQuestions,
    totalPoints
  };

  startExam(virtualExam, true);
}

// ==================== 學生作答與交卷批改 ====================
function startExam(exam, isRetry = false) {
  const questions = toArray(exam.questions);
  if (questions.length === 0) {
    showToast("這份考卷目前沒有題目，請聯繫老師。", "warn");
    return;
  }

  const totalPoints = roundScore(
    exam.totalPoints || questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0)
  );
  state.activeExamSession = {
    exam: { ...exam, questions, totalPoints },
    isRetry
  };

  const modeBadge = $("exam-take-mode-badge");
  modeBadge.textContent = isRetry ? "專屬錯題重測" : "正式成語測驗";
  modeBadge.className = isRetry ? "badge badge-warn" : "badge badge-accent";

  $("exam-take-title").textContent = exam.title || "成語測驗";
  $("exam-take-desc").textContent = exam.description || "請仔細閱讀題目並作答，完成後點擊下方「確認交卷」。";
  $("exam-take-total-points").textContent = formatScore(totalPoints);
  $("exam-take-q-count").textContent = String(questions.length);

  const container = $("exam-questions-container");
  const letters = ["A", "B", "C", "D"];

  container.innerHTML = questions
    .map((q, idx) => {
      const qTypeLabel = q.type === "mc" ? "選擇題" : "填充題";
      let inputHtml = "";

      if (q.type === "mc") {
        const opts = toArray(q.options);
        inputHtml = `
          <div class="option-list">
            ${opts
              .map((optText, optIdx) => {
                const letter = letters[optIdx] || String.fromCharCode(65 + optIdx);
                return `
                  <label class="option-label">
                    <input type="radio" name="exam_q_${idx}" value="${letter}" />
                    <span><strong>(${letter})</strong> ${escapeHtml(optText)}</span>
                  </label>
                `;
              })
              .join("")}
          </div>
        `;
      } else {
        inputHtml = `
          <input
            type="text"
            class="fill-input"
            name="exam_q_${idx}"
            placeholder="請輸入成語或正確答案"
            autocomplete="off"
          />
        `;
      }

      return `
        <div class="question-card" data-q-index="${idx}">
          <div class="question-header">
            <span class="question-num">
              <span>第 ${idx + 1} 題</span>
              <span class="badge badge-muted">${qTypeLabel}</span>
            </span>
            <span class="question-points">${formatScore(q.points)} 分</span>
          </div>
          <div class="question-prompt">${escapeHtml(q.prompt)}</div>
          ${inputHtml}
        </div>
      `;
    })
    .join("");

  showView("view-student-exam", true);
}

function handleExamCancel() {
  if (state.activeExamSession) {
    const ok = window.confirm("確定要離開作答畫面嗎？目前填寫的答案將不會儲存。");
    if (!ok) return;
  }
  state.activeExamSession = null;
  showView("view-student-dashboard", true);
}

async function handleExamSubmit(e) {
  e.preventDefault();
  if (!state.activeExamSession || !state.authUser || !state.profile) return;

  const { exam, isRetry } = state.activeExamSession;
  const form = $("form-student-exam");
  const questions = exam.questions;

  const rawAnswers = questions.map((q, idx) => {
    if (q.type === "mc") {
      const checked = form.querySelector(`input[name="exam_q_${idx}"]:checked`);
      return checked ? checked.value : "";
    }
    const input = form.querySelector(`input[name="exam_q_${idx}"]`);
    return input ? input.value.trim() : "";
  });

  const unansweredCount = rawAnswers.filter((v) => !v).length;
  if (unansweredCount > 0) {
    const ok = window.confirm(`尚有 ${unansweredCount} 題尚未作答，確定要直接交卷嗎？`);
    if (!ok) return;
  }

  showLoading("正在批改考卷並同步成績");
  try {
    const now = Date.now();
    const subKey = push(ref(db, "submissions")).key;
    const updates = {};

    let totalEarned = 0;
    let pendingManualCount = 0;
    const gradedAnswers = [];

    questions.forEach((q, idx) => {
      const studentAnswer = rawAnswers[idx];
      const maxPoints = roundScore(Number(q.points) || 0);
      const standardAnswer = String(q.answer || "").trim();
      const qId = q.id || `q_${idx}`;

      let earnedPoints = 0;
      let status = "wrong";
      let manualReviewed = false;

      if (q.type === "mc") {
        if (normalizeText(studentAnswer) === normalizeText(standardAnswer)) {
          earnedPoints = maxPoints;
          status = "correct";
        }
      } else {
        if (isFillAnswerMatch(studentAnswer, standardAnswer)) {
          earnedPoints = maxPoints;
          status = "correct";
        } else if (!normalizeText(studentAnswer)) {
          earnedPoints = 0;
          status = "wrong";
        } else {
          // 學生有填寫內容但與標準答案不完全相符，送入教師手動批改佇列
          earnedPoints = 0;
          status = "pending";
          pendingManualCount += 1;

          const queueKey = push(ref(db, "gradingQueue")).key;
          updates[`gradingQueue/${queueKey}`] = {
            id: queueKey,
            submissionId: subKey,
            questionId: qId,
            questionIndex: idx,
            examId: exam.id,
            examTitle: exam.title,
            studentUid: state.authUser.uid,
            studentName: state.profile.name,
            studentClass: state.profile.className,
            studentSeat: state.profile.seat,
            prompt: q.prompt,
            correctAnswer: standardAnswer,
            studentAnswer,
            maxPoints,
            earnedPoints: 0,
            status: "pending",
            createdAt: now
          };
        }
      }

      totalEarned = roundScore(totalEarned + earnedPoints);
      gradedAnswers.push({
        questionId: qId,
        type: q.type,
        prompt: q.prompt,
        options: q.type === "mc" ? toArray(q.options) : [],
        correctAnswer: standardAnswer,
        studentAnswer,
        maxPoints,
        earnedPoints,
        status,
        manualReviewed
      });
    });

    const submissionRecord = {
      id: subKey,
      examId: exam.id,
      examTitle: exam.title,
      isRetry: Boolean(isRetry),
      studentUid: state.authUser.uid,
      studentName: state.profile.name,
      studentClass: state.profile.className,
      studentSeat: state.profile.seat,
      submittedAt: now,
      score: totalEarned,
      totalPoints: exam.totalPoints,
      gradingStatus: pendingManualCount > 0 ? "pending_manual" : "completed",
      pendingManualCount,
      answers: gradedAnswers
    };

    updates[`submissions/${subKey}`] = submissionRecord;
    await update(ref(db), updates);

    state.activeExamSession = null;
    hideLoading();
    showView("view-student-dashboard", true);

    if (pendingManualCount > 0) {
      showToast(
        `交卷成功！目前得分 ${formatScore(totalEarned)} 分，另有 ${pendingManualCount} 題填充題已送交老師覆核。`,
        "info",
        4800
      );
    } else {
      showToast(`交卷完成！本次得分 ${formatScore(totalEarned)} / ${formatScore(exam.totalPoints)} 分`, "success");
    }

    openExamDetailModal(submissionRecord);
  } catch (err) {
    hideLoading();
    console.error("交卷失敗：", err);
    showToast("交卷儲存失敗：" + err.message, "error");
  }
}

// ==================== 教師端儀表板與即時監聽 ====================
function enterTeacherDashboard() {
  clearAllListeners();
  updateHeaderUI();

  $("tea-welcome-title").textContent = `${state.profile?.name || "老師"}・教師管理後台`;
  const schoolPrefix = state.profile?.school ? `${state.profile.school}｜` : "";
  $("tea-welcome-sub").textContent = `${schoolPrefix}管理班級名單、出題派卷與即時批改填充題。`;

  switchTeacherTab(state.currentTeacherTab || "students");
  showView("view-teacher-dashboard", true);

  const loaded = { classes: false, users: false, exams: false, submissions: false, grading: false };
  const checkReady = () => {
    if (loaded.classes && loaded.users && loaded.exams && loaded.submissions && loaded.grading) {
      hideLoading();
    }
  };

  // 1. 監聽班級清單
  state.unsubscribers.push(
    onValue(
      ref(db, "classes"),
      (snap) => {
        const raw = snap.exists() ? snap.val() : {};
        const list = Object.entries(raw).map(([id, data]) => ({
          id,
          name: typeof data === "string" ? data : data?.name || "",
          createdAt: data?.createdAt || 0
        }));
        state.classes = sortClassesByName(list.filter((c) => c.name));
        loaded.classes = true;
        renderTeacherClassChips();
        refreshTeacherClassDropdowns();
        checkReady();
      },
      (err) => {
        loaded.classes = true;
        checkReady();
        console.error("監聽班級失敗：", err);
      }
    )
  );

  // 2. 監聽使用者（學生名單與審核狀態）
  state.unsubscribers.push(
    onValue(
      ref(db, "users"),
      (snap) => {
        const raw = snap.exists() ? snap.val() : {};
        state.users = Object.entries(raw).map(([uid, data]) => ({ ...data, uid }));
        loaded.users = true;
        updateTeacherBadges();
        renderTeacherPendingStudents();
        renderTeacherApprovedStudents();
        populateStatsStudentSelect();
        renderTeacherStudentStats();
        checkReady();
      },
      (err) => {
        loaded.users = true;
        checkReady();
        console.error("監聽使用者失敗：", err);
      }
    )
  );

  // 3. 監聽考卷
  state.unsubscribers.push(
    onValue(
      ref(db, "exams"),
      (snap) => {
        const raw = snap.exists() ? snap.val() : {};
        state.exams = Object.entries(raw)
          .map(([id, data]) => ({
            ...data,
            id,
            targetClasses: toArray(data?.targetClasses),
            questions: toArray(data?.questions)
          }))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        loaded.exams = true;
        renderTeacherExams();
        refreshStatsExamDropdown();
        renderTeacherClassStats();
        checkReady();
      },
      (err) => {
        loaded.exams = true;
        checkReady();
        console.error("監聽考卷失敗：", err);
      }
    )
  );

  // 4. 監聽所有作答紀錄
  state.unsubscribers.push(
    onValue(
      ref(db, "submissions"),
      (snap) => {
        const raw = snap.exists() ? snap.val() : {};
        state.submissions = Object.entries(raw)
          .map(([id, data]) => ({
            ...data,
            id,
            answers: toArray(data?.answers)
          }))
          .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
        loaded.submissions = true;
        renderTeacherExams();
        renderTeacherStats();

        if (state.activeDetailSubmission && !$("modal-exam-detail").classList.contains("hidden")) {
          const updated = state.submissions.find((s) => s.id === state.activeDetailSubmission.id);
          if (updated) openExamDetailModal(updated);
        }
        checkReady();
      },
      (err) => {
        loaded.submissions = true;
        checkReady();
        console.error("監聽成績失敗：", err);
      }
    )
  );

  // 5. 監聽填充題待批改佇列
  state.unsubscribers.push(
    onValue(
      ref(db, "gradingQueue"),
      (snap) => {
        const raw = snap.exists() ? snap.val() : {};
        const list = Object.entries(raw)
          .map(([id, data]) => ({ ...data, id }))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        state.gradingQueue = list;
        loaded.grading = true;
        updateTeacherBadges();
        renderTeacherGradingList();
        handleIncomingGradingItems(list);
        checkReady();
      },
      (err) => {
        loaded.grading = true;
        checkReady();
        console.error("監聽待批改項目失敗：", err);
      }
    )
  );
}

function switchTeacherTab(tabName) {
  state.currentTeacherTab = tabName;
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  });

  ["students", "stats", "exams", "grading"].forEach((name) => {
    const panel = $(`teacher-tab-${name}`);
    if (panel) panel.classList.toggle("hidden", name !== tabName);
  });
}

function updateTeacherBadges() {
  const pendingStudents = state.users.filter((u) => u.role === "student" && u.status === "pending").length;
  const pendingGrading = state.gradingQueue.filter((g) => g.status === "pending").length;

  const stuBadge = $("tab-badge-pending");
  if (stuBadge) {
    stuBadge.textContent = String(pendingStudents);
    stuBadge.classList.toggle("hidden", pendingStudents === 0);
  }

  const gradeBadge = $("tab-badge-grading");
  if (gradeBadge) {
    gradeBadge.textContent = String(pendingGrading);
    gradeBadge.classList.toggle("hidden", pendingGrading === 0);
  }

  const bellBadge = $("nav-grading-badge");
  if (bellBadge) {
    bellBadge.textContent = String(pendingGrading);
    bellBadge.classList.toggle("hidden", pendingGrading === 0);
  }
}

function refreshTeacherClassDropdowns() {
  const selectIds = [
    { id: "tea-filter-student-class", allLabel: "全部班級" },
    { id: "tea-stats-class-select", allLabel: "全部班級" },
    { id: "tea-stats-stu-class-select", allLabel: "篩選班級" }
  ];

  selectIds.forEach(({ id, allLabel }) => {
    const el = $(id);
    if (!el) return;
    const prev = el.value || "ALL";
    el.innerHTML = `<option value="ALL">${allLabel}</option>`;
    state.classes.forEach((cls) => {
      const opt = document.createElement("option");
      opt.value = cls.name;
      opt.textContent = `${cls.name} 班`;
      el.appendChild(opt);
    });
    if (prev === "ALL" || state.classes.some((c) => c.name === prev)) {
      el.value = prev;
    } else {
      el.value = "ALL";
    }
  });

  populateStatsStudentSelect();
  renderTeacherApprovedStudents();
  renderTeacherClassStats();
}

function refreshStatsExamDropdown() {
  const el = $("tea-stats-exam-select");
  if (!el) return;
  const prev = el.value || "ALL";
  el.innerHTML = `<option value="ALL">全部測驗</option>`;
  state.exams.forEach((exam) => {
    const opt = document.createElement("option");
    opt.value = exam.id;
    opt.textContent = exam.title;
    el.appendChild(opt);
  });
  if (prev === "ALL" || state.exams.some((e) => e.id === prev)) {
    el.value = prev;
  } else {
    el.value = "ALL";
  }
}

// ==================== 教師分頁 1：帳號審核與學生資料維護 ====================
function renderTeacherPendingStudents() {
  const container = $("tea-pending-list");
  if (!container) return;

  const pending = sortStudents(state.users.filter((u) => u.role === "student" && u.status === "pending"));
  if (pending.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i class="fa-regular fa-circle-check"></i>
        <p>目前沒有待審核的新註冊學生。</p>
      </div>
    `;
    return;
  }

  container.innerHTML = pending
    .map(
      (stu) => `
      <div class="pending-card">
        <div class="pending-card-info">
          <h4>${escapeHtml(stu.name)} <span class="tag">${escapeHtml(stu.className)} 班 ${escapeHtml(stu.seat)} 號</span></h4>
          <p>${escapeHtml(stu.email)}</p>
        </div>
        <div class="pending-card-actions">
          <button type="button" class="btn btn-danger btn-sm" data-reject-stu="${escapeHtml(stu.uid)}">
            <i class="fa-solid fa-xmark"></i> 退回
          </button>
          <button type="button" class="btn btn-success btn-sm" data-approve-stu="${escapeHtml(stu.uid)}">
            <i class="fa-solid fa-check"></i> 核准開通
          </button>
        </div>
      </div>
    `
    )
    .join("");
}

async function handleApproveStudent(uid) {
  const stu = state.users.find((u) => u.uid === uid);
  if (!stu) return;
  try {
    const updates = {};
    updates[`users/${uid}/status`] = "approved";
    updates[`users/${uid}/updatedAt`] = Date.now();

    // 若學生填寫了新班級，順手補入班級清單
    if (stu.className && !state.classes.some((c) => c.name === stu.className)) {
      const clsKey = push(ref(db, "classes")).key;
      updates[`classes/${clsKey}`] = {
        name: stu.className,
        createdAt: Date.now(),
        createdBy: state.authUser.uid
      };
    }

    await update(ref(db), updates);
    showToast(`已核准 ${stu.className} 班 ${stu.name} 的帳號！`, "success");
  } catch (err) {
    console.error("核准失敗：", err);
    showToast("核准失敗：" + err.message, "error");
  }
}

async function handleRejectStudent(uid) {
  const stu = state.users.find((u) => u.uid === uid);
  if (!stu) return;
  if (!window.confirm(`確定要退回「${stu.className} 班 ${stu.name}」的註冊申請嗎？`)) return;
  try {
    await update(ref(db, `users/${uid}`), {
      status: "rejected",
      updatedAt: Date.now()
    });
    showToast(`已退回 ${stu.name} 的註冊申請。`, "info");
  } catch (err) {
    console.error("退回失敗：", err);
    showToast("退回失敗：" + err.message, "error");
  }
}

function renderTeacherApprovedStudents() {
  const tbody = $("tea-students-tbody");
  const emptyEl = $("tea-students-empty");
  if (!tbody || !emptyEl) return;

  const filterClass = $("tea-filter-student-class")?.value || "ALL";
  const keyword = normalizeText($("tea-search-student")?.value || "");

  const students = sortStudents(
    state.users.filter((u) => {
      if (u.role !== "student" || u.status !== "approved") return false;
      if (filterClass !== "ALL" && u.className !== filterClass) return false;
      if (keyword) {
        const hay = normalizeText(`${u.name} ${u.seat} ${u.className} ${u.email}`);
        if (!hay.includes(keyword)) return false;
      }
      return true;
    })
  );

  if (students.length === 0) {
    tbody.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

  emptyEl.classList.add("hidden");
  tbody.innerHTML = students
    .map(
      (stu) => `
      <tr>
        <td><span class="tag">${escapeHtml(stu.className)} 班</span></td>
        <td>${escapeHtml(stu.seat)} 號</td>
        <td><strong>${escapeHtml(stu.name)}</strong></td>
        <td class="muted">${escapeHtml(stu.email)}</td>
        <td style="text-align: right; white-space: nowrap;">
          <button type="button" class="btn btn-ghost btn-sm" data-edit-stu="${escapeHtml(stu.uid)}">
            <i class="fa-solid fa-pen"></i> 維護
          </button>
          <button type="button" class="btn btn-danger btn-sm" data-delete-stu="${escapeHtml(stu.uid)}">
            <i class="fa-regular fa-trash-can"></i> 移除
          </button>
        </td>
      </tr>
    `
    )
    .join("");
}

function openEditStudentModal(uid) {
  const stu = state.users.find((u) => u.uid === uid);
  if (!stu) return;

  $("edit-stu-uid").value = stu.uid;
  $("edit-stu-name").value = stu.name || "";
  $("edit-stu-seat").value = stu.seat || "";

  const classSelect = $("edit-stu-class");
  const classNames = state.classes.map((c) => c.name);
  if (stu.className && !classNames.includes(stu.className)) {
    classNames.push(stu.className);
  }
  classSelect.innerHTML = classNames
    .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)} 班</option>`)
    .join("");
  classSelect.value = stu.className || "";

  openModal("modal-edit-student");
}

async function handleEditStudentSubmit(e) {
  e.preventDefault();
  const uid = $("edit-stu-uid").value;
  const name = $("edit-stu-name").value.trim();
  const className = $("edit-stu-class").value.trim();
  const seat = Number($("edit-stu-seat").value);

  if (!uid || !name || !className || !seat || seat < 1 || seat > 60) {
    showToast("請輸入正確的學生姓名、班級與座號。", "warn");
    return;
  }

  showLoading("正在更新學生資料");
  try {
    const updates = {};
    updates[`users/${uid}/name`] = name;
    updates[`users/${uid}/className`] = className;
    updates[`users/${uid}/seat`] = seat;
    updates[`users/${uid}/updatedAt`] = Date.now();

    // 同步更新該學生的歷次作答與待批改資料中的顯示資訊
    state.submissions
      .filter((s) => s.studentUid === uid)
      .forEach((s) => {
        updates[`submissions/${s.id}/studentName`] = name;
        updates[`submissions/${s.id}/studentClass`] = className;
        updates[`submissions/${s.id}/studentSeat`] = seat;
      });
    state.gradingQueue
      .filter((g) => g.studentUid === uid)
      .forEach((g) => {
        updates[`gradingQueue/${g.id}/studentName`] = name;
        updates[`gradingQueue/${g.id}/studentClass`] = className;
        updates[`gradingQueue/${g.id}/studentSeat`] = seat;
      });

    await update(ref(db), updates);
    hideLoading();
    closeModal("modal-edit-student");
    showToast("學生資料已更新！", "success");
  } catch (err) {
    hideLoading();
    console.error("更新學生失敗：", err);
    showToast("更新失敗：" + err.message, "error");
  }
}

async function handleDeleteStudent(uid) {
  const stu = state.users.find((u) => u.uid === uid);
  if (!stu) return;
  if (!window.confirm(`確定要移除學生「${stu.className} 班 ${stu.seat} 號 ${stu.name}」的帳號資料嗎？`)) return;

  try {
    await remove(ref(db, `users/${uid}`));
    showToast(`已移除學生 ${stu.name}。`, "info");
  } catch (err) {
    console.error("移除學生失敗：", err);
    showToast("移除失敗：" + err.message, "error");
  }
}

// ==================== 教師分頁 2：班級管理與成績統計 ====================
function renderTeacherClassChips() {
  const container = $("tea-class-chips");
  if (!container) return;

  if (state.classes.length === 0) {
    container.innerHTML = `<p class="muted">尚未建立班級，請於上方輸入並新增班級。</p>`;
    return;
  }

  container.innerHTML = state.classes
    .map(
      (cls) => `
      <span class="class-chip">
        <span>${escapeHtml(cls.name)} 班</span>
        <button type="button" class="chip-action-btn" data-edit-class="${escapeHtml(cls.name)}" title="修改班級名稱" aria-label="修改 ${escapeHtml(cls.name)} 班">
          <i class="fa-solid fa-pen"></i>
        </button>
        <button type="button" class="chip-delete-btn" data-delete-class-id="${escapeHtml(cls.id)}" data-delete-class-name="${escapeHtml(cls.name)}" title="移除班級" aria-label="移除 ${escapeHtml(cls.name)} 班">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </span>
    `
    )
    .join("");
}

async function handleAddClass() {
  const input = $("tea-new-class-input");
  const names = parseClassListInput(input.value);
  if (names.length === 0) {
    showToast("請輸入欲新增的班級名稱（如：901）。", "warn");
    return;
  }

  const existing = new Set(state.classes.map((c) => c.name));
  const toAdd = names.filter((n) => !existing.has(n));
  if (toAdd.length === 0) {
    showToast("輸入的班級名稱皆已存在。", "info");
    return;
  }

  try {
    const updates = {};
    const now = Date.now();
    toAdd.forEach((clsName) => {
      const key = push(ref(db, "classes")).key;
      updates[`classes/${key}`] = {
        name: clsName,
        createdAt: now,
        createdBy: state.authUser.uid
      };
    });
    await update(ref(db), updates);
    input.value = "";
    showToast(`已新增班級：${toAdd.join("、")}`, "success");
  } catch (err) {
    console.error("新增班級失敗：", err);
    showToast("新增班級失敗：" + err.message, "error");
  }
}

function openEditClassModal(oldName) {
  $("edit-class-old-name").value = oldName;
  $("edit-class-new-name").value = oldName;
  openModal("modal-edit-class");
}

async function handleEditClassSubmit(e) {
  e.preventDefault();
  const oldName = $("edit-class-old-name").value.trim();
  const newName = $("edit-class-new-name").value.trim();

  if (!newName) {
    showToast("請輸入新的班級名稱。", "warn");
    return;
  }
  if (newName === oldName) {
    closeModal("modal-edit-class");
    return;
  }
  if (state.classes.some((c) => c.name === newName)) {
    showToast(`班級「${newName}」已存在，請使用其他名稱。`, "warn");
    return;
  }

  showLoading("正在同步更新班級名稱");
  try {
    const updates = {};
    state.classes
      .filter((c) => c.name === oldName)
      .forEach((c) => {
        updates[`classes/${c.id}/name`] = newName;
      });

    state.users
      .filter((u) => u.className === oldName)
      .forEach((u) => {
        updates[`users/${u.uid}/className`] = newName;
      });

    state.exams.forEach((exam) => {
      const targets = toArray(exam.targetClasses);
      if (targets.includes(oldName)) {
        const updatedTargets = Array.from(new Set(targets.map((t) => (t === oldName ? newName : t))));
        updates[`exams/${exam.id}/targetClasses`] = updatedTargets;
      }
    });

    state.submissions
      .filter((s) => s.studentClass === oldName)
      .forEach((s) => {
        updates[`submissions/${s.id}/studentClass`] = newName;
      });

    state.gradingQueue
      .filter((g) => g.studentClass === oldName)
      .forEach((g) => {
        updates[`gradingQueue/${g.id}/studentClass`] = newName;
      });

    await update(ref(db), updates);
    hideLoading();
    closeModal("modal-edit-class");
    showToast(`已將「${oldName} 班」更新為「${newName} 班」！`, "success");
  } catch (err) {
    hideLoading();
    console.error("修改班級失敗：", err);
    showToast("修改班級失敗：" + err.message, "error");
  }
}

async function handleDeleteClass(clsId, clsName) {
  const affectedCount = state.users.filter((u) => u.role === "student" && u.className === clsName).length;
  const msg =
    affectedCount > 0
      ? `確定要從清單中移除「${clsName} 班」嗎？目前仍有 ${affectedCount} 位學生隸屬該班（學生帳號本身不會被刪除）。`
      : `確定要移除「${clsName} 班」嗎？`;
  if (!window.confirm(msg)) return;

  try {
    await remove(ref(db, `classes/${clsId}`));
    showToast(`已移除班級「${clsName}」。`, "info");
  } catch (err) {
    console.error("刪除班級失敗：", err);
    showToast("刪除班級失敗：" + err.message, "error");
  }
}

function switchStatsMode(mode) {
  state.statsMode = mode;
  $("btn-stats-mode-class").classList.toggle("active", mode === "class");
  $("btn-stats-mode-student").classList.toggle("active", mode === "student");
  $("tea-stats-class-panel").classList.toggle("hidden", mode !== "class");
  $("tea-stats-student-panel").classList.toggle("hidden", mode !== "student");
  renderTeacherStats();
}

function renderTeacherStats() {
  renderTeacherClassStats();
  renderTeacherStudentStats();
}

function renderTeacherClassStats() {
  const tbody = $("tea-stats-class-tbody");
  const emptyEl = $("tea-stats-class-empty");
  if (!tbody || !emptyEl) return;

  const classFilter = $("tea-stats-class-select")?.value || "ALL";
  const examFilter = $("tea-stats-exam-select")?.value || "ALL";

  const filtered = state.submissions.filter((sub) => {
    if (classFilter !== "ALL" && sub.studentClass !== classFilter) return false;
    if (examFilter !== "ALL" && sub.examId !== examFilter) return false;
    return true;
  });

  $("kpi-class-count").textContent = String(filtered.length);
  if (filtered.length === 0) {
    $("kpi-class-avg").textContent = "--";
    $("kpi-class-max").textContent = "--";
    $("kpi-class-min").textContent = "--";
    tbody.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

  const scores = filtered.map((s) => Number(s.score) || 0);
  const avg = scores.reduce((sum, v) => sum + v, 0) / scores.length;
  $("kpi-class-avg").textContent = formatScore(avg);
  $("kpi-class-max").textContent = formatScore(Math.max(...scores));
  $("kpi-class-min").textContent = formatScore(Math.min(...scores));

  emptyEl.classList.add("hidden");
  tbody.innerHTML = filtered
    .map((sub) => {
      const total = Number(sub.totalPoints) || 100;
      const score = Number(sub.score) || 0;
      const isLow = total > 0 && score / total < 0.6;
      const retryTag = sub.isRetry ? ` <span class="badge badge-accent">錯題重測</span>` : "";
      return `
        <tr>
          <td><span class="tag">${escapeHtml(sub.studentClass)} 班</span></td>
          <td>${escapeHtml(sub.studentSeat)} 號</td>
          <td><strong>${escapeHtml(sub.studentName)}</strong></td>
          <td>${escapeHtml(sub.examTitle)}${retryTag}</td>
          <td>
            <span class="score-pill ${isLow ? "is-low" : ""}">
              ${formatScore(score)}<span class="score-max"> / ${formatScore(total)}</span>
            </span>
          </td>
          <td>${escapeHtml(formatDateTime(sub.submittedAt))}</td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-ghost btn-sm" data-view-submission="${escapeHtml(sub.id)}">
              <i class="fa-regular fa-eye"></i> 詳情
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function populateStatsStudentSelect() {
  const stuSelect = $("tea-stats-stu-select");
  if (!stuSelect) return;

  const classFilter = $("tea-stats-stu-class-select")?.value || "ALL";
  const prev = stuSelect.value;

  const students = sortStudents(
    state.users.filter((u) => {
      if (u.role !== "student" || u.status !== "approved") return false;
      if (classFilter !== "ALL" && u.className !== classFilter) return false;
      return true;
    })
  );

  stuSelect.innerHTML = `<option value="">請選擇學生</option>`;
  students.forEach((stu) => {
    const opt = document.createElement("option");
    opt.value = stu.uid;
    opt.textContent = `${stu.className} 班 ${stu.seat} 號 ${stu.name}`;
    stuSelect.appendChild(opt);
  });

  if (prev && students.some((s) => s.uid === prev)) {
    stuSelect.value = prev;
  } else {
    stuSelect.value = "";
  }
}

function renderTeacherStudentStats() {
  const tbody = $("tea-stats-stu-tbody");
  const emptyEl = $("tea-stats-stu-empty");
  const selectedUid = $("tea-stats-stu-select")?.value || "";
  if (!tbody || !emptyEl) return;

  if (!selectedUid) {
    $("kpi-stu-count").textContent = "0";
    $("kpi-stu-avg").textContent = "--";
    $("kpi-stu-max").textContent = "--";
    $("kpi-stu-min").textContent = "--";
    tbody.innerHTML = "";
    emptyEl.querySelector("p").textContent = "請先選擇一位學生以檢視其歷次成語測驗表現。";
    emptyEl.classList.remove("hidden");
    return;
  }

  const subs = state.submissions.filter((s) => s.studentUid === selectedUid);
  $("kpi-stu-count").textContent = String(subs.length);

  if (subs.length === 0) {
    $("kpi-stu-avg").textContent = "--";
    $("kpi-stu-max").textContent = "--";
    $("kpi-stu-min").textContent = "--";
    tbody.innerHTML = "";
    emptyEl.querySelector("p").textContent = "這位學生目前尚無測驗作答紀錄。";
    emptyEl.classList.remove("hidden");
    return;
  }

  const scores = subs.map((s) => Number(s.score) || 0);
  const avg = scores.reduce((sum, v) => sum + v, 0) / scores.length;
  $("kpi-stu-avg").textContent = formatScore(avg);
  $("kpi-stu-max").textContent = formatScore(Math.max(...scores));
  $("kpi-stu-min").textContent = formatScore(Math.min(...scores));

  emptyEl.classList.add("hidden");
  tbody.innerHTML = subs
    .map((sub) => {
      const total = Number(sub.totalPoints) || 100;
      const score = Number(sub.score) || 0;
      const isLow = total > 0 && score / total < 0.6;
      const pendingCount = Number(sub.pendingManualCount) || 0;
      const statusHtml =
        sub.gradingStatus === "pending_manual" || pendingCount > 0
          ? `<span class="badge badge-warn">待批改 (${pendingCount}題)</span>`
          : `<span class="badge badge-success">批改完成</span>`;
      const retryTag = sub.isRetry ? ` <span class="badge badge-accent">錯題重測</span>` : "";

      return `
        <tr>
          <td><strong>${escapeHtml(sub.examTitle)}</strong>${retryTag}</td>
          <td>${escapeHtml(formatDateTime(sub.submittedAt))}</td>
          <td>
            <span class="score-pill ${isLow ? "is-low" : ""}">
              ${formatScore(score)}<span class="score-max"> / ${formatScore(total)}</span>
            </span>
          </td>
          <td>${statusHtml}</td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-ghost btn-sm" data-view-submission="${escapeHtml(sub.id)}">
              <i class="fa-regular fa-eye"></i> 查看詳情
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

// ==================== 教師分頁 3：出題與考卷管理 ====================
function renderTeacherExams() {
  const container = $("tea-exams-list");
  if (!container) return;

  if (state.exams.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i class="fa-regular fa-file-lines"></i>
        <p>目前尚未建立任何成語測驗卷，可點擊上方「手動新增考卷」或「Excel 批量匯入」。</p>
      </div>
    `;
    return;
  }

  container.innerHTML = state.exams
    .map((exam) => {
      const qCount = exam.questions.length;
      const totalPts = exam.totalPoints || exam.questions.reduce((s, q) => s + (Number(q.points) || 0), 0);
      const subCount = state.submissions.filter((s) => s.examId === exam.id && !s.isRetry).length;
      const classesHtml = toArray(exam.targetClasses)
        .map((c) => `<span class="class-pill">${escapeHtml(c)} 班</span>`)
        .join("");

      return `
        <article class="exam-manage-card">
          <div class="exam-manage-top">
            <div class="exam-manage-info">
              <h4>
                ${escapeHtml(exam.title)}
                <span class="badge ${exam.isOpen ? "badge-success" : "badge-muted"}" style="margin-left: 8px;">
                  ${exam.isOpen ? "開放作答中" : "已關閉"}
                </span>
              </h4>
              ${exam.description ? `<p class="muted" style="margin-bottom: 8px;">${escapeHtml(exam.description)}</p>` : ""}
              <div class="exam-manage-meta">
                <span><i class="fa-solid fa-list-ol"></i> 共 ${qCount} 題</span>
                <span><i class="fa-solid fa-star"></i> 滿分 ${formatScore(totalPts)} 分</span>
                <span><i class="fa-solid fa-users"></i> 已交卷 ${subCount} 人次</span>
                <span><i class="fa-regular fa-calendar"></i> 建立於 ${escapeHtml(formatDateTime(exam.createdAt))}</span>
              </div>
              <div class="class-pill-group">
                ${classesHtml || `<span class="muted">未指定派發班級</span>`}
              </div>
            </div>

            <label class="switch-label" title="切換考卷開放狀態">
              <input type="checkbox" class="exam-toggle-open" data-exam-id="${escapeHtml(exam.id)}" ${
                exam.isOpen ? "checked" : ""
              } />
              <span class="switch-slider"></span>
              <span>${exam.isOpen ? "開放中" : "已關閉"}</span>
            </label>
          </div>

          <div class="exam-manage-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-edit-exam="${escapeHtml(exam.id)}">
              <i class="fa-solid fa-pen-to-square"></i> 編輯考卷
            </button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-exam="${escapeHtml(exam.id)}">
              <i class="fa-regular fa-trash-can"></i> 刪除考卷
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

async function handleToggleExamOpen(examId, isOpen) {
  try {
    await update(ref(db, `exams/${examId}`), {
      isOpen: Boolean(isOpen),
      updatedAt: Date.now()
    });
    showToast(isOpen ? "考卷已切換為「開放作答」。" : "考卷已關閉作答。", "info");
  } catch (err) {
    console.error("切換考卷狀態失敗：", err);
    showToast("更新考卷狀態失敗：" + err.message, "error");
  }
}

async function handleDeleteExam(examId) {
  const exam = state.exams.find((e) => e.id === examId);
  if (!exam) return;
  if (!window.confirm(`確定要刪除考卷「${exam.title}」嗎？已存在的學生作答歷史紀錄將會保留。`)) return;

  try {
    await remove(ref(db, `exams/${examId}`));
    showToast(`已刪除考卷「${exam.title}」。`, "info");
  } catch (err) {
    console.error("刪除考卷失敗：", err);
    showToast("刪除失敗：" + err.message, "error");
  }
}

function openExamEditor(exam = null, importedTitle = "", importedQuestions = null) {
  if (exam) {
    $("exam-editor-heading").textContent = "編輯成語測驗卷";
    $("editor-exam-id").value = exam.id;
    $("editor-exam-title").value = exam.title || "";
    $("editor-exam-desc").value = exam.description || "";
    $("editor-exam-open").checked = Boolean(exam.isOpen);
    $("editor-exam-open-text").textContent = exam.isOpen ? "開放作答" : "已關閉";
    renderEditorClassCheckboxes(toArray(exam.targetClasses));
    state.editorQuestions = toArray(exam.questions).map((q, idx) => ({
      id: q.id || `q_${Date.now()}_${idx}`,
      type: q.type === "mc" ? "mc" : "fill",
      prompt: q.prompt || "",
      options: q.type === "mc" ? [...toArray(q.options), "", "", "", ""].slice(0, 4) : ["", "", "", ""],
      answer: q.answer || (q.type === "mc" ? "A" : ""),
      points: Number(q.points) || 10
    }));
  } else {
    $("exam-editor-heading").textContent = importedQuestions ? "檢視 Excel 匯入考卷" : "新增成語測驗卷";
    $("editor-exam-id").value = "";
    $("editor-exam-title").value = importedTitle || "";
    $("editor-exam-desc").value = "";
    $("editor-exam-open").checked = true;
    $("editor-exam-open-text").textContent = "開放作答";
    // 預設勾選全部現有班級方便老師快速發佈
    renderEditorClassCheckboxes(state.classes.map((c) => c.name));
    state.editorQuestions = importedQuestions
      ? importedQuestions
      : [
          {
            id: `q_${Date.now()}_0`,
            type: "mc",
            prompt: "",
            options: ["", "", "", ""],
            answer: "A",
            points: 10
          }
        ];
  }

  renderEditorQuestions();
  openModal("modal-exam-editor");
}

function renderEditorClassCheckboxes(selectedClasses = []) {
  const container = $("editor-exam-classes");
  const allClassNames = Array.from(new Set([...state.classes.map((c) => c.name), ...selectedClasses])).sort((a, b) =>
    String(a).localeCompare(String(b), "zh-Hant", { numeric: true })
  );

  if (allClassNames.length === 0) {
    container.innerHTML = `<span class="muted">請先至「班級與成績統計」分頁新增班級。</span>`;
    return;
  }

  const selectedSet = new Set(selectedClasses);
  container.innerHTML = allClassNames
    .map(
      (name) => `
      <label class="checkbox-pill">
        <input type="checkbox" name="editor-target-class" value="${escapeHtml(name)}" ${
          selectedSet.has(name) ? "checked" : ""
        } />
        <span>${escapeHtml(name)} 班</span>
      </label>
    `
    )
    .join("");
}

function syncEditorQuestionsFromDOM() {
  const cards = document.querySelectorAll("#editor-questions-list .editor-q-card");
  cards.forEach((card, idx) => {
    const q = state.editorQuestions[idx];
    if (!q) return;
    const promptEl = card.querySelector("[data-q-field='prompt']");
    const pointsEl = card.querySelector("[data-q-field='points']");
    const ansEl = card.querySelector("[data-q-field='answer']");

    if (promptEl) q.prompt = promptEl.value;
    if (pointsEl) q.points = Number(pointsEl.value) || 0;
    if (ansEl) q.answer = ansEl.value;

    if (q.type === "mc") {
      q.options = [0, 1, 2, 3].map((i) => {
        const optEl = card.querySelector(`[data-q-opt='${i}']`);
        return optEl ? optEl.value : "";
      });
    }
  });
}

function updateEditorTotalPoints() {
  const total = roundScore(state.editorQuestions.reduce((sum, q) => sum + (Number(q.points) || 0), 0));
  $("editor-total-points").textContent = formatScore(total);
}

function addEditorQuestion(type) {
  syncEditorQuestionsFromDOM();
  state.editorQuestions.push({
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: type === "mc" ? "mc" : "fill",
    prompt: "",
    options: ["", "", "", ""],
    answer: type === "mc" ? "A" : "",
    points: 10
  });
  renderEditorQuestions();
}

function renderEditorQuestions() {
  const list = $("editor-questions-list");
  if (!list) return;

  if (state.editorQuestions.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <i class="fa-regular fa-pen-to-square"></i>
        <p>尚未加入題目，請點擊上方「＋ 選擇題」或「＋ 填充題」。</p>
      </div>
    `;
    updateEditorTotalPoints();
    return;
  }

  const letters = ["A", "B", "C", "D"];
  list.innerHTML = state.editorQuestions
    .map((q, idx) => {
      const isMc = q.type === "mc";
      const bodyFields = isMc
        ? `
          <div class="editor-options-grid">
            ${letters
              .map(
                (letter, i) => `
              <div class="form-group">
                <label>選項 ${letter} ${i < 2 ? '<span class="req">*</span>' : ""}</label>
                <input type="text" data-q-opt="${i}" value="${escapeHtml(q.options?.[i] || "")}" placeholder="請輸入選項 ${letter} 內容" ${
                  i < 2 ? "required" : ""
                } />
              </div>
            `
              )
              .join("")}
          </div>
          <div class="editor-q-footer">
            <div class="form-group" style="flex: 1; min-width: 140px;">
              <label>正確答案 <span class="req">*</span></label>
              <select data-q-field="answer" required>
                ${letters
                  .map(
                    (letter) =>
                      `<option value="${letter}" ${q.answer === letter ? "selected" : ""}>選項 ${letter}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="form-group" style="width: 120px;">
              <label>配分 <span class="req">*</span></label>
              <input type="number" data-q-field="points" min="0.5" step="0.5" value="${escapeHtml(q.points)}" required />
            </div>
          </div>
        `
        : `
          <div class="editor-q-footer">
            <div class="form-group" style="flex: 2; min-width: 220px;">
              <label>標準答案 <span class="req">*</span></label>
              <input type="text" data-q-field="answer" value="${escapeHtml(q.answer || "")}" placeholder="例如：畫龍點睛（多個正解可用 | 分隔）" required />
            </div>
            <div class="form-group" style="width: 120px;">
              <label>配分 <span class="req">*</span></label>
              <input type="number" data-q-field="points" min="0.5" step="0.5" value="${escapeHtml(q.points)}" required />
            </div>
          </div>
        `;

      return `
        <div class="editor-q-card" data-editor-q-idx="${idx}">
          <div class="editor-q-head">
            <div style="display: flex; align-items: center; gap: 8px;">
              <strong>第 ${idx + 1} 題</strong>
              <span class="badge ${isMc ? "badge-accent" : "badge-warn"}">${isMc ? "選擇題" : "填充題"}</span>
            </div>
            <div class="toolbar-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-move-q-up="${idx}" ${idx === 0 ? "disabled" : ""} title="上移">
                <i class="fa-solid fa-arrow-up"></i>
              </button>
              <button type="button" class="btn btn-ghost btn-sm" data-move-q-down="${idx}" ${
                idx === state.editorQuestions.length - 1 ? "disabled" : ""
              } title="下移">
                <i class="fa-solid fa-arrow-down"></i>
              </button>
              <button type="button" class="btn btn-danger btn-sm" data-remove-q="${idx}" title="刪除此題">
                <i class="fa-regular fa-trash-can"></i>
              </button>
            </div>
          </div>
          <div class="form-group">
            <label>題目內容 <span class="req">*</span></label>
            <textarea data-q-field="prompt" rows="2" placeholder="請輸入成語題幹或文句填空內容..." required>${escapeHtml(
              q.prompt || ""
            )}</textarea>
          </div>
          ${bodyFields}
        </div>
      `;
    })
    .join("");

  updateEditorTotalPoints();
}

async function handleExamEditorSubmit(e) {
  e.preventDefault();
  syncEditorQuestionsFromDOM();

  const examId = $("editor-exam-id").value.trim();
  const title = $("editor-exam-title").value.trim();
  const description = $("editor-exam-desc").value.trim();
  const isOpen = $("editor-exam-open").checked;
  const targetClasses = Array.from(document.querySelectorAll('input[name="editor-target-class"]:checked')).map(
    (el) => el.value
  );

  if (!title) {
    showToast("請輸入測驗名稱。", "warn");
    return;
  }
  if (targetClasses.length === 0) {
    showToast("請至少勾選一個派發班級。", "warn");
    return;
  }
  if (state.editorQuestions.length === 0) {
    showToast("請至少新增一題測驗題目。", "warn");
    return;
  }

  const cleanedQuestions = [];
  for (let i = 0; i < state.editorQuestions.length; i++) {
    const q = state.editorQuestions[i];
    const prompt = String(q.prompt || "").trim();
    const answer = String(q.answer || "").trim();
    const points = roundScore(Number(q.points) || 0);

    if (!prompt || !answer || points <= 0) {
      showToast(`第 ${i + 1} 題的題目、標準答案與配分（須大於 0）尚未填寫完整。`, "warn");
      return;
    }

    if (q.type === "mc") {
      const opts = (q.options || []).map((o) => String(o || "").trim());
      // 移除尾部空白選項，但至少保留前兩個
      while (opts.length > 2 && !opts[opts.length - 1]) opts.pop();
      if (opts.length < 2 || !opts[0] || !opts[1]) {
        showToast(`第 ${i + 1} 題選擇題至少需要填寫選項 A 與選項 B。`, "warn");
        return;
      }
      const ansLetter = answer.toUpperCase();
      const ansIdx = ansLetter.charCodeAt(0) - 65;
      if (ansIdx < 0 || ansIdx >= opts.length || !opts[ansIdx]) {
        showToast(`第 ${i + 1} 題選擇題的正確答案「${ansLetter}」對應的選項內容為空。`, "warn");
        return;
      }
      cleanedQuestions.push({
        id: q.id || `q_${Date.now()}_${i}`,
        type: "mc",
        prompt,
        options: opts,
        answer: ansLetter,
        points
      });
    } else {
      cleanedQuestions.push({
        id: q.id || `q_${Date.now()}_${i}`,
        type: "fill",
        prompt,
        options: [],
        answer,
        points
      });
    }
  }

  const totalPoints = roundScore(cleanedQuestions.reduce((sum, q) => sum + q.points, 0));
  showLoading("正在儲存成語測驗卷");
  try {
    const now = Date.now();
    const existingExam = examId ? state.exams.find((ex) => ex.id === examId) : null;
    const key = examId || push(ref(db, "exams")).key;

    const payload = {
      id: key,
      title,
      description,
      isOpen,
      targetClasses,
      questions: cleanedQuestions,
      totalPoints,
      createdAt: existingExam?.createdAt || now,
      updatedAt: now,
      createdBy: existingExam?.createdBy || state.authUser.uid
    };

    await set(ref(db, `exams/${key}`), payload);
    hideLoading();
    closeModal("modal-exam-editor");
    showToast(examId ? "考卷修改已儲存！" : "新考卷建立完成！", "success");
  } catch (err) {
    hideLoading();
    console.error("儲存考卷失敗：", err);
    showToast("儲存考卷失敗：" + err.message, "error");
  }
}

function handleDownloadExcelTemplate() {
  if (typeof window.XLSX === "undefined") {
    showToast("Excel 函式庫尚未載入完成，請檢查網路連線後重試。", "error");
    return;
  }

  const sampleRows = [
    {
      題型: "選擇題",
      題目: "下列哪一個成語最適合形容「文章或演說中，在關鍵處點出一句話，使全文生色」？",
      選項A: "畫蛇添足",
      選項B: "畫龍點睛",
      選項C: "杯弓蛇影",
      選項D: "刻舟求劍",
      正確答案: "B",
      配分: 20
    },
    {
      題型: "選擇題",
      題目: "他做事總是（　　），從不肯腳踏實地，最後往往一事無成。",
      選項A: "循序漸進",
      選項B: "鍥而不捨",
      選項C: "好高騖遠",
      選項D: "實事求是",
      正確答案: "C",
      配分: 20
    },
    {
      題型: "填充題",
      題目: "請填入適當成語：比喻見識短淺、孤陋寡聞，如同坐在井裡看天空一樣。（請填四字成語）",
      選項A: "",
      選項B: "",
      選項C: "",
      選項D: "",
      正確答案: "井底之蛙|坐井觀天",
      配分: 30
    },
    {
      題型: "填充題",
      題目: "請填入適當成語：比喻在危急或關鍵時刻，突然想出好辦法解決難題，形容思緒豁然開朗。",
      選項A: "",
      選項B: "",
      選項C: "",
      選項D: "",
      正確答案: "靈機一動|豁然開朗",
      配分: 30
    }
  ];

  const guideRows = [
    { 欄位名稱: "題型", 填寫說明: "請填寫「選擇題」或「填充題」（亦可填 mc / fill）。" },
    { 欄位名稱: "題目", 填寫說明: "必填，填寫完整題幹。" },
    { 欄位名稱: "選項A～選項D", 填寫說明: "選擇題填寫各選項內容（至少 A、B 兩項）；填充題可留空。" },
    { 欄位名稱: "正確答案", 填寫說明: "選擇題請填 A、B、C 或 D；填充題請填標準答案，若有多個可接受答案可用直線符號 | 分隔。" },
    { 欄位名稱: "配分", 填寫說明: "請填寫大於 0 的數字（如 10、20）。" }
  ];

  const wb = window.XLSX.utils.book_new();
  const wsQuestions = window.XLSX.utils.json_to_sheet(sampleRows);
  wsQuestions["!cols"] = [
    { wch: 10 },
    { wch: 52 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 8 }
  ];
  const wsGuide = window.XLSX.utils.json_to_sheet(guideRows);
  wsGuide["!cols"] = [{ wch: 16 }, { wch: 70 }];

  window.XLSX.utils.book_append_sheet(wb, wsQuestions, "題庫範本");
  window.XLSX.utils.book_append_sheet(wb, wsGuide, "填寫說明");
  window.XLSX.writeFile(wb, "日日讀成語_題庫匯入範本.xlsx");
  showToast("已下載 Excel 題庫範本！", "success");
}

function handleExcelFileUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  e.target.value = "";

  if (typeof window.XLSX === "undefined") {
    showToast("Excel 解析工具尚未載入完成，請稍後再試。", "error");
    return;
  }

  const reader = new FileReader();
  reader.onload = (evt) => {
    try {
      const data = new Uint8Array(evt.target.result);
      const wb = window.XLSX.read(data, { type: "array" });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rows = window.XLSX.utils.sheet_to_json(firstSheet, { defval: "" });

      if (!rows || rows.length === 0) {
        showToast("Excel 檔案中沒有讀取到題目資料列。", "warn");
        return;
      }

      const pickField = (row, candidates) => {
        for (const key of candidates) {
          if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== "") {
            return String(row[key]).trim();
          }
        }
        return "";
      };

      const parsedQuestions = [];
      rows.forEach((row, idx) => {
        const rawType = pickField(row, ["題型", "類型", "type", "Type"]).toLowerCase();
        const prompt = pickField(row, ["題目", "題幹", "問題", "question", "prompt"]);
        const optA = pickField(row, ["選項A", "選項 A", "A", "optionA"]);
        const optB = pickField(row, ["選項B", "選項 B", "B", "optionB"]);
        const optC = pickField(row, ["選項C", "選項 C", "C", "optionC"]);
        const optD = pickField(row, ["選項D", "選項 D", "D", "optionD"]);
        const answer = pickField(row, ["正確答案", "標準答案", "答案", "answer"]);
        const rawPoints = pickField(row, ["配分", "分數", "points", "score"]);

        if (!prompt && !answer) return;

        const isMc =
          rawType.includes("選") ||
          rawType === "mc" ||
          rawType === "choice" ||
          (!rawType && Boolean(optA && optB));

        const points = Number(rawPoints) > 0 ? roundScore(Number(rawPoints)) : 10;
        parsedQuestions.push({
          id: `q_imp_${Date.now()}_${idx}`,
          type: isMc ? "mc" : "fill",
          prompt,
          options: isMc ? [optA, optB, optC, optD] : ["", "", "", ""],
          answer: isMc ? answer.toUpperCase().replace(/[^A-D]/g, "") || "A" : answer,
          points
        });
      });

      if (parsedQuestions.length === 0) {
        showToast("未解析出有效題目，請確認 Excel 欄位名稱與範本一致。", "warn");
        return;
      }

      const defaultTitle = file.name.replace(/\.(xlsx|xls)$/i, "");
      openExamEditor(null, defaultTitle, parsedQuestions);
      showToast(`成功解析 ${parsedQuestions.length} 題！請確認班級與內容後儲存考卷。`, "success");
    } catch (err) {
      console.error("解析 Excel 失敗：", err);
      showToast("解析 Excel 檔案失敗，請確認檔案格式正確。", "error");
    }
  };
  reader.readAsArrayBuffer(file);
}

// ==================== 教師分頁 4 與即時彈窗：填充題手動批改 ====================
function renderTeacherGradingList() {
  const container = $("tea-grading-list");
  if (!container) return;

  const filter = $("tea-grading-filter")?.value || "pending";
  const items = state.gradingQueue.filter((item) => (filter === "pending" ? item.status === "pending" : true));

  if (items.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i class="fa-regular fa-face-smile"></i>
        <p>${filter === "pending" ? "太棒了！目前所有填充題皆已批改完成。" : "目前尚無需要手動複查的填充題紀錄。"}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = items
    .map((item) => {
      const isReviewed = item.status === "reviewed";
      const statusBadge = isReviewed
        ? `<span class="badge badge-success"><i class="fa-solid fa-check"></i> 已覆核（得 ${formatScore(item.earnedPoints)} / ${formatScore(item.maxPoints)} 分）</span>`
        : `<span class="badge badge-warn"><i class="fa-regular fa-clock"></i> 待批改（配分 ${formatScore(item.maxPoints)} 分）</span>`;

      return `
        <article class="grading-card ${isReviewed ? "is-reviewed" : ""}" data-grade-card="${escapeHtml(item.id)}">
          <div class="grading-card-head">
            <div>
              <strong>${escapeHtml(item.studentClass)} 班 ${escapeHtml(item.studentSeat)} 號 ${escapeHtml(item.studentName)}</strong>
              <span class="muted" style="margin-left: 8px;">｜${escapeHtml(item.examTitle)}</span>
              <span class="muted" style="margin-left: 8px;">${escapeHtml(formatDateTime(item.createdAt))}</span>
            </div>
            ${statusBadge}
          </div>

          <div class="grading-card-body">
            <p class="rt-question-text" style="margin-bottom: 4px;">${escapeHtml(item.prompt)}</p>
            <div class="rt-answer-compare" style="margin-bottom: 4px;">
              <div class="compare-col">
                <span class="compare-tag">系統標準答案</span>
                <div class="compare-val correct-val">${escapeHtml(item.correctAnswer)}</div>
              </div>
              <div class="compare-col">
                <span class="compare-tag">學生實際作答</span>
                <div class="compare-val student-val">${escapeHtml(item.studentAnswer)}</div>
              </div>
            </div>

            <div class="grading-actions">
              <button type="button" class="btn btn-success btn-sm" data-grade-full="${escapeHtml(item.id)}">
                <i class="fa-solid fa-check"></i> 給滿分 (${formatScore(item.maxPoints)}分)
              </button>
              <div class="rt-partial-group">
                <input
                  type="number"
                  class="input-sm"
                  data-grade-partial-input="${escapeHtml(item.id)}"
                  min="0"
                  max="${escapeHtml(item.maxPoints)}"
                  step="0.5"
                  value="${isReviewed ? escapeHtml(item.earnedPoints) : ""}"
                  placeholder="部分分數"
                  style="width: 110px;"
                />
                <button type="button" class="btn btn-secondary btn-sm" data-grade-partial="${escapeHtml(item.id)}">
                  給部分分數
                </button>
              </div>
              <button type="button" class="btn btn-danger btn-sm" data-grade-zero="${escapeHtml(item.id)}">
                <i class="fa-solid fa-xmark"></i> 維持錯誤 (0分)
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

async function applyManualGrade(itemId, rawScore) {
  const item = state.gradingQueue.find((g) => g.id === itemId);
  if (!item) return false;

  const maxPoints = roundScore(Number(item.maxPoints) || 0);
  const earnedPoints = roundScore(Number(rawScore));
  if (Number.isNaN(earnedPoints) || earnedPoints < 0 || earnedPoints > maxPoints) {
    showToast(`請輸入介於 0 至 ${formatScore(maxPoints)} 之間的分數。`, "warn");
    return false;
  }

  try {
    const subSnap = await get(ref(db, `submissions/${item.submissionId}`));
    const updates = {};
    const now = Date.now();

    if (subSnap.exists()) {
      const sub = subSnap.val();
      const answers = toArray(sub.answers);
      let targetIdx = answers.findIndex((a) => a.questionId === item.questionId);
      if (targetIdx < 0 && typeof item.questionIndex === "number" && answers[item.questionIndex]) {
        targetIdx = item.questionIndex;
      }

      if (targetIdx >= 0) {
        const targetAns = answers[targetIdx];
        const qMax = roundScore(Number(targetAns.maxPoints) || maxPoints);
        targetAns.earnedPoints = earnedPoints;
        targetAns.manualReviewed = true;
        targetAns.status = earnedPoints >= qMax ? "correct" : earnedPoints > 0 ? "partial" : "wrong";
        answers[targetIdx] = targetAns;
      }

      const newTotalScore = roundScore(answers.reduce((sum, a) => sum + (Number(a.earnedPoints) || 0), 0));
      const newPendingCount = answers.filter((a) => a.status === "pending").length;

      updates[`submissions/${item.submissionId}/answers`] = answers;
      updates[`submissions/${item.submissionId}/score`] = newTotalScore;
      updates[`submissions/${item.submissionId}/pendingManualCount`] = newPendingCount;
      updates[`submissions/${item.submissionId}/gradingStatus`] =
        newPendingCount > 0 ? "pending_manual" : "completed";
    }

    updates[`gradingQueue/${itemId}/status`] = "reviewed";
    updates[`gradingQueue/${itemId}/earnedPoints`] = earnedPoints;
    updates[`gradingQueue/${itemId}/reviewedAt`] = now;
    updates[`gradingQueue/${itemId}/reviewedBy`] = state.authUser?.uid || "";

    await update(ref(db), updates);
    showToast(`已更新 ${item.studentName} 的填充題成績：${formatScore(earnedPoints)} 分。`, "success");
    return true;
  } catch (err) {
    console.error("批改儲存失敗：", err);
    showToast("儲存批改結果失敗：" + err.message, "error");
    return false;
  }
}

function handleIncomingGradingItems(allItems) {
  const pendingItems = allItems.filter((g) => g.status === "pending");

  if (!state.gradingInitialLoaded) {
    pendingItems.forEach((g) => state.knownPendingIds.add(g.id));
    state.gradingInitialLoaded = true;
    return;
  }

  const brandNew = pendingItems.filter((g) => !state.knownPendingIds.has(g.id));
  if (brandNew.length === 0) {
    // 清理佇列中已非 pending 的項目
    const pendingSet = new Set(pendingItems.map((p) => p.id));
    state.rtQueue = state.rtQueue.filter((id) => pendingSet.has(id));
    return;
  }

  brandNew.forEach((g) => {
    state.knownPendingIds.add(g.id);
    if (!state.rtQueue.includes(g.id)) {
      state.rtQueue.push(g.id);
    }
  });

  showToast(`收到 ${brandNew.length} 題新的學生填充題待批改！`, "warn");
  if ($("modal-realtime-grading").classList.contains("hidden")) {
    openRealtimeGradingModal(state.rtQueue);
  } else {
    renderRealtimeGradingItem();
  }
}

function openRealtimeGradingModal(customIds = null) {
  const pendingIds =
    customIds && customIds.length > 0
      ? customIds.filter((id) => state.gradingQueue.some((g) => g.id === id && g.status === "pending"))
      : state.gradingQueue.filter((g) => g.status === "pending").map((g) => g.id);

  if (pendingIds.length === 0) {
    switchTeacherTab("grading");
    showToast("目前沒有待批改的填充題。", "info");
    return;
  }

  state.rtQueue = [...pendingIds];
  state.activeRtItemId = state.rtQueue[0];
  renderRealtimeGradingItem();
  openModal("modal-realtime-grading");
}

function renderRealtimeGradingItem() {
  const pendingSet = new Set(state.gradingQueue.filter((g) => g.status === "pending").map((g) => g.id));
  state.rtQueue = state.rtQueue.filter((id) => pendingSet.has(id));

  if (state.rtQueue.length === 0) {
    state.activeRtItemId = null;
    closeModal("modal-realtime-grading");
    return;
  }

  if (!state.activeRtItemId || !state.rtQueue.includes(state.activeRtItemId)) {
    state.activeRtItemId = state.rtQueue[0];
  }

  const item = state.gradingQueue.find((g) => g.id === state.activeRtItemId);
  if (!item) {
    closeModal("modal-realtime-grading");
    return;
  }

  const currentIdx = state.rtQueue.indexOf(item.id) + 1;
  $("rt-student-info").textContent = `${item.studentClass} 班 ${item.studentSeat} 號 ${item.studentName}`;
  $("rt-queue-counter").textContent = `待處理第 ${currentIdx} / ${state.rtQueue.length} 題`;
  $("rt-exam-name").textContent = item.examTitle;
  $("rt-question-text").textContent = item.prompt;
  $("rt-correct-ans").textContent = item.correctAnswer;
  $("rt-student-ans").textContent = item.studentAnswer;
  $("rt-max-points").textContent = formatScore(item.maxPoints);

  const partialInput = $("rt-partial-input");
  partialInput.max = String(item.maxPoints);
  partialInput.value = "";
}

function advanceRealtimeGradingQueue() {
  state.rtQueue = state.rtQueue.filter((id) => id !== state.activeRtItemId);
  state.activeRtItemId = state.rtQueue[0] || null;
  if (state.activeRtItemId) {
    renderRealtimeGradingItem();
  } else {
    closeModal("modal-realtime-grading");
  }
}

// ==================== 作答詳情與 PDF 匯出 ====================
function openExamDetailModal(submission) {
  if (!submission) return;
  state.activeDetailSubmission = submission;

  $("detail-exam-title").textContent = submission.examTitle || "成語測驗詳情";
  $("detail-student-meta").textContent = `${submission.studentClass} 班｜${submission.studentSeat} 號｜${submission.studentName}｜交卷時間：${formatDateTime(
    submission.submittedAt
  )}`;
  $("detail-exam-score").textContent = `${formatScore(submission.score)} / ${formatScore(submission.totalPoints)}`;

  const letters = ["A", "B", "C", "D"];
  const answers = toArray(submission.answers);
  const formatMcAnswer = (letter, options) => {
    if (!letter) return "（未作答）";
    const idx = String(letter).toUpperCase().charCodeAt(0) - 65;
    const text = options && options[idx] ? ` ${options[idx]}` : "";
    return `(${letter})${text}`;
  };

  $("detail-questions-list").innerHTML = answers
    .map((ans, idx) => {
      const statusMap = {
        correct: { cls: "is-correct", badge: "badge-success", label: "答對" },
        wrong: { cls: "is-wrong", badge: "badge-danger", label: "答錯" },
        partial: { cls: "is-partial", badge: "badge-warn", label: "部分給分" },
        pending: { cls: "is-pending", badge: "badge-warn", label: "待老師批改" }
      };
      const st = statusMap[ans.status] || statusMap.wrong;
      const isMc = ans.type === "mc";
      const opts = toArray(ans.options);

      const stuDisplay = isMc
        ? formatMcAnswer(ans.studentAnswer, opts)
        : ans.studentAnswer || "（未作答）";
      const stdDisplay = isMc ? formatMcAnswer(ans.correctAnswer, opts) : ans.correctAnswer || "--";

      const optionsPreview =
        isMc && opts.length > 0
          ? `<div class="muted" style="font-size: 0.84rem; margin: 6px 0;">${opts
              .map((o, i) => `(${letters[i] || i + 1}) ${escapeHtml(o)}`)
              .join("　")}</div>`
          : "";

      return `
        <div class="detail-q-item ${st.cls}">
          <div class="detail-q-head">
            <div class="detail-q-meta">
              <strong>第 ${idx + 1} 題</strong>
              <span class="badge badge-muted">${isMc ? "選擇題" : "填充題"}</span>
              <span class="badge ${st.badge}">${st.label}</span>
            </div>
            <span class="muted">得分：<strong>${formatScore(ans.earnedPoints)}</strong> / ${formatScore(ans.maxPoints)} 分</span>
          </div>
          <p style="font-family: var(--font-serif); margin-bottom: 4px; white-space: pre-wrap;">${escapeHtml(ans.prompt)}</p>
          ${optionsPreview}
          <div class="detail-q-answers">
            <div><span class="muted">您的作答：</span><strong>${escapeHtml(stuDisplay)}</strong></div>
            <div><span class="muted">標準答案：</span><strong style="color: var(--success);">${escapeHtml(stdDisplay)}</strong></div>
          </div>
        </div>
      `;
    })
    .join("");

  openModal("modal-exam-detail");
}

async function handleExportPdf() {
  if (typeof window.html2pdf === "undefined") {
    showToast("PDF 匯出工具尚未載入完成，請稍後再試。", "error");
    return;
  }
  const sub = state.activeDetailSubmission;
  const element = $("pdf-export-area");
  if (!sub || !element) return;

  const safeTitle = String(sub.examTitle || "成語測驗").replace(/[\\/:*?"<>|]/g, "_");
  const filename = `${sub.studentClass}_${sub.studentSeat}_${sub.studentName}_${safeTitle}.pdf`;

  showLoading("正在產生 PDF 檔案");
  try {
    await window
      .html2pdf()
      .set({
        margin: [10, 10, 10, 10],
        filename,
        image: { type: "jpeg", quality: 0.96 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }
      })
      .from(element)
      .save();
    hideLoading();
    showToast("PDF 匯出成功！", "success");
  } catch (err) {
    hideLoading();
    console.error("匯出 PDF 失敗：", err);
    showToast("匯出 PDF 失敗：" + err.message, "error");
  }
}

// ==================== 全域事件綁定初始化 ====================
function initEventListeners() {
  // 登入與登出
  $("btn-google-login")?.addEventListener("click", handleGoogleLogin);
  $("btn-logout")?.addEventListener("click", handleLogout);
  $("btn-stu-reg-cancel")?.addEventListener("click", handleLogout);
  $("btn-pending-logout")?.addEventListener("click", handleLogout);
  $("btn-tea-reg-cancel")?.addEventListener("click", handleLogout);

  // 註冊與審核畫面
  $("form-teacher-register")?.addEventListener("submit", handleTeacherRegisterSubmit);
  $("form-student-register")?.addEventListener("submit", handleStudentRegisterSubmit);
  $("stu-reg-class")?.addEventListener("change", (e) => {
    const customInput = $("stu-reg-class-custom");
    const isCustom = e.target.value === "__custom__";
    customInput.classList.toggle("hidden", !isCustom);
    customInput.required = isCustom;
    if (isCustom) customInput.focus();
  });
  $("btn-check-approval")?.addEventListener("click", handleCheckApproval);
  $("btn-reapply")?.addEventListener("click", handleReapplyStudent);

  // 學生端：開放考卷、歷次紀錄與錯題重測
  $("stu-open-exams-list")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-start-exam]");
    if (!btn) return;
    const exam = state.exams.find((ex) => ex.id === btn.dataset.startExam);
    if (exam) startExam(exam, false);
  });

  $("stu-history-select-all")?.addEventListener("change", (e) => {
    if (e.target.checked) {
      state.submissions.forEach((s) => state.selectedHistoryIds.add(s.id));
    } else {
      state.selectedHistoryIds.clear();
    }
    renderStudentHistory();
  });

  $("stu-history-tbody")?.addEventListener("change", (e) => {
    const cb = e.target.closest(".stu-history-checkbox");
    if (!cb) return;
    const subId = cb.dataset.subId;
    if (cb.checked) state.selectedHistoryIds.add(subId);
    else state.selectedHistoryIds.delete(subId);
    cb.closest("tr")?.classList.toggle("row-selected", cb.checked);
    updateStudentHistorySelectionUI();
  });

  $("stu-history-tbody")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-view-submission]");
    if (!btn) return;
    const sub = state.submissions.find((s) => s.id === btn.dataset.viewSubmission);
    if (sub) openExamDetailModal(sub);
  });

  $("btn-stu-view-detail")?.addEventListener("click", handleStudentViewSelectedDetail);
  $("btn-stu-wrong-retry")?.addEventListener("click", handleStudentWrongRetry);

  // 學生作答畫面
  $("btn-exam-cancel")?.addEventListener("click", handleExamCancel);
  $("form-student-exam")?.addEventListener("submit", handleExamSubmit);

  // 教師端：分頁切換與提醒鈴鐺
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTeacherTab(btn.dataset.tab));
  });
  $("btn-nav-grading-bell")?.addEventListener("click", () => openRealtimeGradingModal());

  // 教師分頁 1：審核與學生資料維護
  $("tea-pending-list")?.addEventListener("click", (e) => {
    const approveBtn = e.target.closest("[data-approve-stu]");
    if (approveBtn) {
      handleApproveStudent(approveBtn.dataset.approveStu);
      return;
    }
    const rejectBtn = e.target.closest("[data-reject-stu]");
    if (rejectBtn) {
      handleRejectStudent(rejectBtn.dataset.rejectStu);
    }
  });

  $("tea-filter-student-class")?.addEventListener("change", renderTeacherApprovedStudents);
  $("tea-search-student")?.addEventListener("input", renderTeacherApprovedStudents);

  $("tea-students-tbody")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-stu]");
    if (editBtn) {
      openEditStudentModal(editBtn.dataset.editStu);
      return;
    }
    const delBtn = e.target.closest("[data-delete-stu]");
    if (delBtn) {
      handleDeleteStudent(delBtn.dataset.deleteStu);
    }
  });
  $("form-edit-student")?.addEventListener("submit", handleEditStudentSubmit);

  // 教師分頁 2：班級管理與成績統計
  $("btn-tea-add-class")?.addEventListener("click", handleAddClass);
  $("tea-new-class-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddClass();
    }
  });

  $("tea-class-chips")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-class]");
    if (editBtn) {
      openEditClassModal(editBtn.dataset.editClass);
      return;
    }
    const delBtn = e.target.closest("[data-delete-class-id]");
    if (delBtn) {
      handleDeleteClass(delBtn.dataset.deleteClassId, delBtn.dataset.deleteClassName);
    }
  });
  $("form-edit-class")?.addEventListener("submit", handleEditClassSubmit);

  $("btn-stats-mode-class")?.addEventListener("click", () => switchStatsMode("class"));
  $("btn-stats-mode-student")?.addEventListener("click", () => switchStatsMode("student"));
  $("tea-stats-class-select")?.addEventListener("change", renderTeacherClassStats);
  $("tea-stats-exam-select")?.addEventListener("change", renderTeacherClassStats);
  $("tea-stats-stu-class-select")?.addEventListener("change", () => {
    populateStatsStudentSelect();
    renderTeacherStudentStats();
  });
  $("tea-stats-stu-select")?.addEventListener("change", renderTeacherStudentStats);

  const handleStatsDetailClick = (e) => {
    const btn = e.target.closest("[data-view-submission]");
    if (!btn) return;
    const sub = state.submissions.find((s) => s.id === btn.dataset.viewSubmission);
    if (sub) openExamDetailModal(sub);
  };
  $("tea-stats-class-tbody")?.addEventListener("click", handleStatsDetailClick);
  $("tea-stats-stu-tbody")?.addEventListener("click", handleStatsDetailClick);

  // 教師分頁 3：考卷管理、編輯器與 Excel
  $("btn-download-excel-template")?.addEventListener("click", handleDownloadExcelTemplate);
  $("btn-trigger-excel-upload")?.addEventListener("click", () => $("input-excel-upload")?.click());
  $("input-excel-upload")?.addEventListener("change", handleExcelFileUpload);
  $("btn-open-exam-editor")?.addEventListener("click", () => openExamEditor(null));

  $("tea-exams-list")?.addEventListener("change", (e) => {
    const toggle = e.target.closest(".exam-toggle-open");
    if (toggle) {
      handleToggleExamOpen(toggle.dataset.examId, toggle.checked);
    }
  });

  $("tea-exams-list")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-exam]");
    if (editBtn) {
      const exam = state.exams.find((ex) => ex.id === editBtn.dataset.editExam);
      if (exam) openExamEditor(exam);
      return;
    }
    const delBtn = e.target.closest("[data-delete-exam]");
    if (delBtn) {
      handleDeleteExam(delBtn.dataset.deleteExam);
    }
  });

  $("editor-exam-open")?.addEventListener("change", (e) => {
    $("editor-exam-open-text").textContent = e.target.checked ? "開放作答" : "已關閉";
  });
  $("btn-add-mc-q")?.addEventListener("click", () => addEditorQuestion("mc"));
  $("btn-add-fill-q")?.addEventListener("click", () => addEditorQuestion("fill"));
  $("form-exam-editor")?.addEventListener("submit", handleExamEditorSubmit);

  $("editor-questions-list")?.addEventListener("input", (e) => {
    if (e.target.matches("[data-q-field='points']")) {
      syncEditorQuestionsFromDOM();
      updateEditorTotalPoints();
    }
  });

  $("editor-questions-list")?.addEventListener("click", (e) => {
    const upBtn = e.target.closest("[data-move-q-up]");
    if (upBtn) {
      const idx = Number(upBtn.dataset.moveQUp);
      if (idx > 0) {
        syncEditorQuestionsFromDOM();
        [state.editorQuestions[idx - 1], state.editorQuestions[idx]] = [
          state.editorQuestions[idx],
          state.editorQuestions[idx - 1]
        ];
        renderEditorQuestions();
      }
      return;
    }
    const downBtn = e.target.closest("[data-move-q-down]");
    if (downBtn) {
      const idx = Number(downBtn.dataset.moveQDown);
      if (idx < state.editorQuestions.length - 1) {
        syncEditorQuestionsFromDOM();
        [state.editorQuestions[idx], state.editorQuestions[idx + 1]] = [
          state.editorQuestions[idx + 1],
          state.editorQuestions[idx]
        ];
        renderEditorQuestions();
      }
      return;
    }
    const rmBtn = e.target.closest("[data-remove-q]");
    if (rmBtn) {
      const idx = Number(rmBtn.dataset.removeQ);
      syncEditorQuestionsFromDOM();
      state.editorQuestions.splice(idx, 1);
      renderEditorQuestions();
    }
  });

  // 教師分頁 4：填充題手動批改列表
  $("tea-grading-filter")?.addEventListener("change", renderTeacherGradingList);
  $("tea-grading-list")?.addEventListener("click", async (e) => {
    const fullBtn = e.target.closest("[data-grade-full]");
    if (fullBtn) {
      const id = fullBtn.dataset.gradeFull;
      const item = state.gradingQueue.find((g) => g.id === id);
      if (item) await applyManualGrade(id, item.maxPoints);
      return;
    }
    const partialBtn = e.target.closest("[data-grade-partial]");
    if (partialBtn) {
      const id = partialBtn.dataset.gradePartial;
      const input = document.querySelector(`[data-grade-partial-input="${CSS.escape(id)}"]`);
      if (!input || input.value === "") {
        showToast("請先輸入欲給予的部分分數。", "warn");
        return;
      }
      await applyManualGrade(id, input.value);
      return;
    }
    const zeroBtn = e.target.closest("[data-grade-zero]");
    if (zeroBtn) {
      await applyManualGrade(zeroBtn.dataset.gradeZero, 0);
    }
  });

  // 即時填充題批改彈窗
  $("btn-rt-full")?.addEventListener("click", async () => {
    const item = state.gradingQueue.find((g) => g.id === state.activeRtItemId);
    if (!item) return;
    const ok = await applyManualGrade(item.id, item.maxPoints);
    if (ok) advanceRealtimeGradingQueue();
  });

  $("btn-rt-partial")?.addEventListener("click", async () => {
    const item = state.gradingQueue.find((g) => g.id === state.activeRtItemId);
    const val = $("rt-partial-input").value;
    if (!item) return;
    if (val === "") {
      showToast("請輸入欲給予的部分分數。", "warn");
      return;
    }
    const ok = await applyManualGrade(item.id, val);
    if (ok) advanceRealtimeGradingQueue();
  });

  $("btn-rt-zero")?.addEventListener("click", async () => {
    const item = state.gradingQueue.find((g) => g.id === state.activeRtItemId);
    if (!item) return;
    const ok = await applyManualGrade(item.id, 0);
    if (ok) advanceRealtimeGradingQueue();
  });

  $("btn-rt-later")?.addEventListener("click", () => {
    closeModal("modal-realtime-grading");
    switchTeacherTab("grading");
  });
  $("btn-rt-close")?.addEventListener("click", () => closeModal("modal-realtime-grading"));

  // PDF 匯出
  $("btn-export-pdf")?.addEventListener("click", handleExportPdf);

  // 通用彈窗關閉按鈕與點擊遮罩關閉
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        backdrop.classList.add("hidden");
      }
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach((el) => {
        el.classList.add("hidden");
      });
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initEventListeners);
} else {
  initEventListeners();
}
