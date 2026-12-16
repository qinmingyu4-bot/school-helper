"use strict";
const directAttachments = require("./direct-message-attachments");

function createClassmateWrites({
  db, requireUser, readJson, sendJson, sendError, normalizeSbId, isValidSbId, normalizeEmail,
  notifyClassmates, publicClassmate
}) {
  async function request(req, res) {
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

  async function respond(req, res, classmateRequestMatch) {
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

  async function markRead(req, res, directMessageReadMatch) {
    const user = await requireUser(req, res);
    if (!user) return;
    const connection = await db.getClassmate(user.id, directMessageReadMatch[1]);
    if (!connection) return sendError(res, 404, "Classmate chat not found.");
    const body = await readJson(req);
    if (!Array.isArray(body.messageIds) || body.messageIds.length > 10000 || body.messageIds.some((id) => typeof id !== "string" || id.length > 100)) {
      return sendError(res, 400, "Please provide valid message IDs.");
    }
    const markedCount = await db.markDirectMessagesRead(connection.id, user.id, body.messageIds, { connection });
    const messages = await db.listDirectMessages(connection.id, Infinity);
    const unreadCount = messages.filter((message) => message.senderId !== user.id && !message.readAt).length;
    if (markedCount) notifyClassmates([user.id], connection.id);
    return sendJson(res, 200, { markedCount, unreadCount });
  }

  async function send(req, res, directMessageMatch) {
    const user = await requireUser(req, res);
    if (!user) return;
    const connection = await db.getClassmate(user.id, directMessageMatch[1]);
    if (!connection) return sendError(res, 404, "Classmate chat not found.");
    const body = await readJson(req, directAttachments.requestBytes);
    const content = String(body.content || "").trim().slice(0, 1200);
    const attachments = directAttachments.normalize(body.attachments);
    if (!content && !attachments.length) return sendError(res, 400, "请填写消息或选择图片、文件。");
    if (body.clientId !== undefined && (typeof body.clientId !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(body.clientId))) return sendError(res, 400, "Invalid message identity.");
    const message = await db.sendDirectMessage({ chatId: connection.id, senderId: user.id, content, attachments, clientId: body.clientId }, { connection });
    // Replay the original ID to recover missed events. The inbox deduplicates reminders by message ID.
    notifyClassmates(connection.userIds, connection.id, message);
    return sendJson(res, 201, { message: { id: message.id, content: message.content, createdAt: message.createdAt, senderId: message.senderId,
      ...(message.attachments ? { attachments: message.attachments } : {}), mine: true } });
  }

  return { request, respond, markRead, send };
}

module.exports = { createClassmateWrites };
