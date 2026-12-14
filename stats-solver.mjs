// Bộ giải cuối ván cho bàn 2 người: cả hai đánh hoàn hảo, tính đúng tiền theo luật của engine
// (mỗi lá còn lại 10k, cóng ×2, thối 2, chặt 2/tứ quý/sảnh/sám cô và chặt đè, không về bằng 2, kẹt 2 nhường mở vòng).
// Dùng để: (1) chơi nốt phần cuối trong mô phỏng thay cho máy đánh cơ bản, (2) chấm từng nước cuối ván của người thật.
import { RuleEngine as RE, SuggestionEngine as SE, isTwo, isRed } from './engine.mjs?v=20261211b';

const two = isTwo;
const twoUnits = (c) => (isRed(c) ? 10 : 5); // tính theo "cây" (10k)
const ORDER = { single: 0, pair: 1, triple: 2, straight: 3, quad: 4, doubleQuad: 5 };

const comboCache = new Map();
function combosOf(hand) {
  const key = hand.join(',');
  let v = comboCache.get(key);
  if (!v) {
    v = SE.allCombos(hand).map((c) => RE.classify(c)).filter(Boolean);
    // nhiều lá trước (đi nhanh), cùng cỡ thì lá nhỏ trước
    v.sort((a, b) => b.cards.length - a.cards.length || ORDER[a.type] - ORDER[b.type] || a.top - b.top);
    if (comboCache.size > 200000) comboCache.clear();
    comboCache.set(key, v);
  }
  return v;
}
export function legalMoves(hand, table) {
  const out = [];
  for (const c of combosOf(hand)) {
    if (!RE.canBeat(table, c)) continue;
    if (c.cards.length === hand.length && c.cards.some(two)) continue; // không về bằng 2
    out.push(c);
  }
  return out;
}
const without = (hand, cards) => { const s = new Set(cards); return hand.filter((c) => !s.has(c)); };

// Trạng thái: h = [bài người 0, bài người 1] (đã sắp), t = bàn { c: combo, by } | null, turn, played = [bool,bool],
// ch = chuỗi chặt trong vòng { qc, sc, list: [{ a: cây, to }] }, opens = số lần nhường mở vòng liên tiếp (kẹt 2).
export function makeState(h0, h1, { table = null, by = null, turn = 0, played = [true, true] } = {}) {
  return { h: [[...h0].sort((a, b) => a - b), [...h1].sort((a, b) => a - b)], t: table ? { c: table, by } : null, turn, played: [...played], ch: { qc: 0, sc: 0, list: [] }, opens: 0 };
}
function keyOf(s) {
  const ch = s.ch;
  return `${s.h[0].join('.')}|${s.h[1].join('.')}|${s.t ? s.t.c.cards.join('.') + '@' + s.t.by : '-'}|${s.turn}|${s.played[0] ? 1 : 0}${s.played[1] ? 1 : 0}|${ch.qc},${ch.sc},${ch.list.map((x) => x.a + ':' + x.to).join(';')}|${s.opens}`;
}
// Tiền (cây) của người 0 khi người `w` về nhất.
function settle(s, w) {
  const l = 1 - w, hand = s.h[l];
  const units = hand.length * (s.played[l] ? 1 : 2) + hand.filter(two).reduce((t, c) => t + twoUnits(c), 0);
  return w === 0 ? units : -units;
}
// Áp một nước: trả { s2, gain } — gain = tiền (cây) người 0 nhận ngay do chặt; s2 = null nếu ván kết thúc (kèm end = tiền cuối).
export function apply(s, mv) {
  const p = s.turn, o = 1 - p;
  if (mv == null) {
    if (!s.t) { // nhường mở vòng vì kẹt 2
      const opens = s.opens + 1;
      if (opens >= 2) return { s2: null, gain: 0, end: 0 }; // cả bàn kẹt 2: hòa
      return { s2: { ...s, turn: o, opens }, gain: 0 };
    }
    // bàn 2 người: bỏ lượt là hết vòng, người đánh sau cùng mở vòng mới
    return { s2: { h: s.h, t: null, turn: s.t.by, played: s.played, ch: { qc: 0, sc: 0, list: [] }, opens: 0 }, gain: 0 };
  }
  const prev = s.t ? s.t.c : null;
  let ch = s.ch, gain = 0, chop = null;
  if (prev) {
    const q = { ...ch };
    if (prev.type === 'single' && two(prev.top) && mv.type === 'quad') { chop = twoUnits(prev.top); q.qc = chop; }
    else if (prev.type === 'pair' && two(prev.top) && mv.type === 'doubleQuad') { chop = prev.cards.reduce((t, c) => t + twoUnits(c), 0); q.qc = chop; }
    else if (prev.type === 'doubleQuad' && mv.type === 'doubleQuad') { q.qc = q.qc ? q.qc * 2 : 8; chop = q.qc; }
    else if (prev.type === 'quad' && mv.type === 'quad') { q.qc = q.qc ? q.qc * 2 : 4; chop = q.qc; }
    else if ((prev.type === 'straight' || prev.type === 'triple') && mv.type === prev.type) { q.sc = (q.sc || 0) + prev.cards.length; chop = q.sc; }
    if (chop != null) {
      const list = q.list.map((x) => ({ ...x }));
      for (const x of list) if (x.to !== p) { gain += (p === 0 ? 1 : -1) * x.a; x.to = p; } // chặt đè: ăn lại tiền các lần chặt trước trong vòng
      gain += (p === 0 ? 1 : -1) * chop; // người vừa bị chặt (người đánh bộ trên bàn) trả
      list.push({ a: chop, to: p });
      q.list = list;
    }
    ch = q;
  }
  const h = s.h.slice(); h[p] = without(h[p], mv.cards);
  const played = s.played.slice(); played[p] = true;
  const s2 = { h, t: { c: mv, by: p }, turn: o, played, ch, opens: 0 };
  if (!h[p].length) return { s2: null, gain, end: settle(s2, p) };
  return { s2, gain };
}
export function movesAt(s) {
  const mv = legalMoves(s.h[s.turn], s.t ? s.t.c : null);
  if (s.t) return [...mv, null]; // được bỏ lượt
  return mv.length ? mv : [null]; // mở vòng: chỉ được nhường khi kẹt
}

