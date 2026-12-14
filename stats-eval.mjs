// Chấm điểm bằng giải chính xác (bàn 2 người).
//  • Không nhìn bài thật của đối thủ: mỗi lần thử, bài đối thủ được rút ngẫu nhiên từ những lá người ra quyết định chưa thấy
//    (đúng số lá đối thủ đang cầm) → chấm theo đúng thông tin người chơi có lúc đó, không phải "biết trước kết quả".
//  • Các lựa chọn được thử trên cùng những bộ bài giả định đó (so sánh cặp, ít nhiễu), mỗi bộ giải đúng tới hết ván:
//    cả hai bên đánh hoàn hảo từ thời điểm đó. Chỉ làm khi cả bàn còn ít lá (≤ 16) để máy điện thoại tính kịp.
//  • Đã thử cách cũ (máy đánh cơ bản rồi mới giải) và thấy nó thiên lệch ~12k/lần về phía giữ 2, nên bỏ.
import * as E from './engine.mjs?v=20261211b';
import * as V from './stats-solver.mjs?v=20261214c';
// Nước do máy tự đi (hết giờ, mất mạng) không phải quyết định của người chơi → không chấm.
export const forced = (m) => !!m && (!!m.auto || m.why === 'timeout' || m.why === 'offline');
import { setupMachine, applyMove, classify, chosenOf, R, two } from './stats-core.mjs?v=20261214c';

function toSolver(sm, seats) {
  const g = sm.game, map = (i) => seats.indexOf(i);
  return { h: [[...g.hands[seats[0]]].sort((a, b) => a - b), [...g.hands[seats[1]]].sort((a, b) => a - b)], t: g.table ? { c: g.table.combo, by: map(g.table.seat) } : null,
    turn: map(g.turn), played: [g.playedAny[seats[0]], g.playedAny[seats[1]]],
    ch: { qc: g.quadChain || 0, sc: g.straightChain || 0, list: (g.chainIdx || []).map((k) => { const c = g.chops[k]; return { a: c.amount / 10000, to: map(c.to != null ? c.to : c.by) }; }) }, opens: g.openPasses || 0 };
}
// Bài đối thủ giả định: rút từ những lá `me` chưa thấy (52 − bài gốc của mình − lá đối thủ đã đánh).
function sampler(sm, rec, me, opp) {
  const hand0 = new Set(rec.hands0[me]), oppNow = sm.game.hands[opp];
  const oppPlayed = new Set(rec.hands0[opp].filter((c) => !oppNow.includes(c)));
  const pool = []; for (let c = 0; c < 52; c++) if (!hand0.has(c) && !oppPlayed.has(c)) pool.push(c);
  const n = oppNow.length;
  return (rnd) => { const p = pool.slice(); for (let i = 0; i < n; i++) { const j = i + Math.floor(rnd() * (p.length - i)); [p[i], p[j]] = [p[j], p[i]]; } return p.slice(0, n).sort((a, b) => a - b); };
}

// Đặc điểm thế bài của người ra quyết định (để rút ra quy tắc dễ nhớ).
function features(sm, rec, me, opp) {
  const gm = sm.game, hand = gm.hands[me];
  const hand0 = new Set(rec.hands0[me]), oppNow = gm.hands[opp], oppPlayed = new Set(rec.hands0[opp].filter((c) => !oppNow.includes(c)));
  const pool = []; for (let c = 0; c < 52; c++) if (!hand0.has(c) && !oppPlayed.has(c)) pool.push(c);
  const myTwos = hand.filter(two), top = myTwos.length ? Math.max(...myTwos) : -1;
  const multi = E.SuggestionEngine.allCombos(hand).filter((x) => x.length >= 2), inC = new Set(multi.flat());
  return { n2: myTwos.length, higherOut: pool.filter((c) => two(c) && c > top).length, loose: hand.filter((c) => !inC.has(c) && !two(c)).length, hand: hand.length, opp: oppNow.length };
}

