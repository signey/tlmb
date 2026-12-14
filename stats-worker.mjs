// Luồng chấm chạy nền cho trang Thống kê: nhận danh sách ván, chấm bằng giải chính xác (bàn 2, 3, 4 người), gửi kết quả về dần.
import { evalGame } from './stats-eval.mjs?v=20261214c';

let stop = false;
self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'stop') { stop = true; return; }
  if (m.type !== 'run') return;
  stop = false;
  const { games, K, job } = m;
  for (let i = 0; i < games.length; i++) {
    if (stop) { self.postMessage({ type: 'stopped', job }); return; }
    let res = null, err = null;
    try { res = evalGame(games[i], { K, seed: i }); } catch (x) { err = String((x && x.message) || x); }
    self.postMessage({ type: 'one', job, i, n: games.length, id: games[i].id, res, err });
    await new Promise((r) => setTimeout(r, 0)); // nhường để nhận lệnh dừng
  }
  self.postMessage({ type: 'done', job });
};
