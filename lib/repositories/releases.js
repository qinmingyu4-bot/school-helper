"use strict";



// Legacy marks are defaults. A concurrent explicit false must survive import.
async function localMarks(local, table, legacy) {
  const active = marks => Object.keys(marks).filter(id => marks[id]);
  const known = await local.read(state => state[table] || {});
  const missing = legacy.filter(id => !Object.hasOwn(known, id));
  if (!missing.length) return active(known);
  const result = await local.write(state => {
    const marks = state[table] ||= {};
    const defaults = missing.filter(id => !Object.hasOwn(marks, id));
    if (defaults.length) state[table] = { ...marks, ...Object.fromEntries(defaults.map(id => [id, true])) };
    return { ids: active(state[table]), changed: defaults.length > 0 };
  }, { batch: true, tables: [table], skipSave: result => !result.changed });
  return result.ids;
}

async function setLocalMark(local, table, id, value) {
  await local.write(state => {
    const marks = state[table] ||= {};
    if (Object.hasOwn(marks, id) && marks[id] === value) return false;
    state[table] = { ...marks, [id]: value };
    return true;
  }, { batch: true, tables: [table], skipSave: changed => !changed });
}

module.exports = {
  async acceptedReleaseRevisions(legacy = []) {
    if (this.dynamo) {
      const read = () => this.dynamo.query("RELEASE_ACCEPTANCE");
      let rows = await read();
      if (legacy.length) {
        const known = new Set(rows.map(row => row.revision));
        const missing = legacy.filter(revision => !known.has(revision));
        // A concurrent explicit decision must win over an imported beta mark.
        for (const revision of missing) {
          try {
            await this.dynamo.put("RELEASE_ACCEPTANCE", revision, "releaseAcceptance",
              { revision, accepted: true }, { createOnly: true });
          } catch (error) {
            if (error.code !== "ConditionalCheckFailedException") throw error;
          }
        }
        if (missing.length) rows = await read();
      }
      return rows.filter(row => row.accepted !== false).map(row => row.revision);
    }
    return localMarks(this.local, "releaseAcceptance", legacy);
  },

  async setReleaseAcceptance(revision, accepted) {
    // Keep an explicit uncheck so a legacy beta mark cannot resurrect it.
    if (this.dynamo) return this.dynamo.put("RELEASE_ACCEPTANCE", revision, "releaseAcceptance", { revision, accepted });
    await setLocalMark(this.local, "releaseAcceptance", revision, accepted);
  },

  async hiddenReleaseIds(legacy = []) {
    if (this.dynamo) {
      const read = () => this.dynamo.query("RELEASE_VISIBILITY");
      let rows = await read();
      const known = new Set(rows.map(row => row.id));
      const missing = legacy.filter(id => !known.has(id));
      for (const id of missing) {
        try {
          await this.dynamo.put("RELEASE_VISIBILITY", id, "releaseVisibility", { id, hidden: true }, { createOnly: true });
        } catch (error) {
          if (error.code !== "ConditionalCheckFailedException") throw error;
        }
      }
      if (missing.length) rows = await read();
      return rows.filter(row => row.hidden).map(row => row.id);
    }
    return localMarks(this.local, "releaseVisibility", legacy);
  },

  async setReleaseHidden(id, hidden) {
    // Keep explicit restores so a later beta import cannot hide the update again.
    if (this.dynamo) return this.dynamo.put("RELEASE_VISIBILITY", id, "releaseVisibility", { id, hidden });
    await setLocalMark(this.local, "releaseVisibility", id, hidden);
  },

  async getAcademicCalendar(key) {
    if (this.dynamo) return this.dynamo.get("ACADEMIC_CALENDAR", key, { consistent: true });
    return this.local.read((state) => state.academicCalendars?.[key] || null);
  },

  async putAcademicCalendar(key, calendar) {
    if (this.dynamo) return this.dynamo.put("ACADEMIC_CALENDAR", key, "academicCalendar", calendar);
    return this.local.write((state) => {
      state.academicCalendars ||= {};
      state.academicCalendars[key] = calendar;
    }, { batch: true, tables: ["academicCalendars"] });
  },
};
