/* =====================================================================
   ROBOT ĐƠN GIAO ĐI: đơn GrabFood / ShopeeFood đang mở trên KiotViet → màn hình cho tài xế
   ---------------------------------------------------------------------
   Khác sync.mjs (số bán, 20 phút một lần), robot này chạy liên tục, trong giờ bán cứ 15 giây hỏi KiotViet
   một lần: đơn nào của app giao hàng còn ở "Phiếu tạm" (Status 1). Đơn ra hoá đơn hoặc bị huỷ thì tự rời danh sách.
   CHỈ GET bên KiotViet. Ghi Firestore:
     ops_driver/{cơ sở}  { up: giờ ghi (ms), list: [{ id, c: 'grab'|'shopee'|'be'|'o', no: mã ngắn, t: giờ đặt (ms), n: số ly, it: [{ n, q, tp }] }] }
     ops_robot/orders    { run: lượt đang giữ quyền, hb, ok, err }
   App ghi trạng thái pha chế vào ops_drvst/{cơ sở}, robot chỉ dọn dấu của đơn đã rời danh sách.

   Mã ngắn: Grab lấy số GF-… (DeliveryDetail.DeliveryCode trong chi tiết đơn), ShopeeFood lấy 4 số cuối mã đơn.
   KHÔNG lưu tên khách, số điện thoại, địa chỉ, tiền, ghi chú. Repo CÔNG KHAI nên log chỉ in số đếm.

   Nối lượt: GitHub giới hạn mỗi lượt 6 tiếng. Lượt cũ gọi lượt mới rồi vẫn chạy tiếp tới khi thấy lượt mới đã
   giành quyền ở ops_robot/orders, nên màn hình không bị hở. Lượt theo lịch mà thấy có robot còn sống thì tự thoát.

   MODE=check  → in run=yes/no cho bước sau trong workflow
   DRY_RUN=1   → không đụng Firestore, chỉ in số đếm và dạng dữ liệu đã che · MAX_SEC=90 → dừng sớm
   ===================================================================== */
import { execFileSync } from 'child_process';
import { appendFileSync } from 'fs';
import { pathToFileURL } from 'url';

const env = (k, d) => (process.env[k] == null || process.env[k] === '' ? d : process.env[k]);
const on = (k) => ['1', 'true'].includes(String(env(k, '')));
const BASE = `https://fnb.kiotviet.vn/${env('KV_SHOP', 'hihecf')}`;
const BRANCH_MAP = JSON.parse(env('KV_BRANCH_MAP', '{"10249361":"B1"}'));
const DRY = on('DRY_RUN'), TAKE = on('TAKE'), RUN = env('GITHUB_RUN_ID', 'tay') + '-' + env('GITHUB_RUN_ATTEMPT', '1');
/* chỉ khi chạy thử: đọc đơn đã Hoàn thành để xem dạng mã lúc quán vắng */
const WANT = DRY && on('TRY_DONE') ? 3 : 1;
const EVERY = 15e3, BEAT = 30e3, ALIVE = 120e3, HAND_AT = +env('HAND_SEC', 18900) * 1e3, MAX = +env('MAX_SEC', 20100) * 1e3, KEEP_H = 6;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const zz = (ms) => new Promise(r => setTimeout(r, ms));
/* Đêm 0h45–5h40 giờ VN: quán nghỉ, robot ngưng hỏi KiotViet nhưng vẫn thức và vẫn nối lượt. Không tắt hẳn rồi chờ
   lịch hẹn sáng, vì GitHub hay bỏ lịch: sáng 27/12/2026 hẹn 5h42 mà 8h55 mới có lượt chạy. */
export const isNight = (t = Date.now()) => { const d = new Date(t + 7 * 3600e3), hm = d.getUTCHours() * 100 + d.getUTCMinutes(); return hm >= 45 && hm < 540; };

