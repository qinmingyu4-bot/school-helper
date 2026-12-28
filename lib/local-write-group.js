"use strict";
const trace = require("./request-trace");

const MAX_GROUP = 8;

// Adjacent, synchronous, opted-in changes may share one rename. Closing a
// group never waits to collect more work. An independent write is a barrier.
function acquire(store) {
  const writer = store.writer;
  if (writer.open?.store === store && writer.open.size < MAX_GROUP) return writer.open;
  const group = { store, size: 0, tail: writer.pending, next: null };
  writer.open = group;
  group.commit = writer.pending.then(async () => {
    if (writer.open === group) writer.open = null;
    await group.tail;
    if (group.next) await store.publish(group.next);
  });
  writer.pending = group.commit.catch(() => {});
  return group;
}

async function enqueue(store, mutator, options, queuedAt) {
  const group = acquire(store);
  group.size++;
  const before = group.tail;
  let advance;
  group.tail = new Promise(resolve => { advance = resolve; });
  // Wait in the caller's trace context. Completing a draft lets the next
  // operation start, but never lets its caller see an uncommitted result.
  await before;
  return trace.storage(async () => {
    let change, failure;
    try {
      change = await store.prepare(group.next || await store.load(), mutator, options);
      if (change.next) group.next = change.next;
    } catch (error) {
      failure = { error };
    } finally {
      advance();
    }
    // Conflicts and no-ops can depend on changes earlier in this group.
    await group.tail;
    if (change?.next) await store.waitForCommit(group.commit);
    else if (group.next) await group.commit;
    if (failure) throw failure.error;
    return change.result;
  }, queuedAt);
}

module.exports = { enqueue };
