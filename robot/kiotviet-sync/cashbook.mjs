/* =====================================================================
   ROBOT KIOTVIET → TẢI SỔ QUỸ (chạy tay, theo yêu cầu)
   ---------------------------------------------------------------------
   Đăng nhập web quản lý KiotViet F&B như người thật, đọc trang Sổ quỹ (mọi phiếu thu / chi, không chỉ
   hoá đơn bán hàng) trong khoảng ngày yêu cầu.
   MODE=discover : chỉ dò trang Sổ quỹ gọi API nào — log ĐƯỜNG DẪN + TÊN CỘT + SỐ DÒNG, không in tiền.
   MODE=catalog  : danh mục món + giá bán/giá vốn + phiếu nhập hàng (giá mua vào), mã hoá bằng PUBKEY rồi in bản mã ra log.
   MODE=export   : kéo toàn bộ phiếu trong FROM..TO, ghi CSV rồi MÃ HOÁ bằng khoá công khai PUBKEY
                   (RSA-OAEP bọc khoá AES-256-GCM). Repo CÔNG KHAI: file trên GitHub chỉ là bản mã,
                   chỉ ai giữ khoá riêng mới mở được. Không in số tiền ra log.
   ===================================================================== */
import { chromium } from 'playwright';
import crypto from 'crypto';
import fs from 'fs';

