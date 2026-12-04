const { createId } = require("./security");
const { materials, quiz } = require("../public/sample-course-content");

function reading(material) {
  return {
    title: material.title.join(" · "),
    text: material.sections.map(section => [
      section.title.join(" · "), section.translation, section.original, section.formula
    ].filter(Boolean).join("\n")).join("\n\n")
  };
}

const sampleTerm = "内测示例 · Beta sample";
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

// The private beta uses a local database. Commit the marker and all records together
// so concurrent first visits and retries cannot duplicate or partially seed a workspace.
async function ensureBetaSampleCourses(store, userId) {
  return store.write(state => {
    const user = state.users[userId];
    if (!user || user.betaSampleCoursesAdded) return false;
    const timestamp = new Date().toISOString();
    for (const template of courses) {
      const courseId = createId("course");
      const sampleDocumentIds = [];
      state.courses[courseId] = { id: courseId, userId, name: template.name, term: sampleTerm, sampleDocumentIds,
        createdAt: timestamp, updatedAt: timestamp };
      for (const document of template.documents) {
        const id = createId("doc");
        sampleDocumentIds.push(id);
        state.documents[id] = { ...document, id, userId, courseId, kind: "document", type: "Note",
          createdAt: timestamp, updatedAt: timestamp };
      }
    }
    user.betaSampleCoursesAdded = true;
    return true;
  }, { skipSave: added => !added });
}

async function sampleChatFiles(db, userId, course) {
  const ids = course.sampleDocumentIds;
  if (!ids && !(course.term === sampleTerm && courses.some(template => template.name === course.name))) return [];
  const documents = await db.listDocuments(userId, course.id);
  // The original seed wrote the course and its three notes with the same timestamp.
  const samples = documents.filter(doc => ids ? ids.includes(doc.id) : doc.createdAt === course.createdAt);
  return samples.map(doc => ({ id: "doc:" + doc.id, name: doc.title, kind: "text", text: doc.text || "" }));
}

module.exports = { ensureBetaSampleCourses, sampleChatFiles };