// Giải đúng (alpha-beta + bảng nhớ): tiền (cây) của người đang tới lượt từ giờ tới hết ván, khi cả hai đánh hoàn hảo, biết bài nhau.
const EXACT = 0, LOWER = 1, UPPER = 2;
function negamax(s, a, b, ctx) {
  const key = keyOf(s), hit = ctx.tt.get(key);
  if (hit) {
    if (hit.f === EXACT) return hit.v;
    if (hit.f === LOWER && hit.v >= b) return hit.v;
    if (hit.f === UPPER && hit.v <= a) return hit.v;
  }
  if (++ctx.nodes > ctx.max) throw new Error('budget');
  const sign = s.turn === 0 ? 1 : -1, a0 = a;
  const hand = s.h[s.turn];
  let moves = movesAt(s);
  // thứ tự thử: nước về luôn, nước tốt nhất lần trước, bộ nhiều lá, bỏ lượt sau cùng
  const bestK = hit && hit.m;
  moves = moves.map((m) => ({ m, o: m == null ? -1 : (m.cards.length === hand.length ? 1000 : 0) + (bestK != null && m.cards.join() === bestK ? 500 : 0) + m.cards.length * 10 - (m.top >> 2) / 13 }))
    .sort((x, y) => y.o - x.o).map((x) => x.m);
  let best = -Infinity, bestM = null;
  for (const mv of moves) {
    const r = apply(s, mv), g = sign * r.gain;
    const v = r.s2 ? g - negamax(r.s2, g - b, g - a, ctx) : g + sign * r.end;
    if (v > best) { best = v; bestM = mv; }
    if (v > a) a = v;
    if (a >= b) break;
  }
  ctx.tt.set(key, { v: best, f: best <= a0 ? UPPER : best >= b ? LOWER : EXACT, m: bestM ? bestM.cards.join() : null });
  return best;
}
export function newCtx(max = 2e6) { return { tt: new Map(), nodes: 0, max }; }
// Giá trị chính xác cho người 0.
export function solve(s, ctx = newCtx()) { const v = negamax(s, -Infinity, Infinity, ctx); return s.turn === 0 ? v : -v; }
// Giá trị chính xác của từng nước (theo người đang tới lượt).
export function evalMoves(s, ctx = newCtx()) {
  const sign = s.turn === 0 ? 1 : -1;
  return movesAt(s).map((mv) => {
    const r = apply(s, mv), g = sign * r.gain;
    return { mv, v: r.s2 ? g - negamax(r.s2, -Infinity, Infinity, ctx) : g + sign * r.end };
  });
}
// Đường đánh tốt nhất (để minh hoạ): chuỗi nước khi cả hai đánh hoàn hảo.
export function bestLine(s, maxLen = 30, ctx = newCtx()) {
  const line = []; let cur = s;
  while (cur && line.length < maxLen) {
    const ev = evalMoves(cur, ctx);
    let b = ev[0];
    for (const e of ev) if (e.v > b.v || (e.v === b.v && (e.mv ? e.mv.cards.length : 0) > (b.mv ? b.mv.cards.length : 0))) b = e;
    line.push({ seat: cur.turn, mv: b.mv });
    cur = apply(cur, b.mv).s2;
  }
  return line;
}