const env = (k, d) => (process.env[k] == null || process.env[k] === '' ? d : process.env[k]);
const SHOP = env('KV_SHOP', 'hihecf');
const BASE = `https://fnb.kiotviet.vn/${SHOP}`;
const MODE = env('MODE', 'discover');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function login(page) {
  const user = env('KV_USER'), pass = env('KV_PASS');
  if (!user || !pass) throw new Error('Thiếu KV_USER / KV_PASS');
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill('#UserName', user);
  await page.fill('#Password', pass);
  await Promise.all([
    page.waitForURL(u => /\/man\//.test(String(u)) || /\/sale/.test(String(u)), { timeout: 60000 }).catch(() => null),
    page.click('#btn-login'),
  ]);
  await page.waitForTimeout(2500);
  if (!/\/man\//.test(page.url())) throw new Error('Đăng nhập KiotViet không thành công: ' + page.url().split('?')[0]);
  log('Đã đăng nhập KiotViet');
}

/* Dò: mở các đường dẫn có thể là trang Sổ quỹ, ghi lại mọi lệnh gọi /api/ trả JSON */
async function discover(page) {
  const seen = [];
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//i.test(u) || !/json/.test(r.headers()['content-type'] || '')) return;
    try {
      const j = await r.json();
      const data = Array.isArray(j) ? j : (j.Data || j.data || null);
      const first = Array.isArray(data) && data.length ? data[0] : null;
      seen.push({ url: u.replace(BASE, ''), total: j.Total != null ? j.Total : (Array.isArray(data) ? data.length : '-'),
        top: Array.isArray(j) ? '(array)' : Object.keys(j).slice(0, 25).join(','), keys: first ? Object.keys(first).join(',') : '' });
    } catch (e) {}
  });
  for (const route of ['CashFlow', 'CashBook', 'Cashbook', 'CashFlows', 'Fund']) {
    const n0 = seen.length;
    await page.goto(BASE + '/man/#/' + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(7000);
    const title = ((await page.title().catch(() => '')) || '') + ' | ' + (((await page.textContent('h1, .page-title, .title-page').catch(() => '')) || '').trim().slice(0, 40));
    log('== route #/' + route, '→', page.url().replace(BASE, ''), '·', title, '·', seen.length - n0, 'lệnh API');
    seen.slice(n0).forEach(s => {
      if (/cash|fund|quy|payment|receipt|voucher/i.test(s.url)) log('   *', s.url.slice(0, 400), '| total', s.total, '| top', s.top, '| cột', s.keys.slice(0, 900));
      else log('    ', s.url.slice(0, 160));
    });
  }
}

/* MODE=catalog: danh mục món (giá bán, giá vốn KiotViet) + phiếu nhập hàng (giá mua vào) FROM..TO + nhà cung cấp.
   Toàn bộ dữ liệu MÃ HOÁ bằng PUBKEY rồi mới in ra log (repo công khai) — log chỉ có bản mã + số dòng. */
async function catalog(page) {
  if (!env('PUBKEY')) throw new Error('MODE=catalog cần PUBKEY');
  const seen = [];
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//i.test(u) || !/json/.test(r.headers()['content-type'] || '')) return;
    try { const j = await r.json(); seen.push({ url: u.replace(BASE, ''), j }); } catch (e) {}
  });
  /* Mở trang Nhập hàng để biết đường dẫn API thật của bản F&B */
  for (const route of ['PurchaseOrder', 'PurchaseOrders', 'Purchase']) {
    await page.goto(BASE + '/man/#/' + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(6000);
  }
  const from = env('FROM', ''), to = env('TO', '');
  const out = await page.evaluate(async ({ from, to }) => {
    const get = async (u) => { const r = await fetch(u, { credentials: 'include' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
    const res = { err: {} };
    const scal = (o) => { const x = {}; Object.entries(o || {}).forEach(([k, v]) => { if (v == null || typeof v !== 'object') x[k] = v; }); return x; };
    const all = async (base, max = 20000) => { let skip = 0, total = 0; const rows = []; do { const j = await get(base + (base.includes('?') ? '&' : '?') + '$top=100&$skip=' + skip + '&$inlinecount=allpages'); total = j.Total || 0; const d = j.Data || []; rows.push(...d); if (!d.length) break; skip += d.length; } while (skip < total && skip < max); return rows; };
    try { res.categories = ((await get('/api/categories?format=json')).Data || []).map(scal); } catch (e) { res.err.categories = String(e.message); }
    try { res.products = (await all('/api/products?format=json')).map(p => ({ ...scal(p), Units: (p.ProductUnits || p.Units || []).map(scal), Attr: (p.ProductAttributes || []).map(scal) })); } catch (e) { res.err.products = String(e.message); }
    try { res.suppliers = (await all('/api/suppliers?format=json', 2000)).map(scal); } catch (e) { res.err.suppliers = String(e.message); }
    const flt = from ? encodeURIComponent(`(PurchaseDate ge datetime'${from}T00:00:00+07:00' and PurchaseDate lt datetime'${to || from}T23:59:59+07:00')`) : '';
    for (const u of ['/api/purchaseorders?format=json&Includes=' + encodeURIComponent('["PurchaseOrderDetails","Supplier"]') + (flt ? '&$filter=' + flt : ''),
                     '/api/purchaseorder?format=json&Includes=' + encodeURIComponent('["PurchaseOrderDetails","Supplier"]') + (flt ? '&$filter=' + flt : '')]) {
      if (res.purchases) break;
      try { res.purchases = (await all(u, 5000)).map(v => ({ ...scal(v), Supplier: scal(v.Supplier), Details: (v.PurchaseOrderDetails || v.Details || []).map(scal) })); res.purchaseUrl = u; }
      catch (e) { res.err[u.slice(0, 40)] = String(e.message); }
    }
    return res;
  }, { from, to });
  out.sniff = seen.filter(s => /purchase|supplier|nhap/i.test(s.url)).map(s => ({ url: s.url, j: s.j }));
  log('Danh mục:', (out.products || []).length, 'món ·', (out.categories || []).length, 'nhóm ·', (out.suppliers || []).length, 'NCC ·', (out.purchases || []).length, 'phiếu nhập · API trang nhập hàng:', out.sniff.map(s => s.url.split('?')[0]).join(', ') || '(không thấy)', '· lỗi:', JSON.stringify(out.err));
  /* Mã hoá: AES-256-GCM cho dữ liệu (đã nén), RSA-OAEP-SHA256 bọc khoá AES */
  const pub = Buffer.from(env('PUBKEY'), 'base64').toString('utf8');
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const zlib = await import('zlib');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(zlib.gzipSync(Buffer.from(JSON.stringify(out)))), c.final()]);
  const pack = Buffer.from(JSON.stringify({ k: crypto.publicEncrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key).toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), d: data.toString('base64') })).toString('base64');
  const n = Math.ceil(pack.length / 8000);
  for (let i = 0; i < n; i++) console.log('ENC ' + String(i).padStart(4, '0') + '/' + n + ' ' + pack.slice(i * 8000, (i + 1) * 8000));
  log('Đã in', n, 'đoạn bản mã');
}

