import { determinize, stateFor } from '../tlmb-coach/play/src/grade-core.mjs';
import { applyN, movesAt, makeStateN } from '../tlmb-coach/play/src/sim/solver.mjs';
import { rng, playout2 } from '../tlmb-coach/play/src/sim/rollout.mjs';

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

function runOne(d, Wseat, st, mv, sd) {
  const r = applyN(st, mv);
  let v = r.gain ? r.gain[0] : 0;
  if (!r.s2) return v + r.end[0];
  const sn = new Uint8Array(52); d.pub.forEach((c) => { sn[c] = 1; }); d.h.forEach((c) => { sn[c] = 0; });
  if (mv) for (const c of mv.cards) sn[c] = 1;
  return v + playout2(r.s2, Wseat, rng(sd), { selfIdx: 0, seen: sn, oppMode: 'hybrid' })[0];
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
  const vals = ms.map(() => []);
  let alive = ms.map((_, a) => a), w = 0;
  while (w < MAX_W) {
    while (dets.length < w + STEP) more();
    for (let j = w; j < w + STEP; j++) { const st = stateFor(d, dets[j].hands); for (const a of alive) vals[a].push(runOne(d, Wseat, st, ms[a], dets[j].sd)); }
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
  return { cards: ms[b] ? ms[b].cards : null, easy: alive.length === 1 && w <= MIN_W, worlds: w, left: alive.length, ms: Math.round(now() - t0), ev: ms.map((m, a) => [key(m ? m.cards : null), mean(a), vals[a].length]) };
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
