/* ===================== PHIÊN CHAT CỦA TRANG TRỢ LÝ (28/12/2026, theo trang Trợ lý bên ZSpace) =====================
   Mỗi phiên là một document ops_zguard/chat_<mã nhân viên>_<mã phiên>: { chatOf, title, muc, at, j }. j = danh sách tin dạng
   chuỗi JSON (tin có thẻ lồng nhiều tầng, Firestore không nhận mảng lồng mảng). Đặt trong ops_zguard vì luật Firestore không cho
   trình duyệt nào đọc thẳng; app xem và ghi phiên qua chính hàm chiChat. Không lưu ảnh, không lưu suy nghĩ của AI. */
const MUC = ['duyet', 'tien', 'chi', 'nguoi', 'kho', 'khac'], MAX_J = 750000;
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

function createPhien({ db, FV, HttpsError, now }) {
  const col = db.collection('ops_zguard');
  const refOf = (emp, sid) => { if (!/^[a-z0-9]{8,24}$/.test(String(sid || ''))) throw new HttpsError('invalid-argument', 'Mã phiên không đúng'); return col.doc('chat_' + emp.id + '_' + sid); };
  const mine = (s, emp) => { const o = s.exists ? s.data() || {} : null; return o && o.chatOf === emp.id ? o : null; };
  return async (emp, d) => {
    if (d.list) {
      const q = await col.where('chatOf', '==', emp.id).select('chatOf', 'title', 'muc', 'at').get();
      return { ok: true, list: q.docs.map(x => ({ id: x.id.split('_').pop(), o: x.data() || {} })).filter(x => x.o.chatOf === emp.id)
        .map(x => ({ id: x.id, title: x.o.title || '', muc: MUC.includes(x.o.muc) ? x.o.muc : 'khac', at: Number(x.o.at) || 0 })).sort((a, b) => b.at - a.at).slice(0, 300) };
    }
    const ref = refOf(emp, d.open || d.luu || d.sua || d.del), t = now();
    if (d.luu) {
      if (typeof d.j !== 'string' || Buffer.byteLength(d.j) > MAX_J) throw new HttpsError('invalid-argument', 'Phiên quá dài');
      let L = null; try { L = JSON.parse(d.j); } catch (e) { /* báo lỗi ngay dưới */ } if (!Array.isArray(L)) throw new HttpsError('invalid-argument', 'Phiên không đúng dạng');
      return db.runTransaction(async (tx) => {
        const s = await tx.get(ref), o = mine(s, emp); if (s.exists && !o) throw new HttpsError('permission-denied', 'Phiên này không phải của bạn');
        if (!o && !d.moi) return { ok: true, gone: true }; /* đã xoá ở máy khác: không dựng lại */
        tx.set(ref, { chatOf: emp.id, title: clip(d.title, 80) || (o && o.title) || '', muc: MUC.includes(d.muc) ? d.muc : (o && o.muc) || 'khac', at: t, j: d.j }); return { ok: true, at: t };
      });
    }
    const o = mine(await ref.get(), emp);
    if (d.del) { if (o) await ref.delete(); return { ok: true }; }
    if (!o) return { ok: true, gone: true };
    if (d.sua) { const up = {}, ti = clip(d.title, 80); if (ti) up.title = ti; if (MUC.includes(d.muc)) up.muc = d.muc; if (Object.keys(up).length) await ref.set(up, { merge: true }); return { ok: true }; }
    return { ok: true, title: o.title || '', muc: o.muc || 'khac', at: Number(o.at) || 0, j: o.j || '[]' };
  };
}
module.exports = { createPhien, MUC };
