const { isDeepStrictEqual } = require("node:util");

async function loadUserState(db, userId) {
  const [saved, entries] = await Promise.all([
    db.collection("user_tracker_settings").findOne({ _id: userId }),
    db.collection("user_daily_entries").find({ userId }).toArray()
  ]);
  if (!saved) return null;
  return {
    settings: saved.settings,
    days: Object.fromEntries(entries.map(entry => [entry.date, entry.data])),
    submitted: saved.submitted || {}
  };
}

async function saveUserState(db, userId, state, replaceAll) {
  const settingsCollection = db.collection("user_tracker_settings");
  const currentSettings = await settingsCollection.findOne({ _id: userId });
  const nextSettings = { settings: state.settings, submitted: state.submitted };
  if (!currentSettings || !isDeepStrictEqual(
    { settings: currentSettings.settings, submitted: currentSettings.submitted || {} },
    nextSettings
  )) {
    await settingsCollection.replaceOne(
      { _id: userId },
      { _id: userId, ...nextSettings, updatedAt: new Date() },
      { upsert: true }
    );
  }

  const entries = db.collection("user_daily_entries");
  const existing = await entries.find({ userId }).toArray();
  const existingByDate = new Map(existing.map(entry => [entry.date, entry.data]));
  const dates = Object.keys(state.days);
  const changedDates = dates.filter(date => !isDeepStrictEqual(existingByDate.get(date), state.days[date]));
  if (changedDates.length) {
    await entries.bulkWrite(changedDates.map(date => ({
      replaceOne: {
        filter: { _id: `${userId}:${date}` },
        replacement: { _id: `${userId}:${date}`, userId, date, data: state.days[date] },
        upsert: true
      }
    })), { ordered: true });
  }
  if (replaceAll) {
    const retainedDates = new Set(dates);
    const removedIds = existing.filter(entry => !retainedDates.has(entry.date)).map(entry => entry._id);
    if (removedIds.length) await entries.deleteMany({ _id: { $in: removedIds }, userId });
  }
}

module.exports = { loadUserState, saveUserState };