// ===== Bàn 3–4 người: mỗi người tự tối đa tiền của mình (max^n), hoà thì coi như chọn ngẫu nhiên giữa các nước ngang nhau =====
// Trạng thái: n người theo đúng thứ tự lượt; h[i] bài người i; t = { c, by } | null; turn; passed / played: bitmask;
// ch như bàn 2 người; opens = số lần nhường mở vòng liên tiếp. Tiền tính bằng cây (10k), dạng vector theo từng người.
const bit = (m, i) => (m >> i) & 1;
const popc = (m) => { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; };
function nextIdx(n, from, mask) { for (let k = 1; k <= n; k++) { const j = (from + k) % n; if (!bit(mask, j)) return j; } return from; }
const zeros = (n) => new Array(n).fill(0);
export function makeStateN(hands, { table = null, by = null, turn = 0, passed = 0, played = null } = {}) {
  const n = hands.length;
  return { n, h: hands.map((x) => [...x].sort((a, b) => a - b)), t: table ? { c: table, by } : null, turn, passed, played: played == null ? (1 << n) - 1 : played, ch: { qc: 0, sc: 0, list: [] }, opens: 0 };
}
const P2 = Array.from({ length: 52 }, (_, i) => 2 ** i);
const maskOf = (cards) => { let m = 0; for (const c of cards) m += P2[c]; return m; };
function keyN(s) {
  const ch = s.ch, hm = s.hm || (s.hm = s.h.map(maskOf));
  let k = hm.join(',') + (s.t ? '#' + maskOf(s.t.c.cards) + '@' + s.t.by : '#') + '#' + (s.turn | (s.passed << 2) | (s.played << 6) | (s.opens << 10));
  if (ch.qc || ch.sc || ch.list.length) k += '#' + ch.qc + ',' + ch.sc + ',' + ch.list.map((x) => x.a + ':' + x.to).join(';');
  return k;
}
function settleN(s, w) {
  const v = zeros(s.n);
  for (let i = 0; i < s.n; i++) {
    if (i === w) continue;
    const hand = s.h[i], u = hand.length * (bit(s.played, i) ? 1 : 2) + hand.filter(two).reduce((t, c) => t + twoUnits(c), 0);
    v[i] -= u; v[w] += u;
  }
  return v;
}
export function applyN(s, mv) {
  const n = s.n, p = s.turn;
  if (mv == null) {
    if (!s.t) { // kẹt 2, nhường mở vòng
      const opens = s.opens + 1;
      if (opens >= n) return { s2: null, gain: null, end: zeros(n) }; // cả bàn kẹt: hoà
      return { s2: { ...s, turn: nextIdx(n, p, 0), opens }, gain: null };
    }
    const passed = s.passed | (1 << p);
    if (popc(passed) >= n - 1) return { s2: { n, h: s.h, hm: s.hm, t: null, turn: s.t.by, passed: 0, played: s.played, ch: { qc: 0, sc: 0, list: [] }, opens: 0 }, gain: null };
    return { s2: { ...s, passed, turn: nextIdx(n, p, passed) }, gain: null };
  }
  const prev = s.t ? s.t.c : null;
  let ch = s.ch, gain = null, chop = null;
  if (prev) {
    const q = { ...ch };
    if (prev.type === 'single' && two(prev.top) && mv.type === 'quad') { chop = twoUnits(prev.top); q.qc = chop; }
    else if (prev.type === 'pair' && two(prev.top) && mv.type === 'doubleQuad') { chop = prev.cards.reduce((t, c) => t + twoUnits(c), 0); q.qc = chop; }
    else if (prev.type === 'doubleQuad' && mv.type === 'doubleQuad') { q.qc = q.qc ? q.qc * 2 : 8; chop = q.qc; }
    else if (prev.type === 'quad' && mv.type === 'quad') { q.qc = q.qc ? q.qc * 2 : 4; chop = q.qc; }
    else if ((prev.type === 'straight' || prev.type === 'triple') && mv.type === prev.type) { q.sc = (q.sc || 0) + prev.cards.length; chop = q.sc; }
    if (chop != null) {
      gain = zeros(n);
      const list = q.list.map((x) => ({ ...x }));
      for (const x of list) if (x.to !== p) { gain[x.to] -= x.a; gain[p] += x.a; x.to = p; } // chặt đè
      gain[s.t.by] -= chop; gain[p] += chop;
      list.push({ a: chop, to: p });
      q.list = list;
    }
    ch = q;
  }
  const h = s.h.slice(); h[p] = without(h[p], mv.cards);
  const played = s.played | (1 << p);
  const s2 = { n, h, t: { c: mv, by: p }, turn: p, passed: s.passed, played, ch, opens: 0 };
  if (s.hm) { const hm = s.hm.slice(); hm[p] -= maskOf(mv.cards); s2.hm = hm; }
  if (!h[p].length) return { s2: null, gain, end: settleN(s2, p) };
  // giống engine: sau khi đánh, nếu mọi người khác đã bỏ thì người vừa đánh mở vòng mới
  if (popc(s.passed) >= n - 1) { s2.t = null; s2.passed = 0; s2.ch = { qc: 0, sc: 0, list: [] }; s2.turn = p; }
  else s2.turn = nextIdx(n, p, s.passed);
  return { s2, gain };
}
const addV = (a, b) => { if (!a) return b.slice(); const o = a.slice(); for (let i = 0; i < o.length; i++) o[i] += b[i]; return o; };
function maxn(s, ctx) {
  const key = keyN(s), hit = ctx.tt.get(key);
  if (hit) return hit;
  if (++ctx.nodes > ctx.max) throw new Error('budget');
  const p = s.turn, moves = movesAt(s);
  let best = null, ties = 0, acc = null;
  for (const mv of moves) {
    const r = applyN(s, mv), v = addV(r.gain, r.s2 ? maxn(r.s2, ctx) : r.end);
    if (!best || v[p] > best[p] + 1e-9) { best = v; acc = v.slice(); ties = 1; }
    else if (Math.abs(v[p] - best[p]) <= 1e-9) { ties++; for (let i = 0; i < v.length; i++) acc[i] += v[i]; }
  }
  const out = ties > 1 ? acc.map((x) => x / ties) : best;
  ctx.tt.set(key, out);
  return out;
}
// Giá trị (vector tiền) khi mọi người đánh hoàn hảo, biết bài nhau.
export function solveN(s, ctx = newCtx()) { return maxn(s, ctx); }
export function evalMovesN(s, ctx = newCtx()) {
  return movesAt(s).map((mv) => { const r = applyN(s, mv); return { mv, v: addV(r.gain, r.s2 ? maxn(r.s2, ctx) : r.end) }; });
}
export function bestLineN(s, maxLen = 30, ctx = newCtx()) {
  const line = []; let cur = s;
  while (cur && line.length < maxLen) {
    const ev = evalMovesN(cur, ctx), p = cur.turn;
    let b = ev[0];
    for (const e of ev) if (e.v[p] > b.v[p] + 1e-9 || (Math.abs(e.v[p] - b.v[p]) <= 1e-9 && (e.mv ? e.mv.cards.length : 0) > (b.mv ? b.mv.cards.length : 0))) b = e;
    line.push({ seat: p, mv: b.mv });
    cur = applyN(cur, b.mv).s2;
  }
  return line;
}