/* ---- Đổi đơn KiotViet ra dòng cho màn hình ---- */
const noAcc = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const chOf = (name) => { const n = noAcc(name); return /grab/.test(n) ? 'grab' : /shopee|^now\b|now ?food/.test(n) ? 'shopee' : /^be\b|be ?food/.test(n) ? 'be' : 'o'; };
export const shortNo = (c, code, dc) => {
  const g = String(dc || '').match(/\bGF[- ]?(\d{2,})\b/i);
  if (g) return 'GF-' + g[1];
  const s = String((c === 'grab' ? dc : '') || code || dc || '').replace(/[^0-9a-z]/gi, '');
  return s.slice(-4).toUpperCase() || '?';
};
export const itemsOf = (det) => {
  const D = Array.isArray(det) ? det : [], kid = {}, nm = (d) => String(d.ProductName || d.ProductSName || d.ProductCode || 'Món').slice(0, 80);
  D.forEach(d => { if (d.ToppingParentUuid) (kid[d.ToppingParentUuid] = kid[d.ToppingParentUuid] || []).push(nm(d)); });
  const up = new Set(D.map(d => d.Uuid));
  return D.filter(d => !d.ToppingParentUuid || !up.has(d.ToppingParentUuid)).slice(0, 40).map(d => { const tp = (kid[d.Uuid] || []).slice(0, 12); return { n: nm(d), q: +d.Quantity || 1, ...(tp.length ? { tp } : {}) }; });
};
export const rowOf = (o, dc) => { const c = chOf((o.SaleChannel || {}).Name), it = itemsOf(o.OrderDetails); return { id: String(o.Id), c, no: shortNo(c, o.Code, dc), t: +new Date(o.CreatedDate || o.PurchaseDate) || Date.now(), n: it.reduce((a, x) => a + x.q, 0), it }; };

