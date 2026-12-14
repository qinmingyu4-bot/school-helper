const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const print = require("../public/cheatsheet-print");
const { validatePrintablePdf } = require("../lib/cheatsheet-pdf");
const fixture = (name) => fs.readFileSync(path.join(__dirname, "fixtures", name));

test("browser/server share bounded print settings and physical sheet/page mapping", () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/cheatsheet-print"), "utf8"), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.StudyBridgeCheatsheetPrint.plan({}))), print.plan({}));
  assert.equal(print.plan({ sides: "double", sheets: 2 }).pages, 4);
  assert.equal(print.plan({ paper: "Letter", orientation: "landscape" }).width, 792);
  const { columns, fontSize, marginMm } = print.normalize();
  assert.deepEqual({ columns, fontSize, marginMm }, { columns: 2, fontSize: 8.5, marginMm: 6 });
  const previousSettings = print.normalize({ fontSize: 9, marginMm: 8 });
  assert.equal(previousSettings.fontSize, 9);
  assert.equal(previousSettings.marginMm, 8);
  assert.match(print.instruction({}), /page margins of 6 mm, and no text smaller than 8\.5 pt/);
  for (const input of [true, [], { paper: "fake" }, { fontSize: 4 }, { fontSize: 9.1 }, { sheets: 10 }, { monochrome: "false" }, { marginMm: 0 }]) assert.throws(() => print.normalize(input));
});

test("print checks accept selectable A4 and double-sided landscape Letter PDFs", async () => {
  assert.equal((await validatePrintablePdf(fixture("cheatsheet-a4.pdf"), {})).pages, 1);
  assert.equal((await validatePrintablePdf(fixture("cheatsheet-embedded-font.pdf"), {})).pages, 1);
  const result = await validatePrintablePdf(fixture("cheatsheet-letter-double.pdf"), { paper: "Letter", orientation: "landscape", sides: "double" });
  assert.equal(result.pages, 2);
});

test("print checks reject wrong page counts, dimensions, small fonts, overflow and color", async () => {
  for (const [name, settings] of [["cheatsheet-a4.pdf", { sides: "double" }], ["cheatsheet-letter-double.pdf", {}], ["cheatsheet-small.pdf", {}], ["cheatsheet-overflow.pdf", {}], ["cheatsheet-color.pdf", {}]]) {
    await assert.rejects(validatePrintablePdf(fixture(name), settings), (error) => error.code === "PRINT_LAYOUT_INVALID");
  }
  assert.equal((await validatePrintablePdf(fixture("cheatsheet-color.pdf"), { monochrome: false })).pages, 1);
});

test("column widths use the selected physical margins once, across paper formats", () => {
  for (const paper of ["A4", "Letter"]) for (const orientation of ["portrait", "landscape"]) {
    for (const columns of [1, 2, 3]) for (const marginMm of [5, 6, 12, 20]) {
      const plan = print.plan({ paper, orientation, columns, marginMm });
      assert.ok(Math.abs(plan.columnWidth * columns + (columns - 1) * plan.gutterPt + 2 * marginMm * 72 / 25.4 - plan.width) < 0.001);
    }
  }
  assert.match(print.instruction({}), /x=17.01 to x=578.27 pt.*275.63 pt wide/);
});

test("actual PDFs distinguish a padded body from compact or sparse notes", async () => {
  const { PDFDocument, StandardFonts } = require("pdf-lib");
  async function makeSheet(insetMm, lines) {
    const { width, height, gutterPt } = print.plan({});
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([width, height]);
    const inset = insetMm * 72 / 25.4;
    for (const x of [inset, (width + gutterPt) / 2]) {
      for (let i = 0; i < lines; i++) {
        page.drawText("Elasticity: use midpoint quantities.", { x, y: height * 0.8 - 15 * i, size: 8.5, font });
      }
    }
    return pdf.save({ useObjectStreams: false });
  }
  assert.equal((await validatePrintablePdf(await makeSheet(6, 10), {})).pages, 1);
  await assert.rejects(validatePrintablePdf(await makeSheet(15, 10), {}), /两侧留白过宽/);
  assert.equal((await validatePrintablePdf(await makeSheet(15, 10), { marginMm: 15 })).pages, 1);
  assert.equal((await validatePrintablePdf(await makeSheet(15, 2), {})).pages, 1);
});
