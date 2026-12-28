/* Nhận thông báo đẩy khi app đang đóng.
   Tin từ tro-ly/nhacbai.js chỉ có phần data nên phải tự vẽ. Tin có sẵn "notification" (cầu nối Apps Script)
   thì thư viện Firebase đã tự hiện, vẽ thêm là thành hai thông báo. */
self.addEventListener('notificationclick', function (e) {
  var d = e.notification.data || {};
  if (!d.link) return;
  e.notification.close();
  e.waitUntil(clients.openWindow(d.link));
});
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey: 'AIzaSyBZdfj04M9n0y_OfNJLJgnOTgNeo2qepdM',
  authDomain: 'hihehihe.firebaseapp.com',
  projectId: 'hihehihe',
  storageBucket: 'hihehihe.firebasestorage.app',
  messagingSenderId: '27756157762',
  appId: '1:27756157762:web:1543442a5e1e50539406db'
});
firebase.messaging().onBackgroundMessage(function (p) {
  if (p.notification) return;
  var d = p.data || {};
  return self.registration.showNotification(d.title || 'Hí Hế', { body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: d.link || 'hihe', data: { link: d.link || '/' } });
});
