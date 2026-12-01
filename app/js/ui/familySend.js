/* Copyright (c) 2026 aerojg. All rights reserved. See LICENSE. */
// 가족에게 기록 보내기 (F4-1, 2026-12-02 설계 확정)
// 흐름: 보내는 사람 이름 → 방법 고르기 → 기간 고르기 → 미리보기(건수·합계) → [파일 만들어 보내기]
// 내가 적은 쓴 돈만 보낸다. 받아 온 기록은 다시 보내지 않는다 (storage/family.js의 isSendable).
import { el } from './dom.js';
import { choiceButton, saveSetting } from './settings.js';
import { formatWon } from './format.js';
import { dbGetAll } from '../storage/db.js';
import { todayStr, isValidDateStr } from '../storage/dates.js';
import { PAY_LABEL } from '../analysis/month.js';
import {
  listSendable, sumSend, presetRange, buildFamilyFile, serializeFamily, familyFileName,
  cleanSenderName, MAX_SENDER_LEN,
} from '../storage/family.js';

const PAY_IDS = Object.keys(PAY_LABEL);

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = el('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// "12월 1일" (올해가 아닌 해는 앞에 연도를 붙인다)
export function shortDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const thisYear = Number(todayStr().slice(0, 4));
  return (y !== thisYear ? y + '년 ' : '') + m + '월 ' + d + '일';
}

