"use strict";
// Build repeatable, entirely synthetic fixtures. Never open an account or send a model request.
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { PDFDocument } = require("pdf-lib");
const parsePdf = require("pdf-parse");
// As in the upload reader, pass only this PDF's bytes, even for a pooled Buffer.
const extract = bytes => parsePdf(Uint8Array.from(bytes));
const { chromium } = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");

const topics = [
  ["Zero offset", "V = b + k x", "At x = 0 mm the output is 0.20 V. Subtract this offset before estimating displacement.", "0.20 V"],
  ["Gain", "k = (V2 - V1) / (x2 - x1)", "At x = 4 mm the reading is 1.00 V. Use the zero point in Lecture 1.", "0.20 V/mm"],
  ["Inverse conversion", "x = (V - b) / k", "Recover x for 0.80 V using the first two lectures. Only valid from 0 to 5 mm.", "3.00 mm"],
  ["Sampling", "fs > 2 fmax", "For fmax = 40 Hz choose the lowest valid sampling rate among 60, 80 and 100 Hz.", "100 Hz"],
  ["Quantization", "q = Vref / 2^n", "The ideal 10-bit converter has Vref = 2.048 V. Use the full-scale range divided by 1024.", "2.00 mV"],
  ["Error bound", "abs(dx) <= abs(dV) / k", "Ignore other errors. Combine a half step from Lecture 5 with the gain from Lecture 2.", "0.005 mm"]
];

