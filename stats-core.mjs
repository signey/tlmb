// Phân tích ván Tiến Lên — dùng chung cho trang Thống kê (stats.html) và luồng mô phỏng (stats-worker.mjs).
// Đầu vào: biên bản từng ván do app ghi ở games/{phòng}/{số ván} (trường d = JSON biên bản).
import * as E from './engine.mjs?v=20261211b';

export const NAMES = ['Tùng', 'Việt', 'VA', 'Duy'];
export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
export const SUITS = ['♠', '♣', '♦', '♥'];
export const R = (c) => c >> 2;
export const two = (c) => R(c) === 12;
export const cardLabel = (c) => RANKS[R(c)] + SUITS[c & 3];
export const isRed = (c) => (c & 3) >= 2;
export const SESSION_GAP = 45 * 60 * 1000; // nghỉ quá 45 phút = sang buổi chơi mới
export const FAST_MS = 2000; // bỏ lượt trong 2 giây = "bỏ nhanh"

// Nhóm bài lúc chia (rất xấu → rất đẹp), theo điểm bài có tính chất:
//   điểm = 3 × lá 2 + 1,5 × lá A + 1 × lá K + 2 nếu có tứ quý − 0,5 × lá rác + 0,5 × số chất có lá Q, K hoặc A
//   lá rác: lá 3 → 10 đứng lẻ, không nằm trong đôi cùng màu, sám, tứ quý hay sảnh cùng chất (≥ 3 lá);
//   chất: luật phải chặn cùng chất, lá to dồn một chất dễ nằm chết trên tay (lá 2 không tính vì 2 chặn mọi chất).
// Mỗi nhóm khoảng 1/5 số tay chia ra. Điểm chỉ dùng bên trong để xếp nhóm và tính "theo bài".
export const GROUPS = ['Rất xấu', 'Xấu', 'Trung bình', 'Đẹp', 'Rất đẹp'];
const GROUP_MAX = [1, 3, 5, 7, Infinity];
export function handScore(hand) {
  const byR = Array.from({ length: 13 }, () => []);
  for (const c of hand) byR[R(c)].push(c);
  const used = new Set();
  let quad = 0;
  for (let r = 0; r < 12; r++) {
    const g = byR[r];
    if (g.length === 4) { quad = 1; g.forEach((c) => used.add(c)); }
    else if (g.length === 3) g.forEach((c) => used.add(c));
    else if (g.length === 2 && isRed(g[0]) === isRed(g[1])) g.forEach((c) => used.add(c));
  }
  for (let s = 0; s < 4; s++) { // sảnh cùng chất, không có 2
    let run = [];
    const flush = () => { if (run.length >= 3) run.forEach((c) => used.add(c)); run = []; };
    for (let r = 0; r < 12; r++) { const c = r * 4 + s; if (hand.includes(c)) run.push(c); else flush(); }
    flush();
  }
  const junk = hand.filter((c) => !used.has(c) && R(c) <= 7).length;
  const cover = [0, 1, 2, 3].filter((s) => hand.some((c) => (c & 3) === s && R(c) >= 9 && R(c) !== 12)).length;
  return 3 * byR[12].length + 1.5 * byR[11].length + byR[10].length + 2 * quad - 0.5 * junk + 0.5 * cover;
}
export const handGroup = (score) => (score == null ? null : GROUP_MAX.findIndex((m) => score <= m + 1e-9));

// ===== Chuẩn hoá biên bản =====
export function gameId(room, no) { return `${room}/${String(no).padStart(6, '0')}`; }
export function normalize(room, rec) {
  if (!rec || !Array.isArray(rec.hands0) || !Array.isArray(rec.moves) || !rec.result) return null;
  const seats = [0, 1, 2, 3].filter((i) => rec.active[i]);
  return {
    id: gameId(room, rec.no), room, no: rec.no, v: rec.v, t0: rec.dealtAt, t1: rec.endAt || rec.dealtAt,
    names: rec.names || NAMES, seats, np: seats.length, rec,
    winner: rec.result.winner, delta: rec.result.delta, score: rec.hands0.map((h) => (h && h.length ? handScore(h) : null)),
    grp: rec.hands0.map((h) => (h && h.length ? handGroup(handScore(h)) : null)),
  };
}

