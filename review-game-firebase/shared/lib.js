// 복습 게임(탑 오르기) - Firebase Realtime Database 공용 모듈
// world/, korea/ 두 게임 폴더가 이 파일을 그대로 가져다 씁니다.
// ⚠️ 이 파일을 고치면 이 파일을 import하는 모든 HTML(world·korea의 admin/board/play/solo, student.html)의
//    'shared/lib.js?v=...' 버전 값을 함께 올릴 것 — 안 올리면 브라우저가 예전 파일을 최대 10분간 캐시에서 계속 씀

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getDatabase, ref, onValue, onChildAdded, onChildChanged, get, set, update, remove, push, child, onDisconnect, runTransaction
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

export const firebaseConfig = {
  apiKey: "AIzaSyAWsHD8UjeSbG0IvXW9izxbBiGDHpOzytk",
  authDomain: "history-review-game.firebaseapp.com",
  databaseURL: "https://history-review-game-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "history-review-game",
  storageBucket: "history-review-game.firebasestorage.app",
  messagingSenderId: "663174446158",
  appId: "1:663174446158:web:314c67ed3a3f69c0bed71f"
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export { ref, onValue, onChildAdded, onChildChanged, get, set, update, remove, push, child, onDisconnect, runTransaction };

// ── 실시간 쪽지(관리자 ↔ 혼자 연습 학생) 경로 헬퍼 ──────────
// 반(학년-반)+이름별로 접속 여부(presence)와 대화 내역(messages)을 따로 둔다.
export function presenceRef(room, classKey, name) {
  return ref(db, `presence/${room}/${classKey}/${name}`);
}
export function chatRef(room, classKey, name) {
  return ref(db, `messages/${room}/${classKey}/${name}`);
}

// ── 즐겨찾기(학생이 직접 표시해 둔 문제) 경로 헬퍼 ──────────
export function bookmarksRef(room, classKey, name) {
  return ref(db, `bookmarks/${room}/${classKey}/${name}`);
}
export function bookmarkRef(room, classKey, name, qid) {
  return ref(db, `bookmarks/${room}/${classKey}/${name}/${qid}`);
}

// ── 방(room) 경로 헬퍼 ─────────────────────────────
export function roomPath(roomId, ...parts) {
  return ["rooms", roomId, ...parts].join("/");
}
export function roomRef(roomId, ...parts) {
  return ref(db, roomPath(roomId, ...parts));
}

// ── 서버 시간 동기화 (기기마다 시계가 달라도 타이머가 어긋나지 않도록) ──
let serverOffsetMs = 0;
onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
  serverOffsetMs = snap.val() || 0;
});
export function serverNow() {
  return Date.now() + serverOffsetMs;
}

// ── 새 버전 감지 ──────────────────────────────────
// 수업 중 열어 둔 화면(학생·관리자·전광판)은 새로고침하기 전까지 예전 코드로 계속 돈다. 그러면 새로 넣은 기능
// (예: 연결 끊김 자동 내보내기)이 그 화면들에서는 동작하지 않으므로, 1분마다 서버의 최신 페이지를 받아
// 거기 적힌 lib.js 버전이 지금 쓰는 버전과 다르면 onNew()를 불러 새로고침하게 한다.
export const LIB_VERSION = new URL(import.meta.url).searchParams.get("v") || "";
export function watchForUpdate(onNew, intervalMs = 60000) {
  if (!LIB_VERSION) return;
  let notified = false;
  const check = async () => {
    if (notified) return;
    try {
      const res = await fetch(location.pathname + "?_upd=" + Date.now(), { cache: "no-store" });
      if (!res.ok) return;
      const m = (await res.text()).match(/shared\/lib\.js\?v=([\w-]+)/);
      if (m && m[1] !== LIB_VERSION) { notified = true; onNew(); }
    } catch (_e) { /* 네트워크 오류는 다음 확인 때 다시 */ }
  };
  setInterval(check, intervalMs);
}

// ── 연결 끊김 자동 내보내기 ──────────────────────────
// 학생 화면(play.html)은 연결이 끊기면 서버가 players/<id>/offlineAt(서버 시각)을 남기도록 onDisconnect를 걸고,
// 다시 연결되면 offlineAt을 지운다. offlineAt이 OFFLINE_KICK_MS보다 오래 남아 있으면 접속해 있는 아무 화면
// (다른 학생·관리자·전광판)이나 그 학생을 players에서 지운다 = 자동 내보내기.
export const OFFLINE_KICK_MS = 10000;
export const OFFLINE_MARK = { ".sv": "timestamp" };   // onDisconnect에서 서버 시각을 기록하는 값
export function isOffline(p) {
  return !!(p && p.offlineAt);
}
// 내 연결이 막 다시 붙은 직후에는 다른 학생들도 아직 재연결 중일 수 있으므로(학교 와이파이가 통째로 끊겼다 붙는 경우 등)
// 내 연결이 SWEEP_SETTLE_MS 이상 유지된 뒤에만 내보내기를 한다 — 그래야 다 같이 끊겼다 돌아온 학생들을 잘못 지우지 않는다.
const SWEEP_SETTLE_MS = 6000;
let connectedSince = 0;
onValue(ref(db, ".info/connected"), (snap) => {
  connectedSince = snap.val() === true ? Date.now() : 0;
});
// players: [{id, ...}] 또는 { id: {...} }
export function sweepOfflinePlayers(roomId, players) {
  if (!connectedSince || Date.now() - connectedSince < SWEEP_SETTLE_MS) return;
  const list = Array.isArray(players) ? players : Object.entries(players || {}).map(([id, p]) => ({ id, ...p }));
  const now = serverNow();
  list.forEach((p) => {
    if (!p || !p.id || !p.offlineAt || now - p.offlineAt <= OFFLINE_KICK_MS) return;
    // 그 사이 학생이 다시 연결돼 offlineAt이 지워졌으면 지우지 않도록 서버 값을 보고 판단(여러 화면이 동시에 해도 안전)
    runTransaction(roomRef(roomId, "players", p.id), (cur) => {
      if (cur && cur.offlineAt && serverNow() - cur.offlineAt > OFFLINE_KICK_MS) return null;
      return undefined;   // 중단 (그대로 둠)
    }).catch(() => {});
  });
}

