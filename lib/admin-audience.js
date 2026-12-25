"use strict";

const DAY = 86400000;
const ONLINE_MS = 120000;
const beijingDay = time => new Date(time + 8 * 3600000).toISOString().slice(0, 10);

function audience(users, activity, now) {
  const counts = new Map();
  for (let i = 89; i >= 0; i--) counts.set(beijingDay(now - i * DAY), 0);
  const seen = new Map();
  for (const row of activity) {
    const t = Date.parse(row.lastSeenAt);
    if (t > now - ONLINE_MS && t <= now && t > (seen.get(row.userId) ?? -Infinity)) seen.set(row.userId, t);
  }
  const accounts = new Map(users.filter(u => u.id).map(u => [u.id, u]));
  const online = [];
  let undated = 0;
  for (const [id, user] of accounts) {
    const registered = Date.parse(user.createdAt);
    if (!Number.isFinite(registered) || registered > now) undated++;
    else {
      const day = beijingDay(registered);
      if (counts.has(day)) counts.set(day, counts.get(day) + 1);
    }
    if (seen.has(id)) online.push({ name: user.name || user.email, at: seen.get(id) });
  }
  online.sort((a, b) => b.at - a.at);
  const daily = Array.from(counts, ([day, count]) => ({ day, count }));
  return { now, total: accounts.size, onlineCount: online.length, online, daily, undated };
}

// Share a short snapshot across open administrator tabs. Never cache authentication.
function createAudienceReader(db) {
  let snapshot, pending;
  return async function read() {
    const now = Date.now();
    if (snapshot && now >= snapshot.now && now - snapshot.now < 10000 &&
        beijingDay(now) === beijingDay(snapshot.now)) return snapshot;
    if (!pending) {
      pending = Promise.all([db.listUsers(), db.listUserActivity()])
        .then(([users, activity]) => (snapshot = audience(users, activity, Date.now())))
        .finally(() => { pending = null; });
    }
    return pending;
  };
}
module.exports = { audience, createAudienceReader };