// Gộp các ván của mọi phòng lên một dòng thời gian (mỗi lúc chỉ có 1 ván diễn ra), tách buổi theo khoảng nghỉ.
export const BAD_T = Date.UTC(2025, 0, 1); // giờ ván trước mốc này là giờ máy sai → lấy theo ván liền kề cùng phòng
export function buildTimeline(list) {
  const byRoom = new Map();
  for (const g of list.filter(Boolean)) (byRoom.get(g.room) || byRoom.set(g.room, []).get(g.room)).push(g);
  for (const arr of byRoom.values()) {
    arr.sort((x, y) => x.no - y.no);
    arr.forEach((g, i) => {
      if (g.t0 >= BAD_T) return;
      const prev = arr.slice(0, i).reverse().find((x) => x.t0 >= BAD_T), next = arr.slice(i + 1).find((x) => x.t0 >= BAD_T);
      const dur = g.t1 >= BAD_T ? 0 : Math.max(0, g.t1 - g.t0);
      g.t0 = prev ? prev.t1 + 1000 : next ? next.t0 - 60000 : g.t0;
      if (g.t1 < BAD_T || g.t1 < g.t0) g.t1 = g.t0 + dur; g.badTime = true;
    });
  }
  const games = list.filter(Boolean).sort((a, b) => a.t0 - b.t0 || (a.room < b.room ? -1 : 1) || a.no - b.no);
  const sessions = [];
  let cur = null;
  games.forEach((g, i) => {
    g.idx = i;
    if (!cur || g.t0 - cur.t1 > SESSION_GAP) { cur = { id: sessions.length, t0: g.t0, t1: g.t1, games: [], rooms: new Set() }; sessions.push(cur); }
    cur.games.push(g); cur.t1 = Math.max(cur.t1, g.t1); cur.rooms.add(g.room); g.session = cur.id;
  });
  return { games, sessions };
}

// ===== Chơi lại từng nước bằng engine để biết trên tay còn gì lúc ra quyết định =====
export function setupMachine(rec) {
  let sm, tries = 0;
  do {
    sm = new E.RoomStateMachine('r');
    for (let i = 0; i < 4; i++) { sm.claim(i, 'u' + i); sm.setOnline(i, true, rec.dealtAt); }
    sm.seatOrder = rec.order; sm.gameNo = rec.no - 1;
    sm.deal(rec.dealtAt, E.seededRng(1000 + tries++), { active: rec.active, reseated: false, redeals: rec.redeals });
  } while (sm.phase !== 'playing' && tries < 20);
  const g = sm.game;
  g.hands = rec.hands0.map((h) => [...h]);
  g.firstGame = rec.firstGame; g.opener = g.turn = g.lastSeat = rec.opener;
  g.mustInclude = rec.firstGame ? Math.min(...rec.hands0.flat()) : null;
  g.vote = null;
  return sm;
}
export function applyMove(sm, rec, m) {
  return m.k === 'x'
    ? sm.pass(m.s, rec.dealtAt + m.t, { reason: m.why === 'stuck' ? 'manual' : m.why })
    : sm.play(m.s, m.c, rec.dealtAt + m.t, { auto: !!m.auto });
}
const loosen = (hand) => {
  const multi = E.SuggestionEngine.allCombos(hand).filter((c) => c.length >= 2);
  const inC = new Set(multi.flat());
  return new Set(hand.filter((c) => !inC.has(c) && !two(c)));
};

// Phân loại tình huống khó trước nước đi k (trạng thái sm đang ngay trước nước đó).
// h2: bàn là lá đơn, chỉ còn 2 chặn được · brk: phải tách đôi/sảnh mới chặn · ov2: đối thủ ra 2, mình có 2 lớn hơn · lead: mở vòng khi còn ≥8 lá, có bộ và có lá rác
export function classify(sm, seat) {
  const g = sm.game, hand = E.sortCards(g.hands[seat]), legal = sm.movesFor(seat), t = g.table;
  if (t && t.combo.type === 'single' && legal.length) {
    const loose = loosen(hand);
    const sing = legal.filter((x) => x.cards.length === 1 && !two(x.cards[0])).sort((a, b) => a.top - b.top);
    const tw = legal.filter((x) => x.cards.length === 1 && two(x.cards[0])).sort((a, b) => a.top - b.top);
    if (two(t.combo.top)) {
      if (tw.length && !legal.some((x) => x.cards.length === 4)) return { typ: 'ov2', alts: { act: tw[0].cards, pass: null } };
    } else if (!sing.length && tw.length) return { typ: 'h2', alts: { act: tw[0].cards, pass: null } };
    else if (sing.length && !sing.some((x) => loose.has(x.cards[0]))) return { typ: 'brk', alts: { act: sing[0].cards, pass: null } };
  } else if (!t && legal.length && hand.length >= 8) {
    const loose = loosen(hand);
    const combos = legal.filter((x) => x.cards.length >= 2 && !x.cards.some(two)).sort((a, b) => a.top - b.top);
    const ls = legal.filter((x) => x.cards.length === 1 && loose.has(x.cards[0])).sort((a, b) => a.top - b.top);
    if (combos.length && ls.length) return { typ: 'lead', alts: { act: combos[0].cards, pass: ls[0].cards } };
  }
  return null;
}
export function chosenOf(typ, m) {
  if (m.k === 'x') return 'pass';
  if (typ === 'lead') return m.c.length >= 2 ? 'act' : m.c.length === 1 ? 'pass' : null;
  if (typ === 'brk') return m.c.length === 1 && !two(m.c[0]) ? 'act' : null;
  return m.c.length === 1 && two(m.c[0]) ? 'act' : null;
}

