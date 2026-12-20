"use strict";
// Exercise the production entry point with a disposable account. No live services.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const email = "student@example.test";

async function serve() {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.STUDYBRIDGE_DB, "local");
  assert.equal(process.env.PORT, "0");
  await assert.rejects(fs.lstat(path.join(root, ".env")), { code: "ENOENT" });
  const net = require("node:net");
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (port, host, ready) {
    assert.equal(port, 0);
    return listen.call(this, port, "127.0.0.1", ready);
  };
  net.Socket.prototype.connect = global.fetch = () => { throw Error("Outbound request in isolated test"); };
  const { hashPassword } = require("../../lib/security");
  const student = { id: "student", email, name: "student", role: "student", membershipTier: "standard",
    profile: { sbId: "student0" }, passwordHash: await hashPassword(process.env.SAMPLE_PASSWORD) };
  await fs.writeFile(process.env.LOCAL_DB_FILE, JSON.stringify({
    users: { student }, emailIndex: { [email]: student.id }, courses: {}, documents: {}, messages: {}, sessions: {}
  }), { flag: "wx", mode: 0o600 });
  require("../../server.js");
}

function fakeMicrophone() {
  window.tracksStopped = 0;
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
    getUserMedia: async () => ({ getTracks: () => [{ stop() { window.tracksStopped++; } }] })
  } });
  window.MediaRecorder = class {
    static isTypeSupported(type) { return type === "audio/webm"; }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable({ data: new Blob(["fixture"], { type: "audio/webm" }) });
      this.onstop();
    }
  };
}

function fixtures() {
  const start = Date.now();
  const items = ["LEC", "DDL", "TUT", "EVENT", "DDL"].map((kind, index) => ({
    docId: "doc" + index, title: "Task " + index, courseId: "general", kind,
    startsAt: new Date(start + (index + 2) * 86400000).toISOString(), timeZone: "Asia/Shanghai"
  }));
  const messages = [
    { role: "user", content: "Earlier question", attachments: [{ name: "lecture.pdf", kind: "file" }],
      fileReferences: [{ number: 1, name: "lecture.pdf" }] },
    { role: "assistant", content: "Conclusion (Source: Course pack, p. 2). [Worksheet](https://example.test/worksheet)" }
  ].map((row, i) => ({ ...row, id: "message" + i, userId: "student", courseId: "general",
    conversationId: "default", kind: "message", createdAt: new Date(start - 2000 + i).toISOString() }));
  return { items, messages };
}

