"use strict";
const { createClassmateWrites } = require("./classmate-writes");

function createClassmatesApi(deps) {
  const { db, requireUser, currentUser, sendJson, sendError, embeddedImage, openClassmateStream } = deps;
  const writes = createClassmateWrites({ ...deps, publicClassmate });

  async function publicClassmate(connection, viewerId, summary, peers) {
    const peerId = (connection.userIds || []).find((id) => id !== viewerId);
    const peer = peers ? peers.get(peerId) : peerId && await db.getUser(peerId);
    if (!summary) {
      const messages = await db.listDirectMessages(connection.id, Infinity);
      summary = { last: messages.at(-1), unread: messages.filter((message) => message.senderId !== viewerId && !message.readAt).length };
    }
    const last = summary.last;
    function mediaUrl(field, kind) {
      const value = peer.profile?.[field] || "";
      if (!/^data:/i.test(value)) return value;
      const image = embeddedImage(peer, kind);
      return image ? `/api/classmates/${encodeURIComponent(connection.id)}/profile-images/${kind}/${image.version}` : "";
    }
    return {
      id: connection.id,
      unreadCount: summary.unread,
      peer: peer
        ? {
            id: peer.id,
            name: peer.name || "同学",
            email: peer.email || "",
            school: peer.profile?.school || "",
            major: peer.profile?.major || "",
            avatarUrl: mediaUrl("avatarUrl", "avatar"),
            backgroundUrl: mediaUrl("backgroundUrl", "cover"),
            sbId: peer.profile?.sbId || ""
          }
        : null,
      lastMessage: last
        ? {
            content: last.content || (last.attachments?.length ? last.attachments.map((item) => item.kind === "image" ? "[图片]" : `[文件] ${item.name}`).join(" · ") : ""),
            createdAt: last.createdAt,
            mine: last.senderId === viewerId
          }
        : null,
      updatedAt: connection.updatedAt || connection.createdAt
    };
  }

  async function directory(user, workspace) {
    const connections = await db.listClassmates(user.id);
    const connectedIds = new Set(connections.flatMap((item) => item.userIds || []));
    const school = String(user.profile?.school || "").trim();
    const pendingRequests = (await db.listClassmateRequests(user.id)).filter((item) => (item.status || "pending") === "pending");
    const requestPeerIds = new Set(
      pendingRequests
        .flatMap((item) => [item.fromUserId, item.toUserId])
        .filter((id) => id && id !== user.id)
    );
    const peerIds = new Set([...connectedIds, ...requestPeerIds]);
    peerIds.delete(user.id);
    const peers = await db.classmatePeers(peerIds);
    const summaries = await db.localClassmateSummaries(connections, user.id);
    const classmates = await Promise.all(connections.map(item => publicClassmate(item, user.id, summaries?.get(item.id), peers)));
    classmates.sort((a, b) =>
      Number(Boolean(b.lastMessage)) - Number(Boolean(a.lastMessage))
      || String(b.lastMessage?.createdAt || b.updatedAt).localeCompare(String(a.lastMessage?.createdAt || a.updatedAt))
      || String(b.updatedAt).localeCompare(String(a.updatedAt))
    );
    const publicRequestPeer = (peer) => ({
      id: peer?.id || "",
      name: peer?.name || "??",
      email: peer?.email || "",
      school: peer?.profile?.school || "",
      major: peer?.profile?.major || "",
      sbId: peer?.profile?.sbId || ""
    });
    const requests = {
      incoming: pendingRequests
        .filter((item) => item.toUserId === user.id)
        .map((item) => ({
          id: item.id,
          status: item.status || "pending",
          createdAt: item.createdAt,
          from: publicRequestPeer(peers.get(item.fromUserId))
        })),
      outgoing: pendingRequests
        .filter((item) => item.fromUserId === user.id)
        .map((item) => ({
          id: item.id,
          status: item.status || "pending",
          createdAt: item.createdAt,
          to: publicRequestPeer(peers.get(item.toUserId))
        }))
    };
    // Only older clients render discovery suggestions. Polling the workspace
    // should neither scan every account nor send unrelated contact details.
    if (workspace) return { classmates, school, requests };
    const users = await db.listUsers();
    const candidates = users
      .filter((candidate) => candidate.id !== user.id)
      .filter((candidate) => !connectedIds.has(candidate.id))
      .filter((candidate) => !requestPeerIds.has(candidate.id))
      .filter((candidate) => !school || String(candidate.profile?.school || "").trim().toLowerCase() === school.toLowerCase())
      .slice(0, 30)
      .map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        email: candidate.email,
        school: candidate.profile?.school || "",
        major: candidate.profile?.major || "",
        sbId: candidate.profile?.sbId || ""
      }));
    return { classmates, candidates, school, requests };
  }

  async function attachment(req, res, url, directAttachmentMatch) {
    const user = await requireUser(req, res);
    if (!user) return;
    const connection = await db.getClassmate(user.id, directAttachmentMatch[1]);
    if (!connection) return sendError(res, 404, "Attachment not found.");
    const index = url.searchParams.get("index");
    if (!/^[0-5]$/.test(index || "")) return sendError(res, 400, "Invalid attachment index.");
    const message = await db.getDirectMessage(connection.id, directAttachmentMatch[2]);
    if (!message?.attachments?.[Number(index)]) return sendError(res, 404, "Attachment not found.");
    let file;
    try { file = await db.readDirectMessageAttachment(connection.id, message, Number(index), { connection, userId: user.id }); } catch { return sendError(res, 404, "Attachment not found."); }
    if (!file?.base64) return sendError(res, 404, "Attachment not found.");
    const bytes = Buffer.from(file.base64, "base64");
    const inline = file.kind === "image" && url.searchParams.get("download") !== "1";
    const filename = encodeURIComponent(file.name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    res.writeHead(200, { "content-type": inline ? file.mime : "application/octet-stream", "content-length": bytes.length,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="attachment"; filename*=UTF-8''${filename}`,
      "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" });
    return res.end(bytes);
  }

  async function messagesFor(req, res, directMessageMatch) {
    const user = await requireUser(req, res);
    if (!user) return;
    const connection = await db.getClassmate(user.id, directMessageMatch[1]);
    if (!connection) return sendError(res, 404, "Classmate chat not found.");
    const messages = await db.listDirectMessages(connection.id, Infinity);
    return sendJson(res, 200, {
      readMessageIds: messages.filter((message) => message.senderId !== user.id && !message.readAt).map((message) => message.id),
      messages: messages.slice(-80).map((message) => ({
        id: message.id,
        content: message.content,
        ...(message.attachments ? { attachments: message.attachments } : {}),
        createdAt: message.createdAt,
        senderId: message.senderId,
        mine: message.senderId === user.id
      }))
    });
  }

  return async function handleClassmates(req, res, url, method) {
    const path = url.pathname;
    if (path === "/api/classmates/events" && method === "GET") {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "Please log in first.");
      return openClassmateStream(req, res, auth);
    }
    if (path === "/api/classmates/unread" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, { hasUnread: await db.hasUnreadDirectMessages(user.id) }, { "cache-control": "private, no-store" });
    }
    if (path === "/api/classmates" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, await directory(user, url.searchParams.get("view") === "workspace"));
    }
    if (path === "/api/classmates" && method === "POST") return writes.request(req, res);
    const request = path.match(/^\/api\/classmate-requests\/([^/]+)$/);
    if (request && method === "PATCH") return writes.respond(req, res, request);
    const file = path.match(/^\/api\/classmates\/([^/]+)\/attachments\/([^/]+)$/);
    if (file && method === "GET") return attachment(req, res, url, file);
    const messages = path.match(/^\/api\/classmates\/([^/]+)\/messages$/);
    if (messages && method === "GET") return messagesFor(req, res, messages);
    if (messages && method === "POST") return writes.send(req, res, messages);
    const read = path.match(/^\/api\/classmates\/([^/]+)\/read$/);
    if (read && method === "POST") return writes.markRead(req, res, read);
    return sendError(res, 404, "API route not found.");
  };
}

module.exports = { createClassmatesApi };