// Chơi lại một ván, rút ra mọi thứ cần cho bảng thói quen. Kết quả nhỏ, lưu được.
export function analyzeGame(g) {
  const rec = g.rec, out = { id: g.id, ok: true, err: null, dec: [], passes: [], faces: [], thinks: [], pairsDealt: {}, pairsKept: {} };
  for (const s of g.seats) {
    const cnt = {}; rec.hands0[s].forEach((c) => { if (!two(c)) cnt[R(c)] = (cnt[R(c)] || 0) + 1; });
    out.pairsDealt[s] = Object.keys(cnt).filter((r) => cnt[r] >= 2).map(Number);
    out.pairsKept[s] = new Set();
  }
  let sm;
  try { sm = setupMachine(rec); } catch (e) { return { ...out, ok: false, err: 'setup' }; }
  let prevT = null, singleLead = null; // singleLead: { by, rank, done }
  for (const [k, m] of rec.moves.entries()) {
    const g2 = sm.game, s = m.s, t = g2.table;
    const think = prevT == null ? null : m.t - prevT;
    let c = null;
    try { c = classify(sm, s); } catch { c = null; }
    const legal = sm.movesFor(s);
    if (c) {
      const hand = g2.hands[s];
      out.dec.push({ k, s, typ: c.typ, chosen: chosenOf(c.typ, m), hand: hand.length, n2: hand.filter(two).length,
        owner: t ? g2.hands[g2.lastSeat].length : null, minOpp: Math.min(...g2.active.map((a, i) => (a && i !== s ? g2.hands[i].length : 99))),
        rank: t ? R(t.combo.top) : null, think, np: g.np });
    }
    if (m.k === 'x' && t && think != null && m.why === 'manual' && t.combo.type === 'single' && !two(t.combo.top)) {
      out.passes.push({ s, had: legal.length > 0, think });
    }
    if (think != null && !m.auto && m.k !== 'x' && m.why !== 'timeout') out.thinks.push({ s, think, lead: !t });
    // lọt: ai đó vừa mở lá đơn (không phải 2) → người tiếp theo bỏ hay chặn (chỉ tính tới người đầu tiên chặn)
    if (singleLead && !singleLead.done && t && t.seat === singleLead.by && s !== singleLead.by) {
      out.faces.push({ s, rank: singleLead.rank, passed: m.k === 'x' });
      if (m.k !== 'x') singleLead.done = true;
    }
    if (m.k !== 'x' && m.c.length >= 2 && new Set(m.c.map(R)).size === 1 && out.pairsKept[s]) out.pairsKept[s].add(R(m.c[0]));
    const r = applyMove(sm, rec, m);
    if (!r.ok) { out.ok = false; out.err = `nước ${k}: ${r.code || 'lỗi'}`; break; }
    singleLead = !t && m.k !== 'x' && m.c.length === 1 && !two(m.c[0]) ? { by: s, rank: R(m.c[0]), done: false } : singleLead && sm.game.table ? singleLead : null;
    prevT = m.t;
  }
  for (const s of g.seats) out.pairsKept[s] = out.pairsDealt[s].filter((r) => out.pairsKept[s].has(r)).length;
  return out;
}

// ===== Tổng hợp theo khoảng ván đang chọn =====
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

// Mức thắng "theo bài": khả năng thắng mỗi ván tỉ lệ exp(k × điểm bài); k chọn cho khớp nhất với các ván đang xét.
export function fitK(games) {
  if (games.length < 30) return 0.45;
  const ll = (k) => games.reduce((t, g) => {
    const z = g.seats.reduce((a, s) => a + Math.exp(k * g.score[s]), 0);
    return t + k * g.score[g.winner] - Math.log(z);
  }, 0);
  let best = 0.45, bv = -Infinity;
  for (let k = 0; k <= 1.2001; k += 0.01) { const v = ll(k); if (v > bv) { bv = v; best = k; } }
  return Math.round(best * 100) / 100;
}
export const pWin = (g, s, k) => { const z = g.seats.reduce((a, x) => a + Math.exp(k * g.score[x]), 0); return Math.exp(k * g.score[s]) / z; };