// ── 종료된 라운드 자동 초기화 ─────────────────────────
// 관리자의 '전체 초기화' 버튼을 안 눌러도, 라운드가 끝난 뒤
//  ① 종료 후 AUTO_RESET_MS(5분)가 지났거나  ② (onlyStale가 아닐 때) 접속해 있는 학생이 한 명도 없으면
// 같은 범위(players·item_events·raid_hits·raid_state·round)를 초기화한다. 대기 화면 설정(팀전·아이템전·레이드 등)은 유지.
// ②는 학생이 들어올 때만 쓴다 — 전광판은 끝난 직후 학생들이 나가도 시상대를 보여 줘야 하므로 ①만 쓴다.
// round 노드를 트랜잭션으로 먼저 바꾸므로 여러 화면이 동시에 불러도 한 번만 지운다.
export const AUTO_RESET_MS = 5 * 60 * 1000;
const KEEP_ROUND_KEYS = ["team_mode", "team_count", "items_mode", "rival_mode", "raid_mode", "raid_diff", "raid_boss"];
function isRoundOver(r, now) {
  return !!r && (r.status === "ended" || (r.status === "running" && r.end_time != null && now >= r.end_time));
}
export async function autoResetIfStale(roomId, { onlyStale = false } = {}) {
  try {
    const [rs, ps] = await Promise.all([get(roomRef(roomId, "round")), get(roomRef(roomId, "players"))]);
    const r = rs.val();
    const now = serverNow();
    if (!isRoundOver(r, now)) return false;
    const players = ps.val() || {};
    const stale = r.end_time != null && now - r.end_time >= AUTO_RESET_MS;
    const abandoned = !onlyStale && Object.values(players).every((p) => p && p.offlineAt && now - p.offlineAt > OFFLINE_KICK_MS);
    if (!stale && !abandoned) return false;
    const res = await runTransaction(roomRef(roomId, "round"), (cur) => {
      if (cur === null) return cur;   // 아직 서버 값을 못 받은 첫 호출 — 그대로 두면 서버 값으로 다시 호출됨
      if (!isRoundOver(cur, serverNow()) || cur.token !== r.token) return undefined;   // 그 사이 새 라운드가 시작됨 → 중단
      const next = { status: "idle", end_time: null };
      KEEP_ROUND_KEYS.forEach((k) => { if (cur[k] !== undefined) next[k] = cur[k]; });
      return next;
    });
    const after = res.snapshot.val();
    if (!res.committed || !after || after.status !== "idle") return false;
    const updates = {};
    Object.keys(players).forEach((pid) => { updates[`rooms/${roomId}/players/${pid}`] = null; });
    updates[`rooms/${roomId}/item_events`] = null;
    updates[`rooms/${roomId}/raid_hits`] = null;
    updates[`rooms/${roomId}/raid_state`] = null;
    await update(ref(db), updates);
    return true;
  } catch (_e) { return false; }
}

