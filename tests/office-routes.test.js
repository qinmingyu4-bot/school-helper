const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {Module}=require('node:module');
const {Readable}=require('node:stream');
const {SESSION_COOKIE,hashToken}=require('../lib/security');
const M=require('../public/office-model');

test('Office routes enforce login, actor identity and sharing ownership without starting a network listener',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'sb-office-routes-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const filename=path.resolve(__dirname,'../server.js');
  const source=(await fs.readFile(filename,'utf8')).split('\nconst server = http.createServer(')[0].replace('loadEnvFile();','');
  const loaded=new Module(filename,module);loaded.filename=filename;loaded.paths=module.paths;
  loaded._compile(source+'\nmodule.exports={routeApi,db};',filename);
  const {routeApi,db}=loaded.exports;db.dynamo=null;db.local.file=path.join(directory,'db.json');
  for(const id of ['alice','bob']){
    await db.createUser({id,name:id,email:id+'@example.test',profile:{},passwordVersion:0});
    await db.createSession({tokenHash:hashToken(id),userId:id,expiresAt:Date.now()+60000,passwordVersion:0});
  }
  const request=async(url,{who,body,headers={},method=body?"POST":"GET"}={})=>{
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);req.url=url;req.method=method;req.headers={'content-type':'application/json',...(who?{cookie:`${SESSION_COOKIE}=${who}`}:{ }),...headers};
    const result = { headers: {} };
    const res = {
      setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
      getHeader(name) { return result.headers[name.toLowerCase()]; },
      writeHead(status, headers) { result.status = status; Object.assign(result.headers, headers); },
      end(body) { result.body = Buffer.isBuffer(body) && result.headers["content-type"]?.includes("spreadsheetml")
        ? body : body ? JSON.parse(body) : null; },
    };
    try{await routeApi(req,res);}catch(error){result.status=error.statusCode||500;result.body={error:error.message};}
    return result;
  };
  await t.test("spreadsheet exports and imports keep identities, formulas, styles and literal codes", async () => {
    async function asOwner(action, values) {
      const url = "/api/office/" + action;
      const body = { kind: "sheets", ownerId: "alice", name: "验证.xlsx", ...values };
      assert.equal((await request(url, { body })).status, 401);
      assert.equal((await request(url, { who: "bob", body })).status, 403);
      const result = await request(url, { who: "alice", body });
      assert.equal(result.status, 200, result.body?.error);
      return result;
    }
    const model = M.fresh("sheets");
    model.sheets[0].cells = {
      A1: { value: "0.25", style: { bold: true, format: "percent" } },
      A2: { value: "=A1*2" }, B1: { value: "'00123" }
    };
    const out = await asOwner("export", { model });
    const xml = new (require("adm-zip"))(out.body).readAsText("xl/worksheets/sheet1.xml");
    assert.ok(xml.includes("<f>A1*2</f><v>0.5</v>"));
    const input = await asOwner("import", { data: "data:" + out.headers["content-type"] + ";base64," + out.body.toString("base64") });
    const { A1, A2, B1 } = input.body.model.sheets[0].cells;
    assert.equal(A1.style.bold, true);
    assert.equal(A1.style.format, "percent");
    assert.equal(A2.value, "=A1*2");
    assert.equal(B1.value, "'00123");
  });
  const unsigned = await request('/api/office/office_route/sync',{body:{}});
  assert.equal(unsigned.status, 401, unsigned.body?.error);
  const {createOfficeService}=require('../lib/office-service');await createOfficeService(db).save('alice','office_route',{kind:'docs',version:0,model:M.fresh('docs')});
  assert.equal((await request('/api/office/office_route/sharing',{who:'alice',body:{actorId:'bob',enabled:true}})).status,403);
  assert.equal((await request('/api/office/office_route/sharing',{who:'alice',body:{actorId:'alice',enabled:true},headers:{'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await request('/api/office/office_route/sharing',{who:'bob',body:{actorId:'bob',enabled:true}})).status,404);
  const shared=await request('/api/office/office_route/sharing',{who:'alice',body:{actorId:'alice',enabled:true}});assert.equal(shared.status,200);
  const body={actorId:'bob',ownerId:'alice',token:shared.body.token,since:0,initial:true,peer:'bob'};
  const joined=await request('/api/office/office_route/sync',{who:'bob',body});assert.equal(joined.status,200);assert.equal(joined.headers['cache-control'],'private, no-store');
  await request('/api/office/office_route/sharing',{who:'alice',body:{actorId:'alice',enabled:false}});
  assert.equal((await request('/api/office/office_route/sync',{who:'bob',body})).status,403);

  for (const kind of ["docs", "sheets", "slides"]) {
    const id = "office_delete_" + kind;
    const file = "/api/office/" + id;
    const draft = { ownerId: "alice", kind, version: 0, model: M.fresh(kind) };
    assert.equal((await request(file, { who: "alice", method: "PUT", body: draft })).status, 200);
    const share = await request(file + "/sharing", { who: "alice", body: { actorId: "alice", enabled: true } });
    assert.equal(share.status, 200);
    const sync = () => request(file + "/sync", { who: "bob", body: { ...body, token: share.body.token } });
    assert.equal((await sync()).status, 200);

    const remove = (who, ownerId) => request(file, { who, method: "DELETE", body: { ownerId } });
    assert.equal((await remove(undefined, "alice")).status, 401);
    assert.equal((await remove("bob", "alice")).status, 403);
    assert.equal((await remove("bob", "bob")).status, 404);
    assert.equal((await remove("alice", "alice")).status, 200);
    assert.equal((await remove("alice", "alice")).status, 200);
    assert.equal((await request(file, { who: "alice" })).status, 404);
    assert.equal((await sync()).status, 403);
    assert.equal((await request(file, { who: "alice", method: "PUT", body: draft })).status, 409);
    const { projects } = (await request("/api/office", { who: "alice" })).body;
    assert.deepEqual(projects.map(project => project.id), ["office_route"]);
    const state = JSON.parse(await fs.readFile(path.join(directory, "db.json"), "utf8"));
    assert(!Object.values(state.materials).some(item => item.courseId === "_office" && item.id.startsWith(id + "#")));
  }
});

test("streaming workbook archive reopens with formulas, cached answers and styles", async () => {
  const Excel = require("exceljs");
  const book = new Excel.stream.xlsx.WorkbookWriter({ useStyles: true, useSharedStrings: true });
  const sheet = book.addWorksheet("练习");
  const row = sheet.addRow(["00123", 0.25, { formula: "B1*2", result: 0.5 }]);
  row.getCell(2).numFmt = "0.00%";
  row.getCell(2).font = { bold: true };
  row.commit();
  await book.commit();
  const copy = new Excel.Workbook();
  await copy.xlsx.load(book.stream.read());
  const data = copy.getWorksheet("练习");
  assert.equal(data.getCell("A1").value, "00123");
  assert.equal(data.getCell("B1").numFmt, "0.00%");
  assert.equal(data.getCell("B1").font.bold, true);
  assert.deepEqual(data.getCell("C1").value, { formula: "B1*2", result: 0.5 });
});
