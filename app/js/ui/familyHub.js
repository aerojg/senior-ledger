/* Copyright (c) 2026 aerojg. All rights reserved. See LICENSE. */
// 가족과 기록 주고받기 (F4-1): [더보기]의 항목 하나로 들어와 보내기와 받아 합치기 중 고르는 첫 화면
import { el } from './dom.js';

export async function familyHubView() {
  return el('section', {},
    el('h1', {}, '가족과 기록 주고받기'),
    el('p', { class: 'note' }, '가족과 각자 쓰는 가계부자의 쓴 돈을 파일로 주고받아요. 받은 기록은 쓴 날짜 자리에 들어가 결산에 그대로 합쳐져요.'),
    el('a', { class: 'item nav', href: '#/family/send' },
      el('div', { class: 'item-main' },
        el('p', { class: 'item-title' }, '가족에게 기록 보내기'),
        el('p', { class: 'meta' }, '정한 기간·방법의 쓴 돈만 파일로 보내요'))),
    el('a', { class: 'item nav', href: '#/family/receive' },
      el('div', { class: 'item-main' },
        el('p', { class: 'item-title' }, '가족 기록 받아 합치기'),
        el('p', { class: 'meta' }, '가족이 보낸 파일을 내 기록에 합쳐요'))),
    el('a', { class: 'btn', href: '#/more' }, '더보기로'),
  );
}
