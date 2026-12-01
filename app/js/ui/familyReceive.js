/* Copyright (c) 2026 aerojg. All rights reserved. See LICENSE. */
// 가족 기록 받아 합치기 (F4-1, 2026-12-02 설계 확정)
// 화면 3개: ① 파일 고르기와 지금까지 받아 합친 기록 → ② 미리보기와 이름표 → ③ 합친 뒤
// 합쳐 온 기록은 보낸 그대로 "쓴 날짜"의 달에 들어가고, 이름표가 붙는다. [바꾸기]는 없다(합치기만 된다).
import { el } from './dom.js';
import { formatWon } from './format.js';
import { shortDate } from './familySend.js';
import { MAX_USER_CATEGORIES } from './categoryMake.js';
import { MAX_FILE_BYTES } from '../storage/backup.js';
import { PAY_LABEL } from '../analysis/month.js';
import {
  inspectFamily, planFamilyMergeFromDb, previewFamilyMonths, applyFamilyMerge,
  listFamilyBatches, removeFamilyBatch, cleanSenderName, MAX_SENDER_LEN,
} from '../storage/family.js';

const CANNOT_READ = '이 파일은 읽을 수 없어요. 가족이 [가족에게 기록 보내기]로 만든 파일을 골라 주세요.';
const IS_BACKUP = '이 파일은 내 기록 저장 파일이에요. [더보기]의 [내 기록 저장·불러오기]에서 불러와 주세요.';
const TOO_NEW = '이 파일은 더 새로운 버전의 앱에서 만든 파일이에요. 앱을 새 버전으로 바꾼 뒤 다시 시도해 주세요.';

const methodText = (ids) => ids.map((id) => PAY_LABEL[id] || '기타').join(', ');
const periodText = (start, end) => shortDate(start) + ' ~ ' + shortDate(end);
function monthText(key) {
  const [y, m] = key.split('-').map(Number);
  const thisYear = new Date().getFullYear();
  return (y !== thisYear ? y + '년 ' : '') + m + '월';
}
function sharedDateText(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// 없는 조각(null)은 글자로 찍히지 않게 빼고 붙인다
const appendAll = (box, ...items) => box.append(...items.flat().filter(Boolean));
const toTop = (n) => { try { n.scrollIntoView({ block: 'center' }); } catch (e) { /* 지원하지 않으면 건너뜀 */ } };

function kv(label, value) {
  return el('div', { class: 'kv-item' }, el('p', { class: 'kicker' }, label), el('p', { class: 'kv-value' }, value));
}

// ---- ① 파일 고르기 + 지금까지 받아 합친 기록 ----
export async function familyReceiveView(ctx) {
  const box = el('section', {});
  const notice = ctx.familyNotice || null;       // 합친 기록을 뺀 직후 한 번만 보인다
  ctx.familyNotice = null;
  ctx.familyPending = null; ctx.familyDone = null;
  const status = el('div', { class: 'banner', role: 'status', hidden: true });
  const alertBox = el('div', { class: 'alert', role: 'alert', hidden: true });
  const showAlert = (t) => { alertBox.textContent = t; alertBox.hidden = false; status.hidden = true; toTop(alertBox); };
  const showStatus = (t) => { status.replaceChildren(el('span', {}, t)); status.hidden = false; alertBox.hidden = true; toTop(status); };

  const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  const pickBtn = el('button', { type: 'button', class: 'btn primary' }, '파일 고르기');
  pickBtn.addEventListener('click', () => { alertBox.hidden = true; fileInput.click(); });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) { showAlert(CANNOT_READ); return; }
    let text;
    try { text = await f.text(); } catch (e) { showAlert(CANNOT_READ); return; }
    const res = inspectFamily(text);
    if (!res.ok) { showAlert(res.reason === 'newer' ? TOO_NEW : res.reason === 'backup' ? IS_BACKUP : CANNOT_READ); return; }
    ctx.familyPending = { family: res.family, info: res.info, fileName: f.name };
    location.hash = '#/family/receive/preview';
  });

  const listBox = el('div', {});
  async function paintList() {
    const batches = await listFamilyBatches(ctx.db);
    if (batches.length === 0) {
      listBox.replaceChildren(el('p', { class: 'note' }, '아직 받아 합친 기록이 없어요.'));
      return;
    }
    listBox.replaceChildren(...batches.map((b) => {
      const line = el('div', { class: 'item-line' },
        el('p', { class: 'item-title' }, b.sender + ' · ' + periodText(b.start, b.end)),
        el('p', { class: 'item-amount' }, formatWon(b.total)));
      const info = el('p', { class: 'meta' }, methodText(b.methods) + ' · ' + b.count + '건' + (b.sharedAt ? ' · ' + sharedDateText(b.sharedAt) + '에 합침' : ''));
      const ask = el('div', {});
      const removeBtn = el('button', { type: 'button', class: 'btn' }, '빼기');
      removeBtn.addEventListener('click', () => {
        removeBtn.hidden = true;
        ask.replaceChildren(
          el('p', { class: 'note warn' }, b.sender + ' 님 기록 ' + b.count + '건(' + formatWon(b.total) + ')을 결산에서 빼요. 기록은 지워지지 않아요. 같은 파일을 다시 합치면 되살릴 수 있어요.'),
          el('div', { class: 'banner-actions' },
            el('button', { type: 'button', class: 'btn primary', onclick: async () => {
              try {
                const n = await removeFamilyBatch(ctx.db, b.batchId);
                await paintList();
                showStatus(b.sender + ' 님 기록 ' + n + '건을 뺐어요.');
              } catch (e) { console.error(e); showAlert('기록을 빼지 못했어요. 한 번 더 눌러 주세요.'); }
            } }, '뺄게요'),
            el('button', { type: 'button', class: 'btn', onclick: () => { ask.replaceChildren(); removeBtn.hidden = false; } }, '그만둘게요')));
      });
      return el('div', { class: 'card' }, line, info, removeBtn, ask);
    }));
  }
  await paintList();

  appendAll(box,
    el('h1', {}, '가족 기록 받아 합치기'),
    notice ? el('div', { class: 'banner', role: 'status' }, el('span', {}, notice)) : null,
    status, alertBox,
    el('p', { class: 'note' }, '가족이 [가족에게 기록 보내기]로 만든 파일을 골라 주세요. 가족이 쓴 돈이 내 기록에 합쳐져 결산에 들어가요.'),
    pickBtn, fileInput,
    el('hr', { class: 'sep' }),
    el('p', { class: 'kicker' }, '지금까지 받아 합친 기록'),
    listBox,
    el('a', { class: 'btn', href: '#/family' }, '주고받기로'),
  );
  return box;
}

