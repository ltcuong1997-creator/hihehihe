/* =====================================================================
   ROBOT KIOTVIET → SỐ BÁN THEO MÓN + SỔ QUỸ (Hí Hế Hậu Giang)
   ---------------------------------------------------------------------
   KiotViet F&B của quán không mở API công khai, nên robot đăng nhập web quản lý như người thật
   (trình duyệt ẩn Playwright), rồi dùng CHÍNH phiên đó đọc hai thứ, chỉ đọc, không ghi gì bên KiotViet:
     · danh sách món   /api/products  → đổi ProductId ra mã SP
     · hóa đơn kèm chi tiết /api/invoices?Includes=["InvoiceDetails"] của từng ngày
   Cộng lại thành số lượng + doanh thu từng mã từng ngày, rồi ghi vào Firestore `ops_sales/{cơ sở}_{tháng}`
   theo kiểu "THAY THEO NGÀY": ngày nào có trong lần chạy thì thay số của ngày đó, ngày khác giữ nguyên
   — chạy mỗi giờ bao nhiêu lần cũng không cộng trùng. Cùng định dạng với tab Xuất bán của app
   (salesMergeDays trong index.html), nên tab Xuất sử dụng NVL / Hàng hóa đọc được ngay.

   Cùng lượt đọc đó robot lấy luôn SỔ QUỸ: phần thanh toán (Payments) của từng hóa đơn — tiền mặt hay
   chuyển khoản, số tiền, mã QR KOV… trong nội dung chuyển khoản — rồi ghi `ops_revenue/{cơ sở}_{ngày}`
   đúng định dạng RevImport của tab Doanh thu & Target (lines: c=mã, t=phút, a=tiền, m='c'|'b'), nên
   tab Doanh thu & Target và tab Đối soát doanh thu dùng được ngay, chỉ còn nạp sao kê. Ngày nào kế
   toán đã nạp file tay (src 'file') thì robot không đè, trừ khi bật REV_OVERWRITE=1.

   Chạy:  node sync.mjs                       → hôm nay (trước 2h sáng thì kéo cả hôm qua để chốt ngày)
          DATES=2026-09-23 node sync.mjs      → một ngày
          DATES=2026-09-01..2026-09-22 node sync.mjs
          DRY_RUN=1 ...                       → chỉ in ra, không ghi Firestore
          REV_OVERWRITE=1 ...                 → ghi đè cả ngày doanh thu đã nạp file tay
   Biến môi trường (GitHub Secrets): KV_SHOP, KV_USER, KV_PASS, FIREBASE_SA (JSON khoá service account),
   KV_BRANCH_MAP (JSON: mã chi nhánh KiotViet -> id cơ sở trong app, mặc định {"10249361":"B1"} = Hí Hế Hậu Giang).
   REPO CÔNG KHAI: log GitHub Actions ai cũng xem được, nên robot KHÔNG in số tiền — chỉ in số hóa đơn / số món.
   Muốn xem tiền khi chạy ở máy mình thì đặt SHOW_MONEY=1.
   ===================================================================== */
import { chromium } from 'playwright';
import admin from 'firebase-admin';

const env = (k, d) => (process.env[k] == null || process.env[k] === '' ? d : process.env[k]);
const SHOP = env('KV_SHOP', 'hihecf');
const BASE = `https://fnb.kiotviet.vn/${SHOP}`;
const DRY = !!env('DRY_RUN', '') && env('DRY_RUN', '') !== '0' && env('DRY_RUN', '') !== 'false';
const BRANCH_MAP = JSON.parse(env('KV_BRANCH_MAP', '{"10249361":"B1"}'));
const REV_OVER = ['1', 'true'].includes(env('REV_OVERWRITE', ''));
const SHOW_MONEY = ['1', 'true'].includes(env('SHOW_MONEY', ''));
const vnd = (n) => SHOW_MONEY ? Math.round(n).toLocaleString('vi-VN') + 'đ' : '***';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ---- Ngày theo giờ Việt Nam ---- */
const vnNow = () => new Date(Date.now() + 7 * 3600e3);
const vnToday = () => vnNow().toISOString().slice(0, 10);
const addDay = (d, n) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const datesToRun = () => {
  const s = env('DATES', '').trim();
  if (s) {
    const [a, b] = s.split('..').map(x => x.trim());
    const out = []; for (let d = a; d <= (b || a); d = addDay(d, 1)) out.push(d);
    return out;
  }
  const t = vnToday();
  /* TỰ VÁ (17/11/2026): GitHub bỏ / dời rất nhiều lượt chạy theo lịch (có ngày 34 lượt chỉ chạy 3), mà trước
     đây mỗi lượt chỉ kéo "hôm nay" -> lượt cuối của ngày rơi lúc 21h là mất luôn doanh thu 21h–24h, hôm sau
     không ai kéo lại. Nay lượt nào cũng kéo lại CẢ HÔM QUA (ghi kiểu thay theo ngày nên không cộng trùng),
     lượt trước 6h sáng kéo thêm hôm kia: chỉ cần 1 lượt bất kỳ hôm sau chạy được là ngày hôm trước đủ số. */
  return vnNow().getUTCHours() < 6 ? [addDay(t, -2), addDay(t, -1), t] : [addDay(t, -1), t];
};