/* MODE=orders: DÒ xem đọc được đơn đang làm / đã xong của GrabFood, ShopeeFood không (cho màn hình tài xế).
   CHỈ GET, không mở trang Thu ngân hay Bếp (mở lên có thể tự xác nhận đơn), chỉ tải mã nguồn trang về tìm đường dẫn API.
   Repo công khai: chỉ in mã HTTP, tên trường, giá trị trường trạng thái và số đếm. Không in tên khách, món, tiền, ghi chú. */
async function orders(page) {
  await page.goto(BASE + '/man/#/DashBoard', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2000);
  const js = await page.evaluate(async (B) => {
    const out = {};
    for (const r of ['/sale/', '/kitchen/', '/man/']) {
      const o = out[r] = { st: 0, js: 0, api: {}, hub: {} };
      try {
        const h = await fetch(B + r, { credentials: 'include' }); o.st = h.status; const t = await h.text();
        const src = [...t.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(m => new URL(m[1], h.url).href).slice(0, 40);
        const all = [t]; await Promise.all(src.map(async u => { try { const x = await fetch(u); if (x.ok) { all.push(await x.text()); o.js++; } } catch (e) {} }));
        const T = all.join('\n');
        for (const m of T.matchAll(/["'`]([\w\-\/.${}]{3,90})["'`?]/g)) if (/\//.test(m[1]) && /order|kitchen|food|grab|spf|deliver|partner|cook/i.test(m[1]) && !/\.(html|js|css|png|svg|jpg|mp3)$/i.test(m[1])) o.api[m[1]] = 1;
        for (const m of T.matchAll(/(?:https?:|wss?:)\/\/[\w.\-]+(?:\/[\w\-]+){0,3}/g)) if (/hub|signal|realtime|socket|food|order|kitchen|fnb/i.test(m[0])) o.hub[m[0]] = 1;
      } catch (e) { o.err = String(e.message).slice(0, 120); }
      o.api = Object.keys(o.api).sort().slice(0, 160); o.hub = Object.keys(o.hub).slice(0, 40);
    }
    return out;
  }, BASE);
  for (const r in js) { const o = js[r]; log('== trang', r, 'HTTP', o.st, '·', o.js, 'file mã ·', o.err || ''); for (let i = 0; i < o.api.length; i += 8) log('   API', o.api.slice(i, i + 8).join('  ')); if (o.hub.length) log('   MÁY CHỦ', o.hub.join('  ')); }
  const bid = Object.keys(JSON.parse(env('KV_BRANCH_MAP', '{"10249361":"B1"}')))[0], q = '&$top=100&$inlinecount=allpages&BranchIds=' + encodeURIComponent('[' + bid + ']');
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), flt = '&$filter=' + encodeURIComponent(`(BranchId eq ${bid} and PurchaseDate ge datetime'${day}T00:00:00+07:00')`);
  const L = ['/api/invoices?format=json' + q + '&$orderby=PurchaseDate%20desc&Includes=' + encodeURIComponent('["InvoiceDetails","InvoiceDelivery","SaleChannel"]') + flt,
    '/api/orders?format=json' + q + '&$orderby=PurchaseDate%20desc&Includes=' + encodeURIComponent('["OrderDetails","SaleChannel"]') + flt, '/api/orders?format=json' + q, '/api/orders/active?format=json&branchId=' + bid,
    '/api/kitchens?format=json' + q, '/api/kitchen?format=json&branchId=' + bid, '/api/foodapp/orders?format=json' + q, '/api/salechannel?format=json&$top=200'];
  const res = await page.evaluate(async (L) => {
    const out = [], flat = (o, pre, acc) => { Object.entries(o || {}).forEach(([k, v]) => { if (v && typeof v === 'object') flat(Array.isArray(v) ? (v[0] && typeof v[0] === 'object' ? v[0] : {}) : v, pre + k + '.', acc); else acc[pre + k] = v; }); return acc; };
    for (const u of L) {
      const o = { u: u.split('?')[0] + (/filter/.test(u) ? ' (hôm nay)' : '') };
      try {
        const r = await fetch(u, { credentials: 'include' }); o.st = r.status;
        if (r.ok && /json/.test(r.headers.get('content-type') || '')) {
          const j = await r.json(), D = Array.isArray(j) ? j : (j.Data || j.data || []); o.n = D.length; o.total = j.Total; const K = {}, V = {};
          D.forEach(d => { const f = flat(d, '', {}), ch = 'kênh ' + (d.SaleChannelId || 0); Object.entries(f).forEach(([k, v]) => { K[k] = 1; const s = String(v); if (/status|state/i.test(k) && !/date|time|name$/i.test(k) && s.length <= 24) { const x = ch + ' · ' + k + '=' + s; V[x] = (V[x] || 0) + 1; } }); });
          o.keys = Object.keys(K).sort().join(','); o.val = V;
        }
      } catch (e) { o.err = String(e.message).slice(0, 100); }
      out.push(o);
    }
    return out;
  }, L);
  res.forEach(o => { log('== ', o.u, 'HTTP', o.st || o.err, '·', o.n == null ? '' : o.n + ' dòng', o.total == null ? '' : '/ ' + o.total); if (o.keys) log('   TRƯỜNG', o.keys.slice(0, 5000)); Object.entries(o.val || {}).sort((a, b) => b[1] - a[1]).slice(0, 40).forEach(([k, n]) => log('   ', k, '→', n)); });
}

/* MODE=orders2: đo đơn app nằm ở "Phiếu tạm" bao lâu, có mã đơn đối tác không, có dấu vết bếp không. Chỉ GET, chỉ in số đếm và phút. */
async function orders2(page) {
  await page.goto(BASE + '/man/#/DashBoard', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1500);
  const bid = Object.keys(JSON.parse(env('KV_BRANCH_MAP', '{"10249361":"B1"}')))[0], day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const r = await page.evaluate(async ({ bid, day }) => {
    const get = async (u) => { const x = await fetch(u, { credentials: 'include' }); if (!x.ok) throw new Error('HTTP ' + x.status); return x.json(); };
    const flt = '&$filter=' + encodeURIComponent(`(BranchId eq ${bid} and PurchaseDate ge datetime'${day}T00:00:00+07:00')`), B = '&BranchIds=' + encodeURIComponent('[' + bid + ']');
    const U = (skip, n) => '/api/orders?format=json&$top=' + n + '&$skip=' + skip + '&$orderby=PurchaseDate%20desc&$inlinecount=allpages&Includes=' + encodeURIComponent('["OrderDetails","SaleChannel"]') + flt + B;
    const out = { ch: {}, ex: {}, dex: {}, poll: [], ms: [], inv: '' }, all = [...(await get(U(0, 100))).Data, ...(await get(U(100, 100))).Data], t = (x) => x ? +new Date(x) : 0, T = {};
    const nm = (o) => (o.SaleChannel && o.SaleChannel.Name) || (o.TableId ? 'có bàn' : 'mang về');
    const keys = (v, acc, pre) => { try { const j = typeof v === 'string' ? JSON.parse(v) : v; if (j && typeof j === 'object') Object.entries(Array.isArray(j) ? (j[0] || {}) : j).forEach(([k, w]) => { if (/^[A-Za-z_]{1,40}$/.test(k)) { acc[pre + k] = (acc[pre + k] || 0) + 1; if (w && typeof w === 'object' && pre.length < 40) keys(w, acc, pre + k + '.'); } }); } catch (e) {} };
    all.forEach(o => {
      const c = out.ch[nm(o)] = out.ch[nm(o)] || { n: 0, tam: 0, doitac: 0, coBan: 0, ghiChu: 0, baoBep: 0, cp: [], ce: [], dm: [] };
      c.n++; if (o.Status === 1) c.tam++; if (o.PartnerOrderId) c.doitac++; if (o.TableId) c.coBan++; if (o.Description) c.ghiChu++;
      const D = o.OrderDetails || []; if (D.length && D.every(d => +d.NotifiedQty >= +d.Quantity)) c.baoBep++;
      c.cp.push((t(o.CreatedDate) - t(o.PurchaseDate)) / 6e4); c.ce.push((t(o.CreatedDate) - t(o.EntryDate)) / 6e4);
      if (D.length) c.dm.push((Math.max(...D.map(d => t(d.ModifiedDate) || t(d.CreatedDate))) - Math.min(...D.map(d => t(d.CreatedDate)))) / 6e4);
      keys(o.Extra, out.ex, ''); D.forEach(d => { if (d.Extra) keys(d.Extra, out.dex, ''); });
    });
    const q = (a) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? [0, .25, .5, .75, 1].map(p => b[Math.round(p * (b.length - 1))].toFixed(1)).join(' / ') : '-'; };
    Object.values(out.ch).forEach(c => { c.cp = q(c.cp); c.ce = q(c.ce); c.dm = q(c.dm); });
    try { const iv = (await get('/api/invoices?format=json&$top=100&$orderby=PurchaseDate%20desc&Includes=' + encodeURIComponent('["InvoiceDetails"]') + flt.replace(')%22', '') + B)).Data, O = {}; all.forEach(o => { O[o.Id] = O[o.Uuid] = o; }); const g = {}; iv.forEach(v => { const o = O[v.OrderId] || O[v.OrderUuid] || O[v.Uuid]; if (o) (g[nm(o)] = g[nm(o)] || []).push((t(v.CreatedDate) - Math.min(t(o.PurchaseDate), t(o.CreatedDate), t(o.EntryDate) || Infinity)) / 6e4); }); out.inv = Object.entries(g).map(([k, a]) => k + ' ' + a.length + ' đơn: ' + q(a)).join(' | ') + ' || trường: ' + Object.keys(iv[0] || {}).sort().join(','); } catch (e) { out.inv = String(e.message); }
    for (let i = 0; i < 5; i++) { const s0 = Date.now(), j = (await get(U(0, 60))).Data; out.ms.push(Date.now() - s0); const c = {}; j.filter(o => o.Status === 1).forEach(o => { const k = nm(o); (c[k] = c[k] || []).push(Math.round((Date.now() - t(o.CreatedDate)) / 6e4) + 'p'); T[o.Id] = 1; }); out.poll.push(JSON.stringify(c)); if (i < 4) await new Promise(z => setTimeout(z, 14000)); }
    out.seen = Object.keys(T).length; return out;
  }, { bid, day });
  log('Phút (nhỏ nhất / 25% / giữa / 75% / lớn nhất)');
  Object.entries(r.ch).forEach(([k, c]) => log('  ', k, JSON.stringify(c)));
  log('Trường trong Extra của đơn:', JSON.stringify(r.ex)); log('Trường trong Extra của món:', JSON.stringify(r.dex)); log('Đặt → ra hoá đơn:', r.inv);
  r.poll.forEach((x, i) => log('Đang mở lần', i + 1, x, r.ms[i] + 'ms'));
}

async function main() {
  if (!env('KV_USER')) { log('Chưa có KV_USER — bỏ qua'); return; }
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  try {
    await login(page);
    if (MODE === 'discover') await discover(page);
    else if (MODE === 'catalog') await catalog(page);
    else if (MODE === 'orders') await orders(page);
    else if (MODE === 'orders2') await orders2(page);
    else throw new Error('MODE chưa hỗ trợ: ' + MODE);
  } finally { await browser.close(); }
}
main().catch(e => { console.error('LỖI:', e.message); process.exit(1); });
