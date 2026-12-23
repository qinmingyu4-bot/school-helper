"use strict";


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
    const known = await this.local.read(state => state.releaseAcceptance || {});
    const missing = legacy.filter(revision => !Object.hasOwn(known, revision));
    if (!missing.length) return Object.keys(known).filter(revision => known[revision]);
    return this.local.write(state => {
      state.releaseAcceptance ||= {};
      for (const revision of missing) state.releaseAcceptance[revision] ??= true;
      return Object.keys(state.releaseAcceptance).filter(revision => state.releaseAcceptance[revision]);
    });
  },

  async setReleaseAcceptance(revision, accepted) {
    // Keep an explicit uncheck so a legacy beta mark cannot resurrect it.
    if (this.dynamo) return this.dynamo.put("RELEASE_ACCEPTANCE", revision, "releaseAcceptance", { revision, accepted });
    return this.local.write(state => {
      state.releaseAcceptance ||= {};
      state.releaseAcceptance[revision] = accepted;
    });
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
    const hiddenIds = marks => Object.keys(marks).filter(id => marks[id]);
    const known = await this.local.read(state => state.releaseVisibility || {});
    const missing = legacy.filter(id => !Object.hasOwn(known, id));
    if (!missing.length) return hiddenIds(known);
    return this.local.write(state => {
      const marks = new Map(Object.entries(state.releaseVisibility || {}));
      for (const id of missing) if (!marks.has(id)) marks.set(id, true);
      state.releaseVisibility = Object.fromEntries(marks);
      return hiddenIds(state.releaseVisibility);
    });
  },

  async setReleaseHidden(id, hidden) {
    // Keep explicit restores so a later beta import cannot hide the update again.
    if (this.dynamo) return this.dynamo.put("RELEASE_VISIBILITY", id, "releaseVisibility", { id, hidden });
    return this.local.write(state => {
      state.releaseVisibility = { ...state.releaseVisibility, [id]: hidden };
    });
  }
};
