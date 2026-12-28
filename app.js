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
  role: null, // "teacher" | "student"
  classes: [], // [{ id, name, createdAt }]
  users: [], // [{ uid, role, email, name, className, seat, status, ... }]
  exams: [], // [{ id, title, desc, isOpen, assignedClasses, questions, totalPoints, ... }]
  submissions: [], // [{ id, examId, examTitle, studentUid, studentName, studentClass, studentSeat, ... }]
  gradingQueue: [], // [{ id, submissionId, qIndex, examId, examTitle, studentUid, ... }]

  // 學生端暫
  