"use strict";
// Real local router, synthetic users. No background provider calls or external resources.
const assert = require("node:assert/strict");
const { serve, withServer } = require("./step03-browser.cjs");

async function run(baseURL, password) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const engine = process.argv[2] || "chromium";
  assert.ok(["chromium", "webkit"].includes(engine));
  const pw = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
  const browser = await pw[engine].launch({ proxy: { server:"http://127.0.0.1:1", bypass:"127.0.0.1,localhost" } });
  const errors = [];
  async function login(account) {
    const context = await browser.newContext({ baseURL, locale:"zh-CN", serviceWorkers:"block", viewport:{ width:1280, height:800 } });
    await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error));
    page.setDefaultTimeout(8000);
    const login = await page.request.post("/api/auth/login?view=workspace", {data:{ identifier:account+"@example.test", password }});
    assert.equal(login.status(), 200);
    assert.equal((await login.json()).user.id, account);
    await page.goto("/app?page=community");
    await page.waitForFunction(() => performance.getEntriesByName("studybridge:initial-page-settled").length);
    return page;
  }

  const action = name => '[data-action="community-'+name+'"]';
  try {
    const author = await login("student");
    const requests = [];
    author.on("request", request => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/api/community")) requests.push(request.method() + " " + pathname);
    });
    await author.fill("#postTopic","Local discussion");
    await author.fill("#postContent","Use one source");
    const [created] = await Promise.all([
      author.waitForResponse(r => new URL(r.url()).pathname === "/api/community/posts" && r.request().method() === "POST"),
      author.click(action("post"))
    ]);
    assert.equal(created.status(), 201);
    const { post } = await created.json();
    await author.locator(".community-post").getByText(post.content).waitFor();
    await author.click(action("edit"));
    await author.fill("#communityEditContent","Revised local source");
    await author.click(action("edit-save"));
    await author.locator(".community-post").getByText("Revised local source").waitFor();
    await author.click(action("like"));
    await author.locator(action("like")+'[aria-pressed="true"]').waitFor();

    const peer = await login("delegate");
    await peer.locator(".community-post").getByText("Revised local source").waitFor();
    assert.equal(await peer.locator(action("edit")).count(),0);
    const endpoint = "/api/community/posts/"+post.id;
    const fetched = await (await peer.request.get(endpoint)).json();
    assert.equal(fetched.post.likeCount,1);
    assert.equal(fetched.post.likedByMe,false);
    assert.equal(fetched.post.mine,false);
    await peer.click(action("replies-toggle"));
    await peer.locator(action("reply-send")+":enabled").waitFor();
    await peer.fill("[data-community-reply]","A local reply");
    await peer.click(action("reply-send"));
    await peer.locator(".community-reply").getByText("A local reply").waitFor();

    const notices = "/api/community/notifications";
    await author.click(".community-notifications summary");
    await author.click(action("notifications-refresh"));
    await author.click(action("notification-open"));
    await author.locator(".community-reply").getByText("A local reply").waitFor();
    const [notice] = (await (await author.request.get(notices)).json()).notifications;
    assert.ok(notice.read);
    await author.click(action("focus-close"));
    await author.click(action("notification-open"));
    await author.locator(action("focus-close")).waitFor();
    await author.click(action("focus-close"));
    assert.equal(requests.filter(r => r.startsWith("PATCH " + notices)).length,1);
    const count = requests.filter(r => r === "GET " + notices).length;
    await author.fill("#communitySearchInput","Revised");
    await author.click(action("search"));
    await author.locator(".community-post").getByText("Revised local source").waitFor();
    assert.equal(requests.filter(r => r === "GET " + notices).length,count);
    await author.reload();
    await author.locator(".community-post").getByText("Revised local source").waitFor();
    await author.locator(action("like")+'[aria-pressed="true"]').waitFor();
    author.once("dialog", dialog => dialog.accept());
    await author.click(action("delete"));
    await author.locator(".community-post").waitFor({state:"detached"});
    assert.equal((await peer.request.get(endpoint)).status(),404);
    assert.deepEqual((await (await author.request.get(notices)).json()).notifications,[]);
    assert.deepEqual(errors,[]);
    console.log(engine,"local post, edit, like, two identities, reply, one read receipt for two opens, search without extra notice load, reopen and delete passed");
  } finally { await browser.close(); }
}

(process.argv[2] === "--local-server" ? serve() : withServer(__filename,run))
  .catch(error=>{ console.error(error); process.exitCode=1; });