export function summarize(games, anal) {
  const k = fitK(games);
  const P = {};
  const get = (s) => (P[s] ||= { s, name: NAMES[s], games: 0, wins: 0, exp: 0, net: 0, winAmt: [], lossAmt: [], heavy: 0, losses: 0, left: [], oppLeft: [],
    score: [], grp: [0, 0, 0, 0, 0], grpWin: [0, 0, 0, 0, 0], locks: 0, lockLost: 0, lockLostMoney: 0, lockWorst: null, lockScore: [], otherScore: [], opens: 0, openWins: 0, pairsDealt: 0, pairsKept: 0, think: [], chopsMade: 0, chopsTaken: 0, twos: 0 });
  let strongerWon = 0, strongerKnown = 0, op2 = 0, op2w = 0;
  for (const g of games) {
    const rec = g.rec, top = Math.max(...g.seats.map((s) => g.score[s])), strong = g.seats.filter((s) => g.score[s] === top);
    if (strong.length === 1) { strongerKnown++; if (strong[0] === g.winner) strongerWon++; }
    if (g.np === 2 && !rec.firstGame) { op2++; if (rec.opener === g.winner) op2w++; }
    for (const s of g.seats) {
      const p = get(s), d = g.delta[s];
      p.games++; p.net += d; p.exp += pWin(g, s, k); p.score.push(g.score[s]); p.twos += rec.hands0[s].filter(two).length;
      const gi = g.grp[s]; p.grp[gi]++; if (g.winner === s) p.grpWin[gi]++;
      if (g.winner === s) { p.wins++; p.winAmt.push(d); p.oppLeft.push(mean(g.seats.filter((x) => x !== s).map((x) => rec.left[x].length))); }
      else { p.losses++; p.lossAmt.push(d); p.left.push(rec.left[s].length); if (rec.left[s].length >= 8) p.heavy++; }
      if (rec.voteBy === s) {
        p.locks++; p.lockScore.push(g.grp[s] >= 3 ? 1 : 0);
        if (g.winner !== s) { p.lockLost++; p.lockLostMoney += d; if (!p.lockWorst || d < p.lockWorst.d) p.lockWorst = { d, no: g.no, room: g.room, left: rec.left[s].length }; }
      } else p.otherScore.push(g.grp[s] >= 3 ? 1 : 0);
      if (rec.opener === s && !rec.firstGame) { p.opens++; if (g.winner === s) p.openWins++; }
    }
    for (const c of rec.result.chops || []) { if (P[c.by]) P[c.by].chopsMade++; if (P[c.victim]) P[c.victim].chopsTaken++; }
    const a = anal.get(g.id);
    if (a) {
      for (const s of g.seats) { get(s).pairsDealt += a.pairsDealt[s].length; get(s).pairsKept += a.pairsKept[s]; }
      for (const t of a.thinks) if (P[t.s]) P[t.s].think.push(t.think);
    }
  }
  const players = Object.values(P).sort((a, b) => b.games - a.games).map((p) => ({
    s: p.s, name: p.name, games: p.games, wins: p.wins, exp: p.exp, dev: p.wins - p.exp, net: p.net,
    avgWin: mean(p.winAmt), avgLoss: mean(p.lossAmt), heavy: p.heavy, losses: p.losses, left: mean(p.left), oppLeft: mean(p.oppLeft),
    score: mean(p.score), grp: p.grp, grpWin: p.grpWin, good: p.games ? (100 * (p.grp[3] + p.grp[4])) / p.games : null, lockPct: p.games ? (100 * p.locks) / p.games : null, locks: p.locks, lockGood: p.lockScore.length ? 100 * mean(p.lockScore) : null, otherGood: p.otherScore.length ? 100 * mean(p.otherScore) : null, lockLost: p.lockLost, lockLostMoney: p.lockLostMoney, lockWorst: p.lockWorst,
    opens: p.opens, openWins: p.openWins, pairPct: p.pairsDealt ? (100 * p.pairsKept) / p.pairsDealt : null, pairsDealt: p.pairsDealt, pairsKept: p.pairsKept,
    think: median(p.think) == null ? null : median(p.think) / 1000, chopsMade: p.chopsMade, chopsTaken: p.chopsTaken, twos: p.twos,
  }));
  // cặp đấu tay đôi
  const pairs = {};
  for (const g of games) {
    if (g.np !== 2) continue;
    const [a, b] = g.seats, key = `${a}-${b}`, x = (pairs[key] ||= { a, b, games: 0, winsA: 0, expA: 0, netA: 0, scoreA: [], scoreB: [], locksA: 0, locksB: 0, opensA: 0 });
    x.games++; if (g.winner === a) x.winsA++; x.expA += pWin(g, a, k); x.netA += g.delta[a];
    x.scoreA.push(g.grp[a] >= 3 ? 1 : 0); x.scoreB.push(g.grp[b] >= 3 ? 1 : 0);
    if (g.rec.voteBy === a) x.locksA++; if (g.rec.voteBy === b) x.locksB++;
    if (g.rec.opener === a) x.opensA++;
  }
  const pairList = Object.values(pairs).sort((p, q) => q.games - p.games).map((x) => ({ ...x, goodA: 100 * mean(x.scoreA), goodB: 100 * mean(x.scoreB) }));
  const t0 = games.length ? games[0].t0 : null, t1 = games.length ? games[games.length - 1].t1 : null;
  const playMs = games.reduce((t, g) => t + Math.max(0, g.t1 - g.t0), 0);
  return { k, players, pairs: pairList, n: games.length, n2: games.filter((g) => g.np === 2).length, t0, t1, playMs,
    strongerWon, strongerKnown, op2, op2w };
}