// ── 정답 채점 (기존 파이썬 서버의 normalize_answer / is_correct 이식) ──
const STRIP_RE = /[\s.,·・()\[\]{}'"‘’“”\-·]/g;

export function normalizeAnswer(text) {
  text = text || "";
  return text.replace(STRIP_RE, "").toLowerCase();
}

export function isCorrect(submitted, answers) {
  const norm = normalizeAnswer(submitted);
  if (!norm) return false;
  return answers.some((a) => normalizeAnswer(a) === norm);
}

// 5초 이내 +3층, 10초 이내 +2층, 그 이후 +1층
export function computeGain(elapsedSec) {
  if (elapsedSec <= 5) return 3;
  if (elapsedSec <= 10) return 2;
  return 1;
}

export function fmtTime(sec) {
  if (sec === null || sec === undefined || sec < 0) return "--:--";
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

// ── 정답의 초성만 남긴 힌트 문자열 (예: "함무라비 법전" → "ㅎㅁㄹㅂ ㅂㅈ") ──
export function choseongHint(text) {
  const CHO = ["ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ","ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];
  let out = "";
  for (const ch of String(text || "")) {
    const code = ch.codePointAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      out += CHO[Math.floor((code - 0xac00) / 588)];
    } else {
      out += ch; // 공백·숫자·영문·한자 등은 그대로 둔다 (그 자체로 힌트가 됨)
    }
  }
  return out;
}

export function playerAccuracy(p) {
  const total = (p.correct || 0) + (p.wrong || 0);
  return total ? (p.correct || 0) / total : null;
}

export function rankedPlayers(players) {
  return players
    .slice()
    .sort((a, b) => (b.floor || 0) - (a.floor || 0) || (b.correct || 0) - (a.correct || 0));
}

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ── 문제 은행 텍스트(주제 | 문제 | 정답 | 페이지(선택)) 한 줄 파싱 ──
export function parseQuestionLine(line) {
  line = (line || "").trim();
  if (!line || line.startsWith("#")) return null;
  const parts = line.split("|").map((p) => p.trim());
  if (parts.length !== 3 && parts.length !== 4) return null;
  let [unit, question, answerField, page] = parts;
  if (!unit || !question || !answerField) return null;
  if (!question.includes("____")) question = question + " ____";
  const answers = answerField.split("/").map((a) => a.trim()).filter(Boolean);
  if (!answers.length) return null;
  const result = { unit, question, answers };
  if (page) result.page = page;
  return result;
}

// ── 문제 풀 계산 ──
// chapter: 문제에 저장된 단원(예: "2단원"). 예전 문제처럼 없으면 그리기 때 주제 번호로 추정한다.
// course: 문제에 저장된 과목(예: "한국사1"). 없으면 DEFAULT_COURSE.
export function unitsFromQuestions(questionsObj) {
  const map = new Map();
  Object.values(questionsObj || {}).forEach((q) => {
    const u = map.get(q.unit) || { unit: q.unit, count: 0, chapter: q.chapter || '', course: q.course || '' };
    u.count++;
    if (!u.chapter && q.chapter) u.chapter = q.chapter;
    if (!u.course && q.course) u.course = q.course;
    map.set(q.unit, u);
  });
  return [...map.values()];
}

// ── 단원 표기 통일: "2" / "2 단원" / "Ⅱ" → "2단원", 비어 있으면 '' ──
const ROMAN = { 'Ⅰ': 1, 'Ⅱ': 2, 'Ⅲ': 3, 'Ⅳ': 4, 'Ⅴ': 5, 'Ⅵ': 6, 'Ⅶ': 7, 'Ⅷ': 8, 'Ⅸ': 9, 'Ⅹ': 10 };
export function normalizeChapter(s) {
  const t = String(s ?? '').trim();
  if (!t) return '';
  const m = t.match(/^(\d+|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ])\s*\.?\s*(단원)?$/);
  if (m) return (ROMAN[m[1]] || parseInt(m[1], 10)) + '단원';
  return t.replace(/\s+/g, ' ');
}
export function chapterNumber(ch) {
  const m = String(ch || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

// ── 출제 범위(주제) 목록을 단원별 접기(토글)로 묶어 그리기 ──────────
// 문제에 단원(chapter)이 저장돼 있으면 그대로 쓰고, 없는 예전 문제만 주제 번호로 추정한다.
// 한국사: 모든 주제 → 1단원 / 세계사: 주제 1~14 → 1단원, 주제 16~22 → 2단원
// 범위 밖(번호 없는 주제 등)은 '기타'로 모은다. 접힌 상태에서도 단원 체크박스로 한 번에 선택·해제 가능.
function unitNumber(unit) {
  const m = String(unit || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}
function legacyChapterOfUnit(room, unit) {
  const n = unitNumber(unit);
  if (room === 'korea') return '1단원';
  if (n !== null && n >= 1 && n <= 14) return '1단원';
  if (n !== null && n >= 16 && n <= 22) return '2단원';
  return '기타';
}
export function chapterOfQuestion(room, q) {
  return (q && q.chapter) || legacyChapterOfUnit(room, q && q.unit);
}
// 단원 순서: 번호 순, 번호 없는 단원은 뒤, '기타'는 맨 끝
export function compareChapters(a, b) {
  if (a === b) return 0;
  if (a === '기타') return 1;
  if (b === '기타') return -1;
  return (chapterNumber(a) ?? 999) - (chapterNumber(b) ?? 999) || String(a).localeCompare(String(b), 'ko');
}
const openChapters = new Set(); // 다시 그려도 펼침 상태 유지
let unitGroupCssAdded = false;
function addUnitGroupCss() {
  if (unitGroupCssAdded) return;
  unitGroupCssAdded = true;
  const st = document.createElement('style');
  st.textContent = `
  .unit-group + .unit-group{ margin-top:4px; }
  .unit-group-head{ display:flex; align-items:center; gap:8px; padding:6px 4px; font-size:.92rem; font-weight:700; border-radius:8px; background:#eef2fb; }
  .unit-group-head input{ width:18px; height:18px; margin:0; flex:0 0 auto; cursor:pointer; }
  .unit-group-toggle{ flex:1; display:flex; align-items:center; gap:6px; cursor:pointer; user-select:none; min-width:0; }
  .unit-group-toggle .arrow{ display:inline-block; transition:transform .15s; font-size:.75rem; }
  .unit-group.open > .unit-group-head .arrow{ transform:rotate(90deg); }
  .unit-group-toggle .cnt{ color:var(--sub, #6b7280); font-size:.78rem; font-weight:400; margin-left:auto; }
  .unit-group-body{ display:none; padding-left:14px; }
  .unit-group.open > .unit-group-body{ display:block; }
  .unit-group.course > .unit-group-head{ background:#dfe7f8; font-size:.98rem; }
  .unit-group.course > .unit-group-body .unit-group{ margin-top:4px; }
  .unit-group.course > .unit-group-body .unit-group-head{ background:#f3f6fc; }`;
  document.head.appendChild(st);
}
// ── 과목(가장 바깥 서랍) ──
// 과목을 나누는 방만 적는다. 문제에 course가 없으면(예전 문제·과목 칸을 비운 문제) 기본 과목으로 본다.
export const DEFAULT_COURSE = { korea: '한국사2' };
export function normalizeCourse(s) {
  return String(s ?? '').trim().replace(/\s+/g, '');   // '한국사 1' → '한국사1'
}
export function courseOfQuestion(room, q) {
  return (q && normalizeCourse(q.course)) || DEFAULT_COURSE[room] || '';
}
function makeUnitGroup(key, label, cntText) {
  const wrap = document.createElement('div');
  wrap.className = 'unit-group' + (openChapters.has(key) ? ' open' : '');
  const head = document.createElement('div');
  head.className = 'unit-group-head';
  const gcb = document.createElement('input');
  gcb.type = 'checkbox';
  gcb.title = label + ' 전체 선택/해제';
  const toggle = document.createElement('div');
  toggle.className = 'unit-group-toggle';
  toggle.innerHTML = `<span class="arrow">▶</span> ${escapeHtml(label)} <span class="cnt">${cntText}</span>`;
  head.append(gcb, toggle);
  const body = document.createElement('div');
  body.className = 'unit-group-body';
  toggle.onclick = () => {
    wrap.classList.toggle('open');
    if (wrap.classList.contains('open')) openChapters.add(key); else openChapters.delete(key);
  };
  wrap.append(head, body);
  return { wrap, body };
}
export function renderUnitGroups(box, allUnits, selectedUnits, room, onChange) {
  addUnitGroupCss();
  // 과목 → 단원 → 주제. 과목을 나누지 않는 방(세계사)은 과목 이름이 ''인 한 묶음이라 단원 서랍만 그린다.
  const courses = new Map();
  allUnits.slice()
    .sort((a, b) => (unitNumber(a.unit) ?? 999) - (unitNumber(b.unit) ?? 999) || String(a.unit).localeCompare(String(b.unit)))
    .forEach((u) => {
      const co = courseOfQuestion(room, u);
      const ch = u.chapter || legacyChapterOfUnit(room, u.unit);
      if (!courses.has(co)) courses.set(co, new Map());
      const groups = courses.get(co);
      if (!groups.has(ch)) groups.set(ch, []);
      groups.get(ch).push(u);
    });
  box.innerHTML = '';
  [...courses.keys()].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true })).forEach((co) => {
    const groups = courses.get(co);
    let parent = box;
    if (co) {
      const total = [...groups.values()].flat().reduce((s, u) => s + u.count, 0);
      const g = makeUnitGroup('과목:' + co, co, `단원 ${groups.size}개 · ${total}문제`);
      g.wrap.classList.add('course');
      box.appendChild(g.wrap);
      parent = g.body;
    }
    [...groups.keys()].sort(compareChapters).forEach((ch) => {
      const list = groups.get(ch);
      const total = list.reduce((s, u) => s + u.count, 0);
      const g = makeUnitGroup(co + '|' + ch, ch, `주제 ${list.length}개 · ${total}문제`);
      list.forEach((u) => {
        const row = document.createElement('label');
        row.className = 'unit-row';
        const checked = selectedUnits.has(u.unit) ? 'checked' : '';
        row.innerHTML = `<input type="checkbox" data-unit="${escapeHtml(u.unit)}" ${checked}> ${escapeHtml(u.unit)} <span class="cnt">${u.count}문제</span>`;
        g.body.appendChild(row);
      });
      parent.appendChild(g.wrap);
    });
  });
  // 서랍(과목·단원) 체크박스는 자기 아래 모든 주제 체크박스를 한 번에 선택·해제한다
  const groupBoxes = Array.from(box.querySelectorAll('.unit-group')).map((wrap) => ({
    gcb: wrap.querySelector(':scope > .unit-group-head > input'),
    leaves: Array.from(wrap.querySelectorAll('input[data-unit]')),
  }));
  const syncAll = () => {
    groupBoxes.forEach(({ gcb, leaves }) => {
      const n = leaves.filter((cb) => cb.checked).length;
      gcb.checked = leaves.length > 0 && n === leaves.length;
      gcb.indeterminate = n > 0 && n < leaves.length;
    });
  };
  box.querySelectorAll('input[data-unit]').forEach((cb) => {
    cb.onchange = () => {
      if (cb.checked) selectedUnits.add(cb.dataset.unit);
      else selectedUnits.delete(cb.dataset.unit);
      syncAll();
      onChange && onChange();
    };
  });
  groupBoxes.forEach(({ gcb, leaves }) => {
    gcb.onchange = () => {
      const on = gcb.checked;
      leaves.forEach((cb) => {
        cb.checked = on;
        if (on) selectedUnits.add(cb.dataset.unit);
        else selectedUnits.delete(cb.dataset.unit);
      });
      syncAll();
      onChange && onChange();
    };
  });
  syncAll();
}

export function poolFromQuestions(questionsObj, units) {
  const entries = Object.entries(questionsObj || {});
  if (!units || units.length === 0) return entries;
  const unitSet = new Set(units);
  return entries.filter(([, q]) => unitSet.has(q.unit));
}

// ── 문제 '주제(unit)' → pages.json 속 실제 프레젠테이션 슬라이드 매칭("다시 배우기") ──
// 문제 은행의 주제명과 pages.json 제목은 완전히 같은 문구가 아닐 수 있어(예: "·" vs ",")
// 1) 완전 일치 → 2) 앞의 두 자리 차시 번호("01.") 일치 → 3) 공백·문장부호를 지운 뒤 포함 관계
// 순서로 느슨하게 매칭한다. 매칭되는 슬라이드가 없으면 null.
function flattenSubjectPages(subject) {
  const pages = [];
  (subject.pages || []).forEach((p) => pages.push(p));
  (subject.groups || []).forEach((g) => (g.pages || []).forEach((p) => pages.push(p)));
  return pages;
}

function normalizeTitle(s) {
  return String(s || "").replace(/[\s.,·・()\[\]{}'"‘’“”\-:：]/g, "").toLowerCase();
}

export function findLessonForUnit(pagesData, subjectName, unit) {
  if (!pagesData || !unit) return null;
  const subject = (pagesData.subjects || []).find((s) => s.name === subjectName);
  if (!subject) return null;
  const pages = flattenSubjectPages(subject);
  if (!pages.length) return null;

  const exact = pages.find((p) => p.title === unit);
  if (exact) return exact;

  const m = String(unit).match(/^(\d{2})\./);
  if (m) {
    const re = new RegExp("^" + m[1] + "\\.");
    const byNum = pages.find((p) => re.test(p.title || ""));
    if (byNum) return byNum;
  }

  const nu = normalizeTitle(unit);
  if (nu) {
    const byContain = pages.find((p) => {
      const nt = normalizeTitle(p.title);
      return nt && (nt.includes(nu) || nu.includes(nt));
    });
    if (byContain) return byContain;
  }
  return null;
}

// ── "최근 주제 우선" 출제: 단원 번호가 클수록, 같은 단원 안에서는 주제 번호(주제 01 → 1)가 클수록 최근으로 본다 ──
export function unitOrderNum(unit) {
  const m = String(unit || "").match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}
// 문제(q) 또는 주제명 문자열 → 정렬용 숫자. 단원이 있으면 단원×1000 + 주제 번호(단원마다 주제 01부터 다시 시작해도 순서 유지)
function recencyOrderNum(x) {
  if (typeof x === "string") return unitOrderNum(x);
  const n = unitOrderNum(x && x.unit);
  if (n === null) return null;
  const c = chapterNumber(x && x.chapter);
  return c === null ? n : c * 1000 + n;
}

// list: 이번 라운드에 등장하는 문제(q) 배열(예전처럼 주제명 배열도 가능). 반환값은 문제(또는 주제명) → 가중치(가장 예전 주제=1, 가장 최근=maxWeight) 함수.
// 숫자가 없는 주제는 가장 예전(=1)으로 취급한다.
export function recencyWeightFn(list, maxWeight = 3) {
  const nums = (list || []).map(recencyOrderNum).filter((n) => n !== null);
  if (nums.length === 0) return () => 1;
  const lo = Math.min(...nums), hi = Math.max(...nums);
  return (x) => {
    const n = recencyOrderNum(x);
    if (n === null || hi === lo) return 1;
    return 1 + ((n - lo) / (hi - lo)) * (maxWeight - 1);
  };
}

// 가중치에 따라 문제가 여러 번 들어간 큐를 만든다(같은 문제가 바로 붙지 않게 최대한 벌려줌).
export function weightedQueue(entries, weightOf) {
  const bag = [];
  for (const [qid, q] of entries) {
    const w = Math.max(1, Math.round(weightOf(q)));
    for (let i = 0; i < w; i++) bag.push(qid);
  }
  const arr = shuffle(bag);
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] === arr[i - 1]) {
      for (let j = i + 1; j < arr.length; j++) {
        if (arr[j] !== arr[i - 1] && (j + 1 >= arr.length || arr[j + 1] !== arr[i])) {
          [arr[i], arr[j]] = [arr[j], arr[i]];
          break;
        }
      }
    }
  }
  return arr;
}

