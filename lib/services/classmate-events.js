"use strict";


function createClassmateEvents({
  classmateStreams, drain, hostedBeta, lookupBetaAccess, currentUser
}) {
  function notifyClassmates(userIds, chatId, message) {
    const payload = { chatId, ...(message ? { type: "message", messageId: message.id, senderId: message.senderId } : {}) };
    for (const userId of userIds) {
      for (const client of classmateStreams.get(userId) || []) {
        if (!client.res.destroyed && !client.res.writableEnded) client.res.write(`event: classmates\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    }
  }

  function openClassmateStream(req, res, auth) {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no"
    });
    res.write("retry: 2000\n\n");
    if (drain.stopping) return res.end();
    const clients = classmateStreams.get(auth.user.id) || new Set();
    const client = { res, tokenHash: auth.tokenHash };
    clients.add(client);
    classmateStreams.set(auth.user.id, clients);
    const heartbeat = setInterval(() => drain.track(checkSession()), 25000);
    async function checkSession() {
      try {
        if (hostedBeta && (await lookupBetaAccess(req.betaEmail)).grant !== req.betaAccess.grant) return res.end();
        if (!(await currentUser(req))) return res.end();
        if (!res.destroyed && !res.writableEnded) res.write(": heartbeat\n\n");
      } catch {
        res.end();
      }
    }
    heartbeat.unref();
    res.on("error", () => res.destroy());
    res.on("close", () => {
      clearInterval(heartbeat);
      clients.delete(client);
      if (!clients.size) classmateStreams.delete(auth.user.id);
    });
  }

  return {
    notifyClassmates, openClassmateStream
  };
}

module.exports = { createClassmateEvents };
