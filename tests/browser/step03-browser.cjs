"use strict";
// Run from an isolated checkout. Only local synthetic accounts are used.
// OFFICE_PLAYWRIGHT_MODULE points to the same Playwright build as the Office CI job.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

async function serve(messages = {}, seed) {
  const root = process.cwd();
  await assert.rejects(fs.lstat(path.join(root, ".env")), {code:"ENOENT"});
  // Keep the real HTTP stack. Block outbound connections and only bind loopback.
  const net = require("node:net");
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function(port, host, ready) {
    assert.equal(port, 0);
    return listen.call(this, port, "127.0.0.1", ready);
  };
  net.Socket.prototype.connect = global.fetch = () => { throw Error("External connection in local replay"); };
  const { hashPassword } = require(path.join(root, "lib/security"));
  const passwordHash = await hashPassword(process.env.SAMPLE_PASSWORD);
  const users = {}, emailIndex = {};
  for (const id of ["student","delegate"]) {
    const email = id + "@example.test";
    users[id] = {id, email, name:id, passwordHash, role:id === "delegate" ? "co-admin" : "student",
      profile:{sbId:id.padEnd(8,"0")}, membershipTier:"standard"};
    emailIndex[email] = id;
  }
  const data = { users, emailIndex, sessions:{}, courses:{}, documents:{}, messages };
  if (seed) seed(data);
  await fs.writeFile(process.env.LOCAL_DB_FILE, JSON.stringify(data),
    {flag:"wx",mode:0o600});
  require(path.join(root, "server.js"));
}

function start(child) {
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(Error("Local server not ready")),20000);
    let out = "";
    child.once("error",reject);
    child.once("exit",()=>{ clearTimeout(timer);reject(Error("Local server stopped")); });
    child.stdout.on("data",chunk=>{
      out += chunk;
      const match = out.match(/http:\/\/localhost:(\d+)/);
      if (match) { clearTimeout(timer);resolve("http://127.0.0.1:"+match[1]); }
    });
  });
}

async function postFrom(page, endpoint, click) {
  const [response] = await Promise.all([
    page.waitForResponse(r=>r.request().method()==="POST" && endpoint.test(new URL(r.url()).pathname)),
    page.locator(click).click()
  ]);
  assert.ok(response.ok(), "Local request returned " + response.status());
  return response.json();
}

async function login(browser, baseURL, password, id, area) {
  const context = await browser.newContext({baseURL,locale:"zh-CN",viewport:{width:1440,height:940},serviceWorkers:"block"});
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto("/app?page="+area);
  await page.locator("#authEmail").fill(id === "delegate" ? id : id + "@example.test");
  await page.locator("#authPassword").fill(password);
  const {user} = await postFrom(page,/^\/api\/auth\/login$/,'[data-action="login"]');
  assert.equal(user.id,id);
  assert.equal(user.role,id === "delegate" ? "co-admin" : "student");
  await page.locator("#workspace").waitFor();
  return page;
}

async function study(page) {
  const ids = [];
  for (const name of ["Calculus", "Sensors"]) {
    const r = await page.request.post("/api/courses",{data:{name}});
    assert.equal(r.status(),201);
    ids.push((await r.json()).course.id);
  }
  await page.goto("/app?page=study");
  for (const id of [...ids,ids[0]]) {
    await page.locator('.course-folder-name[data-id="'+id+'"]').click();
    await page.locator('#workspace[data-course-id="'+id+'"] #chatInput').waitFor();
  }
  assert.equal(await page.locator('[data-action="mode-admin"]').count(),0);
  console.log("Student e-mail login and course switching passed");
  await page.goto("/app?page=schedule");
  await page.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length > 0);
  if (!await page.locator("#scheduleManual[open]").count()) await page.locator("#scheduleManual > summary").click();
  if (!await page.locator(".schedule-manual-fields[open]").count()) await page.locator(".schedule-manual-fields > summary").click();
  await page.locator("#scheduleTitle").fill("Synthetic worksheet");
  await page.locator("#scheduleKind").selectOption("DDL");
  const day = await page.evaluate(() => {
    const d = new Date();
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  });
  await page.locator("#scheduleDate").fill(day);
  await page.locator("#scheduleClock").fill("23:58");
  await postFrom(page,/^\/api\/courses\/[^/]+\/documents$/,'[data-action="add-schedule"]');
  await page.goto("/app?page=schedule");
  await page.waitForFunction(()=>performance.getEntriesByName("studybridge:initial-page-settled").length > 0);
  await page.locator('#workspace [data-action="daily-open"]:visible').first().click();
  await postFrom(page,/^\/api\/schedule\/manage$/,'[data-action="daily-toggle"][aria-checked="false"]');
  const {items} = await (await page.request.get("/api/schedule/items")).json();
  assert.equal(items.length,1);
  assert.equal(items[0].title,"Synthetic worksheet");
  assert.ok(items[0].completedAt);
  console.log("Schedule save, reload and checklist completion passed");
}

