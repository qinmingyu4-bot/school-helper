"use strict";

const { contentRevisionChanges } = require("./office-content-revision");

const quotedText = /(?:"([^"\r\n]+)"|“([^”\r\n]+)”|「([^」\r\n]+)」)/;
const replacement = new RegExp(quotedText.source + "[。.!！]?$");
const quotedValue = (match) => match[1] ?? match[2] ?? match[3];

const selectedText = /^(?:(?:请)?(?:把|将)(?:选中的?|当前选中的?)(?:文字框|文本框|文字|文本)(?:改为|改成|替换为|替换成)|(?:please )?(?:change|replace|set) (?:the )?selected (?:text box|text|title|body) (?:to|with))$/i;
const speakerNotes = /^(?:(?:请)?(?:把|将)?第\s*(\d{1,3})\s*(?:页|张)(?:的)?(?:讲者备注|演讲者备注|备注)(?:改为|改成|替换为|替换成)|(?:please )?(?:change|replace|set) (?:the )?(?:speaker )?notes (?:on|for) slide (\d{1,3}) (?:to|with)|(?:please )?(?:change|replace|set) slide (\d{1,3})(?:'s)? (?:speaker )?notes (?:to|with))$/i;
const namedText = new RegExp(
  "^(?:(?:请)?(?:把|将)第\\s*(\\d{1,3})\\s*(?:页|张)(?:的)?|(?:please )?(?:change|replace) (?:the )?text on slide (\\d{1,3}) from )\\s*" +
  quotedText.source + "\\s*(?:改为|改成|替换为|替换成|to|with)$", "i"
);

function slideByPage(source, page) {
  return source.slides.find(({ id }) => id === "s" + (Number(page) - 1));
}

function exactSlideEdit(source, prompt) {
  if (!source || prompt.length > 4000) return null;
  const request = prompt.trim();
  const next = replacement.exec(request);
  if (!next) return null;
  const text = quotedValue(next);
  const instruction = request.slice(0, next.index).trimEnd();

  let slide, elements;
  if (selectedText.test(instruction)) {
    [slide] = source.slides;
    if (source.slides.length !== 1 || slide.editable || slide.elements.length !== 1) return null;
    elements = slide.elements.filter((item) => item.type === "text");
  } else {
    const notes = speakerNotes.exec(instruction);
    if (notes) {
      slide = slideByPage(source, notes[1] ?? notes[2] ?? notes[3]);
      if (!slide?.editable) return null;
      const changes = slide.notes === text ? [] : [{ slideId: slide.id, set: { notes: text } }];
      return { source: { slides: [{ ...slide, elements: [] }] }, changes };
    }

    const named = namedText.exec(instruction);
    if (!named) return null;
    slide = slideByPage(source, named[1] ?? named[2]);
    if (!slide) return null;
    const previousText = named[3] ?? named[4] ?? named[5];
    elements = slide.elements.filter((item) => item.type === "text" && item.text === previousText);
  }

  if (elements.length !== 1) return null;
  const [element] = elements;
  const changes = element.text === text ? [] : [{ slideId: slide.id, elementId: element.id, set: { text } }];
  return { source: { slides: [{ ...slide, elements }] }, changes };
}

function checkedSlideEdit(result, edit) {
  const changes = contentRevisionChanges("slides", result, edit.source);
  if (JSON.stringify(changes) !== JSON.stringify(edit.changes)) {
    throw Object.assign(new Error("AI 修改与指定的文字或备注不一致，请重新预览。"), { statusCode: 502 });
  }
  return changes;
}

module.exports = { exactSlideEdit, checkedSlideEdit };
