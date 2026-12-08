'use strict';
const net = require('node:net');
const fail = (code, message) => Object.assign(new Error(message), {statusCode:code});
const limit = 50 * 1024 * 1024;
let active = 0;

async function convertOffice(fileName, bytes, socketPath) {
  const ext = /\.(docx?|pptx?)$/i.exec(fileName)?.[1].toLowerCase();
  if (!ext || !bytes.length || bytes.length > limit) throw fail(400,'Invalid Office file.');
  const signature = ext.endsWith('x') ? '504b0304' : 'd0cf11e0a1b11ae1';
  if (bytes.subarray(0,signature.length/2).toString('hex') !== signature) throw fail(400,'Invalid Office file format.');
  if (active >= 2) throw fail(429,'文件转换中，请稍后重试。 / The converter is busy. Try again shortly.');
  active++;
  try {
    return await new Promise((resolve,reject) => {
      const socket = net.createConnection(socketPath), chunks = [];
      let size = 0;
      const deadline = setTimeout(() => socket.destroy(fail(408,'文件转换超时。 / Conversion timed out.')),90000);
      socket.once('connect',() => {socket.write(ext+'\n');socket.end(bytes);});
      socket.on('data',chunk => {
        size += chunk.length;
        if (size > limit) socket.destroy(fail(413,'Converted PDF exceeds 50 MB.'));
        else chunks.push(chunk);
      });
      socket.on('error',e => reject(e.statusCode ? e : fail(503,'转换服务暂不可用。 / Document conversion is unavailable.')));
      socket.once('end',() => {
        const pdf = Buffer.concat(chunks);
        if (pdf.subarray(0,5).toString() !== '%PDF-' || !pdf.subarray(-1024).includes('%%EOF')) return reject(fail(422,'无法转换此文件，请检查文件是否损坏或有密码。 / Could not convert this file. Check its format or password.'));
        resolve(pdf);
      });
      socket.once('close',() => {clearTimeout(deadline);reject(fail(503,'Conversion interrupted.'));});
    });
  } finally { active--; }
}
module.exports = {convertOffice};