/* ---- Đăng nhập KiotViet ---- */
async function login(page) {
  const user = env('KV_USER'), pass = env('KV_PASS');
  if (!user || !pass) throw new Error('Thiếu KV_USER / KV_PASS (GitHub Secrets)');
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill('#UserName', user);
  await page.fill('#Password', pass);
  await Promise.all([
    page.waitForURL(u => /\/man\//.test(String(u)) || /\/sale/.test(String(u)), { timeout: 60000 }).catch(() => null),
    page.click('#btn-login'),
  ]);
  await page.waitForTimeout(2500);
  const url = page.url();
  if (!/\/man\//.test(url)) {
    /* Còn đứng ở trang login: captcha, sai mật khẩu, hoặc KiotViet hỏi xác minh thiết bị */
    const cap = await page.$('#ShowCaptcha[value="True"], .captcha, [id*="aptcha"] img');
    const msg = ((await page.textContent('body').catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 300);
    throw new Error((cap ? 'KiotViet bắt nhập CAPTCHA — robot dừng, cần đăng nhập tay một lần. ' : 'Đăng nhập không thành công. ') + 'URL: ' + url.split('?')[0] + (SHOW_MONEY ? ' · ' + msg : ''));
  }
  log('Đã đăng nhập KiotViet', url);
}

/* ---- Đọc dữ liệu bằng phiên vừa đăng nhập (chạy trong trang, cùng cookie) ---- */
async function readKiot(page, dates, branchIds) {
  await page.goto(BASE + '/man/#/DashBoard', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2000);
  return page.evaluate(async ({ dates, branchIds }) => {
    const get = async (u) => {
      const r = await fetch(u, { credentials: 'include' });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u.slice(0, 80));
      return r.json();
    };
    const nd = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + 1)).toISOString().slice(0, 10); };
    const cats = await get('/api/categories?format=json');
    const cm = {}; (cats.Data || cats || []).forEach(c => { cm[c.Id] = c.Name; });
    /* Danh sách món: đọc HẾT các trang (trước chỉ đọc 1 trang 1000 món). Món đã ngừng bán / đã xoá thường
       không có trong danh sách này mà vẫn nằm trong hoá đơn cũ — những món đó tra riêng từng món bên dưới. */
    const prod = {}; const plist = [];
    const addP = (p) => {
      if (!p || p.Id == null || !p.Code) return false;
      plist.push({ id: +p.Id, code: p.Code, name: p.FullName || p.Name || p.Code, group: cm[p.CategoryId] || p.CategoryName || '', price: +p.BasePrice || 0, on: p.isActive !== false && p.IsActive !== false });
      prod[p.Id] = { code: p.Code, name: p.FullName || p.Name || p.Code, unit: p.Unit || '', group: cm[p.CategoryId] || p.CategoryName || '' };
      return true;
    };
    let pTotal = 0, pSkip = 0;
    do {
      const pr = await get('/api/products?format=json&$top=1000&$skip=' + pSkip + '&$inlinecount=allpages');
      pTotal = pr.Total || 0;
      const rows = pr.Data || [];
      rows.forEach(addP);
      if (!rows.length) break;
      pSkip += rows.length;
    } while (pSkip < pTotal && pSkip < 20000);
    const pDiag = { total: pTotal, got: Object.keys(prod).length, miss: {}, found: {} };
    const tried = {};
    /* Món có trong hoá đơn mà không có trong danh sách: tra riêng theo Id (đọc được cả món đã ngừng bán) */
    const resolveMissing = async (invs) => {
      const ids = [...new Set(invs.flatMap(v => (v.InvoiceDetails || []).map(x => x.ProductId)))]
        .filter(id => id != null && !prod[id] && !tried[id]);
      for (const id of ids) {
        tried[id] = 1;
        let ok = false;
        try { const p = await get('/api/products/' + id + '?format=json'); ok = addP(p && p.Id != null ? p : (p && p.Data) || null); if (ok) pDiag.found[id] = prod[id]; }
        catch (e) { pDiag.miss[id] = String(e.message || e).slice(0, 60); }
        /* Món đã xoá: thử đọc danh sách có kèm món ngừng bán / đã xoá */
        for (const u of ['/api/products?format=json&IncludeInactive=true&IncludeDeleted=true&$filter=' + encodeURIComponent('Id eq ' + id),
                         '/api/products?format=json&IsActive=false&$filter=' + encodeURIComponent('Id eq ' + id)]) {
          if (ok) break;
          try { const r = await get(u); const row = (r.Data || []).find(q => q.Id == id); ok = addP(row); if (ok) { pDiag.found[id] = prod[id]; delete pDiag.miss[id]; } }
          catch (e) { /* bỏ qua */ }
        }
        if (!ok && !pDiag.miss[id]) pDiag.miss[id] = 'không có mã trong kết quả';
      }
    };
    /* ---- KÊNH BÁN (nguồn doanh thu) ----
       Thu ngân chọn Kênh bán cho đơn Grab / ShopeeFood…; đơn thường để kênh mặc định, có bàn = tại chỗ,
       không bàn (tab Mang về) = mang về. Không rõ đường dẫn danh sách kênh của bản F&B nên thử lần lượt,
       đường nào trả được thì dùng; không được thì vẫn đọc tên kênh đính kèm trong hoá đơn nếu có. */
    const chName = {};
    for (const u of ['/api/salechannel?format=json&$top=200', '/api/salechannels?format=json&$top=200', '/api/SaleChannel/GetAll?format=json']) {
      try {
        const j = await get(u);
        const arr = Array.isArray(j) ? j : (j.Data || j.data || []);
        arr.forEach(c => { const id = c.Id != null ? c.Id : c.id; if (id != null) chName[id] = c.Name || c.name || ''; });
        if (arr.length) break;
      } catch (e) { /* thử đường kế tiếp */ }
    }
    const noAcc = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
    /* Phải khớp revChKey trong index.html */
    const chKey = (name, hasTable) => {
      const n = noAcc(name);
      if (/grab/.test(n)) return 'grab';
      /* KiotViet đặt tên kênh ShopeeFood là "Now" (tên cũ của ShopeeFood) */
      if (/shopee|now ?food|^now\b/.test(n)) return 'shopee';
      if (/be ?food|^be$/.test(n)) return 'be';
      if (/mang ve|mang di|take ?away/.test(n)) return 'take';
      if (/tai cho|tai quan|dine/.test(n)) return 'dine';
      if (n && !/truc tiep|ban le|mac dinh|^khac$/.test(n)) return 'o_' + n.replace(/[^a-z0-9]+/g, '').slice(0, 20);
      return hasTable ? 'dine' : 'take';
    };
    const invChannel = (v) => {
      const sc = v.SaleChannel || {};
      const id = v.SaleChannelId != null ? v.SaleChannelId : sc.Id;
      const name = sc.Name || v.SaleChannelName || (id != null ? chName[id] : '') || '';
      const tb = v.Table || v.Room || {};
      const hasTable = !!(v.TableId || v.RoomId || tb.Id || tb.Name || v.TableName || v.RoomName);
      const k = chKey(name, hasTable);
      return { k, name: name || (id ? 'Kênh #' + id : ''), hasTable, id };
    };
    const diag = { keys: null, ch: {}, chApi: Object.keys(chName).length };
    const out = [];
    /* Một dòng sổ quỹ cho mỗi lần thanh toán: khách trả nửa tiền mặt nửa chuyển khoản thành 2 dòng.
       Mã dòng ưu tiên mã QR KOV… trong nội dung thanh toán — sao kê ngân hàng ghi đúng mã này nên
       tab Đối soát ráp được; không có thì lấy mã hóa đơn, trùng mã trong hóa đơn thì thêm hậu tố. */
    /* m: 'c' tiền mặt · 'b' chuyển khoản/thẻ (đi đối soát sao kê) · 'w' ví điện tử (không về sao kê ngân hàng,
       trước đây gộp vào 'b' nên đối soát luôn lệch đúng bằng phần ví) · s: nguồn (kênh bán) */
    const payM = (x) => x === 'Cash' ? 'c' : (/wallet/i.test(String(x || '')) ? 'w' : 'b');
    const payLines = (v, s) => {
      const t = String(v.PurchaseDate || '').slice(11, 16).split(':').map(Number);
      const mins = (t[0] || 0) * 60 + (t[1] || 0);
      const pays = (v.Payments || []).filter(p => +p.Amount);
      if (!pays.length) return [{ c: v.Code || '', t: mins, a: +v.Total || 0, m: '', s }];
      const seen = {};
      return pays.map(p => {
        /* Mã QR đầu kỳ có dấu cách ("KOVQR Q3ALSM"), về sau viết liền ("KOVQR071TL9K2M V") */
        const kov = (String(p.Description || '').match(/KOVQR\s+[A-Z0-9]+|KOV[A-Z0-9]+/i) || [])[0];
        let c = kov || v.Code || '';
        seen[c] = (seen[c] || 0) + 1; if (seen[c] > 1) c += '-' + seen[c];
        return { c, t: mins, a: +p.Amount || 0, m: payM(p.Method), pm: p.Method, s };
      });
    };
    for (const bid of branchIds) {
      for (const d of dates) {
        const agg = {}; const book = []; const ch = {}, chN = {}, chL = {}; const vinv = []; const custs = {}; let skip = 0, total = 0, inv = 0, sum = 0, guests = 0, gInv = 0;
        do {
          const flt = `((BranchId eq ${bid}) and PurchaseDate ge datetime'${d}T00:00:00+07:00' and PurchaseDate lt datetime'${nd(d)}T00:00:00+07:00' and (Status eq 1 or Status eq 3))`;
          const u = '/api/invoices?format=json&Includes=' + encodeURIComponent('["InvoiceDetails","Payments"]') + '&$top=100&$skip=' + skip
            + '&$orderby=PurchaseDate%20desc&$inlinecount=allpages&$filter=' + encodeURIComponent(flt) + '&BranchIds=' + encodeURIComponent('[' + bid + ']');
          const j = await get(u);
          total = j.Total || 0;
          await resolveMissing(j.Data || []);
          (j.Data || []).forEach(v => {
            inv++; sum += +v.Total || 0;
            /* Khách có lưu trên KiotViet (thu ngân chọn khách lúc tính tiền) — đếm số người khác nhau trong ngày */
            const cu = v.CustomerId != null ? v.CustomerId : v.CustomerCode;
            if (cu != null && cu !== '' && cu !== 0) custs[String(cu)] = 1;
            /* Số khách của bill (thu ngân nhập "Số khách" trên KiotViet F&B) */
            const nc = +v.NumberCustomer || 0;
            if (nc > 0) { guests += nc; gInv++; }
            if (!diag.keys) diag.keys = Object.keys(v).sort().join(',');
            const c = invChannel(v);
            ch[c.k] = (ch[c.k] || 0) + (+v.Total || 0); chN[c.k] = (chN[c.k] || 0) + 1;
            if (c.k.startsWith('o_')) chL[c.k] = c.name;
            const dk = (c.name || '(mặc định)') + (c.hasTable ? ' · có bàn' : ' · không bàn') + ' → ' + c.k;
            diag.ch[dk] = (diag.ch[dk] || 0) + 1;
            book.push(...payLines(v, c.k));
            /* Voucher nhân viên: giữ lại phần có thể chứa MÃ VOUCHER (thanh toán, khuyến mãi, ghi chú) của
               hoá đơn có giảm giá / khuyến mãi / thanh toán khác tiền mặt-chuyển khoản-ví, để đối soát với
               mã app đã cấp. Không ghi ra log. */
            const odd = (v.Payments || []).some(p => !['Cash', 'Transfer', 'EWallet', 'Card'].includes(p.Method));
            if (+v.Discount > 0 || (v.InvoicePromotions || []).length || odd) {
              vinv.push({ c: v.Code || '', t: v.PurchaseDate || '', b: JSON.stringify([v.Payments || [], v.InvoicePromotions || [], v.Description || '', v.DiscountRatio || 0, v.Discount || 0]).toUpperCase() });
            }
            (v.InvoiceDetails || []).forEach(x => {
              /* Vẫn không tra được thì lấy tên/mã ngay trên dòng hoá đơn, chỉ khi không có gì mới để "Món #Id" */
              const p = prod[x.ProductId] || {
                code: x.ProductCode || ('ID' + x.ProductId),
                name: x.ProductName || x.ProductSName || x.ProductFullName || (x.Product && (x.Product.FullName || x.Product.Name)) || ('Món #' + x.ProductId),
                unit: x.Unit || (x.Product && x.Product.Unit) || '', group: (x.Product && cm[x.Product.CategoryId]) || '' };
              if (!prod[x.ProductId] && !diag.detKeys) diag.detKeys = Object.keys(x).sort().join(',');
              if (!prod[x.ProductId]) {
                /* Soát món không tra được: tên trên dòng hoá đơn + mã hoá đơn để chủ mở xem trên KiotViet (không in tiền) */
                const u = (diag.unk = diag.unk || {})[x.ProductId] || (diag.unk[x.ProductId] = { n: {}, inv: [], days: {}, q: 0, top: 0, ptp: 0 });
                /* KHÔNG in ghi chú (Note) — có tên khách, repo công khai */
                [x.ProductName, x.ProductSName].forEach(t => { if (t) u.n[String(t).slice(0, 60)] = 1; });
                (u.pr = u.pr || {})[+x.Price || 0] = 1;
                if (u.inv.length < 6 && v.Code) u.inv.push(v.Code + ' ' + String(v.PurchaseDate || '').slice(0, 16));
                u.days[d] = 1; u.q += +x.Quantity || 0; if (x.ToppingQty) u.top++; if (x.IsProcessedGoods) u.ptp++;
              }
              const o = agg[p.code] || (agg[p.code] = { ...p, qty: 0, amount: 0 });
              o.qty += +x.Quantity || 0; o.amount += +x.SubTotal || 0;
            });
          });
          skip += 100;
          await new Promise(r => setTimeout(r, 400));
        } while (skip < total);
        out.push({ kvBranch: String(bid), date: d, invoices: inv, cust: Object.keys(custs).length, guests, gInv, total, sum, book, ch, chN, chL, vinv, items: Object.values(agg) });
      }
    }
    diag.prod = pDiag;
    /* Gợi ý món: món trong danh sách CÙNG GIÁ bán với món không tra được + món có Id sát bên (tạo cùng đợt) — chỉ in tên */
    Object.entries(diag.unk || {}).forEach(([id, u]) => {
      const prs = Object.keys(u.pr || {}).map(Number);
      u.same = plist.filter(q => prs.includes(q.price)).map(q => q.name + ' [' + (q.group || '-') + (q.on ? '' : ', ngừng') + ']');
      const near = [...plist].sort((a, b) => Math.abs(a.id - id) - Math.abs(b.id - id)).slice(0, 6);
      u.near = near.map(q => q.name + ' [' + (q.group || '-') + '] Id' + q.id);
      u.np = prs.length;
    });
    return { out, diag, plist };
  }, { dates, branchIds });
}

