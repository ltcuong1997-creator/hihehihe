/* ===================== MÁY CHỦ TRỢ LÝ AI TRONG APP =====================
   Tách hẳn khỏi functions/ (bot Zalo): không cần khoá Zalo nào, đẩy riêng bằng
     firebase deploy --only functions:tro-ly
   Hướng dẫn: HUONG-DAN-TRO-LY-AI.md. Khoá API chỉ nằm trong Secret Manager, KHÔNG BAO GIỜ commit (repo công khai). */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineSecret } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const admin = require('firebase-admin');
const { FieldValue } = require('firebase-admin/firestore');
const { createChiChat } = require('./chichat');
const { createNhac } = require('./nhacbai');

admin.initializeApp();
const db = admin.firestore(), KEY = defineSecret('ANTHROPIC_API_KEY');

/* Hồ sơ của người gọi: authUid trước, rồi email khớp nguyên văn (cùng cách với functions/index.js) */
async function findEmp(req) {
  const emp = db.collection('ops_employees'), mail = String((req.auth.token && req.auth.token.email) || '').trim();
  for (const [k, v] of [['authUid', req.auth.uid], ['email', mail]]) { if (!v) continue; const q = await emp.where(k, '==', v).limit(1).get(); if (!q.empty) return { id: q.docs[0].id, ...q.docs[0].data() }; }
  return null;
}
const chi = createChiChat({ db, FV: FieldValue, HttpsError, findEmp, log: logger, getAiKey: () => { try { return KEY.value(); } catch (e) { return ''; } } });
/* tin nhắn kèm ảnh hoá đơn nặng tới vài MB nên cần 512 MB bộ nhớ */
exports.chiChat = onCall({ region: 'asia-southeast1', cpu: 1, memory: '512MiB', secrets: [KEY], timeoutSeconds: 260, maxInstances: 5 }, (req) => chi.chiChat(req));
/* trang Social: tới giờ hẹn thì đẩy thông báo nhắc đăng bài */
const nhac = createNhac({ db, messaging: admin.messaging(), FV: FieldValue, log: logger });
exports.nhacBai = onSchedule({ region: 'asia-southeast1', schedule: '*/5 6-23 * * *', timeZone: 'Asia/Ho_Chi_Minh', cpu: 1, memory: '256MiB', retryCount: 0, timeoutSeconds: 60, maxInstances: 1 }, () => nhac.tick());
