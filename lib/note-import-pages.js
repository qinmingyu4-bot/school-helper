// Runs off the HTTP event loop so text extraction cannot block annotation saves.
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {parentPort, workerData} = require('node:worker_threads');
const {convertOffice} = require('./note-import');
const {extractPdfLocations} = require('./study-citations');
const {courseFileBytes} = require("../shared/files").uploadLimits;

async function prepare({directory, name, socket}) {
  const ext = path.extname(name).toLowerCase();
  let pdf = await fs.readFile(path.join(directory,'source'));
  if (/^\.(?:docx?|pptx?)$/.test(ext)) {
    pdf = await convertOffice(name,pdf,socket);
  } else if (ext !== '.pdf') {
    const {PDFDocument} = require('pdf-lib');
    const output = await PDFDocument.create();
    const image = ext === '.png' ? await output.embedPng(pdf) : await output.embedJpg(pdf);
    const size = image.scale(840 / Math.max(image.width,image.height));
    output.addPage([size.width,size.height]).drawImage(image,{x:0,y:0,...size});
    pdf = Buffer.from(await output.save());
  }
  if (pdf.length > courseFileBytes || pdf.subarray(0,5).toString() !== '%PDF-') throw Error('Invalid or oversized PDF.');
  const compact = text => String(text || '').replace(/\r\n?/g,'\n').replace(/[^\S\n]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();
  let parsed;
  try { parsed = await extractPdfLocations(require('pdf-parse'),Uint8Array.from(pdf),compact); } catch { /* Scanned pages can still be annotated. */ }
  if (!parsed?.pages) {
    const {PDFDocument} = require('pdf-lib');
    parsed = {...parsed,pages:(await PDFDocument.load(pdf)).getPageCount()};
  }
  if (!parsed.pages) throw Error('The file has no pages.');
  if (ext !== '.pdf') await fs.writeFile(path.join(directory,'pages.pdf'),pdf,{mode:0o600});
  await fs.writeFile(path.join(directory,'pages.json'),JSON.stringify({
    text:parsed.text || 'No readable text was extracted. Inspect the original PDF page visuals; do not invent unreadable content.',
    pages:parsed.pages,sourcePages:parsed.sourcePages || []
  }),{mode:0o600});
  return (parsed.text || '').slice(0,4000);
}
prepare(workerData).then(text=>parentPort.postMessage({text}),error=>parentPort.postMessage({error:error.message}));
