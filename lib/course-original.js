"use strict";

// A local lookup can return null. Missing external bytes or a missing Dynamo
// manifest are tagged explicitly. Keep actual storage and integrity errors.
async function readCourseOriginal(db, userId, courseId, documentId, pdf, decodeBase64Data) {
  let stored;
  try {
    stored = await db.readMaterial(userId, courseId, `DOCFILE#${documentId}#${pdf ? "PDF" : "ORIGINAL"}`);
  } catch (error) {
    if (error.materialIssue === "missing") return null;
    throw error;
  }
  const encoded = pdf ? stored?.dataUrl : stored?.data;
  if (!encoded) return null;
  const bytes = decodeBase64Data(encoded);
  if (!bytes.length) return null;
  return { bytes, mime: stored.mime || (pdf ? "application/pdf" : "application/octet-stream") };
}

module.exports = { readCourseOriginal };