async function check(browser, engine, baseURL, password) {
  const mobile = engine === "webkit";
  const context = await browser.newContext({
    baseURL, locale: "zh-CN", timezoneId: "Asia/Shanghai", isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 920 }, serviceWorkers: "block"
  });
  const failures = [];
  const { items, messages } = fixtures();
  const transcripts = [];
  const prompt = "Synthetic source visibility check";
  let allowFixtureReply = false;
  try {
    const login = await context.request.post("/api/auth/login?view=workspace", { data: { identifier: email, password } });
    assert.equal(login.status(), 200);
    assert.equal((await login.json()).user.id, "student");
    await context.addInitScript(fakeMicrophone);
    await context.route("**/*", route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== baseURL) return route.abort();
      const endpoint = url.pathname;
      if (endpoint === "/api/study/transcribe") {
        transcripts.push(req.postDataJSON());
        return route.fulfill({ json: { text: "模拟语音" } });
      }
      if (allowFixtureReply && endpoint === "/api/courses/general/chat" && req.method() === "POST"
          && req.postDataJSON().message === prompt) {
        allowFixtureReply = false;
        const pair = [
          { role: "user", content: prompt },
          { role: "assistant", content: "Fresh answer (Source: New reading, p. 3)." }
        ].map((row, i) => ({ ...row, id: "new" + i, userId: "student", courseId: "general",
          conversationId: "default", kind: "message", createdAt: new Date().toISOString() }));
        messages.push(...pair);
        return route.fulfill({ json: { messages: pair } });
      }
      if (endpoint.endsWith("/chat") || (endpoint.includes("/study-jobs") && req.method() !== "GET")) {
        failures.push("Unexpected message or task submission");
        return route.abort();
      }
      if (req.method() === "GET") {
        if (endpoint === "/api/schedule/items") return route.fulfill({ json: { items, courses: [] } });
        if (endpoint === "/api/courses/general/messages") return route.fulfill({ json: { messages } });
        if (endpoint === "/api/courses/general/file-library") return route.fulfill({ json: {
          files: [{ number: 1, name: "lecture.pdf", kind: "file", excerpt: "Sample" }]
        } });
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => failures.push(error.message));
    page.on("response", response => {
      const endpoint = new URL(response.url()).pathname;
      if (endpoint.startsWith("/api/") && response.status() >= 400) failures.push(endpoint + " " + response.status());
    });
    await page.goto("/app?page=study", { waitUntil: "domcontentloaded" });
    const input = page.locator("#workspace:not([inert]) #chatInput");
    await input.waitFor();
    await page.locator("#messages .chat-file").filter({ hasText: "lecture.pdf" }).waitFor();
    const reply = page.locator("#messages .message.ai .reply-content");
    await reply.getByRole("link", { name: "Worksheet" }).waitFor();
    assert.match(await reply.innerText(), /Conclusion/);
    const source = reply.locator(".study-source-annotation");
    assert.equal(await source.count(), 1);
    assert.equal(await source.isVisible(), false);

    const appearancePath = "/api/me/appearance";
    const appearanceResponse = method => page.waitForResponse(response =>
      new URL(response.url()).pathname === appearancePath && response.request().method() === method);
    async function toggleSources(show) {
      if (mobile) {
        await page.locator('.mobile-page-bar [data-mobile-action="study-panel"]:visible').first().click();
        await page.locator('.mobile-study-bar [data-mobile-action="menu"]:visible').first().click();
      }
      await page.locator('.sidebar:not([inert]) [data-action="settings"]:visible').first().click();
      const dialog = page.locator("dialog.settings-dialog[open]");
      await dialog.locator('[data-settings-section="appearance"]').click();
      const panel = dialog.locator("#settings-panel-appearance");
      await panel.waitFor();
      const selector = 'input[name="sb-reply-sources"][role="switch"]';
      assert.equal(await dialog.locator(selector).count(), 1);
      assert.equal(await dialog.locator("#settings-panel-about").locator(selector).count(), 0);
      const toggle = panel.locator(selector);
      await toggle.waitFor();
      assert.equal(await toggle.isChecked(), !show);
      const [saved] = await Promise.all([appearanceResponse("PUT"), toggle.click()]);
      assert.equal(saved.status(), 200);
      assert.equal((await saved.json()).appearance.showReplySources === true, show);
      assert.equal(await toggle.isChecked(), show);
      await dialog.locator(".settings-close").click();
      if (mobile) await page.locator('.side-nav [data-page="study"]:visible').first().click();
      await input.waitFor();
    }
    async function checkBothReplies(show) {
      await reply.filter({ hasText: "Fresh answer" }).waitFor();
      await reply.getByRole("link", { name: "Worksheet" }).waitFor();
      assert.equal(await source.count(), 2);
      for (const token of ["Course pack", "New reading"]) {
        const annotation = source.filter({ hasText: token });
        assert.equal(await annotation.count(), 1);
        assert.equal(await annotation.isVisible(), show);
      }
    }
    async function checkSaved(show) {
      // Check the actual local account's GET response, not just cached styling.
      const [loaded] = await Promise.all([appearanceResponse("GET"), page.reload({ waitUntil: "domcontentloaded" })]);
      assert.equal(loaded.status(), 200);
      assert.equal((await loaded.json()).appearance.showReplySources === true, show);
      await input.waitFor();
      await checkBothReplies(show);
    }
    await toggleSources(true);
    await source.waitFor();
    await input.fill(prompt);
    allowFixtureReply = true;
    await page.locator('.compose-row [data-action="send-chat"]').click();
    await checkBothReplies(true);
    assert.equal(allowFixtureReply, false);
    await checkSaved(true);
    await toggleSources(false);
    await checkBothReplies(false);
    await checkSaved(false);

    const upcoming = page.locator("#studyUpcoming");
    const summary = upcoming.locator(":scope > summary");
    await summary.filter({ hasText: "Task 0" }).waitFor();
    await summary.locator("[data-countdown]").waitFor();
    await summary.click();
    await upcoming.locator(".study-upcoming-more > summary").click();
    await upcoming.getByText("Task 4", { exact: true }).waitFor();
    const filter = upcoming.locator("#studyUpcomingType");
    await filter.selectOption("DDL");
    await summary.filter({ hasText: "Task 1" }).waitFor();
    assert.deepEqual(await upcoming.locator("li b").allTextContents(), ["Task 4"]);
    assert.equal(await upcoming.locator('a[data-page="schedule"]').getAttribute("href"), "/app?page=schedule");
    await summary.click();

    // Private compatibility build: retain both DDLs after filtering the upcoming list.
    const deadline = page.locator('.study-workspace [data-action="daily-study-open"][data-pending-ddl]:visible');
    await deadline.waitFor();
    assert.equal(await deadline.count(), 1);
    await deadline.click();
    const panel = page.locator(".daily-study-panel");
    await panel.locator(".daily-compact").waitFor();
    for (const id of ["doc1", "doc4"]) {
      assert.equal(await panel.locator('[data-action="daily-toggle"][data-doc="' + id + '"]').count(), 1);
    }
    await panel.locator('[data-action="daily-study-close"]').click();
    await panel.waitFor({ state: "detached" });

    // Separately verify draft text, server-assigned file number and removal.
    const beforeSelection = await input.inputValue();
    const library = page.locator(".chat-file-library");
    await library.locator("summary").click();
    await library.locator('[data-file-number="1"]').click();
    assert.equal(await input.inputValue(),beforeSelection);
    const chip = page.locator(".composer .file-reference-chip");
    assert.equal(await chip.locator(".file-reference-name").textContent(),"lecture.pdf");
    assert.equal(await chip.locator("button").getAttribute("data-number"),"1");
    await chip.locator("button").click();
    assert.equal(await chip.count(),0);
    assert.equal(await input.inputValue(),beforeSelection);
    assert.equal(await deadline.count(), 1);
    if (await library.evaluate(node => node.open)) await library.locator("summary").click();

    const effort = page.locator("#studyThinkingEffort");
    assert.deepEqual(await effort.locator("option").evaluateAll(options => options.map(o => [o.value, o.disabled])),
      [["low", false], ["medium", false], ["high", false], ["xhigh", true], ["max", true]]);
    await effort.selectOption("high");
    const draft = "Existing draft · ";
    await input.fill(draft);
    const mic = page.locator('.study-mic[data-action="study-voice"]');
    const press = locator => mobile ? locator.tap() : locator.click();
    await press(mic);
    const recording = page.locator('.study-mic[data-phase="recording"]');
    await recording.waitFor();
    const send = page.locator('.compose-row [data-action="send-chat"]');
    assert.ok(await send.isDisabled());
    await press(recording);
    await page.waitForFunction(expected => document.querySelector("#chatInput")?.value === expected, draft + "模拟语音");
    assert.equal(await page.evaluate(() => window.tracksStopped), 1);
    assert.equal(transcripts.length, 1);
    assert.equal(transcripts[0].fileType, "audio/webm");
    assert.ok(transcripts[0].fileData.endsWith(Buffer.from("fixture").toString("base64")));
    assert.ok(await send.isEnabled());
    assert.equal(await effort.inputValue(), "high");
    await page.locator("#chatFile").setInputFiles({ name: "pending.txt", mimeType: "text/plain", buffer: Buffer.from("draft") });
    await page.locator('[data-action="remove-chat-file"][aria-label*="pending.txt"]').waitFor();
    assert.equal(await input.inputValue(), draft + "模拟语音");
    assert.deepEqual(failures, []);
    console.log(engine + ": upcoming, filters, reference chips, personalization switch and reload on old/new replies, thinking access, dictation and attachments passed");
  } finally { await context.close(); }
}