// 가중치를 반영해 k개를 비복원 추출 (Efraimidis–Spirakis). 출제 문항 수를 제한할 때 사용.
export function weightedSample(entries, weightOf, k) {
  return entries
    .map(([qid, q]) => [qid, Math.pow(Math.random(), 1 / Math.max(0.01, weightOf(q)))])
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map((x) => x[0]);
}

// ── 팀전 모드 ──
export const TEAM_OPTIONS = [
  { key: "red", label: "🔴 빨강팀", color: "#e85d75" },
  { key: "blue", label: "🔵 파랑팀", color: "#5aa9e6" },
  { key: "green", label: "🟢 초록팀", color: "#7bd389" },
  { key: "purple", label: "🟣 보라팀", color: "#c792ea" },
  { key: "yellow", label: "🟡 노랑팀", color: "#f5c542" },
];

export function teamInfo(key) {
  return TEAM_OPTIONS.find((t) => t.key === key) || null;
}

export function teamStandings(players) {
  const map = new Map();
  (players || []).forEach((p) => {
    if (!p.team) return;
    const cur = map.get(p.team) || { team: p.team, floor: 0, correct: 0, members: 0 };
    cur.floor += p.floor || 0;
    cur.correct += p.correct || 0;
    cur.members += 1;
    map.set(p.team, cur);
  });
  return Array.from(map.values()).sort((a, b) => b.floor - a.floor || b.correct - a.correct);
}

