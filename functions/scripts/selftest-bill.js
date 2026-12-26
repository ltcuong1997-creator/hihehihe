/* Kiểm thử readBill bằng db + AI giả: node functions/scripts/selftest-bill.js */
const { createBill, toBill } = require('../bill');
let n = 0, bad = 0; const ok = (c, t) => { n++; if (!c) { bad++; console.log('  HỎNG ', t); } else console.log('  OK  ', t); };
class HttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
const good = { la_hoa_don: true, nguoi_ban: 'Cửa hàng A', ma_so_thue: null, ky_hieu: null, so_hoa_don: '12', ngay: '2026-12-20', dong: [{ ten: 'Đường 1kg', don_vi: 'gói', so_luong: 2, don_gia: 26000, thanh_tien: 52000 }], tien_thue: null, tong_thanh_toan: 52000 };
const mk = (o = {}) => {
  const sets = [], calls = [], data = { ops_config: { main: { zalo: { aiCapUsd: 5 } } }, ops_zquota: { '2026-12': o.q || {} } };
  const db = { collection: (c) => ({ doc: (d) => ({ get: async () => { const v = (data[c] || {})[d]; return { exists: !!v, data: () => v }; }, set: async (x) => { sets.push(x); } }) }) };
  const res = (o.res || [{ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(good) }], usage: { input_tokens: 1000, output_tokens: 200 } }]).slice();
  const create = async (p) => { calls.push(p); const r = res.shift(); if (r instanceof Error) throw r; return r; };
  const b = createBill({ db, FV: { increment: (v) => v, serverTimestamp: () => 0 }, HttpsError, log: { error() {} }, now: () => Date.parse('2026-12-23T03:00:00Z'),
    findEmp: async () => ('emp' in o ? o.emp : { id: 'E1', role: 'OM' }), getAiKey: () => ('key' in o ? o.key : 'k'), makeAiClient: () => ({ messages: { create }, beta: { messages: { create } } }) });
  return { b, sets, calls };
};
const R = { auth: { uid: 'u' }, data: { imgs: ['QUJD'] } }, err = async (f) => { try { await f(); return ''; } catch (e) { return e.code; } };
(async () => {
  let t = mk(); let r = await t.b.readBill(R);
  ok(r.ok && r.bill.total === 52000 && r.bill.lines[0].q === 2 && r.bill.mst === '', 'đọc được hoá đơn, null thành rỗng');
  ok(t.calls[0].output_config.format.type === 'json_schema' && !('tool_choice' in t.calls[0]) && t.calls[0].messages[0].content[0].type === 'image', 'gửi ảnh trước chữ, có khuôn JSON');
  ok(t.sets[0].ai.usd > 0 && t.sets[0].bill['2026-12-23'] === 1, 'cộng tiền và lượt vào hạn mức tháng');
  ok(await err(() => mk().b.readBill({ data: R.data })) === 'unauthenticated', 'chưa đăng nhập thì chặn');
  ok(await err(() => mk({ emp: { id: 'E', role: 'NV' } }).b.readBill(R)) === 'permission-denied', 'nhân viên thường thì chặn');
  ok(await err(() => mk({ emp: null }).b.readBill(R)) === 'permission-denied', 'không có hồ sơ thì chặn');
  ok(await err(() => mk().b.readBill({ auth: {}, data: { imgs: ['<x>'] } })) === 'invalid-argument', 'dữ liệu ảnh sai thì chặn');
  t = mk({ key: '' }); r = await t.b.readBill(R); ok(r.off && !t.calls.length, 'thiếu khoá: báo tắt, không gọi AI');
  t = mk({ q: { ai: { usd: 5 } } }); r = await t.b.readBill(R); ok(r.off && r.why === 'cap' && !t.calls.length, 'hết trần tiền tháng: không gọi AI');
  t = mk({ res: [{ stop_reason: 'schema_enforcement_failed', content: [] }, { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(good) }] }] }); r = await t.b.readBill(R); ok(r.ok && t.calls.length === 2, 'sai khuôn: thử lại một lần');
  t = mk({ res: [{ stop_reason: 'refusal', content: [{ type: 'text', text: '{' }] }] }); r = await t.b.readBill(R); ok(!r.ok && !r.off && r.why === 'refusal', 'bị từ chối: bỏ kết quả');
  t = mk({ res: [new Error('x')] }); r = await t.b.readBill(R); ok(!r.ok && r.why === 'api_error' && t.sets.length === 1, 'lỗi mạng: trả về êm, vẫn ghi lượt');
  t = mk({ res: [{ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ...good, la_hoa_don: false }) }] }] }); r = await t.b.readBill(R); ok(!r.ok && r.why === 'not_bill', 'ảnh không phải hoá đơn');
  const x = toBill({ ...good, tong_thanh_toan: null, tien_thue: 4160 }); ok(x.total === 56160, 'thiếu tổng thì cộng dòng và thuế');
  console.log(bad ? '\n' + bad + '/' + n + ' ca HỎNG' : '\n' + n + ' ca kiểm thử đều qua.'); process.exit(bad ? 1 : 0);
})();
