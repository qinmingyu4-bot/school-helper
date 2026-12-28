const { createId } = require("./security");
const { materials, quiz } = require("../shared/presentation").sampleCourseContent;

function reading(material) {
  return {
    title: material.title.join(" · "),
    text: material.sections.map(section => [
      section.title.join(" · "), section.translation, section.original, section.formula
    ].filter(Boolean).join("\n")).join("\n\n")
  };
}

const sampleTerm = "示范课程 · Sample course";
const courses = [
  {
    name: "ECON 101 · 微观经济学（示例）",
    documents: [
      reading(materials.lecture),
      reading(materials.case),
      {
        title: "练习单 · Price elasticity",
        text: quiz.map((item, index) =>
          [`${index + 1}. ${item.prompt.join("\n")}`, ...item.choices.map((choice, i) =>
            `${String.fromCharCode(65 + i)}. ${[...new Set(choice)].join(" / ")}`), item.hint.join("\n")].join("\n")
        ).join("\n\n")
      }
    ]
  },
  {
    name: "STAT 101 · 应用统计（示例）",
    documents: [
      {
        title: "讲义 · Mean and median",
        text: "均值把每个观测值计入总和，再除以观测个数。中位数来自排序后居中的位置。当观测个数为偶数时，取中间两项的平均值。\nThe mean uses every observation. For an even-sized sample, the median is the average of the middle two sorted values.\n\n例：等候时间为 2、3、4、7 分钟时，均值是 4 分钟，中位数是 3.5 分钟。若最后一位顾客改为等候 19 分钟，均值变为 7 分钟，中位数仍是 3.5 分钟。"
      },
      {
        title: "观测记录 · Library wait times",
        text: "校园图书馆在同一午休时段记录了六位访客的排队时长。下表为模拟数据，单位为分钟。\nSix fictional observations from one library lunch period. Each row is one visitor.\n\nvisitor,wait_minutes\nA,8\nB,5\nC,20\nD,4\nE,7\nF,4"
      },
      {
        title: "练习单 · Describe a sample",
        text: "1. 将观测记录中的六个时长排序，计算均值和中位数，写出单位与中间步骤。\nSort the six wait times and calculate both measures.\n\n2. 假设 C 的记录经核对从 20 分钟更正为 8 分钟。重新计算两项统计量，并解释哪个变化更大。\nRecalculate after correcting visitor C’s wait to 8 minutes.\n\n3. 馆员想据此调整全天排班。指出这个样本的一个局限，并提出下一次应如何取样。\nWhat else should the library measure before changing staffing for the entire day?"
      }
    ]
  }
];

function sampleRecords(userId) {
  const timestamp = new Date().toISOString();
  return courses.map(template => {
    const id = createId("course");
    const documents = template.documents.map(doc => ({
      ...doc, id: createId("doc"), userId, courseId: id, kind: "document", type: "Note",
      createdAt: timestamp, updatedAt: timestamp
    }));
    return { course: { id, userId, name: template.name, term: sampleTerm, sampleDocumentIds: documents.map(d => d.id),
      createdAt: timestamp, updatedAt: timestamp }, documents };
  });
}

// Commit both courses, all readings and the one-time marker together. Keep the
// marker when a student deletes a sample so that reopening Study respects the deletion.
async function ensureSampleCourses(db, userId, { legacyLocalMarker = false } = {}) {
  if (!db.dynamo) {
    // Earlier private beta versions only inspect the user flag. If either
    // marker exists, repair the other without restoring deleted samples.
    const complete = state => {
      if (!Object.hasOwn(state.users, userId) || !state.users[userId]) return true;
      const seeded = state.sampleCourseSeeds?.[userId];
      const legacy = state.users[userId].betaSampleCoursesAdded;
      return legacyLocalMarker ? seeded && legacy : seeded || legacy;
    };
    if (await db.local.read(complete)) return;
    return db.local.write(state => {
      if (complete(state)) return false;
      const user = state.users[userId];
      if (!state.sampleCourseSeeds?.[userId] && !user.betaSampleCoursesAdded) {
        for (const { course, documents } of sampleRecords(userId)) {
          state.courses[course.id] = course;
          for (const doc of documents) state.documents[doc.id] = doc;
        }
      }
      (state.sampleCourseSeeds ||= {})[userId] = true;
      if (legacyLocalMarker) user.betaSampleCoursesAdded = true;
      return true;
    }, { tables: ["users", "courses", "documents", "sampleCourseSeeds"], skipSave: changed => !changed });
  }
  const pk = "USER#" + userId, sk = "SAMPLE_COURSES";
  const seeded = () => db.dynamo.get(pk, sk, { consistent: true });
  if (await seeded()) return;
  const writes = [{ pk, sk, type: "sampleCourseSeed", data: { version: 1 }, createOnly: true }];
  for (const {course, documents} of sampleRecords(userId)) {
    const prefix = "COURSE#" + course.id;
    writes.push({ pk, sk: prefix, type: "course", data: course, createOnly: true });
    for (const doc of documents) writes.push({ pk, sk: prefix + "#DOC#" + doc.id, type: "document", data: doc, createOnly: true });
  }
  for (let attempt = 0; ; attempt++) {
    try { await db.dynamo.transactPut(writes); return; }
    catch (error) {
      if (error.code !== "TransactionCanceledException" || attempt >= 3) throw error;
      if (await seeded()) return;
      await new Promise(resolve => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
}

async function sampleChatFiles(db, userId, course) {
  const ids = course.sampleDocumentIds;
  if (!ids && !(course.term === "内测示例 · Beta sample" && courses.some(template => template.name === course.name))) return [];
  const documents = await db.listDocuments(userId, course.id);
  // The original seed wrote the course and its three notes with the same timestamp.
  const samples = documents.filter(doc => ids ? ids.includes(doc.id) : doc.createdAt === course.createdAt);
  return samples.map(doc => ({ id: "doc:" + doc.id, name: doc.title, kind: "text", text: doc.text || "" }));
}

module.exports = { ensureSampleCourses, sampleChatFiles };
