// Logic đồng bộ cho bản Firebase gói Spark (không có Cloud Functions).
// Mỗi máy tự áp dụng thao tác của mình bằng transaction của Realtime Database trên node rooms/{room}:
// transaction đảm bảo hai máy không ghi đè nhau, engine.mjs đảm bảo nước đi đúng luật.
//
// Node rooms/{room} = { state: "<JSON của RoomStateMachine>" } — lưu dạng chuỗi để RTDB không làm rơi mảng rỗng / null.
// Lưu ý: ai đăng nhập cũng đọc được state (kể cả bài người khác) — chấp nhận được khi chơi với người quen.
import { RoomStateMachine, seededRng, secureRng, ERRORS, APP_V } from './engine.mjs?v=20261231b'; // cùng APP_V với index.html

export const DEFAULT_ROOM = 'tlmb-fixed-4p';
export const cleanRoomId = (r) => String(r || DEFAULT_ROOM).replace(/[^a-z0-9-]/gi, '').slice(0, 40) || DEFAULT_ROOM;

// ===== Nén dữ liệu phòng (giảm ~5 lần dung lượng mỗi lần đồng bộ) =====
// state = '{"appV":"…","z":"<chuỗi nén>"}' — vẫn là JSON hợp lệ, nên máy chạy bản cũ đọc không bị lỗi,
// chỉ thấy phòng trống rồi bị chặn ghi (appV mới hơn) và tự tải lại.
// LZW kiểu lz-string: mã có độ rộng tăng dần, ký tự mới ghi dạng literal 8/16 bit, xuất ra 64 ký tự an toàn cho URL/JSON.
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-';
function pack(input) {
  if (input == null) return '';
  const dict = new Map(), fresh = new Set();
  let w = '', enlargeIn = 2, dictSize = 3, numBits = 2;
  const out = []; let val = 0, pos = 0;
  const bit = (b) => { val = (val << 1) | b; if (++pos === 6) { out.push(ALPHA[val]); val = 0; pos = 0; } };
  const bits = (v, n) => { for (let i = 0; i < n; i++) { bit(v & 1); v >>= 1; } };
  const grow = () => { if (--enlargeIn === 0) { enlargeIn = 1 << numBits; numBits++; } };
  const emit = (s) => {
    if (fresh.has(s)) {
      const cc = s.charCodeAt(0);
      if (cc < 256) { bits(0, numBits); bits(cc, 8); } else { bits(1, numBits); bits(cc, 16); }
      grow(); fresh.delete(s);
    } else bits(dict.get(s), numBits);
    grow();
  };
  for (const c of input.split('')) {
    if (!dict.has(c)) { dict.set(c, dictSize++); fresh.add(c); }
    const wc = w + c;
    if (dict.has(wc)) w = wc;
    else { emit(w); dict.set(wc, dictSize++); w = c; }
  }
  if (w !== '') emit(w);
  bits(2, numBits);
  while (pos !== 0) bit(0);
  return out.join('');
}
function unpack(str) {
  if (!str) return '';
  const rev = new Int8Array(128).fill(-1); for (let i = 0; i < 64; i++) rev[ALPHA.charCodeAt(i)] = i;
  let idx = 0, cur = 0, left = 0;
  const bit = () => { if (left === 0) { cur = rev[str.charCodeAt(idx++)]; left = 6; } left--; return (cur >> left) & 1; };
  const bits = (n) => { let v = 0; for (let i = 0; i < n; i++) v |= bit() << i; return v; };
  const dict = ['', '', ''];
  let enlargeIn = 4, numBits = 3, w, c, entry;
  const first = bits(2);
  if (first === 2) return '';
  c = String.fromCharCode(bits(first === 0 ? 8 : 16));
  dict.push(c); w = c; const out = [c];
  for (;;) {
    if (idx > str.length) throw new Error('unpack: dữ liệu hỏng');
    let code = bits(numBits);
    if (code === 0 || code === 1) {
      dict.push(String.fromCharCode(bits(code === 0 ? 8 : 16)));
      code = dict.length - 1;
      if (--enlargeIn === 0) { enlargeIn = 1 << numBits; numBits++; }
    } else if (code === 2) return out.join('');
    if (code < dict.length) entry = dict[code];
    else if (code === dict.length) entry = w + w[0];
    else throw new Error('unpack: mã không hợp lệ');
    out.push(entry);
    dict.push(w + entry[0]);
    if (--enlargeIn === 0) { enlargeIn = 1 << numBits; numBits++; }
    w = entry;
  }
}

