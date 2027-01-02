import { determinize, stateFor } from '../tlmb-coach/play/src/grade-core.mjs';
import { applyN, movesAt, makeStateN, solveN, newCtx } from '../tlmb-coach/play/src/sim/solver.mjs';
import { rng, playout2, hybridPick } from '../tlmb-coach/play/src/sim/rollout.mjs';

// ===== Cuối ván: giải chính xác thay cho đánh thử theo quy tắc =====
// Trên mỗi bộ bài giả định, khi tổng số lá còn lại ít, tính nước tối ưu của mọi người (biết bài nhau trong bộ giả định đó).
// Bàn 2 người: tổng tiền bằng 0 → cắt tỉa alpha-beta (nhanh ~9 lần maxn ở 12 lá). Bàn 3–4: maxn của bộ giải sẵn có.
// Bộ nhớ đệm (ctx) dùng chung cho mọi nước thử trên cùng một bộ bài. Quá ngân sách thì quay về đánh thử như cũ.
const EXACT_AT = { 2: 12, 3: 10, 4: 12 }, EXACT_BUDGET = 30000;
// Chỉ bật ở đoạn cuối thật của bàn 2 người (tổng số lá còn lại ≤ 12: mọi nhánh đều giải chính xác). Đo trên các thế thật
// máy đánh hộ đã gặp: hơn bản cũ ~0,07 cây/nước ở đoạn này; bàn 3–4 người và sớm hơn thì không hơn (giữ như cũ).
const EXACT_ROOT = { 2: 12, 3: 0, 4: 0 };
const total = (s) => s.h.reduce((t, h) => t + h.length, 0);
const M2 = (cards) => { let m = 0; for (const c of cards) m += 2 ** c; return m; };
function key2(s) {
  const ch = s.ch;
  let k = M2(s.h[0]) + ',' + M2(s.h[1]) + (s.t ? '#' + M2(s.t.c.cards) + '@' + s.t.by : '#') + '#' + (s.turn | (s.passed << 2) | (s.played << 6) | (s.opens << 10));
  if (ch.qc || ch.sc || ch.list.length) k += '#' + ch.qc + ',' + ch.sc + ',' + ch.list.map((x) => x.a + ':' + x.to).join(';');
  return k;
}
function ab2(s, alpha, beta, ctx) {
  const key = key2(s), e = ctx.tt.get(key);
  if (e) { if (e.f === 0) return e.v; if (e.f > 0 && e.v >= beta) return e.v; if (e.f < 0 && e.v <= alpha) return e.v; }
  if (++ctx.nodes > ctx.max) throw new Error('budget');
  const p = s.turn, a0 = alpha;
  const moves = movesAt(s).sort((x, y) => (y ? y.cards.length : -1) - (x ? x.cards.length : -1));
  let best = -Infinity;
  for (const mv of moves) {
    const r = applyN(s, mv);
    let v = r.gain ? r.gain[p] : 0;
    if (!r.s2) v += r.end[p];
    else if (r.s2.turn === p) v += ab2(r.s2, alpha - v, beta - v, ctx);
    else v -= ab2(r.s2, -(beta - v), -(alpha - v), ctx);
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  ctx.tt.set(key, { v: best, f: best <= a0 ? -1 : best >= beta ? 1 : 0 });
  return best;
}
const solve2 = (s, ctx) => { const v = ab2(s, -Infinity, Infinity, ctx); return s.turn === 0 ? v : -v; };
const solveAny = (s, ctx) => (s.n === 2 ? solve2(s, ctx) : solveN(s, ctx)[0]);
function playoutX(s, Wseat, sd, seen, ctx) {
  let cur = s, money = 0, exact = true;
  const rnd = rng(sd);
  for (let steps = 0; cur && steps < 400; steps++) {
    if (exact && total(cur) <= EXACT_AT[cur.n]) { try { return money + solveAny(cur, ctx); } catch { exact = false; } }
    const mv = hybridPick(cur, Wseat, rnd, seen);
    if (mv) for (const c of mv.cards) seen[c] = 1;
    const r = applyN(cur, mv);
    if (r.gain) money += r.gain[0];
    if (!r.s2) return money + r.end[0];
    cur = r.s2;
  }
  return money;
}

const key = (c) => (c ? [...c].sort((a, b) => a - b).join('.') : 'pass');

function handEv({ hand, np, turn, W, K, seed }) {
  const r = rng(seed), pool = [...Array(52).keys()].filter((c) => !hand.includes(c));
  let tot = 0;
  for (let k = 0; k < K; k++) {
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const hs = [hand]; for (let o = 1; o < np; o++) hs.push(pool.slice((o - 1) * 13, o * 13));
    tot += playout2(makeStateN(hs, { turn, played: 0 }), W, rng(Math.floor(r() * 2 ** 31)), { selfIdx: 0, seen: new Uint8Array(52), oppMode: 'hybrid' })[0];
  }
  return tot / K;
}

function runOne(d, Wseat, st, mv, sd, ctx) {
  const r = applyN(st, mv);
  let v = r.gain ? r.gain[0] : 0;
  if (!r.s2) return v + r.end[0];
  const sn = new Uint8Array(52); d.pub.forEach((c) => { sn[c] = 1; }); d.h.forEach((c) => { sn[c] = 0; });
  if (mv) for (const c of mv.cards) sn[c] = 1;
  if (!ctx) return v + playout2(r.s2, Wseat, rng(sd), { selfIdx: 0, seen: sn, oppMode: 'hybrid' })[0];
  return v + playoutX(r.s2, Wseat, sd, sn, ctx);
}

// Chọn nước đánh hộ trong khoảng budgetMs, kiểu "đua loại":
// mọi nước chơi thử trên cùng các bộ bài giả định (thêm dần từng đợt STEP bộ, cùng hạt ngẫu nhiên → so cặp ít nhiễu);
// từ MIN_W bộ trở đi, nước nào kém nước dẫn đầu quá Z sai số thì loại; dồn thời gian cho các nước sát nút.
// Dừng khi còn 1 nước, đủ MAX_W bộ, hoặc hết giờ. Bộ bài giả định rút theo từng lô (lô nhỏ cho nhanh ở cuối ván, khi phải cân theo lịch sử).
// Các nước cho kết quả như nhau (vd. cuối ván: đánh kiểu nào cũng về) thì chênh lệch luôn bằng 0, không bao giờ "kém quá sai số"
// → trước đây cứ đua tới hết giờ (tới 9 giây). Nay: nước nào chắc chắn (Z sai số) chỉ hơn/kém dẫn đầu dưới EPS cây thì coi như ngang, bỏ.
const STEP = 32, MIN_W = 64, MAX_W = 1536, Z = 2.2, LOT_M = 384, LOT_K = 96, EPS = 0.03;
export function pickMove({ d, hist, Wby, cands, seed, budgetMs = 4000, now = () => performance.now() }) {
  const t0 = now(), rnd = rng(seed);
  const want = new Set(cands.map(key));
  const dets = [], more = () => { const b = determinize(d, hist, Wby, rnd, { M: LOT_M, K: LOT_K }); for (const x of b) dets.push({ hands: x.hands, sd: Math.floor(rnd() * 2 ** 31) }); };
  more();
  const ms = movesAt(stateFor(d, dets[0].hands)).filter((m) => want.has(key(m ? m.cards : null)));
  if (ms.length <= 1) return { cards: ms.length ? (ms[0] ? ms[0].cards : null) : null, worlds: 0 };
  const Wseat = d.seats.map((s) => Wby[s]);
  const exact = d.h.length + d.opp.reduce((t, o) => t + o.n, 0) <= EXACT_ROOT[d.np];
  const vals = ms.map(() => []);
  let alive = ms.map((_, a) => a), w = 0;
  while (w < MAX_W) {
    while (dets.length < w + STEP) more();
    for (let j = w; j < w + STEP; j++) { const st = stateFor(d, dets[j].hands), ctx = exact ? newCtx(EXACT_BUDGET) : null; for (const a of alive) vals[a].push(runOne(d, Wseat, st, ms[a], dets[j].sd, ctx)); }
    w += STEP;
    const sum = (a) => { let t = 0; for (let j = 0; j < w; j++) t += vals[a][j]; return t; };
    alive.sort((p, q) => sum(q) - sum(p));
    if (w >= MIN_W) {
      const L = alive[0];
      alive = alive.filter((a) => {
        if (a === L) return true;
        let s = 0, s2 = 0; for (let j = 0; j < w; j++) { const x = vals[L][j] - vals[a][j]; s += x; s2 += x * x; }
        const m = s / w, se = Math.sqrt(Math.max(1e-9, s2 / w - m * m) / w);
        return m <= Z * se && Math.abs(m) + Z * se >= EPS;
      });
    }
    if (alive.length === 1 || now() - t0 > budgetMs) break;
  }
  const b = alive[0], mean = (a) => vals[a].reduce((t, x) => t + x, 0) / vals[a].length;
  // dễ: chốt ngay ở đợt đầu tiên được phép loại (MIN_W bộ)
  return { cards: ms[b] ? ms[b].cards : null, easy: alive.length === 1 && w <= MIN_W, worlds: w, left: alive.length, ms: Math.round(now() - t0),
    alive: alive.map((a) => key(ms[a] ? ms[a].cards : null)), ev: ms.map((m, a) => [key(m ? m.cards : null), mean(a), vals[a].length, m ? m.cards : null]) };
}

if (typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined') self.onmessage = (ev) => {
  if (ev.data.type === 'hand') { try { self.postMessage({ id: ev.data.id, ev: handEv(ev.data) }); } catch (e) { self.postMessage({ id: ev.data.id, error: String(e) }); } return; }
  const { id, d, hist, Wby, cands, seed, budgetMs } = ev.data;
  try {
    self.postMessage({ id, ...pickMove({ d, hist, Wby, cands, seed, budgetMs }) });
  } catch (e) {
    self.postMessage({ id, error: String((e && e.stack) || e) });
  }
};