// Thói quen: tỉ lệ chọn ở từng tình huống, ghi "làm/gặp".
const rk = (r) => (r == null ? null : r <= 4 ? 'r37' : r <= 8 ? 'r8j' : r <= 10 ? 'rqk' : r === 11 ? 'ra' : null);
export function habits(games, anal) {
  const H = {}, cell = (s, key, sub) => { const p = (H[s] ||= {}); const x = (p[key] ||= {}); return (x[sub] ||= { n: 0, d: 0 }); };
  const T = {}, tell = (s) => (T[s] ||= { fast: 0, fastClean: 0, slow: 0, slowHad: 0, had: [], none: [], face: {} });
  for (const g of games) {
    const a = anal.get(g.id); if (!a) continue;
    for (const d of a.dec) {
      if (d.chosen == null) continue;
      const act = d.chosen === 'act' ? 1 : 0, subs = ['all'];
      if (d.typ === 'h2') { const r = rk(d.rank); if (r) subs.push(r); subs.push(d.hand >= 8 ? 'early' : 'late'); subs.push(d.n2 >= 2 ? 'n2many' : 'n2one'); }
      if (d.typ === 'brk' || d.typ === 'ov2') subs.push(d.owner != null && d.owner <= 4 ? 'oppLow' : d.owner != null && d.owner >= 9 ? 'oppHigh' : 'oppMid');
      if (d.typ === 'lead') subs.push(d.minOpp <= 3 ? 'oppLow' : 'oppHigh');
      for (const sub of subs) { const c = cell(d.s, d.typ, sub); c.n++; c.d += act; }
    }
    for (const p of a.passes) {
      const t = tell(p.s);
      if (p.think <= FAST_MS) { t.fast++; if (!p.had) t.fastClean++; } else { t.slow++; if (p.had) t.slowHad++; }
      (p.had ? t.had : t.none).push(p.think);
    }
    for (const f of a.faces) { const t = tell(f.s), r = rk(f.rank) || 'r37'; const x = (t.face[r] ||= { n: 0, d: 0 }); x.n++; if (f.passed) x.d++; }
  }
  const tells = Object.fromEntries(Object.entries(T).map(([s, t]) => [s, { ...t, medHad: median(t.had) == null ? null : median(t.had) / 1000, medNone: median(t.none) == null ? null : median(t.none) / 1000 }]));
  return { H, tells };
}

// ===== Mô phỏng =====
// Chiến thuật cơ bản cho máy (có ngẫu nhiên), giống bản dùng trong các lần phân tích trước.
export function policy(sm, seat, rnd, p2 = 0.35) {
  const g = sm.game, hand = g.hands[seat], legal = sm.movesFor(seat);
  const fin = legal.find((m) => m.cards.length === hand.length);
  if (fin) return fin.cards;
  const opps = g.active.map((a, i) => (a && i !== seat ? g.hands[i].length : 99));
  const minOpp = Math.min(...opps);
  const loose = loosen(hand);
  const no2 = legal.filter((m) => !m.cards.some(two));
  if (!g.table) {
    if (!legal.length) return null;
    const combos = no2.filter((m) => m.cards.length >= 2).sort((a, b) => a.top - b.top);
    const singles = no2.filter((m) => m.cards.length === 1).sort((a, b) => a.top - b.top);
    if (minOpp <= 1) { if (combos.length) return combos[0].cards; if (singles.length) return singles[singles.length - 1].cards; return legal[0].cards; }
    if (combos.length && (rnd() < 0.45 || !singles.length)) return combos[0].cards;
    const ls = singles.filter((m) => loose.has(m.cards[0]));
    if (ls.length) return (rnd() < 0.8 ? ls[0] : ls[Math.floor(rnd() * ls.length)]).cards;
    if (singles.length) return singles[0].cards;
    return legal.sort((a, b) => a.top - b.top)[0].cards;
  }
  if (!legal.length) return null;
  const owner = g.hands[g.lastSeat] ? g.hands[g.lastSeat].length : 13;
  const urgent = owner <= 3 || hand.length <= 4;
  const tt = g.table.combo;
  if (tt.type === 'single' && two(tt.top)) {
    const q = legal.find((m) => m.cards.length === 4); if (q) return q.cards;
    const h = legal.filter((m) => m.cards.length === 1).sort((a, b) => a.top - b.top);
    if (h.length && (urgent || rnd() < 0.5)) return h[0].cards;
    return null;
  }
  const cheap = no2.filter((m) => m.cards.length > 1 || loose.has(m.cards[0])).sort((a, b) => a.top - b.top);
  if (cheap.length) return rnd() < 0.92 || urgent ? cheap[0].cards : null;
  const brk = no2.slice().sort((a, b) => a.top - b.top);
  if (brk.length) return urgent || rnd() < 0.5 ? brk[0].cards : null;
  const w2 = legal.filter((m) => m.cards.some(two)).sort((a, b) => a.top - b.top);
  const n2 = hand.filter(two).length;
  if (w2.length && (urgent || n2 >= 2 || hand.length <= 6 || rnd() < p2)) return w2[0].cards;
  return null;
}
function act(sm, seat, cards, now) {
  if (cards) { const r = sm.play(seat, cards, now, {}); if (r.ok) return true; }
  let r = sm.pass(seat, now, { reason: 'manual' });
  if (!r.ok) r = sm.pass(seat, now, { reason: 'offline' });
  return r.ok;
}
function playOut(sm, rnd, now) {
  let n = 0;
  while (sm.phase === 'playing' && n++ < 500) {
    now += 300;
    const g = sm.game;
    if (g.vote) { sm.tick(g.vote.until, rnd); continue; }
    const s = g.turn;
    if (!act(sm, s, policy(sm, s, rnd), now)) return false;
  }
  return sm.phase !== 'playing';
}
function restore(snap) {
  const sm = new E.RoomStateMachine('r', JSON.parse(snap));
  sm.slots.forEach((x) => { x.online = !!x.token; }); sm.game.paused = false; sm.game.pauseRemain = null;
  return sm;
}
// Chấm một ván: mỗi tình huống khó, cho máy chơi tiếp K lần theo từng lựa chọn; và cho máy đánh lại cả ván từ lúc chia K2 lần.
export function simGame(g, K = 24, K2 = 100, seed = 0) {
  const rec = g.rec, dec = [];
  let sm = setupMachine(rec);
  for (const [k, m] of rec.moves.entries()) {
    const c = classify(sm, m.s);
    if (c) {
      const snap = JSON.stringify(sm), res = {};
      for (const [a, cards] of Object.entries(c.alts)) {
        const vals = [];
        for (let i = 0; i < K; i++) {
          const x = restore(snap), rnd = E.seededRng(seed + 7919 * rec.no + 104729 * k + i + (a === 'act' ? 0 : 50000)), l0 = x.ledger[m.s];
          let now = Math.max(x.game.turnStartedAt || x.game.dealtAt || 0, 1) + 300;
          if (!act(x, m.s, cards, now)) continue;
          if (!playOut(x, rnd, now)) continue;
          vals.push(x.ledger[m.s] - l0);
        }
        res[a] = vals.length ? mean(vals) : null; res[a + 'Win'] = vals.length ? vals.filter((v) => v > 0).length / vals.length : null;
        res[a + 'Sd'] = vals.length > 1 ? Math.sqrt(vals.reduce((t, v) => t + (v - res[a]) ** 2, 0) / (vals.length - 1)) : null; res[a + 'N'] = vals.length;
      }
      const hand = sm.game.hands[m.s];
      dec.push({ k, s: m.s, typ: c.typ, chosen: chosenOf(c.typ, m), evAct: res.act, evPass: res.pass, winAct: res.actWin, winPass: res.passWin,
        sdAct: res.actSd, sdPass: res.passSd, n: Math.min(res.actN, res.passN), hand: hand.length, n2: hand.filter(two).length,
        owner: sm.game.table ? sm.game.hands[sm.game.lastSeat].length : null, rank: sm.game.table ? R(sm.game.table.combo.top) : null });
    }
    const r = applyMove(sm, rec, m);
    if (!r.ok) break;
  }
  // máy đánh lại cả ván với đúng bài đã chia và đúng người đi trước
  const bvb = { n: 0, wins: {}, money: {} };
  g.seats.forEach((s) => { bvb.wins[s] = 0; bvb.money[s] = 0; });
  for (let i = 0; i < K2; i++) {
    const x = setupMachine(rec); x.game.turnExpiresAt = rec.dealtAt + 1e9;
    const rnd = E.seededRng(seed + 55555 + 7919 * rec.no + i), l0 = x.ledger.slice();
    if (!playOut(x, rnd, rec.dealtAt + 1000)) continue;
    bvb.n++;
    g.seats.forEach((s) => { const d = x.ledger[s] - l0[s]; bvb.money[s] += d; if (d > 0) bvb.wins[s]++; });
  }
  return { id: g.id, K, K2, dec, bvb };
}