// 팀전 아이템: '선두권 견제' 공격 아이템이 노릴 상대 팀 하나를 고른다.
// 내 팀을 뺀 팀 중 층수 합이 가장 높은 팀(= 견제 대상). 상대 팀이 없으면 null → 호출부에서 자기 강화로 전환.
export function pickTargetTeam(players, myTeam) {
  const rivals = teamStandings(players).filter((s) => s.team !== myTeam && s.members > 0);
  return rivals.length ? rivals[0].team : null;
}

// 내 팀이 현재 선두(1등) 팀인지 (팀이 2개 이상일 때만 의미 있음).
export function isTeamLeader(players, myTeam) {
  if (!myTeam) return false;
  const st = teamStandings(players).filter((s) => s.members > 0);
  return st.length >= 2 && st[0].team === myTeam;
}

// 팀전 매운맛에서 '선두 팀 견제' 아이템이 얼마나 자주 나올지(0~1).
// 선두와의 1인당 평균 층수 격차가 클수록 ↑, 그리고 우리 팀 순위가 뒤(3·4등)일수록 ↑. 선두 팀은 0.
export function teamAttackBias(players, myTeam) {
  if (!myTeam) return 0;
  const st = teamStandings(players).filter((s) => s.members > 0);
  if (st.length < 2) return 0;
  const avg = (s) => (s.members ? (s.floor || 0) / s.members : 0);
  const ranked = st.slice().sort((a, b) => avg(b) - avg(a));
  const myRank = ranked.findIndex((s) => s.team === myTeam);   // 0 = 선두
  if (myRank <= 0) return 0;                                    // 선두 팀은 견제 가중 없음
  const gap = avg(ranked[0]) - avg(ranked[myRank]);            // 선두와의 1인당 평균 층수 차이
  if (gap <= 2) return 0;
  const gapFactor = Math.min(1, (gap - 2) / 10);              // 2층=0, 12층 이상=1
  // 순위가 뒤일수록 더 강하게: 2등=0.5, 최하위=1.0 (팀이 2개면 그냥 1.0)
  const rankFactor = ranked.length > 2 ? 0.5 + 0.5 * (myRank - 1) / (ranked.length - 2) : 1;
  return gapFactor * rankFactor;
}

// ── 역전 이벤트(2배 찬스) ──
// 관리자가 버튼으로 수동 발동만 함 (admin.html의 bonusNowBtn)

// round(status/end_time/duration_sec/bonus)와 현재 시각(serverNow())을 받아
// 지금 보너스 구간이면 {start,end,mult,remaining}, 아니면 null 반환
export function activeBonus(round, nowMs) {
  if (!round || !round.bonus || !round.bonus.length || round.end_time == null || !round.duration_sec) return null;
  const startMs = round.end_time - round.duration_sec * 1000;
  const elapsed = (nowMs - startMs) / 1000;
  const win = round.bonus.find((b) => elapsed >= b.start && elapsed < b.end);
  return win ? { ...win, remaining: Math.max(0, Math.ceil(win.end - elapsed)) } : null;
}

