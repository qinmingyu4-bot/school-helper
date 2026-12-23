"use strict";

const directAttachments = require("../direct-message-attachments");
const { normalizeEmail } = require("../security");
const NEXT = require("./next");

module.exports = function createClassmatesRoutes({
  currentUser, db, isValidSbId, normalizeSbId, notifyClassmates, openClassmateStream, publicClassmate,
  readJson, requireUser, sendError, sendJson
}) {
  return async function routeClassmates(req, res, url, method) {
    if (url.pathname === "/api/classmates/events" && method === "GET") {
      const auth = await currentUser(req);
      if (!auth) return sendError(res, 401, "Please log in first.");
      return openClassmateStream(req, res, auth);
    }

    if (url.pathname === "/api/classmates/unread" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      return sendJson(res, 200, { hasUnread: await db.hasUnreadDirectMessages(user.id) }, { "cache-control": "private, no-store" });
    }

    if (url.pathname === "/api/classmates" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      const connections = await db.listClassmates(user.id);
      const summaries = await db.localClassmateSummaries(connections, user.id);
      const classmates = await Promise.all(connections.map((item) => publicClassmate(item, user.id, summaries?.get(item.id))));
      classmates.sort((a, b) =>
        Number(Boolean(b.lastMessage)) - Number(Boolean(a.lastMessage))
        || String(b.lastMessage?.createdAt || b.updatedAt).localeCompare(String(a.lastMessage?.createdAt || a.updatedAt))
        || String(b.updatedAt).localeCompare(String(a.updatedAt))
      );
      const connectedIds = new Set(connections.flatMap((item) => item.userIds || []));
      const school = String(user.profile?.school || "").trim();
      const pendingRequests = (await db.listClassmateRequests(user.id)).filter((item) => (item.status || "pending") === "pending");
      const requestPeerIds = new Set(
        pendingRequests
          .flatMap((item) => [item.fromUserId, item.toUserId])
          .filter((id) => id && id !== user.id)
      );
      const requestPeers = await Promise.all([...requestPeerIds].map((id) => db.getUser(id)));
      const requestPeerById = new Map(requestPeers.filter(Boolean).map((peer) => [peer.id, peer]));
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
            from: publicRequestPeer(requestPeerById.get(item.fromUserId))
          })),
        outgoing: pendingRequests
          .filter((item) => item.fromUserId === user.id)
          .map((item) => ({
            id: item.id,
            status: item.status || "pending",
            createdAt: item.createdAt,
            to: publicRequestPeer(requestPeerById.get(item.toUserId))
          }))
      };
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
      return sendJson(res, 200, { classmates, candidates, school, requests });
    }

    if (url.pathname === "/api/classmates" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const sbId = normalizeSbId(body.sbId ?? body.studentId);
      const email = normalizeEmail(body.email);
      if (sbId && !isValidSbId(sbId)) return sendError(res, 400, "Please enter a valid SB ID.");
      if (!sbId && !email.includes("@")) return sendError(res, 400, "Please enter your classmate's SB ID.");
      const peer = sbId ? await db.findUserBySbId(sbId) : await db.findUserByEmail(email);
      if (!peer) return sendError(res, 404, sbId ? "No StudyBridge account was found for that SB ID." : "No StudyBridge account was found for that email.");
      if (peer.id === user.id) return sendError(res, 400, "You cannot add yourself.");
      const result = await db.requestClassmate(user.id, peer.id);
      notifyClassmates([user.id, peer.id], result.connection?.id || "");
      if (result.connection) return sendJson(res, result.request ? 201 : 200, {
        status: "connected", request: result.request, classmate: await publicClassmate(result.connection, user.id)
      });
      const { request } = result;
      return sendJson(res, result.created ? 201 : 200, {
        status: "pending",
        request: {
          id: request.id,
          status: request.status || "pending",
          createdAt: request.createdAt
        }
      });
    }

    const classmateRequestMatch = url.pathname.match(/^\/api\/classmate-requests\/([^/]+)$/);
    if (classmateRequestMatch && method === "PATCH") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      const action = String(body.action || "").toLowerCase();
      if (action !== "accept" && action !== "ignore") return sendError(res, 400, "Please choose accept or ignore.");
      const result = await db.respondClassmateRequest(user.id, classmateRequestMatch[1], action);
      notifyClassmates([result.request.fromUserId, result.request.toUserId], result.connection?.id || "");
      return sendJson(res, 200, { status: result.status, request: result.request,
        ...(result.connection ? { classmate: await publicClassmate(result.connection, user.id) } : {}) });
    }

    const directAttachmentMatch = url.pathname.match(/^\/api\/classmates\/([^/]+)\/attachments\/([^/]+)$/);
    if (directAttachmentMatch && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      const connection = await db.getClassmate(user.id, directAttachmentMatch[1]);
      if (!connection) return sendError(res, 404, "Attachment not found.");
      const index = url.searchParams.get("index");
      if (!/^[0-5]$/.test(index || "")) return sendError(res, 400, "Invalid attachment index.");
      const message = await db.getDirectMessage(connection.id, directAttachmentMatch[2]);
      if (!message?.attachments?.[Number(index)]) return sendError(res, 404, "Attachment not found.");
      let file;
      try { file = await db.readDirectMessageAttachment(connection.id, message, Number(index)); } catch { return sendError(res, 404, "Attachment not found."); }
      if (!file?.base64) return sendError(res, 404, "Attachment not found.");
      const bytes = Buffer.from(file.base64, "base64");
      const inline = file.kind === "image" && url.searchParams.get("download") !== "1";
      const filename = encodeURIComponent(file.name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
      res.writeHead(200, { "content-type": inline ? file.mime : "application/octet-stream", "content-length": bytes.length,
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="attachment"; filename*=UTF-8''${filename}`,
        "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" });
      return res.end(bytes);
    }

    const directMessageMatch = url.pathname.match(/^\/api\/classmates\/([^/]+)\/messages$/);
    if (directMessageMatch && method === "GET") {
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

    const directMessageReadMatch = url.pathname.match(/^\/api\/classmates\/([^/]+)\/read$/);
    if (directMessageReadMatch && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const connection = await db.getClassmate(user.id, directMessageReadMatch[1]);
      if (!connection) return sendError(res, 404, "Classmate chat not found.");
      const body = await readJson(req);
      if (!Array.isArray(body.messageIds) || body.messageIds.length > 10000 || body.messageIds.some((id) => typeof id !== "string" || id.length > 100)) {
        return sendError(res, 400, "Please provide valid message IDs.");
      }
      const markedCount = await db.markDirectMessagesRead(connection.id, user.id, body.messageIds);
      const messages = await db.listDirectMessages(connection.id, Infinity);
      const unreadCount = messages.filter((message) => message.senderId !== user.id && !message.readAt).length;
      if (markedCount) notifyClassmates([user.id], connection.id);
      return sendJson(res, 200, { markedCount, unreadCount });
    }

    if (directMessageMatch && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const connection = await db.getClassmate(user.id, directMessageMatch[1]);
      if (!connection) return sendError(res, 404, "Classmate chat not found.");
      const body = await readJson(req, directAttachments.requestBytes);
      const content = String(body.content || "").trim().slice(0, 1200);
      const attachments = directAttachments.normalize(body.attachments);
      if (!content && !attachments.length) return sendError(res, 400, "请填写消息或选择图片、文件。");
      if (body.clientId !== undefined && (typeof body.clientId !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(body.clientId))) return sendError(res, 400, "Invalid message identity.");
      const message = await db.sendDirectMessage({ chatId: connection.id, senderId: user.id, content, attachments, clientId: body.clientId });
      notifyClassmates(connection.userIds, connection.id, message);
      return sendJson(res, 201, { message: { id: message.id, content: message.content, createdAt: message.createdAt, senderId: message.senderId,
        ...(message.attachments ? { attachments: message.attachments } : {}), mine: true } });
    }

    return NEXT;
  };
};
