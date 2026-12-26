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

async function main() {
  if (!env('KV_USER')) { log('Chưa có KV_USER — bỏ qua'); return; }
  if (MODE === 'driver') { const { spawnSync } = await import('child_process'); process.exit(spawnSync('node', ['orders.mjs'], { stdio: 'inherit', env: { ...process.env, MODE: '', DRY_RUN: '1', TRY_DONE: '1', MAX_SEC: '40' } }).status); }
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  try {
    await login(page);
    if (MODE === 'discover') await discover(page);
    else if (MODE === 'catalog') await catalog(page);
    else throw new Error('MODE chưa hỗ trợ: ' + MODE);
  } finally { await browser.close(); }
}
main().catch(e => { console.error('LỖI:', e.message); process.exit(1); });
