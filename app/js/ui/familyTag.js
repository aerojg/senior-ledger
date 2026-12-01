/* Copyright (c) 2026 aerojg. All rights reserved. See LICENSE. */
// 가족에게서 받아 합친 기록의 이름표: "지출 아내" (분홍색, [지출 적립]처럼 띄어 쓴다). 내역과 결산 세부 내역의 모든 기록 목록에서 같은 모양으로 쓴다.
// 일반 지출의 "지출" 표지(빨강)를 대신하므로 위치와 크기는 같고 색만 분홍이다. 글자가 분홍(진분홍)이고 바탕은 옅은 분홍이라 잘 읽힌다.
import { el } from './dom.js';

const STYLE = 'color: #ffffff; background: #8e24aa; font-weight: 800; padding: 0 4px; border-radius: 3px;';

// 받아 합친 쓴 돈이면 이름표 조각 [표지, 공백]을, 아니면 null을 돌려준다
export function familyTag(r) {
  if (!r || !r.sharedFrom || r.type !== 'expense') return null;
  return [el('span', { style: STYLE }, '지출 ' + r.sharedFrom), ' '];
}