/* ---- Gộp "thay theo ngày" — cùng thuật toán với salesMergeDays trong app ---- */
function mergeDays(old, g) {
  const dates = Object.keys(g.days);
  const items = JSON.parse(JSON.stringify((old || {}).items || {}));
  Object.keys(items).forEach(k => {
    const o = items[k];
    dates.forEach(dk => {
      if (o.d && o.d[dk] != null) { o.qty = (+o.qty || 0) - (+o.d[dk] || 0); delete o.d[dk]; }
      if (o.da && o.da[dk] != null) { o.amount = (+o.amount || 0) - (+o.da[dk] || 0); delete o.da[dk]; }
    });
    if (Math.abs(o.qty) < 1e-9 && !Object.keys(o.d || {}).length) delete items[k];
  });
  Object.keys(g.items).forEach(k => {
    const s = g.items[k];
    const o = items[k] || (items[k] = { name: s.name, unit: s.unit, group: s.group, qty: 0, amount: 0 });
    o.qty += s.qty; o.amount += s.amount;
    o.d = o.d || {}; Object.keys(s.d).forEach(dk => { o.d[dk] = (o.d[dk] || 0) + s.d[dk]; });
    o.da = o.da || {}; Object.keys(s.da).forEach(dk => { o.da[dk] = (o.da[dk] || 0) + s.da[dk]; });
  });
  const days = JSON.parse(JSON.stringify((old || {}).days || {}));
  dates.forEach(dk => { days[dk] = { ...g.days[dk] }; });
  return { items, days };
}