// ── 아이템전 ──────────────────────────────────────
// round.items_mode: 'off' | 'nanta'(난타전) | 'spicy'(매운맛)
//   nanta : 저격 아이템이 주력인 난투 모드. 정답마다 아이템 1개, 아래 등수도 상위권을 저격할 수 있음.
//           저격 대상은 '상위 NANTA_TARGET_TOP등'(격차 조건 없음). 상위권은 방어·해독 아이템을 훨씬 자주 받음.
//           인생 한방은 안 나옴 (방구석 축제는 하위권에게 그대로 나옴).
//   spicy : 자기 강화 + 전체 이벤트 + '선두권 견제'(상위권만 겨냥). 3연속 정답마다 아이템 1개.
// 아이템 보유는 1개 한도.
// 팀전에서도 동작하며, '선두권 견제' 아이템은 내 팀이 아닌 '선두 상대 팀 전원'에게 적용된다.
// (구버전 값 'mild'(순한맛)은 호출부에서 'nanta'로 취급한다.)
export const ITEMS = {
  boost:    { emoji: '⚡',  name: '부스터',    kind: 'self',    desc: '다음 정답 3개 2배' },
  ladder:   { emoji: '🪜',  name: '사다리',    kind: 'self',    desc: '즉시 +2층' },
  rocket:   { emoji: '🚀',  name: '로켓 점프',  kind: 'self',    desc: '즉시 +5층' },
  reroll:   { emoji: '🔁',  name: '리롤',      kind: 'self',    desc: '지금 문제를 다른 문제로 교체' },
  shield:   { emoji: '🛡️',  name: '콤보 방패',  kind: 'self',    desc: '다음 오답에도 연속이 안 끊김' },
  goldenbell:{ emoji: '🎯', name: '골든벨',     kind: 'self',    desc: '다음 정답은 ×3! 틀리면 연속 끊김 -2층' },
  clover:   { emoji: '🍀',  name: '네잎클로버', kind: 'self',    desc: '30초간 정답마다 50%로 +1층 더' },
  roulette: { emoji: '🎰',  name: '행운의 룰렛', kind: 'self',    desc: '즉시 +1 ~ +8층 랜덤!' },
  lottery:  { emoji: '🎫',  name: '복권',      kind: 'self',    desc: '즉시 +3 ~ +10층 랜덤! (+10은 4%)' },
  undo:     { emoji: '🪃',  name: '되돌리기',   kind: 'self',    desc: '방금 틀린 문제를 없던 일로 (오답 -1·연속 복구)' },
  jackpot:  { emoji: '🎲',  name: '인생 한방',  kind: 'self',    desc: '다음 정답 +20층 / 오답 -10층 (개인전·팀전 공통)' },
  snowball: { emoji: '🌀',  name: '눈덩이',    kind: 'self',    desc: '다음 정답에 지금 연속 수만큼 층수 추가 (최대 10층)' },
  vest:     { emoji: '🛟',  name: '구명조끼',  kind: 'self',    desc: '20초간 틀려도 층수·연속이 안 깎임' },
  barrier:  { emoji: '🔰',  name: '쉴드',      kind: 'self',    desc: '5초간 모든 방해 공격에 무적 (그 사이 나를 노린 공격 아이템은 그대로 사라짐)' },
  randombox:{ emoji: '🎁',  name: '랜덤박스',  kind: 'self',    desc: '즉시 다른 아이템 하나를 뽑아 바로 발동' },
  cure:     { emoji: '🍵',  name: '해독',      kind: 'defense', desc: '나에게 걸린 방해를 즉시 해제' },
  angel:    { emoji: '👼',  name: '천사',      kind: 'defense', desc: '나에게 걸린 방해를 즉시 해제' },
  mirror:   { emoji: '🪞',  name: '반사경',     kind: 'defense', desc: '10초간 날아오는 첫 견제를 쏜 사람에게 반사' },
  siren:    { emoji: '🚨',  name: '사이렌',    kind: 'defense', desc: '10초간 날아오는 첫 견제를 쏜 사람에게 반사' },
  festival: { emoji: '🌈',  name: '축제',      kind: 'global',  desc: '20초간 우리 팀 전원 2배' },
  anthem:   { emoji: '📣',  name: '팀 응원가',  kind: 'global',  desc: '우리 팀 전원 다음 정답 1개 2배' },
  soloFest: { emoji: '🛋️',  name: '방구석 축제', kind: 'comeback', desc: '30초간 나만 2배' },
  comboSpark:{ emoji: '🎇', name: '콤보 스파크', kind: 'comeback', desc: '30초간 정답마다 카드 뒤집기 보너스! 연속 정답 2번마다 대박 확률 UP' },
  fog:      { emoji: '🌫️',  name: '안개',      kind: 'attack',  desc: '선두권 문제 화면이 5초간 흐려짐' },
  ice:      { emoji: '🧊',  name: '얼음',      kind: 'attack',  desc: '선두권이 얼음이 녹을 때까지 5초간 제출 불가 (답 입력은 가능)' },
  waterballoon:{ emoji: '💧', name: '물풍선',   kind: 'attack',  desc: '선두권이 물기가 마를 때까지 5초간 제출 불가 (답 입력은 가능)' },
  earthquake:{ emoji: '📳', name: '지진',      kind: 'attack',  desc: '선두권 문제 화면이 흔들리고 글자가 5초간 뒤섞임' },
  bee:      { emoji: '🐝',  name: '벌떼',      kind: 'attack',  desc: '선두권 문제가 5초간 벌떼에 가려짐' },
  snail:    { emoji: '🐌',  name: '느림보',    kind: 'attack',  desc: '선두권 다음 정답이 +1층만' },
  slide:    { emoji: '⬇️',  name: '미끄럼틀',  kind: 'attack',  desc: '선두권 -3층' },
  steal:    { emoji: '🥷',  name: '강탈',      kind: 'attack',  desc: '선두권 -5층, 나 +5층 (7초 안에 맞히면 방어 · 팀전은 상대 팀 1등만 -3)' },
  banana:   { emoji: '🍌',  name: '바나나',    kind: 'attack',  desc: '선두권이 바나나를 밟아 즉시 -2층' },
  mine:     { emoji: '💣',  name: '지뢰',      kind: 'attack',  desc: '카드 3장 중 1장만 생존, 나머지는 -1~-4층' },
};

// 방해(안개·얼음·물풍선·지진·벌떼) 지속시간은 매운맛·난타전 모두 5초로 통일.
// 피격 후 무적은 맞은 순간부터(모드 무관) — 시간형 방해(안개·얼음·물풍선·지진·벌떼)는 4초, 즉시형은 2초. 시간형이 걸려 있어도 4초가 지나면 다른 방해가 겹칠 수 있다.
// 무적 중 공격을 막아도 무적은 사라지지 않는다.
export const ITEM_FX_MS = {
  fog: 5000, ice: 5000, waterballoon: 5000, earthquake: 5000, bee: 5000, festival: 20000, immunity: 2000, immunityTimed: 4000,
  fogSpicy: 5000, iceSpicy: 5000, waterballoonSpicy: 5000, earthquakeSpicy: 5000, beeSpicy: 5000,
  fogNanta: 5000, iceNanta: 5000, waterballoonNanta: 5000, earthquakeNanta: 5000, beeNanta: 5000,
  soloFest: 30000, soloFestLast: 60000, clover: 30000, mirror: 10000, mirrorNanta: 10000, siren: 10000, sirenNanta: 10000, vest: 20000, barrier: 5000,
  comboSpark: 30000, comboSparkLast: 60000,   // 꼴찌(동률 포함)가 쓰면 1분으로 늘어남
  stealAmt: 5, stealDefenseMs: 7000, stealDefenseAmt: 1,   // 강탈(개인전): 방어 실패 시 5층, 방어 성공(그 문제를 제시간에 맞힘) 시 1층만
  snowballCap: 10,   // 눈덩이: 연속 정답 수만큼 추가되지만, 인생 한방(+20) 등과 밸런스 맞춰 최대 10층까지만
};

