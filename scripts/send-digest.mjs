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

function daysUntilIstanbul(expiryDate) {
  if (!expiryDate) return 999;
  const now = new Date(`${todayStr}T00:00:00+03:00`);
  const target = new Date(`${expiryDate}T00:00:00+03:00`);
  return Math.round((target - now) / 86400000);
}

const usersSnap = await db.collection('users').get();

for (const userDoc of usersSnap.docs) {
  const subsSnap = await userDoc.ref.collection('pushSubscriptions').get();
  if (subsSnap.empty) continue;

  const itemsSnap = await userDoc.ref.collection('items').get();
  if (itemsSnap.empty) continue;

  const items = itemsSnap.docs.map((d) => d.data());
  const expired = items.filter((i) => daysUntilIstanbul(i.expiryDate) <= 0);
  const soon = items.filter((i) => {
    const d = daysUntilIstanbul(i.expiryDate);
    return d > 0 && d <= 3;
  });

  if (expired.length === 0 && soon.length === 0) continue;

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
    try {
      await webpush.sendNotification(subDoc.data(), payload);
    } catch (err) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await subDoc.ref.delete();
      } else {
        console.error('Push hatası:', userDoc.id, subDoc.id, err?.message);
      }
    }
  }
}

process.exit(0);