// Gộp kết quả mô phỏng của nhiều ván: mỗi người × mỗi loại tình huống.
export function simSummary(results) {
  const S = {}, add = (s, typ, sub, d) => { const p = ((S[s] ||= {})[typ] ||= {}); const x = (p[sub] ||= { n: 0, did: 0, better: 0, gains: [], cost: 0 }); return x; };
  const B = {};
  for (const r of results) {
    for (const d of r.dec) {
      if (d.evAct == null || d.evPass == null || d.chosen == null) continue;
      const diff = d.evAct - d.evPass, subs = ['all'];
      if (d.typ === 'h2') { const q = rk(d.rank); if (q) subs.push(q); subs.push(d.hand >= 8 ? 'early' : 'late'); }
      if (d.typ === 'brk' || d.typ === 'ov2') subs.push(d.owner != null && d.owner <= 4 ? 'oppLow' : d.owner != null && d.owner >= 9 ? 'oppHigh' : 'oppMid');
      for (const sub of subs) {
        const x = add(d.s, d.typ, sub);
        x.n++; if (d.chosen === 'act') x.did++; if (diff > 0) x.better++;
        x.gains.push(d.chosen === 'act' ? 0 : diff); // lời thêm nếu lần này "luôn làm"
        x.cost += (d.chosen === 'act' ? -diff : diff) > 0 ? Math.abs(diff) : 0; // tiền mất so với lựa chọn tốt hơn
      }
    }
    for (const [s, w] of Object.entries(r.bvb.wins)) {
      const b = (B[s] ||= { games: 0, botWins: 0, botMoney: 0 });
      b.games++; b.botWins += w / Math.max(1, r.bvb.n); b.botMoney += r.bvb.money[s] / Math.max(1, r.bvb.n);
    }
  }
  for (const p of Object.values(S)) for (const t of Object.values(p)) for (const x of Object.values(t)) {
    const g = x.gains, m = mean(g), sd = g.length > 1 ? Math.sqrt(g.reduce((a, v) => a + (v - m) ** 2, 0) / (g.length - 1)) : null;
    x.gain = m; x.se = sd != null ? sd / Math.sqrt(g.length) : null; x.total = g.reduce((a, v) => a + v, 0);
    x.clear = x.se != null && x.n >= 5 && Math.abs(m) > 2 * x.se; delete x.gains;
  }
  return { S, B };
}