// ---- ② 미리보기와 이름표 ----
export async function familyPreviewView(ctx) {
  const pending = ctx.familyPending;
  if (!pending) { location.hash = '#/family/receive'; return el('section', {}); }
  const { family, info, fileName } = pending;
  const startDay = (ctx.settings && ctx.settings.monthStartDay) || 1;
  const box = el('section', {});
  const alertBox = el('div', { class: 'alert', role: 'alert', hidden: true });
  const showAlert = (t) => { alertBox.textContent = t; alertBox.hidden = false; toTop(alertBox); };

  const maxUserCategories = MAX_USER_CATEGORIES;
  const plan = await planFamilyMergeFromDb(ctx.db, { family, label: info.sender, maxUserCategories });
  const months = await previewFamilyMonths(ctx.db, plan, startDay);
  const newTotal = plan.putTx.filter((r) => !plan.changes.find((c) => c.after === r && c.before)).reduce((a, r) => a + r.amount, 0);

  const nameInput = el('input', {
    id: 'family-label', class: 'input', type: 'text', maxlength: String(MAX_SENDER_LEN), autocomplete: 'off', value: info.sender,
  });

  const rows = [
    kv('기간', periodText(info.range.start, info.range.end)),
    kv('방법', methodText(info.payMethods) || '여러 방법'),
    kv('보낸 기록', info.count + '건 · ' + formatWon(info.total)),
    kv('이미 내 앱에 있는 기록', plan.skippedExisting + '건 (건너뛰어요)'),
    kv('새로 더해지는 기록', (plan.added + plan.revived) + '건 · ' + formatWon(newTotal)),
  ];
  if (plan.updated > 0) rows.push(kv('고쳐서 다시 보낸 기록', plan.updated + '건 (바뀐 내용으로 고쳐요)'));
  if (plan.skippedRemoved > 0) rows.push(kv('내가 지운 기록', plan.skippedRemoved + '건 (그대로 둬요)'));

  const notes = [];
  if (plan.newCategories.length) notes.push('새 분류 ' + plan.newCategories.length + '개가 더해져요: ' + plan.newCategories.join(', ') + '. 쓰지 않으면 [분류 보기·숨기기]에서 숨길 수 있어요.');
  if (plan.mappedCategories.length) notes.push('같은 이름의 내 분류에 합쳐져요: ' + plan.mappedCategories.join(', '));
  if (plan.fallbackCount) notes.push('분류를 알 수 없는 기록 ' + plan.fallbackCount + '건은 [기타]로 넣어요.');
  if (!info.memoIncluded) notes.push('이 파일에는 메모와 가맹점 이름이 들어 있지 않아요.');

  const mergeBtn = el('button', { type: 'button', class: 'btn primary', disabled: plan.changeCount === 0 }, '합치기');
  mergeBtn.addEventListener('click', async () => {
    let label;
    try { label = cleanSenderName(nameInput.value); } catch (e) { showAlert(e.userMessage || '이름표를 확인해 주세요.'); nameInput.focus(); return; }
    mergeBtn.disabled = true; alertBox.hidden = true;
    try {
      const final = await planFamilyMergeFromDb(ctx.db, { family, label, maxUserCategories });
      await applyFamilyMerge(ctx.db, final);
      ctx.familyPending = null;
      ctx.familyDone = { label, batchId: final.batchId, added: final.added, revived: final.revived, updated: final.updated, months };
      location.hash = '#/family/receive/done';
    } catch (e) {
      console.error(e);
      showAlert(e.userMessage || '합치지 못했어요. 기록은 그대로예요. 한 번 더 눌러 주세요.');
      mergeBtn.disabled = plan.changeCount === 0;
    }
  });

  appendAll(box,
    el('h1', {}, info.sender + ' 님이 보낸 기록이에요'),
    alertBox,
    el('div', { class: 'card' }, ...rows,
      el('p', { class: 'meta' }, '파일: ' + fileName)),
    plan.changeCount === 0
      ? el('p', { class: 'note' }, '새로 더해질 기록이 없어요. 이미 모두 합쳐진 파일이에요.')
      : null,
    el('div', { class: 'card' },
      el('label', { for: 'family-label', class: 'label' }, '이름표'),
      nameInput,
      el('p', { class: 'meta' }, '합친 기록에는 "지출 이름" 모양의 보라색 이름표가 붙어요. 고칠 수 있어요.')),
    months.length
      ? el('div', { class: 'card' },
        el('p', { class: 'kicker' }, '달별 쓴 돈'),
        ...months.map((m) => el('div', { class: 'kv-item' },
          el('p', { class: 'kicker' }, monthText(m.key) + ' 쓴 돈'),
          el('p', { class: 'kv-value' }, '지금 ' + formatWon(m.before) + ' → 합치면 ' + formatWon(m.after)))))
      : null,
    ...notes.map((t) => el('p', { class: 'note' }, t)),
    el('p', { class: 'note' }, '같은 지출을 양쪽에서 적었다면 겹칠 수 있어요.'),
    mergeBtn,
    el('a', { class: 'btn', href: '#/family/receive', onclick: () => { ctx.familyPending = null; } }, '그만둘게요'),
  );
  return box;
}