// Chấm một ván 2 người bằng giải chính xác (không dùng máy đánh cơ bản — cách đó thiên lệch):
//  (1) quyết định khó (giữ 2, đè 2, tách bộ, mở bộ) khi cả bàn còn ≤ decT lá: thử cả hai cách trên K bộ bài đối thủ giả định,
//      mỗi bộ giải đúng tới hết ván;
//  (2) mọi nước khi cả bàn còn ≤ endT lá: so nước thật với mọi nước có thể, trên W bộ bài giả định.
// Bài đối thủ giả định rút từ những lá người ra quyết định chưa thấy → chấm theo đúng thông tin họ có lúc đó.
export function evalGame2(g, { K = 8, W = 10, decT = 16, endT = 12, seed = 0 } = {}) {
  if (g.np !== 2) return null;
  const rec = g.rec, seats = g.seats, dec = [], end = [];
  const keyOf = (mv) => (mv ? mv.cards.join('.') : 'pass');
  let sm = setupMachine(rec);
  for (const [k, m] of rec.moves.entries()) {
    const me = m.s, opp = seats[0] === me ? seats[1] : seats[0], gm = sm.game, oi = seats.indexOf(opp);
    const tot = gm.hands[seats[0]].length + gm.hands[seats[1]].length;
    const draw = tot <= decT && !forced(m) ? sampler(sm, rec, me, opp) : null;
    // (1) quyết định khó
    const c = draw && tot > endT ? classify(sm, me) : null;
    if (c) {
      const s0 = toSolver(sm, seats), sign = seats.indexOf(me) === 0 ? 1 : -1;
      const A = c.alts.act ? E.RuleEngine.classify(c.alts.act) : null, B = c.alts.pass ? E.RuleEngine.classify(c.alts.pass) : null;
      const diffs = []; let wa = 0, wp = 0, sa = 0, sp = 0;
      for (let i = 0; i < K; i++) {
        const s = { ...s0, h: s0.h.slice() }; s.h[oi] = draw(E.seededRng(seed + 1009 * rec.no + 7919 * k + i));
        try {
          const ctx = V.newCtx(1.5e6);
          const ra = V.apply(s, A), va = sign * (ra.gain + (ra.s2 ? V.solve(ra.s2, ctx) : ra.end));
          const rb = V.apply(s, B), vb = sign * (rb.gain + (rb.s2 ? V.solve(rb.s2, ctx) : rb.end));
          diffs.push((va - vb) * 10000); sa += va * 10000; sp += vb * 10000; if (va > 0) wa++; if (vb > 0) wp++;
        } catch { /* thế quá phức tạp: bỏ qua bộ này */ }
      }
      const n = diffs.length;
      if (n) {
        const md = diffs.reduce((a, b) => a + b, 0) / n;
        dec.push({ k, s: me, typ: c.typ, chosen: chosenOf(c.typ, m), evAct: sa / n, evPass: sp / n, winAct: wa / n, winPass: wp / n, n,
          better: diffs.filter((d) => d > 0).length / n, sdDiff: n > 1 ? Math.sqrt(diffs.reduce((t, d) => t + (d - md) ** 2, 0) / (n - 1)) : null,
          rank: gm.table ? R(gm.table.combo.top) : null, owner: gm.table ? gm.hands[gm.lastSeat].length : null, ...features(sm, rec, me, opp), v: 3 });
      }
    }
    // (2) cuối ván: chấm từng nước
    if (draw && tot <= endT && gm.phase !== 'roundEnd') {
      const s0 = toSolver(sm, seats), opts = V.movesAt(s0);
      if (opts.length > 1) {
        const chosenKey = m.k === 'x' ? 'pass' : [...m.c].sort((a, b) => a - b).join('.');
        const sum = new Map(opts.map((o) => [keyOf(o), 0])), beat = new Map(opts.map((o) => [keyOf(o), 0]));
        let w = 0;
        for (let i = 0; i < W; i++) {
          const s = { ...s0, h: s0.h.slice() }; s.h[oi] = draw(E.seededRng(seed + 424242 + 1009 * rec.no + 7919 * k + i));
          let ev; try { ev = V.evalMoves(s, V.newCtx(4e5)); } catch { continue; }
          w++;
          const vc = (ev.find((e) => keyOf(e.mv) === chosenKey) || {}).v;
          for (const e of ev) { const kk = keyOf(e.mv); sum.set(kk, (sum.get(kk) || 0) + e.v); if (vc != null && e.v > vc) beat.set(kk, (beat.get(kk) || 0) + 1); }
        }
        if (w && sum.has(chosenKey)) {
          const avg = [...sum.entries()].map(([kk, v]) => ({ k: kk, v: (v / w) * 10000, better: (beat.get(kk) || 0) / w })).sort((a, b) => b.v - a.v);
          const ch = avg.find((a) => a.k === chosenKey);
          let real = null, line = null;
          try {
            const ctx = V.newCtx(4e5), ev = V.evalMoves(s0, ctx), best = ev.reduce((a, b) => (b.v > a.v ? b : a));
            real = { best: keyOf(best.mv), v: best.v * 10000, chosen: ((ev.find((e) => keyOf(e.mv) === chosenKey) || {}).v ?? null) * 10000 };
            line = V.bestLine(s0, 14, ctx).map((x) => [seats[x.seat], keyOf(x.mv)]);
          } catch {}
          end.push({ k, s: me, mine: s0.h[seats.indexOf(me)].length, opp: s0.h[oi].length, lead: !s0.t, chosen: chosenKey, vChosen: ch.v, best: avg[0].k, vBest: avg[0].v,
            loss: avg[0].v - ch.v, sure: avg[0].better, alts: avg.slice(0, 4), real, line, w });
        }
      }
    }
    const r = applyMove(sm, rec, m);
    if (!r.ok) break;
  }
  return { id: g.id, v: 3, np: 2, K, W, decT, endT, dec, end };
}
export { toSolver };