export function hydrate(node, room) {
  const sm = new RoomStateMachine(room);
  if (node && node.state) {
    let obj = JSON.parse(node.state);
    if (obj && typeof obj.z === 'string') obj = JSON.parse(unpack(obj.z)); // dạng nén
    Object.assign(sm, obj); // giữ nguyên online/pause (khác restore())
  }
  return sm.normalize();
}
// appV nằm cạnh state để mọi máy đọc nhanh mà không phải giải nén
export const serialize = (sm) => ({ state: JSON.stringify({ appV: APP_V, z: pack(JSON.stringify(sm.toJSON())) }), appV: APP_V });
export const _lz = { pack, unpack }; // cho bài test

const err = (code) => ({ ok: false, code, message: ERRORS[code] || code });
// Phòng đã được bản mới hơn ghi → máy này đang chạy bản cũ, không được ghi (tránh làm hỏng dữ liệu).
export const isOutdated = (node) => !!(node && node.appV && String(node.appV) > APP_V);

// Lần gửi trước (mất kết nối trước khi kịp nhận trả lời) có vẻ đã tới máy chủ chưa — đoán theo trạng thái hiện tại
function looksDone(sm, seat, uid, msg) {
  const g = sm.game, on = msg.on !== false;
  switch (msg.type) {
    case 'play': return seat >= 0 && !!(g && g.hands) && (msg.cards || []).some((c) => !(g.hands[seat] || []).includes(Number(c)));
    case 'pass': return seat >= 0 && (sm.phase !== 'playing' || !g || g.turn !== seat);
    case 'ready': return seat >= 0 && (sm.phase === 'playing' || (sm.phase === 'lobby' ? (sm.lobbyAsk.choice[seat] === true) === on : !!sm.ready[seat] === on));
    case 'watch': return seat >= 0 && !!sm.slots[seat].watch === on;
    case 'claim': { const sl = sm.slots[Number(msg.seat)]; return !!sl && sl.token === uid; }
    case 'release': return seat < 0;
    case 'vote': return seat >= 0 && !!g && (!g.vote || g.vote.votes[seat] != null);
    case 'next': return !sm.nextAsk || sm.nextAsk.choice[seat] === (msg.play === true);
    case 'ackMiss': return seat >= 0 && !(sm.missQ[seat] || []).length;
    default: return true;
  }
}

