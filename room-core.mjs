// Logic đồng bộ cho bản Firebase gói Spark (không có Cloud Functions).
// Mỗi máy tự áp dụng thao tác của mình bằng transaction của Realtime Database trên node rooms/{room}:
// transaction đảm bảo hai máy không ghi đè nhau, engine.mjs đảm bảo nước đi đúng luật.
//
// Node rooms/{room} = { state: "<JSON của RoomStateMachine>" } — lưu dạng chuỗi để RTDB không làm rơi mảng rỗng / null.
// Lưu ý: ai đăng nhập cũng đọc được state (kể cả bài người khác) — chấp nhận được khi chơi với người quen.
import { RoomStateMachine, seededRng, secureRng, ERRORS, APP_V } from './engine.mjs?v=20261209b'; // cùng APP_V với index.html

export const DEFAULT_ROOM = 'tlmb-fixed-4p';
export const cleanRoomId = (r) => String(r || DEFAULT_ROOM).replace(/[^a-z0-9-]/gi, '').slice(0, 40) || DEFAULT_ROOM;

export function hydrate(node, room) {
  const sm = new RoomStateMachine(room);
  if (node && node.state) Object.assign(sm, JSON.parse(node.state)); // giữ nguyên online/pause (khác restore())
  return sm.normalize();
}
// appV nằm cạnh state để mọi máy đọc nhanh mà không phải parse chuỗi state
export const serialize = (sm) => ({ state: JSON.stringify(sm.toJSON()), appV: APP_V });

const err = (code) => ({ ok: false, code, message: ERRORS[code] || code });
// Phòng đã được bản mới hơn ghi → máy này đang chạy bản cũ, không được ghi (tránh làm hỏng dữ liệu).
export const isOutdated = (node) => !!(node && node.appV && String(node.appV) > APP_V);

// ctx: { room, uid, msg, now, seed, online } — now theo giờ server, online = uid này đang có presence
export function applyAction(node, { room, uid, msg, now, seed, online }) {
  if (isOutdated(node)) return { changed: false, node, result: err('OUTDATED'), outdated: true };
  const sm = hydrate(node, room);
  const v0 = sm.version;
  const seat = sm.seatOfToken(uid);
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
    case 'release':
      res = seat >= 0 ? sm.release(seat) : err('NOT_SEATED');
      break;
    case 'play':
      res = sm.play(seat, (msg.cards || []).map(Number), now);
      break;
    case 'pass':
      res = sm.pass(seat, now);
      break;
    case 'tick':
      sm.tick(now); // chưa tới hạn thì không đổi gì
      break;
    default:
      res = err('UNKNOWN');
  }
  const changed = !node || sm.version !== v0;
  return { changed, node: changed ? serialize(sm) : node, result: res };
}

// Đồng bộ online/offline của cả 4 slot theo danh sách uid đang có presence → pause / resume.
export function applyPresenceAll(node, { room, onlineUids, now }) {
  if (!node || isOutdated(node)) return { changed: false, node };
  const sm = hydrate(node, room);
  const v0 = sm.version;
  const on = new Set(onlineUids);
  // xử lý người rời trước, người vào sau để pause/resume đúng thứ tự
  sm.slots.forEach((s, i) => { if (s.online && !(s.token && on.has(s.token))) sm.setOnline(i, false, now); });
  sm.slots.forEach((s, i) => { if (!s.online && s.token && on.has(s.token)) sm.setOnline(i, true, now); });
  const changed = sm.version !== v0;
  return { changed, node: changed ? serialize(sm) : node };
}