// ===== Bàn 3–4 người =====
// Mỗi người tự tối đa tiền của mình, ai cũng đánh hoàn hảo (biết bài nhau trong từng bộ bài giả định).
// Chỉ một cửa sổ cuối ván (bàn 3 người ≤13 lá, 4 người ≤14 lá cả bàn): chấm mọi nước, và nếu nước đó là một quyết định khó
// (giữ 2, đè 2, tách bộ, mở bộ) thì lấy luôn giá trị hai cách từ cùng các bộ bài đó.
export const END_N = { 3: 13, 4: 14 };
function toSolverN(sm, ord) {
  const g = sm.game, map = (i) => ord.indexOf(i);
  let passed = 0; for (const x of g.passed || []) passed |= 1 << map(x);
  let played = 0; ord.forEach((x, i) => { if (g.playedAny[x]) played |= 1 << i; });
  return { n: ord.length, h: ord.map((x) => [...g.hands[x]].sort((a, b) => a - b)), t: g.table ? { c: g.table.combo, by: map(g.table.seat) } : null, turn: map(g.turn), passed, played,
    ch: { qc: g.quadChain || 0, sc: g.straightChain || 0, list: (g.chainIdx || []).map((k) => { const c = g.chops[k]; return { a: c.amount / 10000, to: map(c.to != null ? c.to : c.by) }; }) }, opens: g.openPasses || 0 };
}
// Bài các đối thủ giả định: rút từ những lá `me` chưa thấy, đúng số lá mỗi người đang cầm.
function samplerN(sm, rec, me, ord) {
  const g = sm.game, hand0 = new Set(rec.hands0[me]), seen = new Set();
  const opps = ord.map((x, i) => [x, i]).filter(([x]) => x !== me);
  for (const [o] of opps) for (const c of rec.hands0[o]) if (!g.hands[o].includes(c)) seen.add(c);
  const pool = []; for (let c = 0; c < 52; c++) if (!hand0.has(c) && !seen.has(c)) pool.push(c);
  const need = opps.reduce((t, [o]) => t + g.hands[o].length, 0);
  return { pool, draw: (rnd) => {
    const p = pool.slice(); for (let i = 0; i < need; i++) { const j = i + Math.floor(rnd() * (p.length - i)); [p[i], p[j]] = [p[j], p[i]]; }
    const out = new Map(); let at = 0;
    for (const [o, i] of opps) { const n = g.hands[o].length; out.set(i, p.slice(at, at + n).sort((a, b) => a - b)); at += n; }
    return out;
  } };
}
function featuresN(sm, me, ord, pool) {
  const gm = sm.game, hand = gm.hands[me];
  const myTwos = hand.filter(two), top = myTwos.length ? Math.max(...myTwos) : -1;
  const multi = E.SuggestionEngine.allCombos(hand).filter((x) => x.length >= 2), inC = new Set(multi.flat());
  const opps = ord.filter((x) => x !== me).map((x) => gm.hands[x].length);
  return { n2: myTwos.length, higherOut: pool.filter((c) => two(c) && c > top).length, loose: hand.filter((c) => !inC.has(c) && !two(c)).length, hand: hand.length, opp: Math.min(...opps), opps };
}
export function evalGameN(g, { W = 8, endT = null, seed = 0, budget = 6e5 } = {}) {
  if (g.np < 3) return null;
  const rec = g.rec, dec = [], end = [], T = endT || END_N[g.np] || 13;
  const keyOf = (mv) => (mv ? mv.cards.join('.') : 'pass');
  let sm = setupMachine(rec);
  const ord = sm.order().filter((x) => rec.active[x]);
  for (const [k, m] of rec.moves.entries()) {
    const me = m.s, gm = sm.game, mi = ord.indexOf(me);
    const tot = ord.reduce((t, x) => t + gm.hands[x].length, 0);
    if (tot <= T && sm.phase === 'playing' && !forced(m)) {
      const s0 = toSolverN(sm, ord), opts = V.movesAt(s0);
      if (opts.length > 1) {
        const chosenKey = m.k === 'x' ? 'pass' : [...m.c].sort((a, b) => a - b).join('.');
        const c = classify(sm, me);
        const aK = c && c.alts.act ? [...c.alts.act].sort((a, b) => a - b).join('.') : null, bK = c ? (c.alts.pass ? [...c.alts.pass].sort((a, b) => a - b).join('.') : 'pass') : null;
        const { pool, draw } = samplerN(sm, rec, me, ord);
        const sum = new Map(opts.map((o) => [keyOf(o), 0])), beat = new Map(opts.map((o) => [keyOf(o), 0])), pa = [], pb = [];
        let w = 0;
        for (let i = 0; i < W; i++) {
          const hs = draw(E.seededRng(seed + 424242 + 1009 * rec.no + 7919 * k + i));
          const s = { ...s0, h: s0.h.slice() }; delete s.hm; for (const [j, h] of hs) s.h[j] = h;
          let ev; try { ev = V.evalMovesN(s, V.newCtx(budget)); } catch { continue; }
          w++;
          const val = new Map(ev.map((e) => [keyOf(e.mv), e.v[mi]])), vc = val.get(chosenKey);
          for (const [kk, v] of val) { sum.set(kk, (sum.get(kk) || 0) + v); if (vc != null && v > vc + 1e-9) beat.set(kk, (beat.get(kk) || 0) + 1); }
          if (aK && val.has(aK) && val.has(bK)) { pa.push(val.get(aK)); pb.push(val.get(bK)); }
        }
        if (w && sum.has(chosenKey)) {
          const avg = [...sum.entries()].map(([kk, v]) => ({ k: kk, v: (v / w) * 10000, better: (beat.get(kk) || 0) / w })).sort((a, b) => b.v - a.v);
          const ch = avg.find((a) => a.k === chosenKey);
          let real = null, line = null;
          try {
            const ctx = V.newCtx(budget * 2), ev = V.evalMovesN(s0, ctx), best = ev.reduce((a, b) => (b.v[mi] > a.v[mi] ? b : a));
            real = { best: keyOf(best.mv), v: best.v[mi] * 10000, chosen: ((ev.find((e) => keyOf(e.mv) === chosenKey) || { v: [] }).v[mi] ?? null) * 10000 };
            line = V.bestLineN(s0, 16, ctx).map((x) => [ord[x.seat], keyOf(x.mv)]);
          } catch {}
          const f = featuresN(sm, me, ord, pool);
          end.push({ k, s: me, mine: s0.h[mi].length, opp: f.opp, opps: f.opps, lead: !s0.t, chosen: chosenKey, vChosen: ch.v, best: avg[0].k, vBest: avg[0].v,
            loss: avg[0].v - ch.v, sure: avg[0].better, alts: avg.slice(0, 4), real, line, w });
          const n = pa.length;
          if (n) {
            const diffs = pa.map((x, i) => (x - pb[i]) * 10000), md = diffs.reduce((a, b) => a + b, 0) / n;
            dec.push({ k, s: me, typ: c.typ, chosen: chosenOf(c.typ, m), evAct: (pa.reduce((a, b) => a + b, 0) / n) * 10000, evPass: (pb.reduce((a, b) => a + b, 0) / n) * 10000,
              winAct: pa.filter((x) => x > 0).length / n, winPass: pb.filter((x) => x > 0).length / n, n, better: diffs.filter((d) => d > 0).length / n,
              sdDiff: n > 1 ? Math.sqrt(diffs.reduce((t, d) => t + (d - md) ** 2, 0) / (n - 1)) : null,
              rank: gm.table ? R(gm.table.combo.top) : null, owner: gm.table ? gm.hands[gm.lastSeat].length : null, ...f, dup: true, v: 3 });
          }
        }
      }
    }
    const r = applyMove(sm, rec, m);
    if (!r.ok) break;
  }
  return { id: g.id, v: 3, np: g.np, W, endT: T, dec, end };
}
// Chấm một ván bất kỳ: bàn 2 người dùng bộ giải 2 người (nhanh hơn), bàn 3–4 người dùng bộ giải nhiều người.
export function evalGame(g, { K = 12, seed = 0 } = {}) {
  if (g.np === 2) return evalGame2(g, { K, W: Math.max(8, Math.round(K * 0.8)), seed });
  return evalGameN(g, { W: Math.max(6, Math.round(K * 0.67)), seed });
}

