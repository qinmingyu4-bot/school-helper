"use strict";

window.StudyBridgeModules.coreScroll = function ({
  features, runtime
}) {
  function keepLatestAfterFontLoad(list, study = false) {
    if (!document.fonts || document.fonts.status === "loaded"
      || list.scrollHeight - list.clientHeight - list.scrollTop > 2) return;
    // Intentional history reading takes priority over following a late font swap.
    let interrupted = false;
    const interrupt = () => { interrupted = true; };
    const events = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const event of events) list.addEventListener(event, interrupt, { passive: true });
    const release = () => {
      for (const event of events) list.removeEventListener(event, interrupt);
      if (runtime.cancelStudyFontWait === cancel) runtime.cancelStudyFontWait = null;
    };
    const cancel = () => { interrupted = true; release(); };
    if (study) runtime.cancelStudyFontWait = cancel;
    document.fonts.ready.then(() => {
      release();
      if (list.isConnected && !interrupted) {
        list.scrollTop = list.scrollHeight;
        if (list.classList.contains("dm-list")) features.classmatesLive.acknowledgeClassmateRead();
      }
    });
  }

  return {
    keepLatestAfterFontLoad
  };
};
