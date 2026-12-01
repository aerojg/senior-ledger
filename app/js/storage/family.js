/* Copyright (c) 2026 aerojg. All rights reserved. See LICENSE. */
// 가족 기록 보내기·받아 합치기 (F4-1)
// 1단계: 보낼 기록을 고르고 건수·합계를 계산한다. 2단계: 고른 기록을 파일 내용과 파일 이름으로 만든다.
// 3단계(받기): 고른 파일 검사 → 합치기 계산(미리보기) → 저장. 화면은 familyReceive.js에서 이어 붙인다.
// 설계: 가계부자_추가개발_일정표_v0.4.md F4-1 (2026-12-02 확정)

import { listTransactionsBetween, listTransactionsByPeriod, sumTransactions } from './transactions.js';
import { dbGetAll, newId } from './db.js';
import { isValidDateStr, periodKeyOf, periodRange, shiftPeriodKey, todayStr } from './dates.js';
import { APP_VERSION, BACKUP_FORMAT } from './backup.js';
import { PAY_LABEL } from '../analysis/month.js';

export const FAMILY_FORMAT = 'gagyebuja-family';   // 내 기록 저장 파일('gagyebuja-backup')과 이름이 달라 [바꾸기]로 잘못 불러올 수 없다
export const FAMILY_VERSION = 1;

// 보낼 수 있는 기록인가: 내가 직접 적은 쓴 돈(지출)만 보낸다.
// 빼는 것: 수입·이체 / 지운 기록 / 미리 떼어 모으는 돈(reserveDeposit)과 그 돈으로 쓴 것(fromReserve)
//          / 결산에서 만든 기록(source 'settle') / 통계에서 뺀 칸의 기록(statsOff)
//          / 받아 온 기록(sharedFrom: 이름표가 붙은 것) — 되돌아가거나 남의 기록이 새어 나가지 않게
export function isSendable(r) {
  if (!r || r.type !== 'expense') return false;
  if (r.deletedAt) return false;
  if (r.reserveDeposit || r.fromReserve) return false;
  if (r.source === 'settle') return false;
  if (r.statsOff) return false;
  if (r.sharedFrom) return false;
  return true;
}

// rows 중 보낼 수 있고 고른 방법(payMethod)에 맞는 기록만 날짜순으로 돌려준다.
// methods가 비어 있으면 아무것도 고르지 않은 것이므로 빈 목록이다.
export function pickSendable(rows, methods) {
  if (!Array.isArray(methods) || methods.length === 0) return [];
  const want = new Set(methods);
  return rows
    .filter((r) => isSendable(r) && want.has(r.payMethod || 'etc'))
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
}

// 건수와 합계 (미리보기에 보여 줄 값)
export function sumSend(rows) {
  let total = 0;
  for (const r of rows) total += r.amount;
  return { count: rows.length, total };
}

// 기간(start~end, 둘 다 포함)과 방법으로 보낼 기록을 모은다.
export async function listSendable(db, { start, end, methods }) {
  if (!start || !end || start > end) return [];
  const rows = await listTransactionsBetween(db, start, end);
  return pickSendable(rows, methods);
}

// [지난달] [이번 달] 단추의 기간. 한 달 시작일 설정을 따른다.
export function presetRange(preset, startDay = 1, today = todayStr()) {
  const nowKey = periodKeyOf(today, startDay);
  const key = preset === 'last' ? shiftPeriodKey(nowKey, -1) : nowKey;
  return periodRange(key, startDay);
}

// ---- 2단계: 파일 만들기 ----

export const MAX_SENDER_LEN = 10;   // 이름표가 내역 한 줄에 들어가므로 짧게 둔다 (접은 화면 폭 340px)

function fail(message) {
  const e = new Error(message);
  e.userMessage = message;
  return e;
}

const pad2 = (n) => String(n).padStart(2, '0');
function localIso(d) {
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' +
    pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) +
    (off >= 0 ? '+' : '-') + pad2(Math.floor(a / 60)) + ':' + pad2(a % 60);
}

// 보내는 사람 이름(이름표)을 다듬고 검사한다. 앞뒤 공백을 지우고 안의 공백은 하나로 줄인다.
export function cleanSenderName(name) {
  const s = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (!s) throw fail('보내는 사람 이름을 적어 주세요.');
  if ([...s].length > MAX_SENDER_LEN) throw fail('이름은 ' + MAX_SENDER_LEN + '글자까지 적을 수 있어요.');
  return s;
}