/* ---- Sổ quỹ → ops_revenue/{cơ sở}_{ngày}, cùng định dạng RevImport của app ---- */
function revenueDoc(r, now) {
  const bid = BRANCH_MAP[r.kvBranch];
  const cash = r.book.filter(l => l.m === 'c').reduce((a, l) => a + l.a, 0);
  const bank = r.book.filter(l => l.m === 'b').reduce((a, l) => a + l.a, 0);
  const wallet = r.book.filter(l => l.m === 'w').reduce((a, l) => a + l.a, 0);
  return {
    branchId: bid, date: r.date, amount: r.sum, invoices: r.invoices, cust: r.cust || 0,
    /* guests = tổng "Số khách" thu ngân nhập; gInv = số bill CÓ nhập số khách (để app biết số này phủ được bao nhiêu) */
    guests: r.guests || 0, gInv: r.gInv || 0, cash, bank, wallet,
    /* Nguồn doanh thu cả ngày (tính trên MỌI hoá đơn, không bị chặn 900 dòng như lines) */
    ch: r.ch, chN: r.chN, chL: r.chL,
    /* chặn 900 dòng/ngày như RevImport để doc không chạm giới hạn 1MB */
    lines: r.book.slice(0, 900).map(({ c, t, a, m, s }) => ({ c, t, a, m, s })),
    src: 'kv', at: now, by: 'robot-kiotviet',
  };
}
async function writeRevenue(db, raw, now) {
  let wrote = 0, kept = 0;
  for (const r of raw) {
    const bid = BRANCH_MAP[r.kvBranch];
    if (!bid) continue;
    const ref = db.collection('ops_revenue').doc(bid + '_' + r.date);
    const old = await ref.get();
    if (!REV_OVER && old.exists && old.data().src === 'file') { kept++; continue; }
    /* ngày chưa bán gì mà cũng chưa có bản ghi thì khỏi tạo doc rỗng */
    if (!r.invoices && !old.exists) continue;
    await ref.set(revenueDoc(r, now));
    wrote++;
  }
  log(`Sổ quỹ → ops_revenue: ghi ${wrote} ngày` + (kept ? `, giữ nguyên ${kept} ngày đã nạp file tay` : ''));
  return { wrote, kept };
}

