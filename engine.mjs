// Tiến Lên Miền Bắc — engine thuần (không phụ thuộc DOM/Node), dùng chung cho server và trình duyệt.
// Gồm: Cards, RuleEngine, SuggestionEngine, ScoringEngine, RoomStateMachine.
// Quy ước: chỉ dùng `export const|function|class` (build-sim.mjs gỡ chữ `export` để nhúng vào 1 file HTML).

// ================= CARDS =================
// id 0..51 = rank*4 + suit. rank 0='3' … 11='A', 12='2'. suit 0=♠ 1=♣ 2=♦ 3=♥.
export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
export const SUITS = ['♠', '♣', '♦', '♥'];
export const SUIT_NAMES = ['Bích', 'Tép', 'Rô', 'Cơ'];
export const THREE_SPADES = 0;
export const rankOf = (c) => c >> 2;
export const suitOf = (c) => c & 3;
export const isRed = (c) => (c & 3) >= 2;
export const isTwo = (c) => (c >> 2) === 12;
export const cardLabel = (c) => RANKS[rankOf(c)] + SUITS[suitOf(c)];
export const sortCards = (cs) => [...cs].sort((a, b) => a - b);
export const sortBySuit = (cs) => [...cs].sort((a, b) => suitOf(a) - suitOf(b) || a - b);

export function makeDeck() {
  return Array.from({ length: 52 }, (_, i) => i);
}