// 이번 판에서 뽑을 수 있는 아이템 key 목록. opts:
//   mode        : 'nanta'(난타전) | 'spicy'(매운맛) (그 밖의 값은 non-spicy = 난타전과 동일 취급)
//   canAttack   : 방해(attack) 아이템 후보 포함 (매운맛 + 뽑는 사람이 상위권이 아닐 때). 난타전은 무시하고 항상 포함.
//   canComeback : '방구석 축제'·'콤보 스파크' 포함 (개인전 하위권). 난타전도 포함(하위권은 저격 걱정 없이 몰래 버프).
//   canJackpot  : '인생 한방' 포함 (하위 50%=중하위권 이하일 때만). 난타전에선 안 나옴.
//   teamMode    : 팀전 여부 — '팀 응원가'는 팀전만
//   teamLeader  : 팀전 1등 팀 — 전체(global: 축제·응원가) 아이템 제외, 개인 향상만 (난타전에선 저격은 그대로 나옴)
//   defenseHeavy: 난타전 개인 랭킹(1~3, 저격 후보 밖이면 0) — 방어 계열(해독·천사·쉴드·반사경·사이렌)이 이 상위 3명에게만 나옴
// 방어 계열 아이템('해독'·'천사'·'쉴드'·'반사경'·'사이렌')은 매운맛에서는 하위권을 제외한 나머지에게, 난타전에서는 저격 후보인 상위 3등(defenseHeavy)에게만 나온다.
export function itemPool(opts = {}) {
  const { mode = 'nanta', canAttack = false, canComeback = false, teamMode = false, teamLeader = false } = opts;
  const nanta = mode === 'nanta';
  return Object.entries(ITEMS)
    .filter(([k, it]) => {
      if (nanta && (k === 'vest' || k === 'undo' || k === 'reroll' || k === 'shield')) return false;   // 난타전 제외: 구명조끼·되돌리기·리롤·콤보방패
      if (it.kind === 'attack') return nanta || (mode === 'spicy' && canAttack && !teamLeader);
      if (it.kind === 'global') {
        if (teamLeader) return false;
        if (k === 'anthem') return teamMode;
        if (k === 'festival') return !nanta && teamMode;   // '축제'는 팀전 전용(개인전 제외) + 난타전은 저격 위주 밸런스 유지를 위해 제외
        return true;
      }
      if (it.kind === 'comeback') return canComeback;
      if (k === 'jackpot') return !!opts.canJackpot && !nanta;   // '인생 한방'은 중하위권 이하만, 난타전 제외
      if (k === 'cure' || k === 'angel' || k === 'barrier' || k === 'mirror' || k === 'siren') {
        // '해독'·'천사'·'쉴드'·'반사경'·'사이렌'(모두 방어 계열) — 매운맛은 하위권 제외 누구나, 난타전은 저격 후보 상위 3등(defenseHeavy)에게만
        return (mode === 'spicy' && !canComeback) || (nanta && !!opts.defenseHeavy);
      }
      if (k === 'randombox') return false;   // '랜덤박스'는 학생이 뽑아서 얻지 않음 — 교사가 직접 뿌릴 때만 받음
      return true;
    })
    .map(([k]) => k);
}

// opts.attackBias(0~1): 클수록 방해(attack) 아이템이 뽑힐 확률이 올라간다. 0이면 균등 추첨.
//   팀전에서는 이 값이 '뒤처진 정도'라, 팀전이면 '🌈축제' 가중치도 같이 올린다(하위권 팀일수록 축제 자주).
// opts.jackpotTier(0|1|2): '인생 한방' 가중치 — 1=중하위권(4배), 2=하위권(6배).
//   ('인생 한방'은 opts.canJackpot 일 때만 풀에 들어오므로 실제로는 tier 1·2에서만 쓰임)
// comeback 아이템('방구석 축제'·'콤보 스파크')은 가중치 10배 — 하위권에게 자주 나오도록.
// opts.canComeback(하위권)이면 🎫복권·🚀로켓 점프도 6배로 우대해 역전 기회를 더 준다.
// 난타전(mode='nanta'): 저격이 주력이라 방해 아이템 가중치를 크게(10배) 준다. (구명조끼·되돌리기·리롤은 난타전 풀에서 제외됨)
//   opts.defenseHeavy(난타전 개인 랭킹 1~3, 그 밖은 0)만 방어 계열(해독·천사·쉴드·반사경·사이렌)을 받을 수 있고,
//   그 안에서도 맞을 확률(NANTA_TARGET_WEIGHTS = 80/15/5)에 비례해 1등이 가장 자주, 3등은 아주 가끔 받는다.
//   1등 기준 🪞반사경·🚨사이렌은 견제와 동률인 10배, 🍵해독·👼천사·🔰쉴드는 그 절반인 5배.
export function rollItem(opts = {}) {
  const pool = itemPool(opts);
  if (!pool.length) return null;
  const nanta = opts.mode === 'nanta';
  const dh = nanta && opts.defenseHeavy;   // 1~3등 랭크(방어 계열 우대) 또는 0/false
  const dw = dh ? NANTA_TARGET_WEIGHTS[dh - 1] / NANTA_TARGET_WEIGHTS[0] : 0;   // 1등 기준 상대 비율(1 / 0.1875 / 0.0625)
  const bias = opts.attackBias || 0;
  const aw = nanta ? 10 : (bias > 0 ? 1 + 8 * Math.min(1, bias) : 1);   // 견제 아이템 가중치 (난타전은 랭킹 무관 항상 10배)
  const fw = opts.teamMode && bias > 0 ? 1 + 5 * Math.min(1, bias) : 1;   // 팀전 '🌈축제' 최대 6배
  const jw = opts.jackpotTier === 2 ? 6 : opts.jackpotTier === 1 ? 4 : 1;   // '인생 한방'
  const weights = pool.map((k) => {
    const kind = ITEMS[k] && ITEMS[k].kind;
    if (k === 'jackpot') return jw;
    if (k === 'festival') return fw;
    if (dh && (k === 'mirror' || k === 'siren')) return 10 * dw;   // 1등 10배, 2등 1.875배, 3등 0.625배
    if (dh && (k === 'cure' || k === 'angel' || k === 'barrier')) return 5 * dw;   // 반사경·사이렌의 절반
    if (kind === 'attack') return aw;
    if (kind === 'comeback') return 10;
    if (opts.canComeback && (k === 'lottery' || k === 'rocket')) return 6;   // 하위권 컴백 지원 아이템 우대
    return 1;
  });
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// '복권' 아이템: 즉시 +3 ~ +10층. +10은 4%, 나머지는 층수가 낮을수록 잘 나온다.
export function rollLottery() {
  const table = [[3, 24], [4, 21], [5, 17], [6, 13], [7, 9], [8, 7], [9, 5], [10, 4]];
  const total = table.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [v, w] of table) {
    r -= w;
    if (r <= 0) return v;
  }
  return 3;
}