// ctx: { room, uid, msg, now, seed, online, expectV } — now theo giờ server, online = uid này đang có presence
// expectV: gửi lại sau khi rớt kết nối → chỉ làm nếu phòng vẫn đúng phiên bản lúc bấm (tức lần trước chưa tới máy chủ
// và chưa ai làm gì thêm), để không bao giờ đánh nhầm sang một lượt khác. Trả về v = phiên bản phòng trước khi làm.
export function applyAction(node, { room, uid, msg, now, seed, online, expectV }) {
  if (isOutdated(node)) return { changed: false, node, result: err('OUTDATED'), outdated: true };
  const sm = hydrate(node, room);
  const v0 = sm.version;
  const seat = sm.seatOfToken(uid);
  if (expectV != null && v0 !== expectV) return { changed: false, node, v: v0, result: { ok: false, code: 'STALE', done: looksDone(sm, seat, uid, msg) } };
  let res = { ok: true };
  switch (msg.type) {
    case 'claim':
      res = sm.claim(Number(msg.seat), uid, { force: !!msg.force });
      if (res.ok) {
        sm.setOnline(Number(msg.seat), online, now);
        sm.slots.forEach((s, i) => { if (!s.token && s.online) sm.setOnline(i, false, now); }); // slot cũ vừa nhả
      }
      break;
    case 'ready':
      // Chia bài bằng crypto trực tiếp; seed chỉ còn dùng cho bài test (truyền seed: 'test:<số>')
      res = seat >= 0 ? sm.setReady(seat, msg.on !== false, now, typeof seed === 'string' && seed.startsWith('test:') ? seededRng(Number(seed.slice(5))) : secureRng()) : err('NOT_SEATED');
      break;
    case 'watch':
      // không truyền bộ xào: bấm "Không chơi" ở phòng chờ không bao giờ tự chia bài (máy mình hiện trước được, kết quả như máy chủ); cần chia thì hẹn ở lần tick kế tiếp
      res = seat >= 0 ? sm.setWatch(seat, msg.on !== false, now) : err('NOT_SEATED');
      break;
    case 'release':
      res = seat >= 0 ? sm.release(seat, now) : err('NOT_SEATED');
      break;
    case 'play':
      res = sm.play(seat, (msg.cards || []).map(Number), now, { x: msg.x === 1 });
      break;
    case 'pass':
      res = sm.pass(seat, now, { x: msg.x === 1 });
      break;
    case 'vote':
      // cả bàn đồng ý → chia lại ngay (xào bằng crypto như lúc bắt đầu)
      res = seat >= 0 ? sm.vote(seat, msg.yes === true, now, typeof seed === 'string' && seed.startsWith('test:') ? seededRng(Number(seed.slice(5))) : secureRng()) : err('NOT_SEATED');
      break;
    case 'next':
      // hết ván: chơi / không chơi ván sau (đổi ý được); người cuối chọn xong thì chia luôn → cần bộ xào
      res = seat >= 0 ? sm.chooseNext(seat, msg.play === true, now, typeof seed === 'string' && seed.startsWith('test:') ? seededRng(Number(seed.slice(5))) : secureRng()) : err('NOT_SEATED');
      break;
    case 'cfg':
      res = seat >= 0 ? sm.setAux(seat, msg.on === true, msg.w) : err('NOT_SEATED');
      break;
    case 'aux': {
      const x = Number(msg.as);
      if (!(sm.aux && sm.aux[x])) { res = err('STALE'); break; }
      if (msg.act === 'next') { res = sm.nextAsk ? sm.chooseNext(x, true, now, typeof seed === 'string' && seed.startsWith('test:') ? seededRng(Number(seed.slice(5))) : secureRng(), { aux: true }) : err('STALE'); break; }
      if (msg.act === 'vote') { res = sm.vote(x, true, now, typeof seed === 'string' && seed.startsWith('test:') ? seededRng(Number(seed.slice(5))) : secureRng()); break; }
      if (msg.k !== sm.moveCount()) { res = err('STALE'); break; }
      res = msg.act === 'play' ? sm.play(x, (msg.cards || []).map(Number), now, { x: true }) : sm.pass(x, now, { x: true });
      break;
    }
    case 'ackMiss': // đã xem thông báo "bỏ lỡ tới trắng"
      res = seat >= 0 ? sm.ackMiss(seat) : err('NOT_SEATED');
      break;
    case 'drand': // số drand của lượt đang chờ → hoàn tất chia bài (máy nào gửi trước cũng được)
      res = sm.drandDeal(Number(msg.round), String(msg.rnd || ''), now);
      break;
    case 'tick':
      sm.tick(now, typeof seed === 'string' && seed.startsWith('test:') ? seededRng(Number(seed.slice(5))) : secureRng()); // chưa tới hạn thì không đổi gì; hết giờ chọn chơi ván sau thì chia luôn
      break;
    default:
      res = err('UNKNOWN');
  }
  const changed = !node || sm.version !== v0;
  return { changed, node: changed ? serialize(sm) : node, result: res, v: v0 };
}

// Đồng bộ online/offline của cả 4 slot theo danh sách uid đang có presence → pause / resume.
// keepUids = uid vừa rớt mạng chưa quá vài giây (thường đang tự nối lại): chưa tính offline.
// Chỉ giữ người đang online, không bao giờ làm người đã offline online trở lại.
export function applyPresenceAll(node, { room, onlineUids, keepUids = [], now }) {
  if (!node || isOutdated(node)) return { changed: false, node };
  const sm = hydrate(node, room);
  const v0 = sm.version;
  const on = new Set(onlineUids), keep = new Set(keepUids);
  // xử lý người rời trước, người vào sau để pause/resume đúng thứ tự
  sm.slots.forEach((s, i) => { if (s.online && !(s.token && (on.has(s.token) || keep.has(s.token)))) sm.setOnline(i, false, now); });
  sm.slots.forEach((s, i) => { if (!s.online && s.token && on.has(s.token)) sm.setOnline(i, true, now); });
  const changed = sm.version !== v0;
  return { changed, node: changed ? serialize(sm) : node };
}