// Fisher–Yates. rng: () => số thực [0,1), hoặc có rng.int(n) → số nguyên đều trong [0, n).
export function shuffle(deck, rng) {
  const d = [...deck];
  for (let i = d.length - 1; i > 0; i--) {
    const j = rng.int ? rng.int(i + 1) : Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// Nguồn ngẫu nhiên an toàn của trình duyệt (crypto.getRandomValues), không qua hạt giống:
// mọi thứ tự trong 52! cách xếp đều có thể xảy ra và đồng xác suất.
// int(n) dùng phép loại bỏ (rejection sampling) để không lệch xác suất khi 2^32 không chia hết cho n.
export function secureRng() {
  const c = globalThis.crypto;
  if (!c || !c.getRandomValues) throw new Error('Trình duyệt không hỗ trợ crypto.getRandomValues');
  const buf = new Uint32Array(64);
  let pos = buf.length;
  const u32 = () => {
    if (pos >= buf.length) { c.getRandomValues(buf); pos = 0; }
    return buf[pos++];
  };
  const rng = () => u32() / 4294967296;
  rng.int = (n) => {
    const limit = 4294967296 - (4294967296 % n); // bội lớn nhất của n không vượt 2^32
    let x;
    do x = u32(); while (x >= limit);
    return x % n;
  };
  return rng;
}

// rng xác định từ seed (mulberry32) — dùng cho test và mô phỏng.
// ===== Chia bài kiểm chứng được bằng nguồn ngẫu nhiên công cộng drand (quicknet, 3 giây một số) =====
// Bộ bài = Fisher–Yates trên dòng số sinh từ SHA-256(tlmb|<randomness drand lượt R>|<phòng>|<số ván>|<lần chia lại>|deck).
// Lượt R = lượt drand đầu tiên phát ra SAU lúc chốt chia (không ai biết trước), nên không ai chọn được bộ bài.
// Ai cũng tự tính lại được từ biên bản (vrf.round) — xem vrfDeal().
export const DRAND = {
  chain: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971', genesis: 1692803367, period: 3,
  urls: ['https://api.drand.sh', 'https://api2.drand.sh', 'https://api3.drand.sh', 'https://drand.cloudflare.com'],
};
export const DRAND_WAIT_MS = 4000; // quá hạn chưa có số drand → chia bằng nguồn ngẫu nhiên của máy (ván không kiểm chứng được)
export const DRAND_OFF_MS = 10 * 60000; // vừa phải chia dự phòng → tạm bỏ drand 10 phút (drand trục trặc thì chỉ một ván phải chờ)
export const drandRoundAt = (ms) => Math.floor((ms / 1000 - DRAND.genesis) / DRAND.period) + 1; // lượt đang có tại thời điểm ms
export const drandTime = (round) => (DRAND.genesis + (round - 1) * DRAND.period) * 1000;
const drandOn = () => globalThis.__TLMB_DRAND === true; // máy chơi bật; bộ test cũ (node) giữ cách chia cũ
const K256 = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
// SHA-256 của chuỗi (UTF-8) → 8 số 32 bit. Viết tay để chạy đồng bộ trong giao dịch Firebase.
export function sha256words(str) {
  const b = new TextEncoder().encode(str), n = ((b.length + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
  m.set(b); m[b.length] = 0x80;
  const bits = b.length * 8; for (let i = 0; i < 4; i++) m[n - 1 - i] = (bits / 2 ** (8 * i)) & 255;
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Array(64);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = (m[o + 4 * i] << 24) | (m[o + 4 * i + 1] << 16) | (m[o + 4 * i + 2] << 8) | m[o + 4 * i + 3];
    for (let i = 16; i < 64; i++) { const s0 = r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + bb) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map((x) => x >>> 0);
}
export const sha256hex = (str) => sha256words(str).map((x) => x.toString(16).padStart(8, '0')).join('');
// Dòng số ngẫu nhiên xác định từ hạt giống: khối thứ i = SHA-256(hạt giống + ':' + i) → 8 số 32 bit; int(n) loại bỏ phần dư để không lệch.
export function streamRng(seed) {
  let blk = [], pos = 8, i = 0;
  const u32 = () => { if (pos >= 8) { blk = sha256words(`${seed}:${i++}`); pos = 0; } return blk[pos++]; };
  const rng = () => u32() / 4294967296;
  rng.int = (n) => { const limit = 4294967296 - (4294967296 % n); let x; do x = u32(); while (x >= limit); return x % n; };
  return rng;
}
export const vrfSeed = (randomness, room, no, redeals) => sha256hex(`tlmb|${randomness}|${room}|${no}|${redeals}`);
// Tự kiểm: bộ bài 52 lá (chia 4 phần × 13 theo thứ tự ghế) suy từ số drand. Ai cũng chạy lại được.
export const vrfDeck = (randomness, room, no, redeals) => shuffle(makeDeck(), streamRng(vrfSeed(randomness, room, no, redeals) + '|deck'));

export function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ================= RULE ENGINE =================
export const COMBO_NAMES = { single: '', pair: 'Đôi', triple: 'Sám cô', quad: 'Tứ quý', straight: 'Sảnh', doubleQuad: '2 tứ quý' };

export const ERRORS = {
  DEALING: 'Đang chia bài',
  AUX_CAP: 'Máy đã chơi hộ đủ 10 ván liên tiếp',
  NOT_IN_HAND: 'Lá này không có trên tay',
  INVALID_COMBO: 'Bộ bài không hợp lệ',
  MUST_INCLUDE_3S: 'Nước đầu phải có lá nhỏ nhất',
  CANNOT_BEAT: 'Không chặn được bài trên bàn',
  FINISH_WITH_TWO: 'Không được về bằng 2',
  NOT_YOUR_TURN: 'Chưa tới lượt bạn',
  PAUSED: 'Ván đang tạm dừng',
  MUST_LEAD: 'Đang mở vòng, không được bỏ lượt',
  NOT_PLAYING: 'Chưa vào ván',
  SLOT_TAKEN: 'Ghế đã có người',
  SLOT_IN_USE: 'Ghế đang dùng ở máy khác',
  NOT_READY: 'Cần ít nhất 2 người',
  NOT_SEATED: 'Bạn chưa chọn ghế',
  OUTDATED: 'Đã có bản mới, tải lại trang để chơi tiếp',
  NOT_ALL_READY: 'Cần mọi người có mặt cùng sẵn sàng',
  VOTING: 'Đang chờ cả bàn chọn chia lại',
  NO_VOTE: 'Đã hết giờ chọn chia lại',
  NOT_VOTER: 'Bạn không chơi ván này',
  VOTED: 'Đã chọn, không đổi được',
  VOTE_OVER: 'Hết giờ chọn · không chia lại',
  NO_ASK: 'Đã hết giờ chọn ván sau',
  ASK_OVER: 'Hết giờ chọn',
  ASKING: 'Đang chờ mọi người chọn ván sau',
  NOT_LOBBY: 'Chỉ chọn được ở phòng chờ',
  UNKNOWN: 'Lệnh không rõ',
};

export const RuleEngine = {
  classify(input) {
    const cs = sortCards(input);
    const n = cs.length;
    if (!n || new Set(cs).size !== n || cs.some((c) => !(c >= 0 && c < 52))) return null;
    const r0 = rankOf(cs[0]);
    const top = cs[n - 1];
    const suits = cs.map(suitOf);
    const sameRank = cs.every((c) => rankOf(c) === r0);
    if (n === 1) return { type: 'single', cards: cs, top, rank: r0, suits };
    if (sameRank) {
      // đôi phải cùng màu; riêng đôi 2 được cọc cạch (khác màu)
      if (n === 2) return isRed(cs[0]) === isRed(cs[1]) || isTwo(cs[0]) ? { type: 'pair', cards: cs, top, rank: r0, suits } : null;
      if (n === 3) return { type: 'triple', cards: cs, top, rank: r0, suits };
      if (n === 4) return { type: 'quad', cards: cs, top, rank: r0, suits };
      return null;
    }
    // 2 tứ quý (8 lá) — chỉ dùng để chặt đôi 2
    if (n === 8) {
      const r1 = rankOf(cs[0]), r2 = rankOf(cs[4]);
      if (r1 !== r2 && cs.slice(0, 4).every((c) => rankOf(c) === r1) && cs.slice(4).every((c) => rankOf(c) === r2)) {
        return { type: 'doubleQuad', cards: cs, top, rank: r2, suits };
      }
    }
    if (n >= 3) {
      const s = suits[0];
      const sameSuit = suits.every((x) => x === s);
      const consecutive = cs.every((c, i) => i === 0 || rankOf(c) === rankOf(cs[i - 1]) + 1);
      if (sameSuit && consecutive && !isTwo(top)) {
        return { type: 'straight', cards: cs, top, rank: rankOf(top), suit: s, len: n, suits };
      }
    }
    return null;
  },

  // table: combo đang trên bàn (null = mở vòng). combo: bộ định đánh.
  canBeat(table, combo) {
    if (!combo) return false;
    if (!table) return combo.type !== 'doubleQuad'; // 2 tứ quý không dùng để mở vòng
    if (table.type === 'single') {
      if (combo.type === 'single') {
        if (isTwo(combo.top)) return isTwo(table.top) ? combo.top > table.top : true; // 2 đè mọi rác; 2 lớn đè 2 nhỏ
        return !isTwo(table.top) && suitOf(combo.top) === suitOf(table.top) && combo.rank > table.rank;
      }
      return combo.type === 'quad' && isTwo(table.top); // tứ quý chặt 2 lẻ
    }
    if (combo.type === 'doubleQuad') {
      if (table.type === 'pair' && isTwo(table.top)) return true; // 2 tứ quý chặt đôi 2
      return table.type === 'doubleQuad' && combo.rank > table.rank;
    }
    if (combo.type !== table.type) return false;
    switch (table.type) {
      case 'pair':
        // Đôi 2 (kể cả cọc cạch) chặn được mọi đôi; hai đôi 2 gặp nhau thì đôi có 2♥ thắng.
        if (isTwo(combo.top)) return isTwo(table.top) ? combo.top > table.top : true;
        if (isTwo(table.top)) return false;
        return combo.suits.join() === table.suits.join() && combo.rank > table.rank;
      case 'triple':
        // Sám 2 chặn được mọi sám cô (không cần cùng chất). Chỉ có 4 lá 2 nên không thể có hai sám 2.
        if (isTwo(combo.top)) return !isTwo(table.top);
        if (isTwo(table.top)) return false;
        return combo.suits.join() === table.suits.join() && combo.rank > table.rank;
      case 'quad':
        return combo.rank > table.rank;
      case 'straight':
        return combo.suit === table.suit && combo.len === table.len && combo.rank > table.rank;
      default:
        return false;
    }
  },

  // Tứ quý chặt 2 lẻ → trả về lá 2 bị chặt, ngược lại null.
  chopTarget(table, combo) {
    return table && combo && table.type === 'single' && isTwo(table.top) && combo.type === 'quad' ? table.top : null;
  },

  // ctx: { table, mustInclude: id lá bắt buộc ở nước đầu (null nếu không) }
  check(hand, cards, ctx) {
    const set = new Set(hand);
    if (!cards.length || new Set(cards).size !== cards.length || cards.some((c) => !set.has(c))) return { ok: false, code: 'NOT_IN_HAND' };
    const combo = RuleEngine.classify(cards);
    if (!combo) return { ok: false, code: 'INVALID_COMBO' };
    const must = ctx.mustInclude != null ? ctx.mustInclude : ctx.mustInclude3S ? THREE_SPADES : null;
    if (must != null && !combo.cards.includes(must)) return { ok: false, code: 'MUST_INCLUDE_3S' };
    if (!RuleEngine.canBeat(ctx.table, combo)) return { ok: false, code: 'CANNOT_BEAT' };
    if (cards.length === hand.length && combo.cards.some(isTwo)) return { ok: false, code: 'FINISH_WITH_TWO' };
    return { ok: true, combo };
  },
};

export function comboLabel(combo) {
  if (!combo) return '';
  const name = COMBO_NAMES[combo.type];
  return `${name ? name + ' ' : ''}${combo.cards.map(cardLabel).join(' ')}`;
}

// ================= SUGGESTION ENGINE =================
const TYPE_ORDER = { single: 0, pair: 1, triple: 2, straight: 3, quad: 4, doubleQuad: 5 };

function combinations(arr, k) {
  const out = [];
  const rec = (start, acc) => {
    if (acc.length === k) return out.push([...acc]);
    for (let i = start; i < arr.length; i++) {
      acc.push(arr[i]);
      rec(i + 1, acc);
      acc.pop();
    }
  };
  rec(0, []);
  return out;
}

export const SuggestionEngine = {
  // Mọi bộ có thể ghép từ bài trên tay (chưa xét bàn).
  allCombos(hand) {
    const cs = sortCards(hand);
    const out = cs.map((c) => [c]);
    const byRank = new Map();
    for (const c of cs) {
      if (!byRank.has(rankOf(c))) byRank.set(rankOf(c), []);
      byRank.get(rankOf(c)).push(c);
    }
    for (const g of byRank.values()) {
      for (const p of combinations(g, 2)) if (isRed(p[0]) === isRed(p[1]) || isTwo(p[0])) out.push(p);
      if (g.length >= 3) out.push(...combinations(g, 3));
      if (g.length === 4) out.push([...g]);
    }
    const quads = [...byRank.values()].filter((g) => g.length === 4);
    for (let i = 0; i < quads.length; i++) for (let j = i + 1; j < quads.length; j++) out.push(sortCards([...quads[i], ...quads[j]]));
    for (let s = 0; s < 4; s++) {
      const ofSuit = cs.filter((c) => suitOf(c) === s && !isTwo(c));
      // tách thành các chuỗi liên tiếp, lấy mọi đoạn con dài ≥ 3
      let run = [];
      const flush = () => {
        for (let i = 0; i < run.length; i++) for (let j = i + 2; j < run.length; j++) out.push(run.slice(i, j + 1));
      };
      for (const c of ofSuit) {
        if (run.length && rankOf(c) !== rankOf(run[run.length - 1]) + 1) {
          flush();
          run = [];
        }
        run.push(c);
      }
      flush();
    }
    return out;
  },

  // Danh sách nước đi hợp lệ (combo), sắp từ nhỏ tới lớn.
  getValidMoves(hand, ctx) {
    const moves = [];
    for (const cards of SuggestionEngine.allCombos(hand)) {
      const r = RuleEngine.check(hand, cards, ctx);
      if (r.ok) moves.push(r.combo);
    }
    return moves.sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.cards.length - b.cards.length || a.top - b.top);
  },

  // Gợi ý chứa toàn bộ lá đang chọn.
  filterBySelection(moves, selected) {
    if (!selected.length) return moves;
    return moves.filter((m) => selected.every((c) => m.cards.includes(c)));
  },

  findMove(moves, selected) {
    const key = sortCards(selected).join();
    return moves.find((m) => m.cards.join() === key) || null;
  },

  // Fallback khi hết giờ lúc phải mở vòng: nước có lá cao nhất nhỏ nhất, ưu tiên ít lá.
  smallestMove(moves) {
    if (!moves.length) return null;
    return [...moves].sort((a, b) => a.top - b.top || a.cards.length - b.cards.length)[0];
  },
};

// ================= SCORING ENGINE =================
export const MONEY_PER_CARD = 10000;
export const QUAD_THOI = 10; // thối tứ quý: 10 cây
export const thoiLabel = (t) => (t.quad ? `tứ quý ${RANKS[rankOf(t.card)]}` : cardLabel(t.card));

export const ScoringEngine = {
  twoValueCards: (c) => (isRed(c) ? 10 : 5),
  twoValue: (c) => ScoringEngine.twoValueCards(c) * MONEY_PER_CARD,
  chopPenalty: (twoCard) => ScoringEngine.twoValue(twoCard),

  // hands: [[...]x4], winner: seat, playedAny: [bool x4]
  settle(hands, winner, playedAny, active) {
    const lines = [];
    let gain = 0;
    hands.forEach((hand, seat) => {
      if (seat === winner || (active && !active[seat])) return;
      const cards = hand.length;
      const cong = !playedAny[seat];
      const base = cards * MONEY_PER_CARD * (cong ? 2 : 1);
      const thoi = hand.filter(isTwo).map((card) => ({ card, amount: ScoringEngine.twoValue(card) }));
      // Thối tứ quý: còn nguyên tứ quý chưa đánh → 10 cây mỗi bộ (tứ quý 2 thì đã tới trắng nên không có ở đây)
      const byRank = {};
      hand.forEach((c) => { if (!isTwo(c)) (byRank[rankOf(c)] = byRank[rankOf(c)] || []).push(c); });
      Object.values(byRank).forEach((cs) => { if (cs.length === 4) thoi.push({ card: Math.max(...cs), quad: 1, amount: QUAD_THOI * MONEY_PER_CARD }); });
      const thoiTotal = thoi.reduce((s, t) => s + t.amount, 0);
      const total = base + thoiTotal;
      gain += total;
      lines.push({ seat, cards, cong, base, thoi, thoiTotal, total, hand: sortCards(hand) });
    });
    return { winner, gain, lines };
  },

  // Tới trắng (được chia tứ quý 2): mỗi người còn lại trả đúng 13 lá, không tính cóng (và không thể còn 2 để thối)
  settleInstant(hands, winner, active, kind = 'quad2') {
    const lines = [];
    let gain = 0;
    hands.forEach((hand, seat) => {
      if (seat === winner || (active && !active[seat])) return;
      const cards = 13, base = cards * MONEY_PER_CARD;
      gain += base;
      lines.push({ seat, cards, cong: false, base, thoi: [], thoiTotal: 0, total: base, hand: sortCards(hand) });
    });
    return { winner, gain, lines, instant: kind };
  },
};

export const formatMoney = (v) => {
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  const k = Math.abs(v) / 1000;
  return `${sign}${k.toLocaleString('vi-VN')}k`;
};

// ================= ROOM STATE MACHINE =================
export const TURN_MS = 20000;
// Không có bài chặn: vẫn để đủ cả lượt (20s) rồi mới tự bỏ, như mọi lượt — mốc tự bỏ sớm hơn (trước đây 10s) làm lộ
// "người này không chặn được" (thanh thời gian tụt nhanh, cứ đúng giây thứ 10 là bỏ). Tự bỏ kiểu này không tính là hết giờ.
export const AUTOPASS_MS = TURN_MS;
// Phiên bản app: tăng mỗi lần deploy (so sánh dạng chuỗi YYYYMMDD + chữ cái).
// Phòng lưu phiên bản của máy ghi gần nhất; máy chạy bản cũ hơn sẽ không được ghi và phải tải lại.
export const APP_V = '20270102a';
export const SEATS = 4;
export const PLAYERS = ['Tùng', 'Việt', 'VA', 'Duy']; // 4 người chơi cố định, mỗi người một slot
export const HISTORY_MAX = 100;
export const RECORD_MAX = 100; // số ván lưu đủ diễn biến (để phân tích lối chơi) — nằm ngoài trạng thái phòng
const RECORD_FORMAT = 1;
export const SEAT_GAMES = 20; // xáo chỗ ngồi ở ván đầu mỗi phiên, rồi cứ 20 ván một lần
export const SEAT_ANNOUNCE_MS = 4000; // cộng thêm vào lượt đầu của ván đổi chỗ, để mọi người kịp xem thông báo
export const REDEAL_VOTE_MS = 10000; // bài lên tay xong: 10 giây để cả bàn chọn có chia lại không (cần 100% đồng ý)
export const VOTE_RESULT_MS = 1500; // hiện kết quả chọn rồi mới tính giờ lượt đầu
// bộ test cũ (không liên quan chia lại) đặt globalThis.__TLMB_VOTE_MS = 0 để bỏ qua bước chọn
const voteMs = () => (typeof globalThis.__TLMB_VOTE_MS === 'number' ? globalThis.__TLMB_VOTE_MS : REDEAL_VOTE_MS);
// hết ván: 10 giây để mỗi người chọn chơi / không chơi ván sau (đổi ý được); chưa chọn = không chơi
export const NEXT_ASK_MS = 10000;
const nextMs = () => (typeof globalThis.__TLMB_NEXT_MS === 'number' ? globalThis.__TLMB_NEXT_MS : NEXT_ASK_MS);
// phòng chờ: đủ 2 người (đang online) chọn Chơi thì đếm 10 giây rồi chia; ai chưa chọn thì nghỉ ván đó
export const LOBBY_ASK_MS = 10000;
const lobbyMs = () => (typeof globalThis.__TLMB_LOBBY_MS === 'number' ? globalThis.__TLMB_LOBBY_MS : LOBBY_ASK_MS);
// Máy đánh hộ tự chơi tiếp tối đa chừng này ván liên tiếp không có người chạm vào (tự đánh, tự bấm chơi ván sau);
// tới trần thì không tự vào ván sau nữa → ghế nghỉ, tới khi chủ ghế tự bấm "Chơi" / tự đánh / bật lại máy.
export const AUX_MAX = 10;
export const DEAL_ANIM_MS = 3500; // hiệu ứng xào + chia bài đầu ván → cộng vào lượt đầu cho công bằng
export const INSTANT_EXTRA_MS = 15000; // tới trắng: thêm thời gian chọn chơi ván sau (có màn triệu hồi, cả bàn còn đang bàng hoàng)

// Trạng thái: lobby → playing → roundEnd → playing …  (pause là cờ trong playing)
export class RoomStateMachine {
  constructor(id, saved) {
    this.id = id;
    this.slots = Array.from({ length: SEATS }, (_, i) => ({ name: PLAYERS[i], token: null, online: false }));
    this.ledger = [0, 0, 0, 0];
    this.ready = [false, false, false, false]; // đồng thuận bắt đầu ván mới
    this.history = []; // [{ no, at (lúc hết ván), winner, delta:[x4], opener, voteBy, miss }] — tiền từng ván; voteBy = ai bấm "Không chia" (giữ ván); miss = [ghế, tiền] ghế nghỉ có tứ quý 2
    this.missQ = [[], [], [], []];
    this.aux = {}; // { [ghế]: { w } }
    this.auxRun = [0, 0, 0, 0]; // số ván liên tiếp máy đánh hộ chơi trọn mà chủ ghế không chạm vào
    // người nghỉ đúng ván ghế mình có tứ quý 2 mà lúc hết ván không có mặt: [{ no, gain }] — báo khi họ vào lại
    this.gameNo = 0;
    this.prevWinner = null;
    this.seatOrder = null; // thứ tự ngồi quanh bàn (theo chiều lượt đánh), vd [0,2,3,1]; null = chưa bốc
    this.seatSince = 0; // ván đầu tiên áp dụng thứ tự hiện tại
    this.phase = 'lobby';
    this.game = null;
    this.nextAsk = null; // hết ván: { until, choice: { ghế: true (chơi) | false (nghỉ) } }
    this.pendingDeal = null; // đã chốt chia, chờ số drand: { round, until, no, active, redeals, fresh }
    this.lobbyAsk = { until: null, choice: {} }; // phòng chờ: chọn Chơi / Không chơi; until = lúc chia (null = chưa đếm)
    this.log = [];
    this.version = 0;
    this.lastEvent = null;
    if (saved) this.restore(saved);
    this.normalize();
  }

  // Ép tên cố định + bổ sung trường mới cho state cũ (gọi sau mỗi lần nạp state).
  normalize() {
    const so = this.seatOrder;
    if (!Array.isArray(so) || so.length !== SEATS || [...so].sort().join() !== '0,1,2,3') this.seatOrder = null;
    if (typeof this.seatSince !== 'number') this.seatSince = 0;
    this.slots.forEach((s, i) => (s.name = PLAYERS[i]));
    if (!Array.isArray(this.ready) || this.ready.length !== SEATS) this.ready = [false, false, false, false];
    if (!Array.isArray(this.history)) this.history = [];
    if (!Array.isArray(this.missQ) || this.missQ.length !== SEATS) this.missQ = [[], [], [], []];
    if (!this.aux || typeof this.aux !== 'object' || Array.isArray(this.aux)) this.aux = {};
    if (!Array.isArray(this.auxRun) || this.auxRun.length !== SEATS) this.auxRun = [0, 0, 0, 0];
    const la = this.lobbyAsk;
    if (!la || typeof la !== 'object' || !la.choice || typeof la.choice !== 'object') {
      // phòng do bản cũ ghi: chuyển "Sẵn sàng" → Chơi, "chỉ xem" → Không chơi
      this.lobbyAsk = { until: null, choice: {} };
      if (this.phase === 'lobby') this.slots.forEach((s, i) => { if (!s.token) return; if (s.watch) this.lobbyAsk.choice[i] = false; else if (this.ready[i]) this.lobbyAsk.choice[i] = true; });
    } else if (typeof la.until !== 'number') la.until = null;
    return this;
  }

  // Bài lúc chia của lần chia hiện tại = bài trên tay + các lá đã đánh (đối chiếu với số drand).
  handsAtDeal() {
    const g = this.game;
    if (!g) return null;
    const ev = this.log.filter((e) => e.g === this.gameNo);
    let from = 0;
    ev.forEach((e, i) => { if (e.kind === 'start') from = i + 1; });
    const played = [[], [], [], []];
    ev.slice(from).forEach((m) => { if (m.cards && (m.kind === 'play' || m.kind === 'chop')) played[m.seat].push(...m.cards); });
    return g.hands.map((h, i) => (g.active[i] ? sortCards([...h, ...played[i]]) : []));
  }

  // ---------- persistence ----------
  // Lưu mọi trường dữ liệu đang có, kể cả trường do bản mới hơn thêm vào → bản cũ không làm rơi dữ liệu của bản mới.
  toJSON() {
    return { ...this, appV: APP_V };
  }
  restore(s) {
    Object.assign(this, JSON.parse(JSON.stringify(s)));
    if (!('lobbyAsk' in s)) this.lobbyAsk = null; // phòng do bản cũ ghi → normalize() chuyển từ "Sẵn sàng" / "chỉ xem"
    this.slots.forEach((sl) => (sl.online = false));
    if (this.phase === 'playing' && this.game && !this.game.paused) {
      // server khởi động lại: mọi người coi như offline → tạm dừng với thời gian còn lại đã lưu
      this.game.paused = true;
      this.game.pauseRemain = this.game.pauseRemain || { turn: TURN_MS, auto: this.game.autoPassAt ? AUTOPASS_MS : null };
    }
  }

  // ---------- helpers ----------
  bump(event) {
    this.version++;
    if (event) {
      this.lastEvent = { ...event, v: this.version, g: this.gameNo };
      this.log.push(this.lastEvent);
      // chỉ giữ nhật ký ván đang chơi + ván vừa xong (giao diện không hiển thị ván cũ hơn) → dữ liệu đồng bộ nhỏ
      this.log = this.log.filter((e) => e.g == null || e.g >= this.gameNo - 1);
      if (this.log.length > 400) this.log.splice(0, this.log.length - 400);
    }
  }
  err(code) {
    return { ok: false, code, message: ERRORS[code] || code };
  }
  name(seat) {
    return this.slots[seat].name;
  }
  offlineSeats() {
    return this.slots.map((s, i) => (this.here(i) || !this.isActive(i) ? -1 : i)).filter((i) => i >= 0);
  }
  // Ghế có chơi ván hiện tại không (ván thiếu người: ghế vắng bị bỏ qua)
  isActive(i) {
    const g = this.game;
    return !g || !g.active || !!g.active[i];
  }
  activeCount() {
    return [0, 1, 2, 3].filter((i) => this.isActive(i)).length;
  }
  order() {
    return this.seatOrder || [0, 1, 2, 3];
  }
  // Số ván còn lại trước lần xáo chỗ tới (0 = ván tới sẽ xáo)
  gamesUntilReseat() {
    if (!this.seatOrder) return 0;
    return Math.max(0, this.seatSince + SEAT_GAMES - (this.gameNo + 1));
  }
  nextActive(from, skip = []) {
    const o = this.order();
    const pos = o.indexOf(from);
    for (let k = 1; k <= SEATS; k++) {
      const n = o[(pos + k) % SEATS];
      if (this.isActive(n) && !skip.includes(n)) return n;
    }
    return from;
  }
  ctx() {
    const g = this.game;
    return { table: g.table ? g.table.combo : null, mustInclude: g.mustInclude != null ? g.mustInclude : g.mustInclude3S ? THREE_SPADES : null };
  }
  movesFor(seat) {
    return SuggestionEngine.getValidMoves(this.game.hands[seat], this.ctx());
  }

  // Biên bản đầy đủ của ván vừa xong (để phân tích lối chơi): bài chia ban đầu, từng nước đi kèm thời gian, kết quả.
  // Dựng lại từ nhật ký + bài còn trên tay; nếu nhật ký thiếu (không nên xảy ra) thì đánh dấu partial.
  gameRecord() {
    const g = this.game;
    if (this.phase !== 'roundEnd' || !g) return null;
    const ev = this.log.filter((e) => e.g === this.gameNo);
    let from = 0;
    ev.forEach((e, i) => { if (e.kind === 'start') from = i + 1; }); // lần chia cuối (sau các lần chia lại)
    const moves = ev.slice(from).filter((e) => e.kind === 'play' || e.kind === 'chop' || e.kind === 'pass');
    const t0 = g.dealtAt || 0;
    const played = [[], [], [], []];
    moves.forEach((m) => { if (m.cards && m.kind !== 'pass') played[m.seat].push(...m.cards); });
    const hands0 = g.hands.map((h, i) => (g.active[i] ? sortCards([...h, ...played[i]]) : []));
    const all = hands0.flat();
    const partial = hands0.some((h, i) => g.active[i] && h.length !== 13) || new Set(all).size !== all.length;
    const st = g.settlement || {};
    const h = this.history.length ? this.history[this.history.length - 1] : null;
    const last = moves.length ? moves[moves.length - 1].at : null;
    return {
      f: RECORD_FORMAT,
      v: APP_V,
      no: this.gameNo,
      dealtAt: t0,
      endAt: last || t0,
      names: this.slots.map((s) => s.name),
      active: g.active,
      order: this.order(),
      opener: g.opener,
      firstGame: !!g.firstGame, // ván đầu phiên: người giữ lá nhỏ nhất đi trước
      redeals: g.redeals || 0,
      vrf: g.vrf || null, // { chain, round, rnd }: bộ bài suy từ số drand — kiểm lại bằng vrfDeck(rnd, phòng, no, redeals)
      voteBy: g.voteEnd ? g.voteEnd.by : null, // ai chọn không chia lại (null = hết giờ / không có bước chọn)
      hands0,
      // t = ms từ lúc chia; k = p (đánh) | c (chặt) | x (bỏ); r = vòng; c = lá; auto = hết giờ tự đánh; why = lý do bỏ
      moves: moves.map((m) => {
        const o = { t: m.at != null ? m.at - t0 : null, s: m.seat, k: m.kind === 'pass' ? 'x' : m.kind === 'chop' ? 'c' : 'p', r: m.round || 1 };
        if (m.kind !== 'pass') { o.c = m.cards; if (m.auto) o.auto = 1; if (m.kind === 'chop') { o.victim = m.victim; o.amount = m.amount; } }
        else o.why = m.why || 'manual';
        if (m.x) o.b = 1;
        return o;
      }),
      left: g.hands, // bài còn trên tay lúc hết ván
      miss: g.missed ? [g.missed.seat, g.missed.gain] : null, // ghế nghỉ có tứ quý 2
      result: { winner: st.winner != null ? st.winner : null, instant: g.instant || null, gain: st.gain || 0, lines: st.lines || [], chops: g.chops || [], delta: h && h.no === this.gameNo ? h.delta : null },
      partial,
    };
  }

  // ---------- slots ----------
  claim(seat, token, { force = false } = {}) {
    if (!(seat >= 0 && seat < SEATS) || !token) return this.err('SLOT_TAKEN');
    const sl = this.slots[seat];
    if (sl.token && sl.token !== token) {
      if (!force) return { ...this.err('SLOT_TAKEN'), online: sl.online };
      if (sl.online) return this.err('SLOT_IN_USE');
    }
    // một token chỉ giữ một slot
    this.slots.forEach((s, i) => {
      if (i !== seat && s.token === token) s.token = null;
    });
    if (sl.token !== token) { sl.watch = false; delete this.lobbyAsk.choice[seat]; } // người mới nhận ghế: chưa chọn gì
    sl.token = token;
    this.bump();
    return { ok: true, seat };
  }
  seatOfToken(token) {
    return token ? this.slots.findIndex((s) => s.token === token) : -1;
  }
  // Tên cố định — giữ hàm để tương thích, không đổi gì.
  setName() {
    return { ok: true };
  }
  // Nhả slot (đổi người trên máy này). Không cho khi đang chơi.
  release(seat, now = Date.now()) {
    if (!(seat >= 0 && seat < SEATS)) return this.err('NOT_SEATED');
    if (this.phase === 'playing') return this.err('NOT_PLAYING');
    this.slots[seat].token = null;
    this.slots[seat].online = false;
    this.slots[seat].watch = false;
    this.ready[seat] = false;
    delete this.lobbyAsk.choice[seat];
    this.lobbyUpdate(now);
    this.bump();
    return { ok: true };
  }

  setOnline(seat, online, now) {
    const sl = this.slots[seat];
    if (sl.online === online) return;
    sl.online = online;
    if (!online) this.ready[seat] = false;
    if (this.phase === 'lobby') this.lobbyUpdate(now); // có người vào/ra: đếm ngược bắt đầu lại hoặc thôi
    const g = this.game;
    if (this.phase === 'playing' && g && this.isActive(seat)) {
      // Ván đã bắt đầu thì không dừng: người offline tự chịu, hết giờ tính là bỏ lượt.
      this.resumeIfPaused(now);
      if (this.aux && this.aux[seat]) { this.bump(); return; }
      this.bump(online
        ? { kind: 'info', seat, text: `${sl.name} đã vào lại` }
        : { kind: 'info', seat, text: `${sl.name} mất kết nối · hết giờ sẽ tự bỏ lượt` });
      return;
    }
    this.bump();
  }

  // Ván cũ còn ở trạng thái tạm dừng (luật trước) → chạy tiếp.
  resumeIfPaused(now) {
    const g = this.game;
    if (!g || !g.paused) return false;
    const pr = g.pauseRemain || { turn: TURN_MS, auto: null };
    g.paused = false;
    g.turnExpiresAt = now + pr.turn;
    g.autoPassAt = pr.auto == null ? null : now + pr.auto;
    g.pauseRemain = null;
    return true;
  }

  // ---------- game flow ----------
  allOnline() {
    return this.slots.every((s) => s.token && s.online);
  }
  // Bitmask những người đang có mặt (đã chọn slot + online) — ván tới sẽ gồm đúng những người này.
  // Người chơi ván tới = đã chọn slot + online + không chọn "chỉ xem"
  presentMask() {
    return this.slots.reduce((m, s, i) => (s.token && this.here(i) && !s.watch ? m | (1 << i) : m), 0);
  }
  here(i) { return !!this.slots[i].online || !!(this.aux && this.aux[i]); }
  // Đếm nước đi của ván hiện tại
  moveCount() { return this.log.filter((e) => e.g === this.gameNo && (e.kind === 'play' || e.kind === 'chop' || e.kind === 'pass')).length; }
  setAux(seat, on, w) {
    if (!(seat >= 0 && seat < SEATS)) return this.err('NOT_SEATED');
    if (on) this.aux[seat] = { w: w || null };
    else delete this.aux[seat];
    this.auxRun[seat] = 0; // chủ ghế vừa tự bật / tắt → tính lại từ đầu
    this.version++;
    return { ok: true };
  }
  // Chỉ xem: không được chia bài, không tính tiền; giữ qua các ván tới khi bấm "Vào chơi".
  // Đổi lúc đang chơi thì áp dụng từ ván sau. Ai đã bấm sẵn sàng phải bấm lại (nhóm người chơi đã đổi).
  setWatch(seat, on, now = Date.now(), rng) {
    if (!(seat >= 0 && seat < SEATS)) return this.err('NOT_SEATED');
    if (this.phase === 'lobby') return this.chooseLobby(seat, on ? false : null, now, rng); // phòng chờ: "Không chơi"
    this.slots[seat].watch = !!on;
    if (this.phase !== 'playing') this.ready[seat] = false;
    this.bump({ kind: 'info', seat, text: on ? `${this.name(seat)} chỉ xem` : `${this.name(seat)} vào chơi lại` });
    return { ok: true };
  }
  // ready[i] = mask nhóm người mà người i đồng ý chơi cùng ("Bắt đầu không có …").
  // Có người vào/ra thì mask đổi → mọi người phải xác nhận lại.
  readyOk() {
    const m = this.presentMask();
    return this.slots.map((_, i) => (m & (1 << i)) !== 0 && this.ready[i] === m);
  }
  canStart() {
    const m = this.presentMask();
    const n = [0, 1, 2, 3].filter((i) => m & (1 << i)).length;
    return this.phase !== 'playing' && n >= 2 && this.readyOk().filter(Boolean).length === n;
  }
  // Người đi trước ván tới: người về Nhất ván gần nhất (nếu có mặt); ngược lại người giữ lá nhỏ nhất.
  nextOpener() {
    const p = this.prevWinner;
    return p != null && this.presentMask() & (1 << p) ? p : null;
  }

  // Bấm/bỏ đồng ý bắt đầu. Người cuối cùng bấm → chia bài luôn (rng chỉ dùng lúc đó).
  setReady(seat, on, now, rng) {
    if (!(seat >= 0 && seat < SEATS)) return this.err('NOT_SEATED');
    if (this.phase === 'playing') return this.err('NOT_PLAYING');
    if (this.nextAsk) return this.err('ASKING');
    if (this.phase === 'lobby') return this.chooseLobby(seat, on ? true : null, now, rng); // phòng chờ: "Chơi"
    this.ready[seat] = on ? this.presentMask() : false;
    this.bump();
    if (this.canStart()) return this.start(now, rng);
    return { ok: true };
  }

  start(now, rng) {
    if (this.phase === 'playing') return this.err('NOT_PLAYING');
    const mask = this.presentMask();
    const active = [0, 1, 2, 3].map((i) => (mask & (1 << i)) !== 0);
    if (active.filter(Boolean).length < 2) return this.err('NOT_READY');
    if (!this.canStart()) return this.err('NOT_ALL_READY');
    this.ready = [false, false, false, false];
    this.lobbyAsk = { until: null, choice: {} };
    return this.beginDeal(now, rng, { active, redeals: 0, fresh: true });
  }
  // Chốt chia: bật drand thì chờ số của lượt kế tiếp (ai lấy được trước thì hoàn tất, bộ bài như nhau); không thì chia luôn.
  beginDeal(now, rng, args) {
    if (!drandOn() || now < (this.drandOffUntil || 0)) return this.finishDeal(now, rng, rng, args, null);
    const no = args.fresh ? this.gameNo + 1 : this.gameNo;
    this.pendingDeal = { round: drandRoundAt(now) + 1, until: now + DRAND_WAIT_MS, no, active: args.active, redeals: args.redeals, fresh: !!args.fresh };
    if (!args.fresh && this.game && this.game.vote) { this.game.vote.dealing = true; this.game.vote.until = this.game.turnExpiresAt = now + DRAND_WAIT_MS + 60000; }
    this.bump();
    return { ok: true };
  }
  // Số drand của lượt đang chờ tới (máy nào gửi trước cũng được; giá trị sai thì mọi máy khác tự đối chiếu và cảnh báo).
  drandDeal(round, randomness, now) {
    const p = this.pendingDeal;
    if (!p || round !== p.round || !/^[0-9a-f]{64}$/.test(String(randomness))) return this.err('STALE');
    this.pendingDeal = null;
    const seed = vrfSeed(randomness, this.id, p.no, p.redeals);
    return this.finishDeal(now, streamRng(seed + '|seat'), streamRng(seed + '|deck'), p, { chain: 'quicknet', round, rnd: randomness });
  }
  finishDeal(now, seatRng, deckRng, { active, redeals, fresh }, vrf) {
    let reseated = false;
    if (fresh) {
      // Đầu phiên và sau mỗi SEAT_GAMES ván: bốc lại chỗ ngồi (có thể trùng thứ tự cũ, tùy may rủi)
      reseated = this.gamesUntilReseat() === 0;
      if (reseated) {
        this.seatOrder = shuffle([0, 1, 2, 3], seatRng);
        this.seatSince = this.gameNo + 1;
      }
      this.gameNo++;
    }
    const r = this.deal(now, deckRng, { active, reseated, redeals });
    if (this.game) this.game.vrf = vrf;
    return r;
  }

  // Chia bài: đầu ván, hoặc chia lại khi cả bàn đồng ý (giữ số ván, chỗ ngồi, người đi trước theo luật).
  deal(now, rng, { active, reseated, redeals }) {
    // Luôn chia 4 phần × 13 lá; phần của ghế vắng bị bỏ, không ai thấy.
    const deck = shuffle(makeDeck(), rng);
    const hands = Array.from({ length: SEATS }, (_, i) => (active[i] ? sortCards(deck.slice(i * 13, i * 13 + 13)) : []));
    // Bỏ lỡ tới trắng: phần bài của ghế nghỉ có đủ tứ quý 2 → người đó mà chơi thì đã thắng ngay. Chỉ công bố lúc hết ván.
    let missed = null;
    for (let i = 0; i < SEATS && !missed; i++) {
      const dead = deck.slice(i * 13, i * 13 + 13);
      if (active[i] || dead.filter(isTwo).length !== 4) continue;
      const act2 = active.map((a, k) => a || k === i), hs = hands.map((h, k) => (k === i ? sortCards(dead) : h));
      missed = { seat: i, gain: ScoringEngine.settleInstant(hs, i, act2).gain, twos: dead.filter(isTwo).sort((a, b) => a - b) };
    }
    // Người về Nhất ván trước đi trước nếu có mặt; nếu không: người giữ lá nhỏ nhất
    // (3♠ → 3♣ → 3♦ → 3♥ → 4♠ …) và nước đầu phải có lá đó.
    const winnerHere = this.prevWinner != null && active[this.prevWinner];
    const firstGame = !winnerHere;
    let opener = this.prevWinner, mustInclude = null;
    if (firstGame) {
      mustInclude = Math.min(...hands.flat());
      opener = hands.findIndex((h) => h.includes(mustInclude));
    }
    this.game = {
      active,
      mustInclude,
      hands,
      turn: opener,
      table: null, // { combo, seat }
      lastSeat: opener,
      passed: [],
      openPasses: 0,
      playedAny: [false, false, false, false],
      mustInclude3S: false,
      turnExpiresAt: 0,
      autoPassAt: null,
      paused: false,
      pauseRemain: null,
      winner: null,
      settlement: null,
      chops: [],
      round: 1, // vòng thứ mấy trong ván (tăng khi bàn được dọn)
      quadChain: 0, // số cây của lần chặt gần nhất bằng tứ quý (để gấp đôi)
      chainIdx: [], // vị trí trong g.chops của các lần chặt thuộc chuỗi chặt đè của vòng này
      straightChain: 0, // số cây cộng dồn khi sảnh bị chặt liên tiếp trong vòng
      ledgerAtStart: [...this.ledger],
      opener,
      firstGame,
      reseated,
      redeals, // đã chia lại mấy lần trong ván này
      missed, // { seat, gain, twos } — ghế nghỉ có tứ quý 2 (bí mật tới lúc hết ván)
      dealtAt: now,
      vote: null, // { until, voters, votes: { ghế: true|false } } — đang chọn có chia lại không
      voteEnd: null, // { by, at, voters, votes } — vừa chọn xong, không chia lại (by = người chọn không; null = hết giờ)
    };
    this.phase = 'playing';
    if (reseated) this.bump({ kind: 'seat', text: `Đổi chỗ ngồi: ${this.order().map((i) => this.name(i)).join(' → ')}` });
    const absent = [0, 1, 2, 3].filter((i) => !active[i]).map((i) => this.name(i));
    // Tới trắng: ai được chia đủ tứ quý 2 thắng ngay, ván kết thúc không cần đánh
    const quad2 = hands.findIndex((h, i) => active[i] && h.filter(isTwo).length === 4);
    if (quad2 >= 0) {
      const g = this.game;
      g.instant = 'quad2';
      g.table = { seat: quad2, combo: RuleEngine.classify(hands[quad2].filter(isTwo)) }; // 4 lá 2 bày giữa bàn
      g.lastSeat = quad2;
      this.bump({ kind: 'start', seat: quad2, text: `Ván ${this.gameNo}${redeals ? ` (chia lại lần ${redeals})` : ''}: ${this.name(quad2)} được chia tứ quý 2${absent.length ? ` · không có ${absent.join(', ')}` : ''}` });
      const r = this.finish(quad2, now);
      if (this.nextAsk) this.nextAsk.until += DEAL_ANIM_MS + INSTANT_EXTRA_MS + (reseated ? SEAT_ANNOUNCE_MS : 0); // chờ hiệu ứng chia bài xong mới tính, cộng thêm 15 giây cho tới trắng
      return r;
    }
    this.bump({ kind: 'start', seat: opener, text: `Ván ${this.gameNo}${redeals ? ` (chia lại lần ${redeals})` : ''}: ${this.name(opener)} đi trước${firstGame ? ` (có ${cardLabel(mustInclude)})` : ''}${absent.length ? ` · không có ${absent.join(', ')}` : ''}` });
    const wait = DEAL_ANIM_MS + (reseated ? SEAT_ANNOUNCE_MS : 0); // hiệu ứng chia bài (+ thông báo đổi chỗ)
    const vm = voteMs();
    if (vm > 0) {
      // bỏ phiếu chia lại: đếm 10 giây từ lúc bài lên tay; chưa ai được đánh, giờ lượt đầu tính sau khi chọn xong
      const g = this.game;
      g.vote = { until: now + wait + vm, voters: [0, 1, 2, 3].filter((i) => active[i]), votes: {} };
      g.turnExpiresAt = g.vote.until; // máy nào cũng "tick" đúng lúc hết giờ chọn (như hết giờ lượt)
      g.autoPassAt = null;
      return { ok: true };
    }
    this.startTurn(now);
    this.game.turnExpiresAt += wait;
    return { ok: true };
  }

  // Chọn chia lại (yes) hay không. Chọn rồi không đổi. Một người không → thôi ngay; cả bàn đồng ý → chia lại ngay.
  vote(seat, yes, now, rng) {
    if (this.pendingDeal) return this.err('DEALING');
    const g = this.game, v = g && g.vote;
    if (this.phase !== 'playing' || !v) return this.err('NO_VOTE');
    if (!v.voters.includes(seat)) return this.err('NOT_VOTER');
    if (v.votes[seat] != null) return this.err('VOTED');
    if (now >= v.until) { this.endVote(now, null); return this.err('VOTE_OVER'); }
    v.votes[seat] = !!yes;
    if (!yes) { this.endVote(now, seat); return { ok: true }; }
    if (v.voters.every((i) => v.votes[i] === true)) {
      const n = (g.redeals || 0) + 1;
      this.bump({ kind: 'redeal', text: `Cả bàn đồng ý chia lại (lần ${n})` });
      return this.beginDeal(now, rng, { active: g.active, redeals: n, fresh: false });
    }
    this.bump();
    return { ok: true };
  }

  // Xong bỏ phiếu, giữ nguyên bài: hiện kết quả một lúc rồi mới tính giờ lượt đầu.
  endVote(now, by) {
    const g = this.game, v = g.vote;
    g.vote = null;
    const vs = {}; for (const i of v.voters) if (v.votes[i] != null) vs[i] = v.votes[i];
    g.voteEnd = { by, at: now, voters: v.voters, votes: vs };
    this.bump({ kind: 'info', seat: by, text: by != null ? `${this.name(by)} không chia lại` : 'Hết giờ chọn · không chia lại' });
    this.startTurn(now + VOTE_RESULT_MS);
  }

  startTurn(now) {
    const g = this.game;
    g.turnExpiresAt = now + TURN_MS;
    // không có nước hợp lệ (đang theo vòng, hoặc mở vòng nhưng chỉ còn 2 lẻ) → tự bỏ sau 3s
    g.autoPassAt = this.movesFor(g.turn).length === 0 ? now + AUTOPASS_MS : null;
  }

  guard(seat) {
    if (this.phase !== 'playing') return this.err('NOT_PLAYING');
    if (this.game.paused) return this.err('PAUSED');
    if (this.game.vote) return this.err('VOTING');
    if (seat !== this.game.turn) return this.err('NOT_YOUR_TURN');
    return null;
  }

  play(seat, cards, now, { auto = false, x = false } = {}) {
    if (this.pendingDeal) return this.err('DEALING');
    const bad = this.guard(seat);
    if (bad) return bad;
    const g = this.game;
    const r = RuleEngine.check(g.hands[seat], cards, this.ctx());
    if (!r.ok) return this.err(r.code);
    const combo = r.combo;
    const round = g.round || 1;
    const prev = g.table && g.table.combo;
    let chop = null;
    const chopped = RuleEngine.chopTarget(prev, combo);
    if (chopped != null) {
      const victim = g.table.seat;
      chop = { kind: 'two', by: seat, victim, card: chopped, amount: ScoringEngine.chopPenalty(chopped), label: cardLabel(chopped) };
      g.quadChain = chop.amount / MONEY_PER_CARD; // 2 đen = 5 cây, 2 đỏ = 10 cây; tứ quý chặt tiếp sẽ gấp đôi
    } else if (prev && prev.type === 'pair' && isTwo(prev.top) && combo.type === 'doubleQuad') {
      // 2 tứ quý chặt đôi 2: tiền bằng tổng hai lá 2 (2 đen 5 cây, 2 đỏ 10 cây); chặt tiếp thì gấp đôi
      const victim = g.table.seat;
      const amount = prev.cards.reduce((t, c2) => t + ScoringEngine.twoValue(c2), 0);
      chop = { kind: 'twoPair', by: seat, victim, cards: prev.cards, units: amount / MONEY_PER_CARD, amount, label: `đôi ${prev.cards.map(cardLabel).join(' ')}` };
      g.quadChain = amount / MONEY_PER_CARD;
    } else if (prev && prev.type === 'doubleQuad' && combo.type === 'doubleQuad') {
      g.quadChain = g.quadChain ? g.quadChain * 2 : 8;
      const victim = g.table.seat;
      chop = { kind: 'doubleQuad', by: seat, victim, cards: prev.cards, units: g.quadChain, amount: g.quadChain * MONEY_PER_CARD, label: `2 tứ quý ${prev.cards.map(cardLabel).join(' ')}` };
    } else if (prev && prev.type === 'quad' && combo.type === 'quad') {
      // Tứ quý chặt tứ quý: gấp đôi lần chặt trước trong vòng
      // (sau 2 đen: 5 → 10 → 20 …; sau 2 đỏ: 10 → 20 → 40 …; tứ quý mở vòng: 4 → 8 → 16 …)
      g.quadChain = g.quadChain ? g.quadChain * 2 : 4;
      const victim = g.table.seat;
      chop = { kind: 'quad', by: seat, victim, cards: prev.cards, units: g.quadChain, amount: g.quadChain * MONEY_PER_CARD,
        label: `tứ quý ${prev.cards.map(cardLabel).join(' ')}` };
    } else if (prev && ['straight', 'triple'].includes(prev.type) && combo.type === prev.type) {
      // Chặt sảnh / sám cô: người bị chặt mất số cây cộng dồn trong vòng
      // (sám cô, sảnh 3 lá: 3 → 6 → 9 …; sảnh 4 lá: 4 → 8 → 12 …)
      g.straightChain = (g.straightChain || 0) + prev.cards.length;
      const victim = g.table.seat;
      chop = { kind: prev.type, by: seat, victim, cards: prev.cards, units: g.straightChain, amount: g.straightChain * MONEY_PER_CARD,
        label: `${{ triple: 'sám cô', quad: 'tứ quý', straight: 'sảnh' }[prev.type]} ${prev.cards.map(cardLabel).join(' ')}` };
    }
    let takenUnits = 0;
    if (chop) {
      // Chặt đè: người chặt sau cùng trong vòng ăn hết tiền của mọi lần chặt trước (số tiền mỗi người mất giữ nguyên).
      g.chainIdx = g.chainIdx || [];
      for (const k of g.chainIdx) {
        const pc = g.chops[k];
        const to = pc.to != null ? pc.to : pc.by;
        if (to === seat) continue;
        this.ledger[to] -= pc.amount;
        this.ledger[seat] += pc.amount;
        takenUnits += pc.amount / MONEY_PER_CARD;
        pc.to = seat;
      }
      chop.to = seat;
      this.ledger[chop.victim] -= chop.amount;
      this.ledger[seat] += chop.amount;
      g.chops.push(chop);
      g.chainIdx.push(g.chops.length - 1);
    }
    const used = new Set(combo.cards);
    g.hands[seat] = g.hands[seat].filter((c) => !used.has(c));
    g.playedAny[seat] = true;
    g.mustInclude3S = false;
    g.mustInclude = null;
    g.openPasses = 0;
    g.table = { combo, seat };
    g.lastSeat = seat;
    const text = !chop
      ? `${this.name(seat)}${auto ? ' (hết giờ, tự đánh)' : ''}: ${comboLabel(combo)}`
      : chop.kind === 'two'
        ? `${this.name(seat)} chặt ${chop.label} của ${this.name(chop.victim)} bằng ${comboLabel(combo)} (${formatMoney(chop.amount)})`
        : `${this.name(seat)} chặt ${chop.label} của ${this.name(chop.victim)} bằng ${comboLabel(combo)} · ${this.name(chop.victim)} mất ${chop.units} cây (${formatMoney(chop.amount).replace('+', '')})`;
    const fullText = takenUnits ? `${text} · ăn đè ${takenUnits} cây` : text;
    const ev = { kind: chop ? 'chop' : 'play', seat, text: fullText, round, cards: combo.cards, auto: !!auto, amount: chop ? chop.amount : 0, victim: chop ? chop.victim : null, at: now, ...(x ? { x: 1 } : {}) };
    if (g.hands[seat].length === 0) {
      this.bump(ev);
      return this.finish(seat, now);
    }
    this.advance(now);
    this.bump(ev);
    return { ok: true };
  }

  pass(seat, now, { reason = 'manual', x = false } = {}) {
    if (this.pendingDeal) return this.err('DEALING');
    const bad = this.guard(seat);
    if (bad) return bad;
    const g = this.game;
    const why = reason === 'offline' ? ' (mất kết nối)' : reason === 'timeout' ? ' (hết giờ)' : reason === 'auto' ? ' (không có bài)' : '';
    if (!g.table) {
      // mở vòng: chỉ được nhường khi thật sự không có nước hợp lệ (chỉ còn 2 lẻ), hoặc đang offline mà hết giờ
      if (reason !== 'offline' && this.movesFor(seat).length) return this.err('MUST_LEAD');
      g.openPasses++;
      g.mustInclude = null; // lá bắt buộc nằm trên tay người nhường → người kế tiếp mở tự do
      g.mustInclude3S = false;
      this.bump({ kind: 'pass', seat, round: g.round || 1, at: now, why: reason === 'offline' ? 'offline' : 'stuck', ...(x ? { x: 1 } : {}), text: reason === 'offline' ? `${this.name(seat)} mất kết nối, nhường mở vòng` : `${this.name(seat)} kẹt 2, nhường mở vòng` });
      if (g.openPasses >= this.activeCount()) return this.finish(null, now);
      g.turn = this.nextActive(seat);
      g.lastSeat = g.turn;
      this.startTurn(now);
      return { ok: true };
    }
    g.passed.push(seat);
    const round = g.round || 1;
    this.advance(now);
    this.bump({ kind: 'pass', seat, round, at: now, why: reason, ...(x ? { x: 1 } : {}), text: `${this.name(seat)} bỏ lượt${why}` });
    return { ok: true };
  }

  advance(now) {
    const g = this.game;
    if (g.passed.length >= this.activeCount() - 1) {
      // mọi người khác đã bỏ → xóa bàn, người đánh cuối mở vòng mới
      g.table = null;
      g.passed = [];
      g.turn = g.lastSeat;
      g.round = (g.round || 1) + 1;
      g.straightChain = 0;
      g.quadChain = 0;
      g.chainIdx = [];
    } else {
      g.turn = this.nextActive(g.turn, g.passed);
    }
    this.startTurn(now);
  }

  finish(winner, now = Date.now()) {
    const g = this.game;
    g.winner = winner;
    g.autoPassAt = null;
    if (winner == null) {
      g.settlement = { winner: null, gain: 0, lines: [] };
      this.bump({ kind: 'end', text: 'Ván hòa: cả bàn kẹt 2' });
    } else {
      const s = g.instant ? ScoringEngine.settleInstant(g.hands, winner, g.active, g.instant) : ScoringEngine.settle(g.hands, winner, g.playedAny, g.active);
      for (const l of s.lines) {
        this.ledger[l.seat] -= l.total;
        this.ledger[winner] += l.total;
      }
      g.settlement = s;
      this.prevWinner = winner;
      this.bump({ kind: 'end', seat: winner, text: g.instant ? `${this.name(winner)} tới trắng (tứ quý 2), ăn ${formatMoney(s.gain)}` : `${this.name(winner)} về Nhất, ăn ${formatMoney(s.gain)}` });
    }
    // Đếm ván máy đánh hộ chơi trọn: ghế có bật máy, chơi ván này và không tự tay đánh / bỏ nước nào → +1; tự tay một nước → về 0.
    // Ghế nghỉ ván này: giữ nguyên (nghỉ không làm chuỗi biến mất, kẻo nghỉ một ván là máy lại tự chơi thêm 10 ván).
    const evs = this.log.filter((e) => e.g === this.gameNo);
    for (let i = 0; i < SEATS; i++) {
      if (!g.active[i]) continue;
      const hand = evs.some((e) => e.seat === i && !e.x && (((e.kind === 'play' || e.kind === 'chop') && !e.auto) || (e.kind === 'pass' && e.why === 'manual')));
      this.auxRun[i] = this.aux[i] && !hand ? (this.auxRun[i] || 0) + 1 : 0;
    }
    const base = g.ledgerAtStart || this.ledger;
    // chỉ ván gần nhất giữ chi tiết (settlement, chặt); ván cũ chỉ còn tiền mỗi người
    this.history.forEach((h) => { delete h.settlement; delete h.chops; });
    const ms = g.missed || null;
    this.history.push({ no: this.gameNo, at: now, winner, opener: g.opener, active: g.active, delta: this.ledger.map((v, i) => v - base[i]), settlement: g.settlement, chops: g.chops, voteBy: g.voteEnd ? g.voteEnd.by : null, miss: ms ? [ms.seat, ms.gain] : null, ...(g.instant ? { q: 1 } : {}) }); // q: tới trắng (giữ lại sau khi bỏ settlement của ván cũ)
    if (ms) {
      this.bump({ kind: 'miss', seat: ms.seat, text: `😱 Ghế ${this.name(ms.seat)} có tứ quý 2 · bỏ lỡ tới trắng ${formatMoney(ms.gain).replace('+', '')}` });
      if (!this.slots[ms.seat].online) { // không có mặt lúc hết ván → báo khi vào lại (có mặt thì đã thấy tận mắt)
        this.missQ[ms.seat].push({ no: this.gameNo, gain: ms.gain });
        if (this.missQ[ms.seat].length > 10) this.missQ[ms.seat].splice(0, this.missQ[ms.seat].length - 10);
      }
    }
    if (this.history.length > HISTORY_MAX) this.history.splice(0, this.history.length - HISTORY_MAX);
    this.ready = [false, false, false, false];
    this.phase = 'roundEnd';
    const nm = nextMs();
    this.nextAsk = nm > 0 ? { until: now + nm, choice: {} } : null;
    return { ok: true, finished: true };
  }

  claimedSeats() {
    return [0, 1, 2, 3].filter((i) => this.slots[i].token);
  }
  // ---------- phòng chờ: Chơi / Không chơi ----------
  // play: true = Chơi, false = Không chơi, null = bỏ chọn. Đổi ý được tới lúc chia.
  // rng không có (hiện trước trên máy mình) thì không chia ngay mà hẹn chia ở lần "tick" kế tiếp → máy nào chạy cũng ra một kết quả.
  chooseLobby(seat, play, now, rng) {
    if (this.pendingDeal) return this.err('DEALING');
    if (!(seat >= 0 && seat < SEATS) || !this.slots[seat].token) return this.err('NOT_SEATED');
    if (this.phase !== 'lobby') return this.err('NOT_LOBBY');
    const a = this.lobbyAsk;
    if (a.until != null && now >= a.until && rng) { this.lobbyResolve(now, rng); if (this.phase !== 'lobby') return this.err('ASK_OVER'); }
    if (play === true || play === false) a.choice[seat] = play; else delete a.choice[seat];
    this.slots[seat].watch = play === false;
    this.ready[seat] = false;
    const r = this.lobbyUpdate(now, rng);
    if (r) return r;
    this.bump();
    return { ok: true };
  }
  // Người đang online đã chọn Chơi
  lobbyPlayers() {
    return [0, 1, 2, 3].filter((i) => this.slots[i].token && this.slots[i].online && this.lobbyAsk.choice[i] === true);
  }
  // Người bỏ lỡ tới trắng đã xem thông báo → xoá
  ackMiss(seat) {
    if (!(seat >= 0 && seat < SEATS)) return { ok: false, code: 'NOT_SEATED' };
    if (!this.missQ[seat].length) return { ok: true };
    this.missQ[seat] = [];
    this.version++;
    return { ok: true };
  }

  // Tính lại đếm ngược: dưới 2 người chơi → thôi đếm; đủ 2 → đếm 10 giây (đang đếm thì giữ nguyên), kể cả khi
  // những người đang trong phòng đều đã chọn — để người thứ 3, 4 còn đang mở link kịp vào ghế.
  // Chỉ chia luôn khi đủ cả 4 ghế đều có người, đang online và đã chọn (không còn ai vào thêm được).
  lobbyUpdate(now, rng) {
    if (this.phase !== 'lobby') return null;
    const a = this.lobbyAsk;
    if (this.lobbyPlayers().length < 2) { a.until = null; return null; }
    const ms = lobbyMs();
    const full = [0, 1, 2, 3].every((i) => this.slots[i].token && this.slots[i].online && a.choice[i] != null);
    const online = [0, 1, 2, 3].filter((i) => this.slots[i].token && this.slots[i].online);
    if (full || (ms <= 0 && online.every((i) => a.choice[i] != null))) { // ms = 0: bộ test cũ, không đếm
      if (rng) return this.lobbyResolve(now, rng);
      a.until = Math.min(a.until != null ? a.until : now, now);
      return null;
    }
    if (ms > 0 && a.until == null) a.until = now + ms;
    return null;
  }
  // Hết giờ (hoặc ai cũng chọn xong): người chọn Chơi và đang online vào ván; còn lại nghỉ ván này.
  lobbyResolve(now, rng) {
    const a = this.lobbyAsk;
    const players = this.lobbyPlayers();
    if (players.length < 2) { a.until = null; this.bump(); return { ok: true }; }
    this.claimedSeats().forEach((i) => { this.slots[i].watch = !players.includes(i); });
    const m = this.presentMask();
    this.ready = [false, false, false, false];
    players.forEach((i) => { this.ready[i] = m; });
    return this.start(now, rng);
  }
  // Hết ván: chọn chơi / không chơi ván sau, đổi ý được tới khi hết giờ. Ai có ghế cũng chọn xong → bắt đầu luôn.
  // aux: máy đánh hộ bấm thay (bị chặn khi đã chơi hộ AUX_MAX ván liên tiếp); không phải aux = chủ ghế tự bấm → đếm lại từ đầu
  chooseNext(seat, play, now, rng, { aux = false } = {}) {
    if (this.pendingDeal) return this.err('DEALING');
    const a = this.nextAsk;
    if (this.phase !== 'roundEnd' || !a) return this.err('NO_ASK');
    if (!(seat >= 0 && seat < SEATS) || !this.slots[seat].token) return this.err('NOT_SEATED');
    if (aux && (this.auxRun[seat] || 0) >= AUX_MAX) return this.err('AUX_CAP');
    if (now >= a.until) { this.resolveNext(now, rng); return this.err('ASK_OVER'); }
    if (!aux) this.auxRun[seat] = 0;
    a.choice[seat] = !!play;
    if (this.claimedSeats().every((i) => a.choice[i] != null)) return this.resolveNext(now, rng);
    this.bump();
    return { ok: true };
  }
  // Chốt: người chọn chơi (và còn online) vào ván mới; người không chọn / chọn nghỉ thì xem. Dưới 2 người → về phòng chờ.
  resolveNext(now, rng) {
    const a = this.nextAsk;
    this.nextAsk = null;
    const seats = this.claimedSeats();
    const players = seats.filter((i) => a && a.choice[i] === true && this.here(i));
    this.ready = [false, false, false, false];
    if (players.length < 2) {
      // về phòng chờ, giữ nguyên lựa chọn vừa rồi (ai chọn Chơi vẫn là Chơi) → thêm một người chọn Chơi là đếm ngược
      this.lobbyAsk = { until: null, choice: {} };
      seats.forEach((i) => { const c = a && a.choice[i]; if (c === true || c === false) this.lobbyAsk.choice[i] = c; this.slots[i].watch = c === false; });
      this.phase = 'lobby';
      this.aux = {};
      this.lobbyUpdate(now);
      this.bump({ kind: 'info', text: 'Không đủ người · về phòng chờ' });
      return { ok: true };
    }
    seats.forEach((i) => { this.slots[i].watch = !players.includes(i); });
    const m = this.presentMask();
    players.forEach((i) => { this.ready[i] = m; });
    return this.start(now, rng);
  }

  // Gọi định kỳ (server ~200ms). Trả về true nếu state đổi.
  tick(now, rng) {
    if (this.pendingDeal) {
      if (now < this.pendingDeal.until) return false;
      const p = this.pendingDeal; this.pendingDeal = null;
      this.drandOffUntil = now + DRAND_OFF_MS;
      const r = rng || secureRng();
      this.finishDeal(now, r, r, p, null);
      return true;
    }
    if (this.phase === 'lobby' && this.lobbyAsk.until != null) { // hết giờ đếm ở phòng chờ → chia
      if (now < this.lobbyAsk.until) return false;
      this.lobbyResolve(now, rng || secureRng());
      return true;
    }
    if (this.phase === 'roundEnd' && this.nextAsk) { // hết giờ chọn chơi ván sau
      if (now < this.nextAsk.until) return false;
      this.resolveNext(now, rng || secureRng());
      return true;
    }
    if (this.phase !== 'playing') return false;
    const g = this.game;
    if (g.paused) { this.resumeIfPaused(now); this.bump(); return true; }
    if (g.vote) { // đang chọn chia lại: chỉ có một mốc là hết giờ chọn (= không chia)
      if (now < g.vote.until) return false;
      this.endVote(now, null);
      return true;
    }
    if (g.autoPassAt != null && now >= g.autoPassAt) {
      this.pass(g.turn, now, { reason: 'auto' });
      return true;
    }
    if (now >= g.turnExpiresAt) {
      const offline = !this.here(g.turn);
      if (offline) {
        this.pass(g.turn, now, { reason: 'offline' });
      } else if (g.table) {
        this.pass(g.turn, now, { reason: 'timeout' });
      } else {
        const m = SuggestionEngine.smallestMove(this.movesFor(g.turn));
        if (m) this.play(g.turn, m.cards, now, { auto: true });
        else this.pass(g.turn, now, { reason: 'auto' });
      }
      return true;
    }
    return false;
  }

  // Không có reset tiền: muốn bảng tiền mới thì mở phiên (room) mới, phiên cũ giữ nguyên.

  // State gửi cho 1 người: chỉ lộ bài của chính mình (lộ hết khi ván kết thúc).
  viewFor(seat, now) {
    const g = this.game;
    const ended = this.phase === 'roundEnd';
    return {
      id: this.id,
      v: this.version,
      serverNow: now,
      me: seat,
      phase: this.phase,
      gameNo: this.gameNo,
      canStart: this.canStart(),
      allOnline: this.allOnline(),
      ready: this.readyOk(),
      presentMask: this.presentMask(),
      nextOpener: this.phase === 'playing' ? null : this.nextOpener(),
      nextAsk: this.nextAsk ? { until: this.nextAsk.until, choice: this.nextAsk.choice } : null,
      lobbyAsk: this.phase === 'lobby' ? { until: this.lobbyAsk.until, choice: this.lobbyAsk.choice } : null,
      pendingDeal: this.pendingDeal ? { round: this.pendingDeal.round, until: this.pendingDeal.until, redeal: !this.pendingDeal.fresh, active: this.pendingDeal.active } : null,
      slots: this.slots.map((s) => ({ name: s.name, claimed: !!s.token, online: s.online, watch: !!s.watch })),
      aux: this.aux,
      auxRun: this.auxRun,
      seatOrder: this.order(),
      seatPicked: !!this.seatOrder,
      gamesUntilReseat: this.gamesUntilReseat(),
      ledger: this.ledger,
      history: this.history,
      missQ: this.missQ,
      // toàn bộ sự kiện của ván đang chơi + ván đã xong gần nhất
      log: this.log.filter((e) => e.g > 0 && e.g >= this.gameNo - (this.phase === 'playing' ? 1 : 0)),
      lastEvent: this.lastEvent,
      game: g && {
        turn: g.turn,
        table: g.table,
        lastSeat: g.lastSeat,
        passed: g.passed,
        counts: g.hands.map((h) => h.length),
        playedAny: g.playedAny,
        mustInclude: this.ctx().mustInclude,
        active: [0, 1, 2, 3].map((i) => this.isActive(i)),
        turnExpiresAt: g.turnExpiresAt,
        autoPassAt: g.autoPassAt,
        paused: g.paused,
        pauseRemain: g.pauseRemain,
        offline: this.offlineSeats(),
        winner: g.winner,
        settlement: g.settlement,
        chops: g.chops,
        round: g.round || 1,
        reseated: !!g.reseated,
        redeals: g.redeals || 0,
        dealtAt: g.dealtAt || 0,
        vote: g.vote ? { until: g.vote.until, voters: g.vote.voters, votes: g.vote.votes, dealing: !!g.vote.dealing } : null,
        voteEnd: g.voteEnd || null,
        missed: ended ? g.missed || null : null, // ghế nghỉ có tứ quý 2: chỉ lộ khi hết ván
        straightChain: (g.table && g.table.combo.type === 'quad' ? g.quadChain : g.straightChain) || 0,
        hand: seat >= 0 ? g.hands[seat] : [],
        hands: ended ? g.hands : null,
      },
    };
  }
}