// ===== Tổng hợp để "huấn luyện": quy tắc rút ra, ai làm đúng bao nhiêu, lỗi lớn nhất =====
export const SIT = [
  { id: 'h2_2plus', typ: 'h2', short: 'Có ≥2 lá 2', label: 'Chỉ 2 mới chặn được, trên tay có từ 2 lá 2', act: 'đánh 2', pass: 'giữ 2', test: (d) => d.typ === 'h2' && d.n2 >= 2 },
  { id: 'h2_few', typ: 'h2', short: '1 lá 2, ≤2 rác', label: 'Chỉ 2 mới chặn được, có 1 lá 2, còn ≤2 lá rác', act: 'đánh 2', pass: 'giữ 2', test: (d) => d.typ === 'h2' && d.n2 === 1 && d.loose <= 2 },
  { id: 'h2_master', typ: 'h2', short: '2 to nhất, ≥3 rác', label: 'Chỉ 2 mới chặn được, có 1 lá 2 và đó là lá 2 to nhất còn lại, còn ≥3 lá rác', act: 'đánh 2', pass: 'giữ 2', test: (d) => d.typ === 'h2' && d.n2 === 1 && d.loose >= 3 && d.higherOut === 0 },
  { id: 'h2_other', typ: 'h2', short: '2 chưa to nhất, ≥3 rác', label: 'Chỉ 2 mới chặn được, có 1 lá 2 (còn lá 2 to hơn chưa lộ), còn ≥3 lá rác', act: 'đánh 2', pass: 'giữ 2', test: (d) => d.typ === 'h2' && d.n2 === 1 && d.loose >= 3 && d.higherOut > 0 },
  { id: 'ov2_short', typ: 'ov2', short: 'Đè 2, mình ≤7 lá', label: 'Đối thủ ra 2, mình có 2 to hơn, mình còn ≤7 lá', act: 'đè', pass: 'chờ', test: (d) => d.typ === 'ov2' && d.hand <= 7 },
  { id: 'ov2_long', typ: 'ov2', short: 'Đè 2, mình ≥8 lá', label: 'Đối thủ ra 2, mình có 2 to hơn, mình còn ≥8 lá', act: 'đè', pass: 'chờ', test: (d) => d.typ === 'ov2' && d.hand >= 8 },
  { id: 'brk', typ: 'brk', short: 'Tách bộ để chặn', label: 'Phải tách đôi/sảnh mới chặn được', act: 'tách để chặn', pass: 'bỏ lượt, giữ bộ', test: (d) => d.typ === 'brk' },
  { id: 'lead_no2', typ: 'lead', short: 'Mở vòng, không có 2', label: 'Mở vòng (còn ≥8 lá), có cả bộ lẫn lá rác, không có 2', act: 'mở bằng bộ', pass: 'mở lá rác', test: (d) => d.typ === 'lead' && d.n2 === 0 },
  { id: 'lead_2', typ: 'lead', short: 'Mở vòng, có 2', label: 'Mở vòng (còn ≥8 lá), có cả bộ lẫn lá rác, có 2', act: 'mở bằng bộ', pass: 'mở lá rác', test: (d) => d.typ === 'lead' && d.n2 >= 1 },
];
const MIN_CLEAR = 3000; // chênh dưới 3k coi như ngang nhau
export function coach(results) {
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const mk = () => SIT.map((x) => ({ ...x, n: 0, diffs: [], per: {}, wA: 0, wP: 0 }));
  const sit = mk(), sitBy = {}, mistakes = [], end = {}, endBy = {};
  const endRec = (o, s) => (o[s] ||= { n: 0, best: 0, loss: 0, big: 0, lead: { n: 0, loss: 0 }, resp: { n: 0, loss: 0 } });
  let games = 0;
  for (const r of results) {
    if (!r || r.v !== 3) continue;
    games++;
    const np = r.np || 2, grp = (sitBy[np] ||= mk());
    for (const d of r.dec) {
      if (d.chosen !== 'act' && d.chosen !== 'pass') continue;
      const i = SIT.findIndex((x) => x.test(d)); if (i < 0) continue;
      const diff = d.evAct - d.evPass;
      for (const S of [sit[i], grp[i]]) { S.n++; S.diffs.push(diff); S.wA += d.winAct || 0; S.wP += d.winPass || 0; }
      const S = sit[i], p = (S.per[d.s] ||= { n: 0, act: 0, judged: 0, right: 0, loss: 0, dupJ: 0, dupL: 0 });
      p.n++; if (d.chosen === 'act') p.act++;
      if (Math.abs(diff) >= MIN_CLEAR) {
        p.judged++; if (d.dup) p.dupJ++;
        const good = (diff > 0) === (d.chosen === 'act');
        if (good) p.right++; else { p.loss += Math.abs(diff); if (d.dup) p.dupL += Math.abs(diff); if (Math.abs(diff) >= 10000 && d.better != null && (d.chosen === 'act' ? 1 - d.better : d.better) >= 0.75)
          mistakes.push({ id: r.id, np, k: d.k, s: d.s, kind: 'dec', sit: S.id, chose: d.chosen === 'act' ? S.act : S.pass, should: diff > 0 ? S.act : S.pass, loss: Math.abs(diff), sure: d.chosen === 'act' ? 1 - d.better : d.better, hand: d.hand, opp: d.opp }); }
      }
    }
    for (const e of r.end) {
      for (const p of [endRec(end, e.s), endRec((endBy[np] ||= {}), e.s)]) {
        p.n++; if (e.loss < 1000) p.best++; p.loss += Math.max(0, e.loss);
        const kind = e.lead ? p.lead : p.resp; kind.n++; kind.loss += Math.max(0, e.loss);
        if (e.loss >= 10000 && e.sure >= 0.6) p.big++;
      }
      if (e.loss >= 10000 && e.sure >= 0.6) mistakes.push({ id: r.id, np, k: e.k, s: e.s, kind: 'end', lead: e.lead, chose: e.chosen, should: e.best, loss: e.loss, sure: e.sure, mine: e.mine, opp: e.opp, real: e.real, line: e.line });
    }
  }
  const fin = (S) => {
    const m = mean(S.diffs), sd = S.diffs.length > 1 ? Math.sqrt(S.diffs.reduce((t, d) => t + (d - m) ** 2, 0) / (S.diffs.length - 1)) : null;
    S.mean = m; S.se = sd != null ? sd / Math.sqrt(S.diffs.length) : null;
    S.winAct = S.n ? S.wA / S.n : null; S.winPass = S.n ? S.wP / S.n : null;
    S.betterAct = S.diffs.length ? S.diffs.filter((d) => d > 0).length / S.diffs.length : null;
    S.verdict = S.n < 8 || S.se == null ? 'few' : m > 2 * S.se && m > 1500 ? 'act' : m < -2 * S.se && m < -1500 ? 'pass' : 'depends';
    delete S.diffs;
  };
  sit.forEach(fin); for (const g of Object.values(sitBy)) g.forEach(fin);
  mistakes.sort((a, b) => b.loss - a.loss);
  const seenM = new Set(), ms = mistakes.filter((m) => { const kk = m.id + '#' + m.k; if (seenM.has(kk)) return false; seenM.add(kk); return true; });
  return { sit, sitBy, mistakes: ms, end, endBy, games, nps: Object.keys(sitBy).map(Number).sort() };
}