/* ---- KiotViet ---- */
async function login(browser) {
  const user = env('KV_USER'), pass = env('KV_PASS');
  if (!user || !pass) throw new Error('Thiếu KV_USER / KV_PASS (GitHub Secrets)');
  const ctx = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1400, height: 900 } });
  try {
    const page = await ctx.newPage();
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.fill('#UserName', user); await page.fill('#Password', pass);
    await Promise.all([page.waitForURL(u => /\/man\/|\/sale/.test(String(u)), { timeout: 60000 }).catch(() => null), page.click('#btn-login')]);
    await page.waitForTimeout(2500);
    if (!/\/man\//.test(page.url())) throw new Error('Đăng nhập KiotViet không thành công: ' + page.url().split('?')[0]);
    log('Đã đăng nhập KiotViet');
    return page;
  } catch (e) { await ctx.close().catch(() => {}); throw e; }
}
/* Mọi đơn app giao hàng còn mở của một chi nhánh, kèm mã giao hàng cho những đơn chưa biết */
const readOpen = (page, bid, known) => page.evaluate(async ({ bid, known, from, want }) => {
  const get = async (u) => { const c = new AbortController(), h = setTimeout(() => c.abort(), 20000); try { const r = await fetch(u, { credentials: 'include', signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); if (!/json/.test(r.headers.get('content-type') || '')) throw new Error('KiotViet trả về trang đăng nhập'); return await r.json(); } finally { clearTimeout(h); } };
  const j = await get('/api/orders?format=json&Includes=' + encodeURIComponent('["OrderDetails","SaleChannel"]') + '&$top=100&$orderby=PurchaseDate%20desc&$inlinecount=allpages&$filter='
    + encodeURIComponent(`(BranchId eq ${bid} and Status eq ${want} and PurchaseDate ge datetime'${from}')`) + '&BranchIds=' + encodeURIComponent('[' + bid + ']'));
  if (!Array.isArray(j.Data)) throw new Error('KiotViet trả dữ liệu lạ');
  const D = j.Data.filter(o => o.PartnerOrderId && o.Status === want), dc = {}, sh = {};
  await Promise.all(D.filter(o => !known.includes(String(o.Id))).slice(0, 12).map(async o => {
    try { const x = await get('/api/orders/' + o.Id + '?format=json'), v = x.DeliveryDetail || {}; dc[o.Id] = String(v.DeliveryCode || ''); Object.entries(v).forEach(([k, w]) => { if (w != null && typeof w !== 'object') sh[k] = String(w).replace(/\d/g, '9').replace(/\p{L}/gu, 'a').slice(0, 24); }); } catch (e) { /* lượt sau hỏi lại */ }
  }));
  return { D: D.map(o => ({ Id: o.Id, Code: o.Code, CreatedDate: o.CreatedDate, PurchaseDate: o.PurchaseDate, SaleChannel: { Name: (o.SaleChannel || {}).Name }, OrderDetails: (o.OrderDetails || []).map(d => ({ Uuid: d.Uuid, ToppingParentUuid: d.ToppingParentUuid, ProductName: d.ProductName, ProductSName: d.ProductSName, ProductCode: d.ProductCode, Quantity: d.Quantity })) })), dc, sh };
}, { bid, known, want: WANT, from: new Date(Date.now() + 7 * 3600e3 - KEEP_H * 3600e3).toISOString().slice(0, 19) + '+07:00' });

/* ---- Firestore ---- */
export async function openStore() {
  const admin = (await import('firebase-admin')).default;
  if (!admin.apps.length) admin.initializeApp(process.env.FIRESTORE_EMULATOR_HOST ? { projectId: 'hihehihe' } : { credential: admin.credential.cert(JSON.parse(env('FIREBASE_SA', '{}'))) });
  const db = admin.firestore(), R = db.collection('ops_robot').doc('orders'), DEL = admin.firestore.FieldValue.delete();
  return {
    alive: async () => { const d = (await R.get()).data() || {}; return !!d.run && d.run !== RUN && Date.now() - (d.hb || 0) < ALIVE; },
    take: () => R.set({ run: RUN, hb: Date.now(), ok: true, err: '' }, { merge: true }),
    /* true = vẫn là lượt giữ quyền; đọc và ghi nhịp trong một giao dịch để hai lượt không giành nhau */
    beat: (x) => db.runTransaction(async t => { const d = (await t.get(R)).data() || {}; if (d.run && d.run !== RUN) return false; t.set(R, { run: RUN, hb: Date.now(), ...x }, { merge: true }); return true; }),
    put: (br, list) => db.collection('ops_driver').doc(br).set({ up: Date.now(), list }),
    sweep: async (br, ids) => { const ref = db.collection('ops_drvst').doc(br), d = (await ref.get()).data() || {}, old = Object.entries(d).filter(([k, v]) => !ids.has(k) && !(v && Date.now() - (v.a || 0) < 2 * 3600e3)).map(([k]) => k); if (old.length) await ref.set(Object.fromEntries(old.map(k => [k, DEL])), { merge: true }); return old.length; },
  };
}

export async function loop({ store, connect, read, hand, brs = Object.entries(BRANCH_MAP), max = MAX, every = EVERY, handAt = HAND_AT, night = isNight, wake = null, wakeEvery = 20 * 60e3 }) {
  const T0 = Date.now(), S = Object.fromEntries(brs.map(([, br]) => [br, { dc: {}, last: '', at: 0, n: 0 }]));
  let page = null, bad = 0, handed = false, beatAt = Date.now(), sweepAt = Date.now(), polls = 0, why = '', rest = false, wakeAt = 0;
  while (true) {
    const t0 = Date.now();
    if (t0 - T0 > max) { why = 'hết giờ'; break; }
    if (!handed && t0 - T0 > handAt) { handed = true; try { hand(); log('Đã gọi lượt nối tiếp, vẫn chạy tới khi lượt mới vào'); } catch (e) { log('Chưa gọi được lượt nối:', String(e.message).slice(0, 120)); handed = false; handAt += 6e4; } }
    const off = night();
    if (off !== rest) { rest = off; log(off ? 'Quán nghỉ, ngưng hỏi KiotViet tới sáng' : 'Vào giờ bán'); if (off) { bad = 0; if (page) { await page.context().close().catch(() => {}); page = null; } } }
    /* Robot số bán (kiotviet-sync.yml) nhờ lịch GitHub đánh thức mà lịch hay trễ, hay bỏ lượt. Robot này thức suốt nên ngó giùm: giờ bán mà bên đó không chạy thì gọi dậy */
    if (!off && wake && Date.now() - wakeAt > wakeEvery) { wakeAt = Date.now(); try { if (wake()) log('Robot số bán đang nghỉ, đã gọi dậy'); } catch (e) { log('Chưa ngó được robot số bán'); } }
    if (!off) try {
      if (!page) page = await connect();
      for (const [bid, br] of brs) {
        const s = S[br], r = await read(page, bid, Object.keys(s.dc)), dc = {};
        r.D.forEach(o => { const k = String(o.Id), v = r.dc[k] != null ? r.dc[k] : s.dc[k]; if (v || (v === '' && chOf((o.SaleChannel || {}).Name) !== 'grab')) dc[k] = v; });   /* đơn Grab chưa có số GF thì lượt sau hỏi lại */
        s.dc = dc;
        const list = r.D.map(o => rowOf(o, dc[o.Id])).sort((a, b) => a.t - b.t), j = JSON.stringify(list);
        /* ghi khi có đổi, còn không thì 30 giây một nhịp để màn hình biết robot còn sống */
        if (j !== s.last || Date.now() - s.at > BEAT - 2e3) { await store.put(br, list); if (list.length !== s.n) log(br, list.length, 'đơn đang mở'); s.last = j; s.at = Date.now(); s.n = list.length; }
        s.ids = new Set(list.map(x => x.id));
      }
      polls++; bad = 0;
    } catch (e) {
      bad++; log('Lỗi lần', bad + ':', String((e && e.message) || e).split('\n')[0].slice(0, 160));
      if (page && bad % 2 === 0) { await page.context().close().catch(() => {}); page = null; }
      if (bad >= 20) { await store.beat({ ok: false, err: 'KiotViet lỗi nhiều lần liền' }).catch(() => {}); throw new Error('Lỗi 20 lần liền, dừng để báo'); }
    }
    if (Date.now() - beatAt > 55e3) {
      beatAt = Date.now();
      try { if (!(await store.beat({ ok: bad === 0, err: bad ? 'Đang mất kết nối KiotViet' : '' }))) { why = 'lượt mới đã vào thay'; break; } } catch (e) { log('Chưa ghi được nhịp'); }
      if (!off && !bad && Date.now() - sweepAt > 6e5) { sweepAt = Date.now(); for (const [, br] of brs) await store.sweep(br, S[br].ids || new Set()).catch(() => {}); }
    }
    /* lỗi liên tiếp thì thưa dần, khỏi dồn dập đăng nhập làm KiotViet bật captcha */
    await zz(Math.max(1000, (bad > 1 ? Math.min(9e4, every * bad) : every) - (Date.now() - t0)));
  }
  log('Dừng:', why, '·', polls, 'lượt hỏi');
  return { why, polls, handed };
}

/* Trả true khi vừa gọi robot số bán dậy. Còn lượt đang chạy hoặc đang chờ thì thôi, không bao giờ gọi chồng */
export function wakeSync(run = (a) => execFileSync('gh', a, { stdio: 'pipe', timeout: 25000 }).toString()) {
  const repo = process.env.GITHUB_REPOSITORY, n = run(['api', 'repos/' + repo + '/actions/workflows/kiotviet-sync.yml/runs?per_page=20', '--jq', '[.workflow_runs[] | select(.status != "completed")] | length']).trim();
  if (n !== '0') return false;
  run(['workflow', 'run', 'kiotviet-sync.yml', '--repo', repo, '--ref', 'main', '-f', 'loop=true']); return true;
}

async function main() {
  if (env('MODE') === 'check') {
    const go = TAKE || !(await (await openStore()).alive());
    log(go ? 'Chưa có robot nào đang chạy, vào việc' : 'Đã có robot đang chạy, thôi'); if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'run=' + (go ? 'yes' : 'no') + '\n');
    return;
  }
  const { chromium } = await import('playwright'), browser = await chromium.launch({ headless: true });
  const dry = { alive: async () => false, take: async () => {}, beat: async () => true, sweep: async () => 0, put: async (br, l) => log('  (thử)', br, l.length, 'đơn ·', JSON.stringify(l.map(x => [x.c, x.no.replace(/\d/g, '9').replace(/[A-Z]/g, 'A'), Math.round((Date.now() - x.t) / 6e4) + 'p', x.n + ' ly', x.it.length + ' dòng', x.it.reduce((a, i) => a + (i.tp || []).length, 0) + ' topping']))) };
  try {
    const store = DRY ? dry : await openStore(); let shape = 0;
    await store.take();
    await loop({ store, connect: () => login(browser), read: async (p, b, k) => { const r = await readOpen(p, b, k); if (DRY && !shape && Object.keys(r.sh).length) { shape = 1; log('  dạng DeliveryDetail:', JSON.stringify(r.sh)); } return r; },
      hand: () => { if (DRY) return; execFileSync('gh', ['workflow', 'run', 'kiotviet-orders.yml', '--repo', process.env.GITHUB_REPOSITORY, '--ref', 'main', '-f', 'take=true'], { stdio: 'pipe' }); },
      wake: DRY ? null : wakeSync });
  } finally { await browser.close(); }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().then(() => process.exit(0)).catch(e => { console.error('LỖI:', String((e && e.message) || e).split('\n')[0]); process.exit(1); });
