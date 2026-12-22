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

self.onmessage = (ev) => {
  if (ev.data.type === 'hand') { try { self.postMessage({ id: ev.data.id, ev: handEv(ev.data) }); } catch (e) { self.postMessage({ id: ev.data.id, error: String(e) }); } return; }
  const { id, d, hist, Wby, cands, K, M, seed } = ev.data;
  try {
    const want = new Set(cands.map(key));
    const rnd = rng(seed);
    const dets = determinize(d, hist, Wby, rnd, { M, K });
    const st0 = stateFor(d, dets[0].hands);
    const ms = movesAt(st0).filter((m) => want.has(key(m ? m.cards : null)));
    if (ms.length <= 1) { self.postMessage({ id, cards: ms.length ? (ms[0] ? ms[0].cards : null) : null }); return; }
    const Wseat = d.seats.map((s) => Wby[s]);
    const val = ms.map(() => 0);
    for (const det of dets) {
      const st = stateFor(d, det.hands);
      const sd = Math.floor(rnd() * 2 ** 31);
      ms.forEach((mv, a) => {
        const r = applyN(st, mv);
        let v = r.gain ? r.gain[0] : 0;
        if (!r.s2) v += r.end[0];
        else {
          const sn = new Uint8Array(52); d.pub.forEach((c) => { sn[c] = 1; }); d.h.forEach((c) => { sn[c] = 0; });
          if (mv) for (const c of mv.cards) sn[c] = 1;
          v += playout2(r.s2, Wseat, rng(sd), { selfIdx: 0, seen: sn, oppMode: 'hybrid' })[0];
        }
        val[a] += v;
      });
    }
    let b = 0; val.forEach((v, a) => { if (v > val[b]) b = a; });
    self.postMessage({ id, cards: ms[b] ? ms[b].cards : null, ev: val.map((v, a) => [key(ms[a] ? ms[a].cards : null), v / dets.length]) });
  } catch (e) {
    self.postMessage({ id, error: String((e && e.stack) || e) });
  }
};