// ---- ③ 합친 뒤 ----
export async function familyDoneView(ctx) {
  const done = ctx.familyDone;
  if (!done) { location.hash = '#/family/receive'; return el('section', {}); }
  const box = el('section', {});
  const status = el('div', { class: 'banner', role: 'status', hidden: true });
  const alertBox = el('div', { class: 'alert', role: 'alert', hidden: true });
  const count = done.added + done.revived;
  const firstKey = done.months.length ? done.months[0].key : null;

  const undoBtn = el('button', { type: 'button', class: 'btn' }, '방금 합친 것 빼기');
  const ask = el('div', {});
  undoBtn.addEventListener('click', () => {
    undoBtn.hidden = true;
    ask.replaceChildren(
      el('p', { class: 'note warn' }, count + '건을 결산에서 빼요. 기록은 지워지지 않고, 같은 파일을 다시 합치면 되살릴 수 있어요.'),
      el('div', { class: 'banner-actions' },
        el('button', { type: 'button', class: 'btn primary', onclick: async () => {
          try {
            const n = await removeFamilyBatch(ctx.db, done.batchId);
            ctx.familyDone = null;
            ctx.familyNotice = done.label + ' 님 기록 ' + n + '건을 뺐어요.';
            location.hash = '#/family/receive';
          } catch (e) { console.error(e); alertBox.textContent = '기록을 빼지 못했어요. 한 번 더 눌러 주세요.'; alertBox.hidden = false; }
        } }, '뺄게요'),
        el('button', { type: 'button', class: 'btn', onclick: () => { ask.replaceChildren(); undoBtn.hidden = false; } }, '그만둘게요')));
  });

  appendAll(box,
    el('h1', {}, count > 0 ? count + '건을 합쳤어요' : '기록 ' + done.updated + '건을 고쳤어요'),
    status, alertBox,
    done.updated > 0 ? el('p', { class: 'note' }, count > 0 ? '고쳐서 다시 보낸 기록 ' + done.updated + '건도 바뀐 내용으로 고쳤어요.' : '고쳐서 다시 보낸 기록이 바뀐 내용으로 고쳐졌어요.') : null,
    ...done.months.map((m) => el('div', { class: 'card' },
      el('p', { class: 'kicker' }, monthText(m.key) + ' 쓴 돈'),
      el('p', { class: 'row-value' }, formatWon(m.after) + '이 됐어요'))),
    firstKey ? el('a', { class: 'btn', href: '#/history/' + firstKey, onclick: () => { ctx.familyBack = true; } }, monthText(firstKey) + ' 내역 보기') : null,
    count > 0 ? undoBtn : null, ask,
    el('a', { class: 'btn', href: '#/family/receive' }, '받아 합치기로'),
    el('a', { class: 'btn', href: '#/family' }, '주고받기로'),
  );
  return box;
}