async function build(output) {
  await fs.mkdir(output); // Refuse to overwrite an existing kit.
  const files = {};
  async function save(name, content) {
    const dest = path.join(output, name);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, content, { flag: "wx" });
    files[name] = createHash("sha256").update(content).digest("hex");
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
    const print = async html => {
      await page.setContent(html);
      await page.evaluate(() => document.fonts.ready);
      const clipped = await page.locator("section").evaluateAll(nodes =>
        nodes.filter(n => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1).length);
      assert.equal(clipped, 0, "Printed section overflow");
      const overlap = await page.locator("section nav").evaluateAll(nodes =>
        nodes.some(n => n.previousElementSibling.getBoundingClientRect().bottom > n.getBoundingClientRect().top - 4));
      assert.ok(!overlap, "Manual text intrudes into navigation");
      return page.pdf({ preferCSSPageSize: true, printBackground: true });
    };
    const annex = await print(await fs.readFile(path.resolve(__dirname, "../../docs/engineering-remediation-23g.html"), "utf8"));
    const check = await extract(annex);
    assert.equal(check.numpages, 4);
    for (const label of ["23F-8", "23G-1", "23G-6", "HOLD", "专项验收"]) assert.ok(check.text.replace(/\s/g, "").includes(label), label);
    await save("StudyBridge_23F8_23G_122-125.pdf", annex);
    const sheet = "<!doctype html><meta charset=utf-8><style>@page{size:900px 1200px;margin:0}" +
      "*{box-sizing:border-box}body{margin:0;color:#193654;font:27px/1.55 sans-serif}" +
      "section{width:900px;height:1200px;break-after:page;padding:82px}" +
      "h1{font-size:46px;line-height:1.2}h2{color:#09716e;font-size:34px}small{font-size:21px;color:#286d72}" +
      "p{max-width:710px}strong{display:block;margin-top:56px}table{border-collapse:collapse;width:100%}" +
      "td,th{padding:13px;text-align:left;border-bottom:2px solid #c5d5df}svg{display:block;margin-top:28px}</style>";
    const graphic = '<svg width="720" height="235" viewBox="0 0 720 235">' +
      '<path d="M80 12V185H695" fill="none" stroke="#193654" stroke-width="3"/>' +
      '<path d="M80 155L320 95L560 35" fill="none" stroke="#00827b" stroke-width="5"/>' +
      '<g font-size="21"><text x="16" y="161">0.20</text><text x="16" y="101">0.60</text><text x="16" y="41">1.00</text>' +
      '<text x="75" y="215">0</text><text x="315" y="215">2</text><text x="555" y="215">4</text>' +
      '<text x="602" y="215">x / mm</text><text x="100" y="28">V / V</text></g></svg>';
    const chart = await print(sheet + "<section><small>SB-CHART-A</small><h1>Calibration</h1>" + graphic +
      "<p>Assume a linear calibration.</p><p>(a) Find the gain from the graph with units.</p>" +
      "<p>(b) Interpolate the reading at 3 mm. Show which two points you used and cite this page.</p></section>");
    const chartText = await extract(chart);
    assert.equal(chartText.numpages, 1);
    assert.ok(chartText.text.includes("SB-CHART-A"));
    assert.doesNotMatch(chartText.text, /Worked check|0\.80 V|0\.20 V\/mm/);
    await save("02_Controls/BlindChart/Calibration.pdf", chart);
    await save("03_Review/ChartKey.txt", "SB-CHART-A, page 1. Slope 0.20 V/mm, output 0.80 V at 3 mm. " +
      "For example interpolate between (2 mm, 0.60 V) and (4 mm, 1.00 V).");
    const answers = [];
    for (const [i, [title, formula, problem, answer]] of topics.entries()) {
      const n = i + 1;
      const tag = "SB-L" + n;
      const p1 = "<section><small>STUDYBRIDGE  /  SYNTHETIC COURSE     +     " + tag +
        "-A</small><h1>Lecture " + n + "<br>" + title + "</h1><h2>" + formula +
        "</h2><p>" + problem + "</p><strong>Check the assumptions</strong>" +
        "<p>Use the stated units and cite the exact page. Do not infer that a missing source was available.</p></section>";
      const p2 = "<section><small>" + tag + "-B     /     PAGE 2</small><h1>Worked check</h1><h2>" + answer +
        "</h2><p>Calibration series used in this course</p><table><tr><th>x (mm)</th><td>0</td><td>2</td><td>4</td></tr>" +
        "<tr><th>V (V)</th><td>0.20</td><td>0.60</td><td>1.00</td></tr></table>" + graphic +
        "<strong>Exam scope</strong>Lectures 1 to 5 only. Lecture 6 is extension material.</section>";
      // Render only the question. Cropping the worked PDF can leave an
      // answer in hidden text or embedded assets.
      const blind = await print(sheet + p1);
      const question = await extract(blind);
      assert.equal(question.numpages, 1);
      assert.ok(question.text.includes(tag + "-A"));
      assert.doesNotMatch(question.text, /Worked check|SB-L\d+-B/);
      await save("04_Blind/Lecture " + n + ".pdf", blind);
      const pdf = await print(sheet + p1 + p2);
      const result = await extract(pdf);
      assert.equal(result.numpages, 2);
      assert.ok(result.text.includes(tag + "-A") && result.text.includes(tag + "-B"));
      await save("01_Course/Lecture " + n + ".pdf", pdf);
      answers.push([n, formula, answer, tag + "-A", tag + "-B"].join(" | "));
      if (n === 2) {
        const scan = await PDFDocument.create();
        for (const html of [p1, p2]) {
          await page.setContent(sheet + html);
          const image = await scan.embedPng(await page.screenshot());
          scan.addPage([540, 720]).drawImage(image, { x: 0, y: 0, width: 540, height: 720 });
          if (html === p1) {
            const single = Buffer.from(await scan.save({ useObjectStreams: false }));
            const check = await extract(single);
            assert.ok(check.numpages === 1 && !check.text.trim());
            await save("02_Controls/BlindScan/Lecture 2.pdf", single);
          }
        }
        const raw = Buffer.from(await scan.save({ useObjectStreams: false }));
        const imageOnly = await extract(raw);
        assert.ok(imageOnly.numpages === 2 && !imageOnly.text.trim());
        await save("02_Controls/Scan/Lecture 2.pdf", raw);
      }
    }
    for (const rev of ["A", "B"]) await save("02_Controls/" + rev + "/Lecture 2.txt",
      "Revision " + rev + " control only. Marker " + rev.repeat(4) + ". No calibration values here.");
    await save("02_Controls/Lecture 10.txt", "EXCLUDED-10. Different equipment, gain 9.90 V/mm. Outside the syllabus.");
    for (const size of [240000, 1030000]) {
      const start = "S" + size + "-BEGIN ", middle = "MID-" + size + " ", end = "END-" + size;
      const source = start.padEnd(size / 2, "example ") + middle.padEnd(size / 2 - end.length, "control ") + end;
      assert.equal(source.length, size);
      await save("02_Controls/Long-" + size + ".txt", source);
    }
    await save("04_Blind/Scope.txt", "Exam scope: Lectures 1 to 5 only. Lecture 6 is extension material.");
    await save("03_Review/Key.txt", "每讲第 1 页为原题，第 2 页为答案和图表。仅供评分，不交给模型。\n" + answers.join("\n"));
    await save("03_Review/Results.csv", "\uFEFF编号,候选提交,账号代号,思考强度,输入及操作,预期,实际结果,引用核对,首字毫秒,完成毫秒,费用及币种,重复扣量,结论,复查人,证据\n" +
      ["Q1","Q2","Q3","Q4","Q5","Q6","Q7","扫描","同名","缺讲","长文","超限","选文","中断","跨账号","回退","真机","沙盒"]
        .map(id => id + ",".repeat(12) + "未测,,").join("\n"));
    await save("README.txt", "先读手册第 125 页。仅使用隔离账号。01_Course 含答案，只测检索、图表与定位。每次建独立合成课程和新对话。\n" +
      "盲测只上传 04_Blind。扫描盲测用 02_Controls/BlindScan 替换第 2 讲，严禁混入双页版和评分文件。\n" +
      "单独建课测图表推理时只上传 02_Controls/BlindChart。第 1 讲只测零点读取。\n" +
      "02_Controls 内的对照项每次只改一项。扫描件替换第 2 讲。同名 A、B 单独及一起测，核对各自标记。第 10 讲用作干扰。\n" +
      "长文核对 BEGIN、MID、END 及分段连续性。超限须告知范围。03_Review 只供人工评分，绝不上传模型。费用在质量合格后比较。\n" +
      "样本生成与结构检查不计作真实验收。SHA256SUMS 记录相对路径和摘要。");
    await save("SHA256SUMS", Object.entries(files).map(([file, sum]) => sum + "  " + file + "\n").join(""));
    console.log("23G kit: four manual pages, six two-page lectures, six blind questions, both scans, controls and rating sheets verified.");
  } finally { await browser.close(); }
}

build(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