// 파일에 담는 기록 한 건. 받는 앱에서 의미 없는 값(저금통·문자 중복 키·통계 제외 등)은 넣지 않는다.
function packRecord(r, memoIncluded) {
  const o = {
    id: r.id,
    date: r.date,
    amount: r.amount,
    categoryId: r.categoryId,
    payMethod: r.payMethod || 'etc',
    costType: r.costType,
    essential: !!r.essential,
    isJoy: !!r.isJoy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
  if (r.time) o.time = r.time;
  if (memoIncluded) {
    if (r.merchant) o.merchant = r.merchant;
    if (r.memo) o.memo = r.memo;
  }
  return o;
}

// rows: pickSendable로 고른 기록. categories: 내 앱의 분류 전체.
// 사용자가 직접 만든 분류 중 기록에 쓰인 것만 함께 담는다. 받는 앱에 없으면 새 분류로 더해진다.
export function buildFamilyFile({ rows, sender, range, methods, memoIncluded = true, categories = [], now = new Date() }) {
  const name = cleanSenderName(sender);
  if (!rows || rows.length === 0) throw fail('이 조건에 맞는 쓴 돈이 없어요.');
  const used = new Set(rows.map((r) => r.categoryId));
  const cats = categories.filter((c) => c.isUserDefined && used.has(c.id));
  const { count, total } = sumSend(rows);
  return {
    format: FAMILY_FORMAT,
    version: FAMILY_VERSION,
    createdAt: localIso(now),
    appVersion: APP_VERSION,
    sender: name,
    range: { start: range.start, end: range.end },
    payMethods: [...methods],
    memoIncluded: !!memoIncluded,
    count,
    total,
    categories: cats,
    records: rows.map((r) => packRecord(r, memoIncluded)),
  };
}

export function serializeFamily(file) {
  return JSON.stringify(file);
}

// 파일 이름 예: 가계부자_가족기록_아내_2026-12_현금.json
export function familyFileName({ sender, range, methods, startDay = 1 }) {
  const who = String(sender || '').replace(/[\\/:*?"<>|\s]+/g, '') || '가족';
  const key = periodKeyOf(range.start, startDay);
  const whole = periodRange(key, startDay);
  const when = whole.start === range.start && whole.end === range.end ? key : range.start + '_' + range.end;
  const ids = Object.keys(PAY_LABEL);
  const picked = ids.filter((id) => methods.includes(id));
  const how = picked.length === ids.length ? '전체' : picked.map((id) => PAY_LABEL[id]).join('+');
  return '가계부자_가족기록_' + who + '_' + when + '_' + how + '.json';
}

// ---- 받기 1단계: 파일 검사 (아무것도 바꾸지 않고 읽을 수 있는 파일인지만 본다) ----

const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const MAX_AMOUNT = 9999999999;           // transactions.js와 같은 한도
const COST_TYPES = ['fixed', 'variable', 'oneoff'];
const MAX_NAME_LEN = 20;                 // 보낼 때는 10글자까지지만 다른 방법으로 만든 파일도 읽을 수 있게 넉넉히 둔다

function familyRecordOk(r) {
  if (!isPlain(r)) return false;
  if (typeof r.id !== 'string' || !r.id) return false;
  if (!isValidDateStr(r.date)) return false;
  if (!Number.isInteger(r.amount) || r.amount < 1 || r.amount > MAX_AMOUNT) return false;
  if (typeof r.categoryId !== 'string' || !r.categoryId) return false;
  if (typeof r.payMethod !== 'string') return false;
  if (!COST_TYPES.includes(r.costType)) return false;
  if (!Number.isFinite(r.createdAt) || !Number.isFinite(r.updatedAt)) return false;
  for (const k of ['time', 'merchant', 'memo']) if (r[k] !== undefined && typeof r[k] !== 'string') return false;
  return true;
}

// 돌려주는 값: { ok: true, family, info } 또는 { ok: false, reason: 'broken' | 'newer' | 'backup' }
// 'backup'은 [내 기록 저장하기]로 만든 파일을 잘못 고른 경우다(그 파일은 [내 기록 저장·불러오기]에서 불러온다).
export function inspectFamily(text) {
  let obj;
  try { obj = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (e) { return { ok: false, reason: 'broken' }; }
  if (!isPlain(obj)) return { ok: false, reason: 'broken' };
  if (obj.format === BACKUP_FORMAT) return { ok: false, reason: 'backup' };
  if (obj.format !== FAMILY_FORMAT) return { ok: false, reason: 'broken' };
  if (!Number.isInteger(obj.version) || obj.version < 1) return { ok: false, reason: 'broken' };
  if (obj.version > FAMILY_VERSION) return { ok: false, reason: 'newer' };

  const sender = typeof obj.sender === 'string' ? obj.sender.replace(/\s+/g, ' ').trim() : '';
  if (!sender || [...sender].length > MAX_NAME_LEN) return { ok: false, reason: 'broken' };
  const r = obj.range;
  if (!isPlain(r) || !isValidDateStr(r.start) || !isValidDateStr(r.end) || r.start > r.end) return { ok: false, reason: 'broken' };
  if (!Array.isArray(obj.payMethods) || obj.payMethods.some((m) => typeof m !== 'string')) return { ok: false, reason: 'broken' };
  if (!Array.isArray(obj.records) || obj.records.length === 0) return { ok: false, reason: 'broken' };
  const ids = new Set();
  for (const rec of obj.records) {
    if (!familyRecordOk(rec) || ids.has(rec.id)) return { ok: false, reason: 'broken' };
    ids.add(rec.id);
  }
  const cats = obj.categories === undefined ? [] : obj.categories;
  if (!Array.isArray(cats)) return { ok: false, reason: 'broken' };
  for (const c of cats) {
    if (!isPlain(c) || typeof c.id !== 'string' || !c.id || typeof c.name !== 'string' || !c.name) return { ok: false, reason: 'broken' };
    if (c.kind !== 'expense') return { ok: false, reason: 'broken' };
  }

  const { count, total } = sumSend(obj.records);   // 머리말의 건수·합계는 믿지 않고 기록에서 다시 센다
  return {
    ok: true,
    family: { ...obj, sender, categories: cats },
    info: {
      sender,
      range: { start: r.start, end: r.end },
      payMethods: obj.payMethods.filter((m) => PAY_LABEL[m]),
      memoIncluded: obj.memoIncluded !== false,
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : '',
      count,
      total,
    },
  };
}

// ---- 받기 2단계: 합치기 계산과 저장 ----
// 규칙(2026-12-02 확정):
//  · 합친 날과 상관없이 기록은 보낸 그대로 "쓴 날짜" 자리에 들어간다. 그래서 그 달의 내역·결산에 그대로 반영된다.
//  · 내 앱에 같은 번호의 기록이 있으면 새로 더하지 않는다. 받아 온 기록을 보낸 쪽이 고쳐서 다시 보내면, 고친 쪽(늦게 바뀐 쪽)이 반영된다.
//  · 내 기록은 어떤 경우에도 덮어쓰지 않는다. 내가 지운 받은 기록도 되살리지 않는다. 다만 [빼기]로 뺀 묶음(shareRemoved)은 다시 합치면 되살린다.
//  · 받아 온 기록에는 이름표(sharedFrom)·묶음 번호(shareBatchId)·합친 때(sharedAt)가 붙고, 기록 종류는 늘 쓴 돈(expense)이다.

const COMMON_FIELDS = ['id', 'date', 'amount', 'categoryId', 'payMethod', 'costType', 'essential', 'isJoy', 'createdAt', 'updatedAt'];
const OPTIONAL_FIELDS = ['time', 'merchant', 'memo'];
const FALLBACK_CATEGORY = 'c14';       // 기타
const CAT_ORDER_START = 15;            // 내가 만든 분류의 화면 순서 (ui/categoryMake.js와 같은 값)
const CAT_ORDER_LIMIT = 90;
const isLive = (r) => !!r && !r.deletedAt;

// plan 계산: DB를 건드리지 않는 순수 계산이다.
// localTx / localCats: 지금 내 앱의 기록·분류 전체(삭제 표시한 것도 포함)
export function planFamilyMerge({ localTx, localCats, family, label, batchId, now = Date.now(), maxUserCategories = Infinity }) {
  const name = cleanSenderName(label);
  const txById = new Map(localTx.map((r) => [r.id, r]));
  const catById = new Map(localCats.map((c) => [c.id, c]));
  const catByName = new Map();
  for (const c of localCats) if (c.kind === 'expense') catByName.set(String(c.name).replace(/\s+/g, ' ').trim(), c.id);

  const plan = {
    label: name, batchId, sender: family.sender,
    putTx: [], putCats: [], changes: [],      // changes: 달별 합계 계산용 { before(옛 기록 또는 null), after(새 기록) }
    added: 0, updated: 0, revived: 0,
    skippedExisting: 0, skippedRemoved: 0,
    newCategories: [], mappedCategories: [], fallbackCount: 0,
  };

  // 분류 연결: 같은 번호가 있으면 그대로, 없으면 같은 이름의 내 분류에 연결, 그것도 없으면 새 분류로 더한다
  let activeUser = localCats.filter((c) => c.isUserDefined && c.kind === 'expense' && c.isActive !== false).length;
  let nextOrder = Math.max(CAT_ORDER_START - 1, ...localCats.filter((c) => c.isUserDefined && c.kind === 'expense').map((c) => c.order || 0)) + 1;
  const famCats = new Map((family.categories || []).map((c) => [c.id, c]));
  const catMap = new Map();
  const resolveCat = (id) => {
    if (catMap.has(id)) return catMap.get(id);
    let to = FALLBACK_CATEGORY, how = 'fallback';
    if (catById.has(id)) { to = id; how = 'same'; }
    else {
      const fc = famCats.get(id);
      const fname = fc ? String(fc.name).replace(/\s+/g, ' ').trim() : '';
      if (fc && catByName.has(fname)) { to = catByName.get(fname); how = 'mapped'; plan.mappedCategories.push(fname); }
      else if (fc && activeUser < maxUserCategories && nextOrder < CAT_ORDER_LIMIT) {
        const rec = {
          id: fc.id, name: fname, kind: 'expense',
          costTypeDefault: COST_TYPES.includes(fc.costTypeDefault) ? fc.costTypeDefault : 'variable',
          essentialDefault: !!fc.essentialDefault,
          order: nextOrder, isActive: true, isUserDefined: true, createdAt: now,
        };
        plan.putCats.push(rec); catById.set(rec.id, rec); catByName.set(fname, rec.id);
        activeUser += 1; nextOrder += 1; plan.newCategories.push(fname);
        to = rec.id; how = 'new';
      }
    }
    catMap.set(id, { to, how });
    return catMap.get(id);
  };

  const pack = (f) => {
    const m = resolveCat(f.categoryId);
    const o = {};
    for (const k of COMMON_FIELDS) o[k] = f[k];
    for (const k of OPTIONAL_FIELDS) if (f[k]) o[k] = f[k];
    o.categoryId = m.to;
    o.payMethod = PAY_LABEL[f.payMethod] ? f.payMethod : 'etc';
    o.essential = !!f.essential; o.isJoy = !!f.isJoy;
    o._fallback = m.how === 'fallback';
    return o;
  };

  for (const f of family.records) {
    const l = txById.get(f.id);
    if (!l) {
      const o = pack(f);
      if (o._fallback) plan.fallbackCount += 1;
      delete o._fallback;
      const rec = { ...o, type: 'expense', source: 'family', sharedFrom: name, shareBatchId: batchId, sharedAt: now, shareStart: family.range.start, shareEnd: family.range.end };
      plan.putTx.push(rec); plan.changes.push({ before: null, after: rec }); plan.added += 1;
    } else if (l.sharedFrom && l.deletedAt && l.shareRemoved) {
      // [빼기]로 뺀 묶음의 기록: 다시 합치면 되살린다
      const o = pack(f);
      if (o._fallback) plan.fallbackCount += 1;
      delete o._fallback;
      const rec = { ...o, type: 'expense', source: 'family', sharedFrom: name, shareBatchId: batchId, sharedAt: now, shareStart: family.range.start, shareEnd: family.range.end };
      plan.putTx.push(rec); plan.changes.push({ before: null, after: rec }); plan.revived += 1;
    } else if (l.deletedAt) {
      plan.skippedRemoved += 1;                    // 내가 지운 기록은 되살리지 않는다
    } else if (l.sharedFrom && (f.updatedAt || 0) > (l.updatedAt || 0)) {
      // 보낸 쪽이 고쳐서 다시 보낸 기록: 이름표·묶음은 처음 그대로 두고 내용만 새로 바꾼다
      const o = pack(f);
      if (o._fallback) plan.fallbackCount += 1;
      delete o._fallback;
      const rec = { ...l, ...o };
      if (family.memoIncluded !== false) {
        for (const k of OPTIONAL_FIELDS) if (!f[k]) delete rec[k];
      }
      plan.putTx.push(rec); plan.changes.push({ before: l, after: rec }); plan.updated += 1;
    } else {
      plan.skippedExisting += 1;                   // 이미 있는 기록(내 기록이 같은 번호인 경우 포함)
    }
  }
  plan.changeCount = plan.added + plan.updated + plan.revived;
  return plan;
}

// 쓴 돈 합계에 들어가는 기록인가 (받아 온 기록은 저금통과 이어지지 않으므로 지운 표시만 본다)
const counts = (r) => !!r && r.type === 'expense' && !r.deletedAt && !r.fromReserve && !r.statsOff;

// 달별 쓴 돈 변화: [{ key, before, after }] (key는 한 달 시작일을 따른 'YYYY-MM')
export async function previewFamilyMonths(db, plan, startDay = 1) {
  const delta = new Map();
  const bump = (key, n) => delta.set(key, (delta.get(key) || 0) + n);
  for (const c of plan.changes) {
    if (counts(c.before)) bump(periodKeyOf(c.before.date, startDay), -c.before.amount);
    if (counts(c.after)) bump(periodKeyOf(c.after.date, startDay), c.after.amount);
  }
  const months = [];
  for (const [key, d] of [...delta.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const rows = await listTransactionsByPeriod(db, key, startDay);
    const before = sumTransactions(rows).expense;
    months.push({ key, before, after: before + d });
  }
  return months;
}

// 계산한 plan으로 실제로 저장한다. 분류와 기록을 한 번의 저장 작업으로 쓰므로, 중간에 실패하면 아무것도 바뀌지 않는다.
export function applyFamilyMerge(db, plan) {
  return new Promise((resolve, reject) => {
    if (plan.putTx.length === 0 && plan.putCats.length === 0) { resolve(0); return; }
    const tx = db.transaction(['transactions', 'categories'], 'readwrite');
    try {
      for (const c of plan.putCats) tx.objectStore('categories').put(c);
      for (const r of plan.putTx) tx.objectStore('transactions').put(r);
    } catch (e) { try { tx.abort(); } catch (e2) { /* 이미 끝남 */ } reject(e); return; }
    tx.oncomplete = () => resolve(plan.putTx.length);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('저장이 취소됐어요.'));
  });
}

// 화면에서 한 번에 부르는 도우미: 지금 내 앱의 기록·분류를 읽어 plan을 만든다
export async function planFamilyMergeFromDb(db, { family, label, maxUserCategories }) {
  const [localTx, localCats] = await Promise.all([dbGetAll(db, 'transactions'), dbGetAll(db, 'categories')]);
  return planFamilyMerge({ localTx, localCats, family, label, batchId: newId(), now: Date.now(), maxUserCategories });
}

// ---- 받기 3단계: 받아 합친 묶음 보기와 빼기 ----

// 받아 합친 기록을 묶음 번호로 모아 돌려준다(지금 결산에 들어 있는 것만). 최근에 합친 순서.
export async function listFamilyBatches(db) {
  const all = await dbGetAll(db, 'transactions');
  const by = new Map();
  for (const r of all) {
    if (!r.sharedFrom || !r.shareBatchId || r.deletedAt) continue;
    let b = by.get(r.shareBatchId);
    if (!b) b = { batchId: r.shareBatchId, sender: r.sharedFrom, sharedAt: r.sharedAt || 0, count: 0, total: 0, start: r.shareStart || r.date, end: r.shareEnd || r.date, methods: new Set() };
    b.count += 1; b.total += r.amount;
    if (!r.shareStart && r.date < b.start) b.start = r.date;
    if (!r.shareEnd && r.date > b.end) b.end = r.date;
    b.methods.add(r.payMethod || 'etc');
    by.set(r.shareBatchId, b);
  }
  return [...by.values()]
    .map((b) => ({ ...b, methods: PAY_IDS_ORDER.filter((id) => b.methods.has(id)) }))
    .sort((a, b) => b.sharedAt - a.sharedAt);
}
const PAY_IDS_ORDER = Object.keys(PAY_LABEL);

// 묶음을 뺀다: 그 묶음의 기록에 지운 표시(deletedAt)와 [빼기]로 뺐다는 표시(shareRemoved)만 한다.
// 기록은 지워지지 않으므로 같은 파일을 다시 합치면 되살아난다. 돌려주는 값은 뺀 건수.
export function removeFamilyBatch(db, batchId, now = Date.now()) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    let n = 0;
    const req = store.getAll();
    req.onsuccess = () => {
      try {
        for (const r of req.result) {
          if (r.shareBatchId === batchId && !r.deletedAt) {
            store.put({ ...r, deletedAt: now, updatedAt: now, shareRemoved: true });
            n += 1;
          }
        }
      } catch (e) { try { tx.abort(); } catch (e2) { /* 이미 끝남 */ } reject(e); }
    };
    tx.oncomplete = () => resolve(n);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('저장이 취소됐어요.'));
  });
}
