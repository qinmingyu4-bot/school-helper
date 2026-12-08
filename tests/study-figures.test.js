"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const AdmZip = require("adm-zip");
const { Document, Paragraph, ImageRun, Packer } = require("docx");
const Presentation = require("pptxgenjs");
const { Workbook } = require("exceljs");
const { officeFigures } = require("../lib/study-figures");
const { selectStudyVisuals } = require("../lib/study-context");
const { missingStudyVisuals } = require("../lib/study-grounding");
const { detectSet } = require("../lib/problem-set");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5X8AAAAASUVORK5CYII=", "base64");
const dataUrl = "data:image/png;base64," + png.toString("base64");

test("Office study files preserve referenced image bytes and their source locations", async () => {
  const doc = new Document({ sections: [{ children: [new Paragraph({ children: [
    new ImageRun({ type: "png", data: png, transformation: { width: 50, height: 50 } })
  ] })] }] });
  const slides = new Presentation();
  slides.addSlide();
  slides.addSlide().addImage({ data: dataUrl, x: 0, y: 0, w: 1, h: 1 });
  const book = new Workbook();
  book.addWorksheet("Results").addImage(book.addImage({ buffer: png, extension: "png" }), "A1:C3");
  for (const [kind, bytes, location] of [
    ["docx", await Packer.toBuffer(doc), "Document body"],
    ["pptx", await slides.write({ outputType: "nodebuffer" }), "Verified presentation slide 2"],
    ["xlsx", await book.xlsx.writeBuffer(), "Worksheet Results"]
  ]) {
    const zip = new AdmZip(bytes);
    zip.addFile(({ docx: "word", pptx: "ppt", xlsx: "xl" })[kind] + "/media/unused.png", png);
    assert.deepEqual(officeFigures(zip, kind), { figureCount: 1, figures: [{ label: location + ", image 1", dataUrl }] });
  }
});

test("the requested slide survives the visual budget and partial coverage is reported", () => {
  const figures = Array.from({ length: 11 }, (_, i) => ({ label: `Verified presentation slide ${i + 1}, image 1`, dataUrl }));
  const source = { name: "lecture.pptx", kind: "pptx", figures, figureCount: figures.length };
  const message = "讲讲 lecture.pptx 第10页";
  const selected = selectStudyVisuals([source], message, [source]);
  assert.equal(selected.length, 8);
  assert.match(selected[0].name, /slide 10,/);
  assert.deepEqual(missingStudyVisuals({ message, attachments: [source], visuals: selected }), ["lecture.pptx (some embedded images unavailable)"]);
  const paper = { ...source, id: "upload:0", text: "" };
  assert.deepEqual(detectSet({ sources: [paper], message: "solve the entire paper" }).reviewSourceIds, [paper.id]);
});
