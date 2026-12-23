// Run on the Ubuntu deployment image against the installed socket worker.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Document,Packer,Paragraph,PageBreak} = require('docx');
const Presentation = require('pptxgenjs');
const {PDFDocument} = require('pdf-lib');
const {convertOffice} = require('../../lib/note-import');

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'note-import-'));
  try {
    const word = new Document({sections:[{children:[new Paragraph('Lecture 1'),new Paragraph({children:[new PageBreak()]}),new Paragraph('Lecture 2')]}]});
    await fs.writeFile(path.join(dir,'lecture.docx'),await Packer.toBuffer(word));
    const slides = new Presentation();
    slides.addSlide().addText('Chapter 1',{x:1,y:1,w:6,h:1});
    slides.addSlide().addText('Chapter 2',{x:1,y:1,w:6,h:1});
    await slides.writeFile({fileName:path.join(dir,'lecture.pptx')});
    for (const [format,old] of [['docx','doc'],['pptx','ppt']]) {
      execFileSync('soffice',['--headless','--convert-to',old,'--outdir',dir,path.join(dir,'lecture.'+format)]);
      for (const ext of [format,old]) {
        const filename='lecture.'+ext;
        const pdf=await convertOffice(filename,await fs.readFile(path.join(dir,filename)),process.env.STUDYBRIDGE_NOTE_CONVERTER_SOCKET || '/run/studybridge-notes-beta.sock');
        assert.equal((await PDFDocument.load(pdf)).getPageCount(),2,filename);
        console.log(filename+' preserved both pages');
      }
    }
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
