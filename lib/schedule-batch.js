const { randomUUID } = require("node:crypto");
const daily = require("../shared/calendar").dailyChecklist;
const schedule = require("../shared/calendar").scheduleImport;
const { createCourseResolver } = require("./import-courses");

const BATCH_SIZE = 80;
const { scheduleCourseName: COURSE_NAME } = require("./course-directory");
const PREFIX = "[SCHEDULE_ITEM]";

function normalizeBatch(body) {
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > BATCH_SIZE) throw new Error(`每批请选择 1–${BATCH_SIZE} 条安排。`);
  const string = (value, limit, field) => {
    if (value != null && typeof value !== "string" || String(value || "").length > limit) throw new Error(`${field}格式无效或过长。`);
    return String(value || "");
  };
  const source = string(body.source, 1000, "来源");
  return body.items.map((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row) || row.weekly) throw new Error("请先展开并核对每周课程。");
    const timeZone = string(row.timeZone || body.timeZone, 100, "时区");
    try { new Intl.DateTimeFormat("en", { timeZone }).format(); } catch { throw new Error("安排时区无效。"); }
    const instant = (value) => {
      if (schedule.validTime(value)) return value;
      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d(?:\.\d{3})?Z$/.test(value) && schedule.validTime(value.slice(0, 16))) return schedule.wallTime(value, timeZone);
      throw new Error("请补全有效的日期和时间。");
    };
    const kind = schedule.kind(row.kind);
    const title = string(row.title, 160, "标题").trim();
    if (!kind || !title || !timeZone) throw new Error("请补全标题、类型和时区。");
    const startsAt = instant(row.startsAt), endsAt = row.endsAt ? instant(row.endsAt) : "";
    if (endsAt && endsAt <= startsAt) throw new Error("结束时间应晚于开始时间。");
    if (row.recurrence != null && (typeof row.recurrence !== "object" || Array.isArray(row.recurrence) || JSON.stringify(row.recurrence).length > 16000)) throw new Error("课程重复规则格式无效或过长。");
    const metadata = {};
    for (const key of ["plannedDate", "goalTarget", "goalProgress", "checklist", "untimed"]) if (Object.hasOwn(row, key)) metadata[key] = row[key];
    daily.validate(metadata);
    if (metadata.checklist && kind !== "EVENT" || metadata.untimed && !metadata.checklist) throw new Error("Invalid checklist type.");
    if (metadata.goalProgress) throw new Error("New goals must start at zero.");
    if (metadata.untimed && (!metadata.plannedDate || startsAt !== `${metadata.plannedDate}T23:59` || endsAt)) throw new Error("Invalid untimed goal date.");
    return { title, kind, startsAt, endsAt, timeZone, completedAt: "", source, ...metadata,
      ...(row.courseId ? { courseId: string(row.courseId, 100, "课程编号") } : {}),
      course: string(row.course, 100, "课程"), location: string(row.location, 2000, "地点"),
      notes: string(row.notes, 10000, "备注"), evidence: string(row.evidence, 10000, "原文"), warning: string(row.warning, 2000, "核对提示"),
      ...(row.recurrence ? { recurrence: row.recurrence } : {}) };
  });
}

function isScheduleDocument(doc) {
  return doc.type === "Schedule" || String(doc.title).startsWith(PREFIX);
}

// Imports compare their snapshot with this per-user version. Other writers
// advance it alongside the mutation, even on a course-wide deletion.
function guardWrite(userId) {
  return { pk: "USER#" + userId, sk: "SCHEDULE#IMPORT", type: "scheduleImportGuard", data: { version: randomUUID() } };
}

// Study prompts and reminders use bounded fields and their original defaults.
// The editable calendar retains the full stored text instead.
function contextItem(doc, course = {}) {
  if (!isScheduleDocument(doc)) return null;
  try {
    const data = JSON.parse(doc.text || "{}");
    if (!data.title || !data.startsAt) return null;
    return {
      id: doc.id,
      docId: doc.id,
      courseId: course.id,
      learningTopicId: data.learningTopicId || "",
      title: String(data.title || "").slice(0, 160),
      kind: String(data.kind || "deadline").slice(0, 40),
      course: String(data.course || (course.name === COURSE_NAME ? "" : course.name) || "").slice(0, 100),
      startsAt: data.startsAt,
      endsAt: data.endsAt || "",
      timeZone: data.timeZone || "",
      location: String(data.location || "").slice(0, 160),
      notes: String(data.notes || "").slice(0, 600),
      plannedDate: data.plannedDate || "", checklist: Boolean(data.checklist), untimed: Boolean(data.untimed),
      goalTarget: data.goalTarget || 0, goalProgress: data.goalProgress || 0,
      completedAt: data.completedAt || ""
    };
  } catch {
    return null;
  }
}

function storedItems(courses, documents, userId) {
  const owned = new Map(courses.filter((course) => course.userId === userId).map((course) => [course.id, course]));
  return documents.flatMap((doc) => {
    const course = owned.get(doc.courseId);
    if (!course || doc.userId !== userId || !isScheduleDocument(doc)) return [];
    try {
      const data = JSON.parse(doc.text);
      if (!data.title || !data.startsAt) return [];
      return [{ ...data, kind: data.kind || "DDL", course: data.course || (course.name === COURSE_NAME ? "" : course.name),
        docId: doc.id, id: doc.id, courseId: course.id }];
    } catch { return []; }
  });
}

function prepareBatch(userId, items, courses, documents) {
  const owned = courses.filter((item) => item.userId === userId);
  const seen = schedule.duplicateIndex(storedItems(owned, documents, userId));
  const resolve = createCourseResolver(owned);
  const unique = [], targets = [];
  for (const item of items) {
    const target = item.courseId && owned.find(course => course.id === item.courseId);
    if (item.courseId && !target) throw Object.assign(new Error("Course not found."), { statusCode: 404 });
    // Use the same course label as storedItems when only a course ID was
    // supplied. Do not rewrite the original imported text or evidence.
    const candidate = !item.course && target && target.name !== COURSE_NAME ? { ...item, course: target.name } : item;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    unique.push(item);
    targets.push(target || resolve(item.course).course);
  }
  const timestamp = new Date().toISOString();
  let course = owned.find(item => item.name === COURSE_NAME);
  const newCourse = !course && targets.some((target) => !target);
  if (newCourse) course = { id: `course_${randomUUID()}`, userId, name: COURSE_NAME, term: "StudyBridge planner", createdAt: timestamp, updatedAt: timestamp };
  const records = unique.map((item, index) => ({ id: `doc_${randomUUID()}`, userId, courseId: (targets[index] || course).id,
    title: `${PREFIX} ${item.title}`, type: "Schedule", kind: "document", text: JSON.stringify(item), createdAt: timestamp, updatedAt: timestamp }));
  const usedCourses = [...new Map([...targets, course].filter(Boolean).map((item) => [item.id, item])).values()];
  return { course: course || null, courses: usedCourses, newCourse, records, saved: records.length, duplicates: items.length - records.length };
}

module.exports = { BATCH_SIZE, normalizeBatch, contextItem, storedItems, prepareBatch, isScheduleDocument, guardWrite };
