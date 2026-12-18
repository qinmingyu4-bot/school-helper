"use strict";
// For an already-authorized, in-process operator only. No auto-start, routes,
// files, logs or signals. Grant only the returned capability to a reader.
// The caller owns the AbortController and must bind it to operator disconnect.
const { performance } = require("node:perf_hooks");
const { addAbortListener } = require("node:events");
const observer = require("../lib/performance-observation");
const minute = 60000, halfHour = 30 * minute;

function openSlot({ start, sampleRate, signal }) {
  const lead = start - Date.now();
  if (!(signal instanceof AbortSignal) || signal.aborted || !Number.isSafeInteger(start) ||
      start % halfHour || lead < 0 || lead > 25 * minute || !Number.isFinite(sampleRate)) {
    throw Error("Invalid slot or missing operator");
  }
  // Limit the entire session to 60 minutes including lead and drain time.
  const expires = start + halfHour + 5 * minute;
  const controller = observer.start({ minutes: Math.ceil(lead / minute) + 35, sampleRate });
  let disposed = false, timer, subscription;
  function close() {
    if (disposed) return;
    disposed = true;
    controller.stop();
    clearTimeout(timer);
    subscription?.[Symbol.dispose]();
  }
  try {
    subscription = addAbortListener(signal, close);
    timer = setTimeout(close, Math.max(0, expires - Date.now()));
    timer.unref();
    if (signal.aborted || Date.now() > start) throw Error("Missed slot");
  } catch (error) {
    close();
    throw error;
  }
  return Object.freeze({
    read() {
      if (disposed) return null;
      if (signal.aborted || controller.reason || Date.now() >= expires) {
        close();
        return null;
      }
      if (Date.now() < start + halfHour) return null;
      // One attempt after the window closes. On pending work, loss or a slow
      // read, discard the slot; never retry a partial read in a request loop.
      try {
        const before = performance.now();
        const summary = controller.takeClosed(start);
        const elapsed = performance.now() - before;
        if (!(elapsed >= 0 && elapsed <= 5) || signal.aborted || Date.now() >= expires) return null;
        return summary;
      } finally { close(); }
    }
  });
}

module.exports = { openSlot };
