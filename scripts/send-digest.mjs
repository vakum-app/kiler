import { createRequire } from 'module';
import admin from 'firebase-admin';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

webpush.setVapidDetails(
  'mailto:kiler@zwilling-fresh-save.firebaseapp.com',
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

function normalizeDateStr(val) {
  if (!val) return null;
  if (typeof val?.toDate === 'function') {
    return val.toDate().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  }
  if (val instanceof Date) {
    return val.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  }
  const s = String(val).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function daysUntilIstanbul(expiryDate) {
  const norm = normalizeDateStr(expiryDate);
  if (!norm) return 999;
  const now = new Date(`${todayStr}T00:00:00+03:00`);
  const target = new Date(`${norm}T00:00:00+03:00`);
  return Math.round((target - now) / 86400000);
}
const cols = await db.listCollections();
console.log('Kök koleksiyonlar:', cols.map((c) => c.id));
const usersSnap = await db.collection('users').get();
console.log(`Tarih (TRT): ${todayStr} | Kullanıcı sayısı: ${usersSnap.size}`);

for (const userDoc of usersSnap.docs) {
  const subsSnap = await userDoc.ref.collection('pushSubscriptions').get();
  const itemsSnap = await userDoc.ref.collection('items').get();

  const items = itemsSnap.docs.map((d) => d.data());
  const expired = items.filter((i) => daysUntilIstanbul(i.expiryDate) <= 0);
  const soon = items.filter((i) => {
    const d = daysUntilIstanbul(i.expiryDate);
    return d > 0 && d <= 3;
  });

  console.log(
    `Kullanıcı ${userDoc.id}: abonelik=${subsSnap.size}, ürün=${items.length}, süresiDolmuş=${expired.length}, ≤3gün=${soon.length}`
  );

  if (subsSnap.empty || (expired.length === 0 && soon.length === 0)) continue;

  const parts = [];
  if (expired.length) parts.push(`${expired.length} süresi dolmuş`);
  if (soon.length) parts.push(`${soon.length} ürün ≤3 gün`);

  const names = [...expired, ...soon]
    .slice(0, 3)
    .map((i) => i.name)
    .filter(Boolean)
    .join(', ');

  const payload = JSON.stringify({
    title: 'Kiler Takip — 11:00 SKT Özeti',
    body: `${parts.join(', ')}: ${names}`,
    tag: `kiler-daily-${todayStr}`,
    url: '/kiler/',
  });

  for (const subDoc of subsSnap.docs) {
    const raw = subDoc.data();
    const subscription = raw?.endpoint ? raw : raw?.subscription;

    if (!subscription?.endpoint) {
      console.error('Geçersiz abonelik şeması:', userDoc.id, subDoc.id, Object.keys(raw || {}));
      continue;
    }

    try {
      const res = await webpush.sendNotification(subscription, payload);
      console.log('Push gönderildi:', userDoc.id, subDoc.id, 'status:', res?.statusCode);
    } catch (err) {
      console.error(
        'Push hatası:',
        userDoc.id,
        subDoc.id,
        'status:',
        err?.statusCode,
        'body:',
        err?.body || err?.message
      );
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await subDoc.ref.delete();
        console.log('Süresi dolmuş abonelik silindi:', subDoc.id);
      }
    }
  }
}

process.exit(0);
