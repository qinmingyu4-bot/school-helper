"use strict";

// Only deterministic notebook requests can be replayed by another device.
// Keep the deletion decision for the lifetime of the owning course, without
// any file names, content, annotations or account profile data.
function marker(document) {
  const { userId, courseId, id } = document;
  if (!id.startsWith("doc_blank_") && !document.originalFileName) return null;
  const data = { kind: "removedNote", userId, courseId, id };
  return { key: JSON.stringify([userId, courseId, id]), sk: sortKey(data), data };
}

function sortKey({ courseId, id }) {
  return "COURSE#" + courseId + "#REMOVEDNOTE#" + id;
}

function conflict() {
  return Object.assign(new Error("这本笔记已经删除，请重新创建。"), { code: "NoteRemoved", statusCode: 409 });
}

module.exports = { marker, sortKey, conflict };