async function main() {
  /* Chưa nhập GitHub Secrets thì bỏ qua êm, không báo đỏ mỗi giờ trong lúc chờ cấu hình */
  if (!env('KV_USER') && !env('KV_PASS') && !env('FIREBASE_SA')) {
    log('Chưa cấu hình KV_USER / KV_PASS / FIREBASE_SA trong GitHub Secrets — bỏ qua lần chạy này.');
    return;
  }
  const dates = datesToRun();
  const kvBranches = Object.keys(BRANCH_MAP);
  log('Ngày cần kéo:', dates.join(', '), '· chi nhánh KiotViet:', kvBranches.join(', '), DRY ? '· DRY RUN' : '');

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const page = await ctx.newPage();
  let raw, plist = [];
  try {
    await login(page);
    const rk = await readKiot(page, dates, kvBranches);
    raw = rk.out; plist = rk.plist || [];
    /* Chẩn đoán nguồn đơn — chỉ in tên trường và SỐ hoá đơn mỗi kênh, không in tiền (repo công khai) */
    log('Trường của hoá đơn KiotViet:', rk.diag.keys || '(không có hoá đơn)');
    log('Danh sách kênh bán đọc được:', rk.diag.chApi, 'kênh');
    Object.entries(rk.diag.ch).forEach(([k, n]) => log('  nguồn:', k, '·', n, 'hoá đơn'));
    const pd = rk.diag.prod || {};
    log('Danh sách món KiotViet:', pd.got, '/', pd.total, 'món' + (Object.keys(pd.miss || {}).length ? ' · tra riêng không được: ' + Object.entries(pd.miss).map(([k, v]) => k + ' (' + v + ')').join(', ') : ''));
    Object.entries(pd.found || {}).forEach(([k, v]) => log('  món ngoài danh sách, tra riêng được: ID' + k + ' → mã ' + v.code + ' · ' + v.name + ' · nhóm ' + (v.group || '(không nhóm)') + (v.unit ? ' · ĐVT ' + v.unit : '')));
    Object.entries(rk.diag.unk || {}).forEach(([k, u]) => { log('  soát ID' + k + ': tên trên hoá đơn [' + Object.keys(u.n).join(' | ') + '] · ' + u.q + ' phần · ngày ' + Object.keys(u.days).join(',') + (u.top ? ' · ' + u.top + ' dòng có topping' : '') + (u.ptp ? ' · hàng chế biến' : '') + ' · HĐ: ' + u.inv.join(', '));
      log('    cùng giá bán (' + (u.np || 0) + ' mức giá): ' + ((u.same || []).join(' ; ') || '(không có món nào)'));
      log('    món có Id sát bên: ' + (u.near || []).join(' ; '));
    });
    if (rk.diag.detKeys) log('Trường của dòng hoá đơn (món không tra được):', rk.diag.detKeys);
    rk.out.forEach(r => log('  số khách ' + r.date + ' · KV ' + r.kvBranch + ': ' + r.gInv + '/' + r.invoices + ' bill có nhập, tổng ' + r.guests + ' khách'));
  } catch (e) {
    await page.screenshot({ path: 'loi-kiotviet.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }

  /* Gom theo cơ sở app + tháng */
  const G = {};
  raw.forEach(r => {
    const bid = BRANCH_MAP[r.kvBranch];
    const ym = r.date.slice(0, 7);
    const g = G[bid + '|' + ym] || (G[bid + '|' + ym] = { bid, ym, items: {}, days: {}, rows: 0 });
    const day = g.days[r.date] = { qty: 0, amount: 0 };   /* ngày không bán gì vẫn phải ghi 0 để xoá số cũ */
    r.items.forEach(x => {
      const o = g.items[x.code] || (g.items[x.code] = { name: x.name, unit: x.unit, group: x.group, qty: 0, amount: 0, d: {}, da: {} });
      o.qty += x.qty; o.amount += x.amount;
      o.d[r.date] = (o.d[r.date] || 0) + x.qty; o.da[r.date] = (o.da[r.date] || 0) + x.amount;
      day.qty += x.qty; day.amount += x.amount; g.rows++;
    });
    const pm = {}; r.book.forEach(l => { const k = l.pm || '(chưa trả)'; pm[k] = (pm[k] || 0) + l.a; });
    /* Không in số tiền (repo công khai) — chỉ số hóa đơn, số món, và CÓ những hình thức thanh toán nào */
    log(`  ${r.date} · KV ${r.kvBranch} → ${bid}: ${r.invoices}/${r.total} hóa đơn, ${Math.round(day.qty)} món, ${vnd(day.amount)}`
      + ` · sổ quỹ ${vnd(r.sum)} · ` + (SHOW_MONEY ? JSON.stringify(pm) : Object.keys(pm).join(', ')));
    if (r.invoices !== r.total) throw new Error('Đọc thiếu hóa đơn ngày ' + r.date);
  });
  const unknown = raw.flatMap(r => r.items.filter(x => x.code.startsWith('ID')).map(x => x.code));
  if (unknown.length) log('⚠ Món không tìm thấy mã:', [...new Set(unknown)].join(', '));

  if (DRY) { log('DRY RUN — không ghi Firestore'); return; }

  const sa = env('FIREBASE_SA');
  if (!sa) throw new Error('Thiếu FIREBASE_SA (GitHub Secret: JSON khoá service account Firebase)');
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
  const db = admin.firestore();
  const now = new Date().toISOString();
  const rev = await writeRevenue(db, raw, now);
  for (const g of Object.values(G)) {
    const id = g.bid + '_' + g.ym;
    const ref = db.collection('ops_sales').doc(id);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const old = snap.exists ? snap.data() : null;
      const { items, days } = mergeDays(old, g);
      tx.set(ref, {
        id, branchId: g.bid, ym: g.ym, items, days,
        rows: Object.keys(items).length,
        upAt: now, upBy: 'robot-kiotviet', upName: 'Robot KiotViet',
      });
    });
    log('Đã ghi ops_sales/' + id);
  }
  const vc = await reconcileVouchers(db, raw).catch(e => { log('⚠ Đối soát voucher lỗi:', e.message); return null; });
  const px = await fillRecipePrices(db, plist, now).catch(e => { log('⚠ Điền giá bán món lỗi:', e.message); return null; });
  /* Nhịp tim: app đọc để biết robot chạy lần cuối lúc nào, có lỗi gì không */
  await db.collection('ops_robot').doc('kiotviet').set({
    ok: true, at: now, dates, err: '',
    qty: raw.reduce((a, r) => a + r.items.reduce((s, x) => s + x.qty, 0), 0),
    invoices: raw.reduce((a, r) => a + r.invoices, 0),
    rev, vc, px,
  });
}

/* ---- ĐIỀN GIÁ BÁN CHO CÔNG THỨC ----
   Món trong app (ops_recipes, không phải BTP) đã gắn mã KiotViet mà CHƯA có giá bán → lấy giá bán gốc
   (BasePrice) của đúng mã đó trên KiotViet. Món đã có giá thì KHÔNG đụng (giá người dùng tự sửa giữ nguyên).
   Chỉ ghi trường price (merge). Log chỉ in SỐ món, không in giá (repo công khai). */
async function fillRecipePrices(db, plist, now) {
  if (!plist.length) return null;
  const kv = {};
  plist.forEach(q => { const k = String(q.code || '').trim().toUpperCase(); if (k && q.price > 0 && !kv[k]) kv[k] = q.price; });
  const snap = await db.collection('ops_recipes').get();
  let filled = 0, noKv = 0, missing = 0;
  const batch = db.batch();
  snap.docs.forEach(d => {
    const r = d.data() || {};
    if (r.kind === 'btp' || +r.price > 0) return;
    const k = String(r.kvCode || '').trim().toUpperCase();
    if (!k) { noKv++; return; }
    if (!kv[k]) { missing++; return; }
    batch.set(d.ref, { price: kv[k], priceSrc: 'kiotviet', priceAt: now }, { merge: true });
    filled++;
  });
  if (filled) await batch.commit();
  log('Giá bán món: điền ' + filled + ' món từ KiotViet' + (missing ? ' · ' + missing + ' món có mã nhưng KiotViet không có giá' : '') + (noKv ? ' · ' + noKv + ' món chưa gắn mã KiotViet' : ''));
  return { filled, missing, noKv };
}

/* ---- ĐỐI SOÁT VOUCHER NHÂN VIÊN ----
   Lượt đã được thu ngân xác minh (ops_vreq status 'ok') giữ poolId; mã thật nằm trong ops_vpool (khoá ở
   luật Firestore, robot dùng quyền admin nên đọc được). Tìm mã đó trong các hoá đơn có giảm giá /
   khuyến mãi / thanh toán lạ của đúng ngày (hoặc ngày hôm sau, ca đêm) → ghi invCode/invAt vào lượt.
   Mã trong kho CHƯA cấp mà lại xuất hiện trên hoá đơn → ghi strayInv vào mã đó để quản lý soi.
   Chỉ in SỐ LƯỢNG ra log (repo công khai). */
async function reconcileVouchers(db, raw) {
  const inv = raw.flatMap(r => (r.vinv || []).map(x => ({ ...x, date: r.date })));
  const dates = [...new Set(raw.map(r => r.date))];
  if (!dates.length) return null;
  const yms = [...new Set(dates.map(d => d.slice(0, 7)))];
  const reqs = [];
  for (const ym of yms) {
    const s = await db.collection('ops_vreq').where('ym', '==', ym).where('status', '==', 'ok').get();
    s.docs.forEach(d => reqs.push(d.data()));
  }
  const pool = await db.collection('ops_vpool').get();
  const P = {}; pool.docs.forEach(d => { P[d.id] = d.data(); });
  let matched = 0, open = 0, stray = 0;
  for (const r of reqs) {
    if (r.invCode || !r.poolId || !P[r.poolId]) continue;
    const day = String(r.okAt || '').slice(0, 10), next = addDay(day, 1);
    if (!dates.includes(day) && !dates.includes(next)) continue;
    const code = String(P[r.poolId].code || '').toUpperCase();
    const hit = code.length >= 4 && inv.find(x => (x.date === day || x.date === next) && x.b.includes(code));
    if (hit) { await db.collection('ops_vreq').doc(r.id).set({ invCode: hit.c, invAt: hit.t, invBy: 'robot-kiotviet' }, { merge: true }); matched++; }
    else open++;
  }
  for (const [id, p] of Object.entries(P)) {
    if (p.used || p.strayInv) continue;
    const code = String(p.code || '').toUpperCase();
    const hit = code.length >= 4 && inv.find(x => x.b.includes(code));
    if (hit) { await db.collection('ops_vpool').doc(id).set({ strayInv: hit.c, strayAt: hit.t }, { merge: true }); stray++; }
  }
  log(`Đối soát voucher nhân viên: ${inv.length} hoá đơn có giảm/khuyến mãi · ghép được ${matched} lượt · ${open} lượt chưa thấy hoá đơn · ${stray} mã chưa cấp mà đã xuất hiện trên hoá đơn`);
  return { matched, open, stray };
}

main().catch(async (e) => {
  console.error('LỖI:', e && e.message ? e.message : e);
  try {
    const sa = env('FIREBASE_SA');
    if (sa && !DRY) {
      if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
      await admin.firestore().collection('ops_robot').doc('kiotviet').set(
        { ok: false, at: new Date().toISOString(), err: String((e && e.message) || e).slice(0, 500) }, { merge: true });
    }
  } catch (_) { /* ghi nhịp tim lỗi không được thì thôi, GitHub vẫn báo đỏ */ }
  process.exit(1);
});
