const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const M = require("../public/office-model");
test(
  "office HTTP APIs authenticate, isolate projects, protect versions, export native files and preview AI changes",
  { timeout: 20000 },
  async (t) => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "studybridge-office-http-"),
    );
    const child = spawn(
      process.execPath,
      ["--require", "./tests/fixtures/office-ai.js", "server.js"],
      {
        cwd: path.resolve(__dirname, ".."),
        env: {
          ...process.env,
          PORT: "0",
          NODE_ENV: "test",
          STUDYBRIDGE_DB: "local",
          LOCAL_DB_FILE: path.join(directory, "db.json"),
          LOCAL_DB_BACKUP_DISABLED: "true",
          OWNER_INVITE_CODE: "office-owner",
          REQUIRE_INVITE_CODE: "true",
          REQUIRE_EMAIL_VERIFICATION: "false",
          OPENAI_API_KEY: "test-office-key",
          OPENAI_WEB_SEARCH: "false",
          ADMIN_EMAILS: "owner@example.test",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          SMTP_HOST: "",
          SMTP_USER: "",
          SMTP_PASS: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stderr.on("data", (chunk) => t.diagnostic(String(chunk)));
    t.after(async () => {
      const exited = once(child, "exit");
      child.kill();
      await exited;
      assert(
        path
          .resolve(directory)
          .startsWith(path.resolve(os.tmpdir()) + path.sep),
      );
      await fs.rm(directory, { recursive: true, force: true });
    });
    const base = await new Promise((resolve, reject) => {
      let output = "";
      const timeout = setTimeout(
        () => reject(Error("Startup timed out")),
        10000,
      );
      child.stdout.on("data", (chunk) => {
        output += chunk;
        const match = output.match(/http:\/\/localhost:(\d+)/);
        if (match) {
          clearTimeout(timeout);
          resolve("http://127.0.0.1:" + match[1]);
        }
      });
      child.on("error", reject);
    });
    const request = (route, { method = "GET", cookie = "", body } = {}) =>
      fetch(base + route, {
        method,
        headers: { cookie, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const register = (email, inviteCode) => ({
      name: email,
      email,
      inviteCode,
      password: "Office-Test-Password1!",
      passwordConfirm: "Office-Test-Password1!",
    });
    assert.equal((await request("/api/office")).status, 401);
    assert.equal(
      (
        await request("/api/office/export", {
          method: "POST",
          body: { kind: "docs", model: M.fresh("docs") },
        })
      ).status,
      401,
    );
    const alice = await request("/api/auth/register", {
      method: "POST",
      body: register("owner@example.test", "office-owner"),
    });
    const cookie = alice.headers.get("set-cookie").split(";")[0],
      user = (await alice.json()).user;
    const invite = await (
      await request("/api/admin/invites", {
        method: "POST",
        cookie,
        body: { label: "Office Bob" },
      })
    ).json();
    const bob = await request("/api/auth/register", {
        method: "POST",
        body: register("bob@example.test", invite.invite.code),
      }),
      foreign = bob.headers.get("set-cookie").split(";")[0];
    for (const kind of M.kinds) {
      const id = "office_http-" + kind,
        model = M.fresh(kind);
      const body = {
        ownerId: user.id,
        kind,
        name: "My " + kind,
        version: 0,
        model,
      };
      const response = await request("/api/office/" + id, {
        method: "PUT",
        cookie,
        body,
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).project.version, 1);
      assert.equal(
        (await request("/api/office/" + id, { cookie: foreign })).status,
        404,
      );
      assert.equal(
        (await request("/api/office/" + id, { method: "PUT", cookie, body }))
          .status,
        409,
      );
      assert.equal(
        (
          await request("/api/office/" + id, {
            method: "PUT",
            cookie: foreign,
            body,
          })
        ).status,
        403,
      );
      const file = await request("/api/office/export", {
        method: "POST",
        cookie,
        body,
      });
      assert.equal(file.status, 200);
      assert.match(file.headers.get("content-disposition"), /^attachment/);
      assert.equal(
        Buffer.from(await file.arrayBuffer()).toString("ascii", 0, 2),
        "PK",
      );
      const suggestion = await request("/api/office/assist", {
        method: "POST",
        cookie,
        body: {
          ownerId: user.id,
          kind,
          prompt: "Please help with this work",
          context: "User material",
        },
      });
      assert.equal(suggestion.status, 200);
      const result = await suggestion.json();
      assert(kind === "slides" ? result.slides[0].title : result.text);
      const saved = await (
        await request("/api/office/" + id, { cookie })
      ).json();
      assert.deepEqual(
        saved.project.model,
        M.normalize(kind, model),
        "AI suggestions must not overwrite the saved project",
      );
    }
    assert.equal(
      (await (await request("/api/office", { cookie: foreign })).json())
        .projects.length,
      0,
    );
    const revisionBody = { ownerId: user.id, kind: "docs", operation: "revise", prompt: "Improve my wording", blocks: [{ id: "b0", text: "My argument" }] };
    assert.equal((await request("/api/office/assist", { method: "POST", body: revisionBody })).status, 401);
    assert.equal((await request("/api/office/assist", { method: "POST", cookie: foreign, body: revisionBody })).status, 403);
    const revision = await request("/api/office/assist", { method: "POST", cookie, body: revisionBody });
    assert.equal(revision.status, 200);
    assert.deepEqual(await revision.json(), { edits: [{ id: "b0", text: "Revised: My argument" }] });
    const unchanged = (await (await request("/api/office/office_http-docs", { cookie })).json()).project;
    assert.deepEqual(unchanged.model, M.normalize("docs", M.fresh("docs")), "Preview must not mutate the project");
    const invalidRevision = await request("/api/office/assist", { method: "POST", cookie, body: { ...revisionBody, blocks: [{ id: "b0", text: "a".repeat(20001) }] } });
    assert.equal(invalidRevision.status, 400);
    for (const kind of ["slides", "sheets"]) {
      const previous = (await (await request("/api/office/office_http-" + kind, { cookie })).json()).project;
      const fresh = M.fresh(kind);
      const source = kind === "slides" ? { slides: [{ ...fresh.slides[0], id: "s0", editable: true, elements: fresh.slides[0].elements.map((el, i) => ({ ...el, id: "e" + i })) }] }
        : { sheets: [{ ...fresh.sheets[0], id: "s0", range: { from: "A1", to: "C10" }, cells: { A1: { value: "10", style: {} }, A2: { value: "20", style: {} } } }] };
      const body = { ownerId: user.id, kind, operation: "revise", prompt: "Revise the existing content", source };
      assert.equal((await request("/api/office/assist", { method: "POST", cookie: foreign, body })).status, 403);
      const response = await request("/api/office/assist", { method: "POST", cookie, body });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.changes.length, 2);
      assert.equal(result.changes[0][kind === "slides" ? "slideId" : "sheetId"], "s0");
      if (kind === "slides") {
        for (const prompt of ["Revise the existing content INVALID_FIRST_PATCH", "推导并核查本页给出的公式"]) {
          const followUp = await request("/api/office/assist", { method: "POST", cookie, body: { ...body, prompt } });
          assert.equal(followUp.status, 200);
          assert.deepEqual((await followUp.json()).changes, result.changes);
        }
      }
      const saved = (await (await request("/api/office/office_http-" + kind, { cookie })).json()).project;
      assert.deepEqual(saved.model, previous.model, "Content revision preview cannot mutate a saved project");
      const badSource = await request("/api/office/assist", { method: "POST", cookie, body: { ...body, source: {} } });
      assert.equal(badSource.status, 400);
    }
    const previewSource = { slides: [0, 1].map((i) => {
      const slide = M.fresh("slides").slides[0];
      return { ...slide, id: "s" + i, editable: true, elements: slide.elements.map((el, n) => ({
        ...el, id: "e" + n, text: n === 0 ? "Archive heading" : el.text,
      })) };
    }) };
    const selected = { slides: [{ ...previewSource.slides[1], editable: false, elements: previewSource.slides[1].elements.slice(0, 1) }] };
    const exactSlideRequests = [
      ['Change the text on slide 2 from "Archive heading" to "Release notes"', previewSource, [{ slideId: "s1", elementId: "e0", set: { text: "Release notes" } }]],
      ['把第2页备注改成「核对公式」', previewSource, [{ slideId: "s1", set: { notes: "核对公式" } }]],
      ['Change the selected text to "Prove the calibration limit"', selected, [{ slideId: "s1", elementId: "e0", set: { text: "Prove the calibration limit" } }]],
      ['把第2页的「Archive heading」改成「Archive heading」', previewSource, []],
    ];
    for (const [prompt, source, changes] of exactSlideRequests) {
      const result = await request("/api/office/assist", {
        method: "POST", cookie, body: { ownerId: user.id, kind: "slides", operation: "revise", prompt, source },
      });
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { changes });
    }
    // A quota rejection must not retry the same edit through a second model.
    const overQuota = await request("/api/office/assist", {
      method: "POST", cookie, body: { ownerId: user.id, kind: "slides", operation: "revise",
        prompt: 'Change the text on slide 2 from "Archive heading" to "Quota guard"', source: previewSource },
    });
    assert.equal(overQuota.status, 429);
    assert.equal(await fs.readFile(path.join(directory, "quota-requests.log"), "utf8"), "gpt-6.1-terra\n");
    const ambiguous = await request("/api/office/assist", {
      method: "POST", cookie, body: { ownerId: user.id, kind: "slides", operation: "revise", prompt: "Rewrite the entire presentation", source: previewSource },
    });
    assert.equal(ambiguous.status, 200);
    assert.equal((await ambiguous.json()).changes.length, 4);
    const course = (await (await request("/api/courses", {
      method: "POST", cookie, body: { name: "Summary course" },
    })).json()).course;
    const route = `/api/courses/${course.id}`;
    const conversation = (await (await request(route + "/conversations", {
      method: "POST", cookie, body: { title: "Separate conversation" },
    })).json()).conversation;
    const sendChat = async (path, body) =>
      assert.equal((await request(path + "/chat", { method: "POST", cookie, body })).status, 201);
    const summarize = (path, conversationId = "default", activeCookie = cookie, ownerId = user.id) =>
      request(path + "/chat-summary", { method: "POST", cookie: activeCookie, body: { ownerId, conversationId, language: "en" } });

    assert.equal((await summarize(route, "default", "")).status, 401);
    assert.equal((await summarize(route, "default", foreign)).status, 404);
    assert.equal((await summarize(route, "missing")).status, 404);
    assert.equal((await summarize(route)).status, 400);
    await sendChat(route, { message: "Explain marginal cost." });
    await sendChat(route, { conversationId: conversation.id, message: "Private sibling conversation." });
    const historyRoute = route + "/messages?conversationId=default";
    const history = await (await request(historyRoute, { cookie })).json();
    const summaries = await Promise.all([summarize(route), summarize(route)]);
    for (const response of summaries) {
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    }
    const [first, duplicate] = await Promise.all(summaries.map((response) => response.json()));
    assert.deepEqual(first.project, duplicate.project);
    assert.deepEqual(await (await request(historyRoute, { cookie })).json(), history);
    const docRoute = "/api/office/" + first.project.id;
    const { project: summary } = await (await request(docRoute, { cookie })).json();
    assert.equal(summary.kind, "docs");
    assert.equal((await request(docRoute, { cookie: foreign })).status, 404);
    assert((await (await request("/api/office", { cookie })).json()).projects.some(({ id }) => id === summary.id));
    assert.deepEqual(summary.model.content.content.map(({ type }) => type), ["heading", "heading", "paragraph", "bulletList"]);
    assert.match(JSON.stringify(summary.model), /Explain marginal cost/);
    assert.doesNotMatch(JSON.stringify(summary.model), /Private sibling conversation/);

    const renamed = await request(docRoute, {
      method: "PUT", cookie, body: { ...summary, ownerId: user.id, name: "My edited summary" },
    });
    assert.equal(renamed.status, 200);
    assert.deepEqual((await (await summarize(route)).json()).project, { id: summary.id, name: "My edited summary" });
    const docx = await request("/api/office/export", { method: "POST", cookie, body: summary });
    assert.equal(docx.status, 200);
    const zip = new (require("adm-zip"))(Buffer.from(await docx.arrayBuffer()));
    assert.match(zip.readAsText("word/document.xml"), /Explain marginal cost/);
    assert.match(zip.readAsText("word/numbering.xml"), /w:numFmt w:val="bullet"/);

    await sendChat(route, { message: "Add the link to average cost." });
    const newer = await (await summarize(route)).json();
    assert.notEqual(newer.project.id, summary.id);

    const general = "/api/courses/general";
    assert.equal((await summarize(general, "default", cookie, "stale-account")).status, 403);
    assert.equal((await summarize(general)).status, 400);
    await sendChat(general, { message: "A general chat topic.", mode: "general" });
    const generalSummary = await (await summarize(general)).json();
    const generalDoc = await (await request("/api/office/" + generalSummary.project.id, { cookie })).json();
    assert.match(JSON.stringify(generalDoc.project.model), /A general chat topic/);

    const beforeInvalid = (await (await request("/api/office", { cookie })).json()).projects.length;
    await sendChat(route, { conversationId: conversation.id, message: "Invalid summary fixture" });
    assert.equal((await summarize(route, conversation.id)).status, 502);
    assert.equal((await (await request("/api/office", { cookie })).json()).projects.length, beforeInvalid);

    const bad = M.fresh("docs");
    bad.content.content = [
      { type: "image", attrs: { src: "javascript:alert(1)" } },
    ];
    assert.equal(
      (
        await request("/api/office/office_bad", {
          method: "PUT",
          cookie,
          body: { kind: "docs", version: 0, model: bad },
        })
      ).status,
      400,
    );
  },
);