export async function familySendView(ctx) {
  const startDay = (ctx.settings && ctx.settings.monthStartDay) || 1;
  const box = el('section', {});

  // 화면에서 고르는 값
  const st = {
    methods: new Set(['cash']),
    preset: 'last',                       // 'last' | 'this' | 'custom'
    custom: presetRange('last', startDay),
    memo: true,
    rows: [],
    busy: false,
  };

  const status = el('div', { class: 'banner', role: 'status', hidden: true });
  const alertBox = el('div', { class: 'alert', role: 'alert', hidden: true });
  const toTop = (n) => { try { n.scrollIntoView({ block: 'center' }); } catch (e) { /* 지원하지 않으면 건너뜀 */ } };
  const showStatus = (t) => { status.replaceChildren(el('span', {}, t)); status.hidden = false; alertBox.hidden = true; toTop(status); };
  const showAlert = (t) => { alertBox.textContent = t; alertBox.hidden = false; status.hidden = true; toTop(alertBox); };

  const nameInput = el('input', {
    id: 'family-sender', class: 'input', type: 'text', maxlength: String(MAX_SENDER_LEN),
    autocomplete: 'off', value: (ctx.settings && ctx.settings.familySender) || '', placeholder: '예: 아내',
  });
  const methodBox = el('div', { class: 'grid3' });
  const periodBox = el('div', {});
  const previewBox = el('div', {});
  const memoBox = el('div', {});
  const sendBtn = el('button', { type: 'button', class: 'btn primary', disabled: true }, '파일 만들어 보내기');

  const currentRange = () => (st.preset === 'custom' ? st.custom : presetRange(st.preset, startDay));
  const methodList = () => PAY_IDS.filter((id) => st.methods.has(id));

  function paintMethods() {
    methodBox.replaceChildren(...PAY_IDS.map((id) => choiceButton(PAY_LABEL[id], st.methods.has(id), () => {
      if (st.methods.has(id)) st.methods.delete(id); else st.methods.add(id);
      paintMethods(); refresh();
    })));
  }

  function paintPeriod() {
    const items = [
      el('div', { class: 'grid3' },
        choiceButton('지난달', st.preset === 'last', () => { st.preset = 'last'; paintPeriod(); refresh(); }),
        choiceButton('이번 달', st.preset === 'this', () => { st.preset = 'this'; paintPeriod(); refresh(); }),
        choiceButton('직접 고르기', st.preset === 'custom', () => {
          if (st.preset !== 'custom') st.custom = presetRange(st.preset, startDay);
          st.preset = 'custom'; paintPeriod(); refresh();
        })),
    ];
    if (st.preset === 'custom') {
      const from = el('input', { id: 'family-from', class: 'input', type: 'date', value: st.custom.start });
      const to = el('input', { id: 'family-to', class: 'input', type: 'date', value: st.custom.end });
      from.addEventListener('change', () => { if (isValidDateStr(from.value)) { st.custom = { ...st.custom, start: from.value }; refresh(); } });
      to.addEventListener('change', () => { if (isValidDateStr(to.value)) { st.custom = { ...st.custom, end: to.value }; refresh(); } });
      items.push(
        el('label', { for: 'family-from', class: 'label' }, '시작하는 날'), from,
        el('label', { for: 'family-to', class: 'label' }, '끝나는 날'), to);
    }
    periodBox.replaceChildren(...items);
  }

  function paintMemo() {
    memoBox.replaceChildren(
      choiceButton('메모·가맹점 이름도 함께 보내기', st.memo, () => { st.memo = !st.memo; paintMemo(); }),
      el('p', { class: 'note' }, st.memo
        ? '메모와 가맹점 이름이 파일에 들어가요. 받는 분이 어디에 쓴 돈인지 알아보기 쉬워요.'
        : '메모와 가맹점 이름을 빼고 보내요. 날짜, 금액, 분류, 방법만 전해져요.'));
  }

  // 미리보기: 고른 방법과 기간이 바뀔 때마다 다시 센다. 늦게 끝난 옛 계산이 새 계산을 덮어쓰지 않게 번호를 붙인다.
  let seq = 0;
  async function refresh() {
    const my = ++seq;
    const range = currentRange();
    const methods = methodList();
    let line;
    let rows = [];
    if (methods.length === 0) {
      line = '보내는 방법을 하나 이상 골라 주세요.';
    } else if (range.start > range.end) {
      line = '시작하는 날이 끝나는 날보다 늦어요. 날짜를 다시 골라 주세요.';
    } else {
      try { rows = await listSendable(ctx.db, { start: range.start, end: range.end, methods }); }
      catch (e) { console.error(e); line = '기록을 읽지 못했어요. 화면을 다시 열어 주세요.'; }
      if (my !== seq) return;
      if (!line) {
        const { count, total } = sumSend(rows);
        const how = methods.map((id) => PAY_LABEL[id]).join(', ');
        line = count === 0
          ? '이 조건에 맞는 쓴 돈이 없어요.'
          : shortDate(range.start) + ' ~ ' + shortDate(range.end) + ', ' + how + ', ' + count + '건, ' + formatWon(total);
      }
    }
    if (my !== seq) return;
    st.rows = rows;
    previewBox.replaceChildren(
      el('p', { class: 'kicker' }, '보낼 내용'),
      el('p', { class: 'row-value wrap' }, line),
      el('p', { class: 'note' }, '내가 적은 쓴 돈만 보내요. 받아 온 기록은 다시 보내지 않아요.'));
    sendBtn.disabled = rows.length === 0 || st.busy;
  }

  async function send() {
    if (st.busy || st.rows.length === 0) return;
    let sender;
    try { sender = cleanSenderName(nameInput.value); }
    catch (e) { showAlert(e.userMessage || '이름을 확인해 주세요.'); nameInput.focus(); return; }
    st.busy = true; sendBtn.disabled = true; alertBox.hidden = true;
    try {
      const range = currentRange();
      const methods = methodList();
      const categories = await dbGetAll(ctx.db, 'categories');
      const data = buildFamilyFile({ rows: st.rows, sender, range, methods, memoIncluded: st.memo, categories });
      const name = familyFileName({ sender, range, methods, startDay });
      const file = new File([serializeFamily(data)], name, { type: 'application/json' });
      try { await saveSetting(ctx, { familySender: sender }); } catch (e) { console.warn('이름을 기억하지 못했어요:', e); }
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: '가계부자 가족 기록' });
          showStatus('보냈어요. 받는 분은 [더보기]의 [가족과 기록 주고받기]에서 [가족 기록 받아 합치기]를 눌러 이 파일을 골라 주세요.');
        } catch (e) {
          if (e && e.name === 'AbortError') { showStatus('보내기를 그만두셨어요. 기록은 그대로예요.'); return; }
          console.warn('공유 창을 열지 못해 내려받기로 이어 가요:', e);
          downloadFile(file);
          showStatus('파일을 저장했어요. "다운로드" 폴더(삼성 폰은 "내 파일" 앱)의 ' + name + ' 파일을 카카오톡 등으로 보내 주세요.');
        }
      } else {
        downloadFile(file);
        showStatus('파일을 저장했어요. "다운로드" 폴더(삼성 폰은 "내 파일" 앱)의 ' + name + ' 파일을 카카오톡 등으로 보내 주세요.');
      }
    } catch (e) {
      console.error(e);
      showAlert(e.userMessage || '파일을 만들지 못했어요. 한 번 더 눌러 주세요.');
    } finally {
      st.busy = false;
      sendBtn.disabled = st.rows.length === 0;
    }
  }
  sendBtn.addEventListener('click', send);

  paintMethods(); paintPeriod(); paintMemo();
  refresh();

  box.append(
    el('h1', {}, '가족에게 기록 보내기'),
    el('p', { class: 'note' }, '정한 기간·방법으로 내가 쓴 돈만 파일로 만들어 보내요. 받는 분은 자기 앱에 합쳐서 볼 수 있어요.'),
    status, alertBox,
    el('div', { class: 'card' },
      el('label', { for: 'family-sender', class: 'label' }, '보내는 사람 이름'),
      nameInput,
      el('p', { class: 'meta' }, '받는 분 앱에서 기록 앞에 이 이름이 이름표로 붙어요.')),
    el('div', { class: 'card' },
      el('p', { class: 'kicker' }, '1. 어떤 방법으로 쓴 돈인가요?'),
      methodBox,
      el('p', { class: 'meta' }, '여러 개를 함께 고를 수 있어요.')),
    el('div', { class: 'card' },
      el('p', { class: 'kicker' }, '2. 언제부터 언제까지인가요?'),
      periodBox),
    el('div', { class: 'card' }, previewBox),
    memoBox,
    sendBtn,
    el('a', { class: 'btn', href: '#/family' }, '주고받기로'),
  );
  return box;
}