async function run(engine) {
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-promotion-141-"));
  const password = randomUUID();
  const child = spawn(process.execPath, [__filename, "--local-server"], {
    cwd: root, stdio: ["ignore", "pipe", "inherit"],
    env: { NODE_ENV: "test", PORT: "0", HOME: dir, TMPDIR: dir, LOCAL_DB_FILE: path.join(dir, "db.json"),
      STUDYBRIDGE_DB: "local", LOCAL_DB_BACKUP_DISABLED: "true", SESSION_SECRET: randomUUID(), SAMPLE_PASSWORD: password }
  });
  let browser;
  try {
    const baseURL = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Local server timeout")), 20000);
      let output = "";
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(timer); reject(Error("Local server stopped")); });
      child.stdout.on("data", bytes => {
        output += bytes;
        const port = output.match(/http:\/\/localhost:(\d+)/)?.[1];
        if (port) { clearTimeout(timer); resolve("http://127.0.0.1:" + port); }
      });
    });
    browser = await pw[engine].launch({ proxy: { server: "http://127.0.0.1:1", bypass: "127.0.0.1,localhost" } });
    await check(browser, engine, baseURL, password);
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const engine = process.argv[2];
(engine === "--local-server" ? serve() : run(engine)).catch(error => { console.error(error); process.exitCode = 1; });