// ===== Hồ sơ từng người: phong độ, trình độ, phong cách, điểm mạnh/yếu, cách đối phó =====
// Mọi chỉ số đều so với chính những người đang có trong khoảng ván được chọn (50 = trung bình bàn).
const rate = (x) => (x && x.n ? x.d / x.n : null);
export function profiles(games, anal, evalResults = [], coachFn = null) {
  const sm = summarize(games, anal), hb = habits(games, anal), co = evalResults.length && coachFn ? coachFn(evalResults) : null;
  const gradedIds = new Set(evalResults.map((r) => r.id));
  // tiền chia theo nguồn: cỡ thắng/thua trung bình cả bàn
  let TW = 0, NW = 0, TL = 0, NL = 0;
  for (const g of games) { if (g.winner == null) continue; for (const s of g.seats) { if (s === g.winner) { TW += g.delta[s]; NW++; } else { TL -= g.delta[s]; NL++; } } }
  const awB = NW ? TW / NW : 0, alB = NL ? TL / NL : 0;
  const P = sm.players.filter((p) => p.games > 0);
  const out = {};
  for (const p of P) {
    const s = p.s, H = hb.H[s] || {}, T = hb.tells[s] || {};
    const mine = games.filter((g) => g.seats.includes(s));
    // phong độ: 20 ván gần nhất trong khoảng chọn, chuỗi hiện tại, tiền theo từng buổi
    const last = mine.slice(-20), k = sm.k;
    const lastW = last.filter((g) => g.winner === s).length, lastE = last.reduce((t, g) => t + pWin(g, s, k), 0), lastNet = last.reduce((t, g) => t + g.delta[s], 0);
    let streak = 0; for (let i = mine.length - 1; i >= 0; i--) { const w = mine[i].winner === s; if (i === mine.length - 1) streak = w ? 1 : -1; else if (w === streak > 0) streak += w ? 1 : -1; else break; }
    const bySess = new Map();
    for (const g of mine) { const x = bySess.get(g.session) || { session: g.session, t0: g.t0, n: 0, net: 0, w: 0, e: 0 }; x.n++; x.net += g.delta[s]; x.w += g.winner === s ? 1 : 0; x.e += pWin(g, s, k); bySess.set(g.session, x); }
    let cum = 0, cumE = 0; const curve = mine.map((g) => { cum += g.winner === s ? 1 : 0; cumE += pWin(g, s, k); return cum - cumE; });
    // chấm bằng giải chính xác (bàn 2 người): cuối ván + quyết định khó
    let dec = null;
    if (co) {
      const e = co.end[s], sits = co.sit.map((x) => ({ ...(x.per[s] || { n: 0, judged: 0, right: 0, loss: 0 }), id: x.id, label: x.label, short: x.short, act: x.act, pass: x.pass, verdict: x.verdict, mean: x.mean })).filter((x) => x.n);
      const dn = sits.reduce((t, x) => t + x.judged - (x.dupJ || 0), 0), dl = sits.reduce((t, x) => t + x.loss - (x.dupL || 0), 0); // bàn 3–4 người: quyết định khó đã nằm trong phần cuối ván
      const n = (e ? e.n : 0) + dn, cost = (e ? e.loss : 0) + dl;
      const leaks = sits.filter((x) => x.judged >= 3 && x.right / x.judged <= 0.67 && x.loss >= 10000).sort((a, b) => b.loss - a.loss);
      const top = co.mistakes.filter((m) => m.s === s).slice(0, 3);
      dec = { n, cost, per: n ? cost / n : null, end: e || null, sits, leaks, top, games: mine.filter((g) => gradedIds.has(g.id)).length };
    }
    // tiền chia theo nguồn
    const wonG = mine.filter((g) => g.winner === s), lostG = mine.filter((g) => g.winner != null && g.winner !== s);
    const W = wonG.length, L = lostG.length, Wexp = mine.filter((g) => g.winner != null).reduce((t, g) => t + pWin(g, s, sm.k), 0);
    const aw = W ? wonG.reduce((t, g) => t + g.delta[s], 0) / W : awB, al = L ? -lostG.reduce((t, g) => t + g.delta[s], 0) / L : alB;
    const money = { luck: Wexp * awB - (W + L - Wexp) * alB, wins: (W - Wexp) * (awB + alB), winSize: W * (aw - awB), lossSize: -L * (al - alB), aw, al, awB, alB };
    money.other = p.net - (money.luck + money.wins + money.winSize + money.lossSize);
    const face = T.face || {};
    out[s] = {
      s, name: p.name, games: p.games, p,
      form: { n: last.length, w: lastW, e: lastE, net: lastNet, streak, sessions: [...bySess.values()], curve },
      m: {
        dev: p.games ? p.dev / p.games : null, // ván thắng vượt bài / ván
        left: p.left, heavy: p.losses ? p.heavy / p.losses : null, oppLeft: p.oppLeft,
        lock: p.lockPct != null ? p.lockPct / 100 : null, lockGain: p.lockScore != null && p.otherScore != null ? p.lockScore - p.otherScore : null,
        h2: rate(H.h2 && H.h2.all), h2early: rate(H.h2 && H.h2.early), h2n: H.h2 && H.h2.all ? H.h2.all.n : 0,
        brk: rate(H.brk && H.brk.all), brkn: H.brk && H.brk.all ? H.brk.all.n : 0,
        ov2: rate(H.ov2 && H.ov2.all), ov2n: H.ov2 && H.ov2.all ? H.ov2.all.n : 0,
        lead: rate(H.lead && H.lead.all), leadn: H.lead && H.lead.all ? H.lead.all.n : 0,
        pair: p.pairPct != null ? p.pairPct / 100 : null, think: p.think,
        fastClean: T.fast >= 8 ? T.fastClean / T.fast : null, slowHad: T.slow >= 8 ? T.slowHad / T.slow : null, medHad: T.medHad, medNone: T.medNone,
        face: Object.fromEntries(Object.entries(face).map(([r, x]) => [r, { ...x, p: x.n ? x.d / x.n : null }])),
        chop: p.chopsMade, chopped: p.chopsTaken,
      },
      dec, money,
    };
  }
  // điểm thành phần (50 = trung bình những người trong khoảng chọn, mỗi độ lệch chuẩn = 15 điểm)
  const COMP = [
    { key: 'win', label: 'Thắng vượt mức bài', w: 2, get: (x) => x.m.dev, good: 1, fmt: (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}/100 ván` },
    { key: 'loss', label: 'Thua nhẹ (ít lá khi thua)', w: 1, get: (x) => x.m.left, good: -1, fmt: (v) => `${v.toFixed(1)} lá` },
    { key: 'punish', label: 'Thắng đậm (đối thủ còn nhiều lá)', w: 1, get: (x) => x.m.oppLeft, good: 1, fmt: (v) => `${v.toFixed(1)} lá` },
    { key: 'dec', label: 'Chính xác (so với đánh hoàn hảo)', w: 2, get: (x) => (x.dec && x.dec.n >= 30 ? x.dec.per : null), good: -1, fmt: (v) => `mất ${(v / 1000).toFixed(1)}k/nước` },
    { key: 'read', label: 'Khó đọc (tốc độ bấm không lộ bài)', w: 0.5, get: (x) => (x.m.fastClean != null && x.m.slowHad != null ? (x.m.fastClean + x.m.slowHad) / 2 : null), good: -1, fmt: (v) => `lộ ${Math.round(v * 100)}%` },
    { key: 'pick', label: 'Chọn ván (giữ ván bài đẹp)', w: 0.5, get: (x) => (x.m.lock != null && x.m.lockGain != null ? x.m.lock * Math.max(0, x.m.lockGain) : null), good: 1, fmt: (v) => `+${v.toFixed(2)} điểm bài` },
  ];
  const ids = Object.keys(out);
  const tableAvg = {};
  for (const c of COMP) {
    const pts = ids.map((s) => ({ s, v: c.get(out[s]), n: out[s].games })).filter((x) => x.v != null && !isNaN(x.v));
    const W = pts.reduce((t, x) => t + x.n, 0), mu = W ? pts.reduce((t, x) => t + x.v * x.n, 0) / W : null;
    const sd = pts.length > 1 ? Math.sqrt(pts.reduce((t, x) => t + x.n * (x.v - mu) ** 2, 0) / W) : 0;
    tableAvg[c.key] = mu;
    for (const s of ids) {
      const v = c.get(out[s]);
      (out[s].comp ||= {})[c.key] = v == null || isNaN(v) ? null : { v, avg: mu, score: sd > 1e-9 ? Math.max(5, Math.min(95, 50 + 15 * c.good * (v - mu) / sd)) : 50 };
    }
  }
  for (const s of ids) {
    const x = out[s];
    let t = 0, w = 0; for (const c of COMP) { const y = x.comp[c.key]; if (y) { t += y.score * c.w; w += c.w; } }
    x.skill = w ? t / w : null; x.conf = x.games >= 60 ? 'cao' : x.games >= 25 ? 'vừa' : 'thấp';
  }
  // trung bình bàn cho các chỉ số thói quen (để mô tả phong cách)
  const avgOf = (f) => { const v = ids.map((s) => [f(out[s]), out[s].games]).filter((a) => a[0] != null); const W = v.reduce((t, a) => t + a[1], 0); return W ? v.reduce((t, a) => t + a[0] * a[1], 0) / W : null; };
  const avg = { h2: avgOf((x) => x.m.h2), brk: avgOf((x) => x.m.brk), ov2: avgOf((x) => x.m.ov2), lead: avgOf((x) => x.m.lead), pair: avgOf((x) => x.m.pair), think: avgOf((x) => x.m.think), lock: avgOf((x) => x.m.lock), left: avgOf((x) => x.m.left), oppLeft: avgOf((x) => x.m.oppLeft), dev: avgOf((x) => x.m.dev) };
  return { players: out, comps: COMP, avg, sm };
}
