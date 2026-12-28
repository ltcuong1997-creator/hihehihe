/* Kiểm thử Trợ lý Hí Hế bằng db + AI giả: node tro-ly/scripts/selftest.js */
const { createChiChat, badMessages, TOOLS } = require('../chichat');
let n = 0, bad = 0; const ok = (c, t) => { n++; if (!c) { bad++; console.log('  HỎNG ', t); } else console.log('  OK  ', t); };
class HttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
const mk = (o = {}) => {
  const sets = [], calls = [], data = { ops_config: { main: { tro: { cap: 5, model: o.model, ...o.tro } } }, ops_zquota: { 'tro-2026-12': o.q || {} } };
  const db = { collection: (c) => ({ doc: (d) => ({ get: async () => { const v = (data[c] || {})[d]; return { exists: !!v, data: () => v }; }, set: async (x) => { sets.push(x); } }) }) };
  const create = (beta) => async (p) => { calls.push({ ...p, beta }); if (o.err) throw o.err; return o.res || { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'text', text: 'Dạ' }], usage: { input_tokens: 1000, output_tokens: 50 } }; };
  const b = createChiChat({ db, FV: { increment: (v) => v, serverTimestamp: () => 0 }, HttpsError, log: { error() {} }, now: () => Date.parse('2026-12-23T03:00:00Z'), findEmp: async () => ('emp' in o ? o.emp : { id: 'E1', role: 'OM' }), getAiKey: () => ('key' in o ? o.key : 'k'), makeAiClient: () => ({ messages: { create: create(false) }, beta: { messages: { create: create(true) } } }) });
  return { b, sets, calls };
};
const U = (...c) => ({ role: 'user', content: c.map(x => (typeof x === 'string' ? { type: 'text', text: x } : x)) }), img = (d) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d } });
const R = (m, x) => ({ auth: { uid: 'u' }, data: { messages: m, ctx: 'Hôm nay', ...x } }), err = async (f) => { try { await f(); return ''; } catch (e) { return e.code; } };
(async () => {
  let t = mk(), r = await t.b.chiChat(R([U('tiền điện 1tr450')])), p = t.calls[0];
  ok(r.ok && r.stop === 'end_turn' && r.content[0].signature === 'abc', 'trả khối nguyên vẹn, giữ chữ ký suy nghĩ');
  ok(p.beta && p.fallbacks === 'default' && p.output_config.effort === 'high' && !('tool_choice' in p) && !('temperature' in p), 'tham số gọi đúng');
  const marks = JSON.stringify({ a: p.tools, b: p.system, c: p.cache_control }).split('"cache_control"').length - 1 + 1; ok(marks <= 4, 'không quá 4 mốc bộ nhớ đệm (' + marks + ')');
  ok(Math.abs(t.sets[0].usd - .005) < 1e-9 && t.sets[0].days['2026-12-23'] === 1, 'cộng tiền và lượt vào hạn mức');
  t = mk({ model: 'claude-haiku-5-5' }); await t.b.chiChat(R([U('a')])); ok(!t.calls[0].beta && !t.calls[0].fallbacks, 'Haiku gọi đường thường');
  t = mk(); r = await t.b.chiChat({ auth: {}, data: { ping: true } }); ok(r.ping && r.v >= 3 && !t.calls.length && !t.sets.length, 'hỏi thăm không tốn tiền');
  t = mk({ key: '' }); r = await t.b.chiChat({ auth: {}, data: { ping: true } }); ok(r.off && r.why === 'no_key', 'thiếu khoá thì báo tắt');
  t = mk({ q: { usd: 5 } }); r = await t.b.chiChat(R([U('a')])); ok(r.off && r.why === 'cap' && !t.calls.length, 'hết trần tháng thì không gọi AI');
  t = mk({ q: { days: { '2026-12-23': 600 } } }); r = await t.b.chiChat(R([U('a')])); ok(r.why === 'day', 'hết lượt ngày');
  ok(await err(() => mk().b.chiChat({ data: {} })) === 'unauthenticated', 'chưa đăng nhập thì chặn');
  t = mk({ emp: { id: 'E', role: 'AM' } }); r = await t.b.chiChat(R([U('a')])); ok(r.off && r.why === 'role' && !t.calls.length, 'mặc định quản lý khu vực không dùng AI');
  t = mk({ emp: { id: 'E9', role: 'AM' }, tro: { emps: ['E9'] } }); r = await t.b.chiChat(R([U('a')])); ok(r.ok, 'người được chọn riêng thì dùng được');
  t = mk({ tro: { roles: ['ADMIN'] } }); r = await t.b.chiChat(R([U('a')])); ok(r.why === 'role', 'bỏ tick vai trò thì chặn');
  t = mk({ tro: { on: false } }); r = await t.b.chiChat(R([U('a')])); ok(r.off && r.why === 'set' && !t.calls.length, 'tắt trong cài đặt thì không gọi AI');
  ok(await err(() => mk({ emp: { id: 'E', role: 'OM', active: false } }).b.chiChat(R([U('a')]))) === 'permission-denied', 'người đã nghỉ thì chặn');
  ok(await err(() => mk().b.chiChat(R([U('a')], { ctx: 'x'.repeat(60001) }))) === 'invalid-argument', 'bối cảnh quá dài thì chặn');
  const tr = { type: 'tool_result', tool_use_id: 't1', content: '{}' }, as = { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'hoi', input: {} }] };
  ok(!badMessages([U('a', img('QUJD')), as, U(tr, 'b')]), 'nhận ảnh, kết quả công cụ và chữ');
  ok(badMessages([as]) && badMessages([U('a'), as]) && badMessages([]) && badMessages([U(img('<x>'))]) && badMessages([U({ type: 'image', source: { type: 'url', url: 'http://x' } })]) && badMessages([U({ type: 'document' })]) && badMessages([{ role: 'system', content: [{ type: 'text', text: 'x' }] }]), 'chặn thứ tự sai, ảnh lạ, link ngoài, vai lạ');
  t = mk({ res: { stop_reason: 'refusal', content: [] } }); r = await t.b.chiChat(R([U('a')])); ok(!r.ok && !r.off && r.why === 'refusal', 'bị từ chối thì báo riêng');
  t = mk({ res: { stop_reason: 'max_tokens', content: [{ type: 'tool_use', id: 'x', name: 'hoi', input: {} }] } }); r = await t.b.chiChat(R([U('a')])); ok(!r.ok, 'bị cắt giữa chừng thì bỏ, không chạy công cụ dở');
  t = mk({ err: Object.assign(new Error('x'), { status: 401 }) }); r = await t.b.chiChat(R([U('a')])); ok(r.why === 'bad_key' && t.sets.length === 1, 'khoá sai báo rõ');
  ok(TOOLS.every(x => x.name && x.description && x.input_schema.type === 'object' && x.input_schema.required.every(k => x.input_schema.properties[k])), 'khai báo công cụ hợp lệ');
  ok(TOOLS.some(x => x.name === 'luc_so') && TOOLS.some(x => x.name === 'tra_so_ban') && TOOLS.some(x => x.name === 'lam_viec') && new Set(TOOLS.map(x => x.name)).size === TOOLS.length, 'có công cụ lục sổ, không trùng tên');
  console.log(bad ? '\n' + bad + '/' + n + ' ca HỎNG' : '\n' + n + ' ca kiểm thử đều qua.'); process.exit(bad ? 1 : 0);
})();
