/* Copyright (c) 2026 aerojg. All rights reserved. See LICENSE. */
// 가족 기록 보내기·받아 합치기 (F4-1)
// 1단계: 보낼 기록을 고르고 건수·합계를 계산한다. 2단계: 고른 기록을 파일 내용과 파일 이름으로 만든다.
// 받아 합치기와 화면은 다음 단계에서 이어 붙인다.
// 설계: 가계부자_추가개발_일정표_v0.4.md F4-1 (2026-12-02 확정)

import { listTransactionsBetween } from './transactions.js';
import { periodKeyOf, periodRange, shiftPeriodKey, todayStr } from './dates.js';
import { APP_VERSION } from './backup.js';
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