// 상위 그룹 크기: 15명 이하면 3명, 그보다 많으면 인원의 20%(최소 3).
export function topGroupSize(count) {
  return count <= 15 ? 3 : Math.max(3, Math.round(count * 0.2));
}

// players: [{id, name, floor, ...}] (id 포함). id가 상위 그룹 안에 있는지.
export function inTopGroup(players, id) {
  const ranked = rankedPlayers(players);
  const n = topGroupSize(ranked.length);
  return ranked.slice(0, n).some((p) => p.id === id);
}

// 난타전 저격 대상 = 상위 몇 등까지인지.
export const NANTA_TARGET_TOP = 3;

// 난타전 저격 확률(1·2·3등 순): 80% / 15% / 5%. 방어 계열 아이템 우대도 같은 비율로 맞춘다(맞을 확률이 높을수록 방어도 자주).
export const NANTA_TARGET_WEIGHTS = [80, 15, 5];

// id가 상위 n등 안에 드는지 (난타전에서 '상위권 = 방어 아이템 우대' 판정용).
export function inTopRanks(players, id, n) {
  return rankedPlayers(players).slice(0, n).some((p) => p.id === id);
}

// 하위권: 참가 6명 이상일 때, 순위 하위 topGroupSize명 중 '중위권보다 2층 이상 뒤처진' 사람.
// '방구석 축제'(혼자 30초 2배) 아이템을 이들에게만 준다 — 등수가 낮아 속상해하는 학생 사기 진작용.
export function inBottomGroup(players, id) {
  const ranked = rankedPlayers(players);
  if (ranked.length < 6) return false;
  const n = topGroupSize(ranked.length);
  const me = ranked.find((p) => p.id === id);
  if (!me) return false;
  if (!ranked.slice(-n).some((p) => p.id === id)) return false;
  const medianFloor = ranked[Math.floor(ranked.length / 2)]?.floor || 0;
  return medianFloor - (me.floor || 0) >= 2;
}

// 중하위권: 참가 4명 이상일 때 현재 층수가 중앙값 이하인 학생(하위 ~50%).
// '인생 한방' 아이템 가중치를 올려 역전 기회를 더 준다.
export function inLowerHalf(players, id) {
  const ranked = rankedPlayers(players);
  if (ranked.length < 4) return false;
  const me = ranked.find((p) => p.id === id);
  if (!me) return false;
  const medianFloor = ranked[Math.floor(ranked.length / 2)]?.floor || 0;
  return (me.floor || 0) <= medianFloor;
}

// 참가 인원에 따라 '뒤에서 몇 명까지'를 하위권 우대 대상으로 볼지 정한다.
// 5명 이하: 대상 없음 · 6~10명: 꼴찌 1명 · 11~15명: 3명 · 16~20명: 5명 · 21명 이상: 8명.
function lastGroupSize(count) {
  if (count <= 5) return 0;
  if (count <= 10) return 1;
  if (count <= 15) return 3;
  if (count <= 20) return 5;
  return 8;
}

// id가 위 기준의 '뒤에서 N명' 안에 드는지. '방구석 축제'·'콤보 스파크' 지속시간을 1분으로 늘려주는 데 쓰인다.
export function isLastGroup(players, id) {
  const ranked = rankedPlayers(players);
  const n = lastGroupSize(ranked.length);
  if (n <= 0) return false;
  return ranked.slice(-n).some((p) => p.id === id);
}

// 방해 대상 후보: 상위 그룹 중 '중위권보다 일정 층 이상 앞선' 사람(자신 제외). 랭킹 순으로 반환.
// 후보가 없으면 [] → 호출부에서 자기 강화로 전환한다.
// spicy(매운맛): 상위 그룹을 1명 넓히고 필요 격차를 4→2층으로 낮춰 접전에서도 견제가 들어간다.
// nanta(난타전): 격차 조건 없이 '상위 NANTA_TARGET_TOP등(=상위권)'이 후보(자신 제외). 아래 등수도 상위권을 저격할 수 있다.
export function attackCandidates(players, byId, spicy = false, nanta = false) {
  // 연결이 끊긴 학생(곧 자동으로 내보내짐)은 공격해도 효과가 없으므로 대상 순위에서 뺀다
  const ranked = rankedPlayers(players.filter((p) => !isOffline(p)));
  if (ranked.length < 2) return [];
  if (nanta) {
    return ranked.slice(0, NANTA_TARGET_TOP)
      .filter((p) => p.id !== byId)
      .map((p, i) => ({ ...p, rank: i + 1 }));
  }
  const n = topGroupSize(ranked.length) + (spicy ? 1 : 0);
  const medianFloor = ranked[Math.floor(ranked.length / 2)]?.floor || 0;
  const gap = spicy ? 2 : 4;
  return ranked
    .slice(0, n)
    .map((p, i) => ({ ...p, rank: i + 1 }))
    .filter((p) => p.id !== byId
      && (p.floor || 0) - medianFloor >= gap);
}

// 후보(랭킹 순) 중 하나를 가중치로 고른다. 매운맛은 1·2·3위에 50/30/20, 그 아래는 완만히 감소.
// 난타전(nanta=true)은 후보가 상위 3명뿐이라 1등 80% / 2등 15% / 3등 5%로 더 쏠리게 한다.
export function pickAttackTarget(candidates, nanta = false) {
  if (!candidates.length) return null;
  const W = nanta ? NANTA_TARGET_WEIGHTS : [50, 30, 20, 12, 8, 5, 3, 2, 1];
  const weights = candidates.map((_, i) => (W[i] ?? 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

// ── 학생별 랜덤 캐릭터 배정 ──
export const ANIMAL_EMOJIS = [
  "🐰", "🐱", "🐯", "🐻", "🐼", "🐨", "🦁", "🐵", "🐶", "🦊",
  "🐸", "🐷", "🐹", "🐭", "🐮", "🐔", "🦉", "🐢", "🐙", "🦄",
  "🐧", "🐬", "🦋", "🐿️"
];

// 이미 배정된 캐릭터(existingAvatars)와 겹치지 않는 걸 우선 고르고,
// 다 떨어지면(학생 수 > 캐릭터 종류) 아무거나 랜덤으로 고름
export function pickAvatarEmoji(existingAvatars) {
  const taken = new Set(existingAvatars || []);
  const free = ANIMAL_EMOJIS.filter((e) => !taken.has(e));
  const pool = free.length ? free : ANIMAL_EMOJIS;
  return pool[Math.floor(Math.random() * pool.length)];
}
