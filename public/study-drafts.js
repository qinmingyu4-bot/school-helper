(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeStudyDrafts = factory();
})(globalThis, function () {
  "use strict";
  const prefix = "studybridge.studyDraft.v1.";
  const attached = row => Boolean(row?.files?.length || row?.references?.length);
  function create(owner, storage = () => window.sessionStorage) {
    const rows = new Map(), pending = new Map(), removed = new Set();
    let signedOut = false;
    function owns(key, course) {
      if (signedOut || !owner()) return false;
      try {
        const parts = JSON.parse(key);
        return Array.isArray(parts) && parts.length === 3 && parts.every(id => typeof id === "string" && id)
          && parts[0] === owner() && (!course || parts[1] === course);
      } catch { return false; }
    }
    function get(key) {
      if (!owns(key) || removed.has(key)) return;
      if (!rows.has(key)) {
        let row = {};
        try {
          const saved = JSON.parse(storage().getItem(prefix + key));
          if (typeof saved?.text === "string") {
            row = { text:saved.text, reselect:saved.files === true, unconfirmed:saved.sending === true };
          }
        } catch { /* In-memory editing still works with private storage disabled. */ }
        rows.set(key, row);
      }
      return rows.get(key);
    }
    function persist(key, row, sending = false) {
      const text = row.text || "", files = attached(row) || Boolean(row.reselect);
      try {
        if (text || files) storage().setItem(prefix + key, JSON.stringify({text, files, sending:sending || Boolean(row.unconfirmed)}));
        else storage().removeItem(prefix + key);
        row.unsaved = false;
      } catch {
        row.unsaved = Boolean(text || files);
        // Never restore a stale draft instead of a more recent edit after quota errors.
        try { storage().removeItem(prefix + key); } catch { /* unavailable */ }
      }
    }
    function set(key, next, edited = false) {
      if (!owns(key)) return;
      if (edited) removed.delete(key);
      const prev = get(key);
      if (!prev) return;
      if (attached(next)) next.reselect = false;
      if (edited) next.unconfirmed = false;
      rows.set(key, next);
      // Clearing the composer during submission is not a user edit.
      if (pending.has(key) && !edited && !next.text && !attached(next)) return;
      if (edited || prev.text !== next.text || attached(prev) !== attached(next) || prev.reselect !== next.reselect) {
        pending.delete(key);
        persist(key, next);
      }
    }
    function begin(key, text, files) {
      const row = get(key);
      if (!row) return;
      const ticket = { ...row, text, files };
      pending.set(key, ticket);
      persist(key, ticket, true);
      rows.set(key, {});
      return ticket;
    }
    function finish(key, ticket, accepted) {
      if (!ticket || !owns(key) || pending.get(key) !== ticket) return;
      pending.delete(key);
      const row = accepted ? {} : ticket;
      rows.set(key, row);
      persist(key, row);
      return !accepted;
    }
    function drop(key) {
      if (!owns(key)) return;
      removed.add(key);
      rows.delete(key);
      pending.delete(key);
      try { storage().removeItem(prefix + key); } catch { /* disabled */ }
    }
    function clear(course) {
      const keys = new Set(rows.keys());
      try {
        const store = storage();
        for (let n = 0; n < store.length; n++) {
          const k = store.key(n);
          if (k?.startsWith(prefix)) keys.add(k.slice(prefix.length));
        }
      } catch { /* still clear memory */ }
      for (const key of keys) if (owns(key, course)) drop(key);
      if (!course) {
        signedOut = true;
        rows.clear();
        pending.clear();
      }
    }
    return {get,set,begin,finish,delete:drop,clear};
  }
  return {create};
});