async function quota(page) {
  // The old API remains available for campaigns, sharing the same allowance.
  const {actorId,csrfToken,quota} = await (await page.request.get("/api/admin/invites")).json();
  for (const n of [1,2]) {
    const res = await page.request.post("/api/admin/invites", {
      headers:{"x-csrf-token":csrfToken}, data:{actorId,month:quota.month,requestId:"campaign-"+n}
    });
    assert.equal(res.status(),201);
    assert.equal((await res.json()).quota.remaining,3-n);
  }
  await page.goto("/app?page=admin&section=gifts");
  const submit = page.locator('[data-action="gift-plus"]');
  await page.locator(".gift-quota").filter({hasText:/1 (?:\/|of) 3/}).waitFor();
  assert.equal(await page.locator("#inviteRole,.invite-row,[data-action=coadmin-invite]").count(),0);
  await page.locator("#giftRecipient").fill("student0");
  await submit.click();
  await page.locator('.gift-dialog [value="cancel"]').click();
  assert.equal((await (await page.request.get("/api/admin/membership-gifts")).json()).quota.remaining,1);
  await submit.click();
  const result = await postFrom(page,/^\/api\/admin\/membership-gifts$/,'.gift-dialog [value="gift"]');
  assert.equal(result.changed,true);
  assert.equal(result.quota.remaining,0);
  await page.goto("/app?page=admin&section=gifts");
  await page.locator('[data-action="gift-plus"]:disabled').waitFor();
  assert.equal(await page.locator(".gift-history li").count(),1);
  console.log("Campaign codes and confirmed gifts share quota. Reload preserves history and exhausted state.");
}

async function withServer(script, replay) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"sb-03-browser-"));
  const password = randomUUID();
  const child = spawn(process.execPath,[script,"--local-server"],{
    env:{NODE_ENV:"test",PORT:"0",HOME:dir,TMPDIR:dir,LOCAL_DB_FILE:path.join(dir,"db.json"),
      STUDYBRIDGE_DB:"local",LOCAL_DB_BACKUP_DISABLED:"true",SESSION_SECRET:randomUUID(),SAMPLE_PASSWORD:password},
    stdio:["ignore","pipe","inherit"]
  });
  try {
    await replay(await start(child), password);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child,"exit"); child.kill(); await exited;
    }
    await fs.rm(dir,{recursive:true,force:true});
  }
}

async function run(base, password) {
  const { chromium } = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const browser = await chromium.launch();
  try {
    await require("./login-session.cjs").verifyLogin(browser, base, password);
    const student = await login(browser,base,password,"student","study");
    await study(student);
    const delegate = await login(browser,base,password,"delegate","admin");
    await quota(delegate);
    const {user} = await (await student.request.get("/api/me")).json();
    assert.equal(user.id,"student");
    assert.equal(user.membershipTier,"plus");
  } finally {
    await browser.close();
  }
}
module.exports = { serve, withServer };
if (require.main === module) {
  (process.argv[2] === "--local-server" ? serve() : withServer(__filename, run))
    .catch(error=>{ console.error(error); process.exitCode=1; });
}
