// Luồng mô phỏng chạy nền cho trang Thống kê: nhận danh sách ván, chấm từng ván, gửi kết quả về dần.
import { simGame } from './stats-core.mjs?v=20261213a';

let stop = false;
self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'stop') { stop = true; return; }
  if (m.type !== 'run') return;
  stop = false;
  const { games, K, K2, job } = m;
  for (let i = 0; i < games.length; i++) {
    if (stop) { self.postMessage({ type: 'stopped', job }); return; }
    let res = null, err = null;
    try { res = simGame(games[i], K, K2); } catch (x) { err = String((x && x.message) || x); }
    self.postMessage({ type: 'one', job, i, n: games.length, id: games[i].id, res, err });
    if (i % 3 === 2) await new Promise((r) => setTimeout(r, 0)); // nhường để nhận lệnh dừng
  }
  self.postMessage({ type: 'done', job });
};
