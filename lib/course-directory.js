"use strict";

// These predicates classify rows only. The caller owns user and archive
// scoping. Manual selection can include samples, automatic matching cannot.
const scheduleCourseName = "Schedule & Deadlines";
const isStudyCourse = course => Boolean(course && course.chatType !== "general" && course.name !== scheduleCourseName);
const isPersonalCourse = course => isStudyCourse(course) && !course.sampleDocumentIds;

// The store owns account scoping and pagination. Preserve its order within
// each group and never reorder the array a caller or a cache may still hold.
async function readCourseDirectory(listCourses, userId, { archived = false } = {}) {
  const rows = await listCourses(userId);
  return rows.filter(course => Boolean(course.archivedAt) === archived)
    .sort((a, b) => Number(Boolean(a.sampleDocumentIds)) - Number(Boolean(b.sampleDocumentIds)));
}

function createCourseDirectoryHandler({ requireUser, sendJson, listCourses, ensureSamples }) {
  return async function getCourseDirectory(req, res, url) {
    const user = await requireUser(req, res);
    if (!user) return;
    const archived = url.searchParams.get("archived") === "true";
    // Only private beta supplies this existing, one-time write. Other
    // consumers of the read function must never initialize courses.
    if (ensureSamples && !archived) await ensureSamples(user.id);
    const courses = await readCourseDirectory(listCourses, user.id, { archived });
    return sendJson(res, 200, { courses });
  };
}

module.exports = { createCourseDirectoryHandler, readCourseDirectory, scheduleCourseName, isStudyCourse, isPersonalCourse };
