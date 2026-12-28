/* ===================== NHẮC ĐĂNG BÀI (trang Social) =====================
   Chạy mỗi 5 phút. Bài hẹn ở ops_social { st: 'w', at, by } tới giờ thì đẩy thông báo về máy của người hẹn.
   Đẩy xong ghi nat = mốc đã nhắc, người dùng dời giờ (at đổi) thì nhắc lại theo mốc mới.
   Lịch đăng cố định ở cfg.soc { days, time, by }: tới giờ mà hôm đó chưa có bài nào thì nhắc một lần. */
const VN = 7 * 3600e3, LATE = 12 * 3600e3;
function createNhac({ db, messaging, FV, now = () => Date.now(), log = console }) {
  async function push(empId, title, body) {
    const ref = db.collection('ops_employees').doc(String(empId || '-')), e = await ref.get(), tk = ((e.exists && e.data().fcmTokens) || []).filter(Boolean);
    if (!tk.length) return 0;
    const r = await messaging.sendEachForMulticast({ tokens: tk, data: { title, body, link: '/?mo=social' }, webpush: { headers: { Urgency: 'high', TTL: '3600' } } });
    const dead = tk.filter((_, i) => { const x = r.responses[i]; return x && !x.success && x.error && /registration-token-not-registered|invalid-registration-token/.test(x.error.code); });
    if (dead.length) await ref.set({ fcmTokens: FV.arrayRemove(...dead) }, { merge: true });
    if (!r.successCount && dead.length < tk.length) throw new Error('đẩy không được');
    return r.successCount;
  }
  async function tick() {
    const t = now(), out = { bai: 0, lich: 0 }, col = db.collection('ops_social');
    const W = (await col.where('st', '==', 'w').get()).docs.map(d => ({ ...d.data(), id: d.id }));
    for (const p of W) {
      const at = Date.parse(p.at); if (!(at <= t) || t - at > LATE || p.nat === p.at) continue;
      try { await push(p.by, 'Đến giờ đăng bài', String(p.text || 'Mở app để đăng lên Facebook').replace(/\s+/g, ' ').slice(0, 110)); await col.doc(p.id).set({ nat: p.at }, { merge: true }); out.bai++; } catch (e) { log.error('nhacBai: đẩy hỏng', { id: p.id, m: e && e.message }); }
    }
    const c = await db.collection('ops_config').doc('main').get(), s = (c.exists && c.data().soc) || {}, vn = new Date(t + VN), day = vn.toISOString().slice(0, 10), hm = /^(\d\d):(\d\d)$/.exec(s.time || '');
    if (s.by && hm && Array.isArray(s.days) && s.days.includes(vn.getUTCDay())) {
      const m = vn.getUTCHours() * 60 + vn.getUTCMinutes() - (+hm[1] * 60 + +hm[2]);
      if (m >= 0 && m < 120) {
        const nr = db.collection('ops_zquota').doc('soc'), n = await nr.get();
        if (!(n.exists && n.data().day === day) && (await col.where('day', '==', day).limit(1).get()).empty) { try { await push(s.by, 'Hôm nay chưa có bài đăng', 'Mở app, thả hình vào là có bài để đăng'); await nr.set({ day }, { merge: true }); out.lich++; } catch (e) { log.error('nhacBai: đẩy lịch hỏng', { m: e && e.message }); } }
      }
    }
    return out;
  }
  return { tick };
}
module.exports = { createNhac };
