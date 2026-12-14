const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ui = require("../public/i18n");

const source = fs.readFileSync(require.resolve("../public/app"), "utf8");
const control = source.slice(source.indexOf("  const managedLevel ="), source.indexOf("  function adminInvitesHtml"));
function renderControl(user, accountManagementUrl) {
  return vm.runInNewContext(control + "\nuserLevelControl(user)", {
    user, state: { admin: { accountManagementUrl } }, ui, esc: String
  });
}

test("main user rows expose all account levels and protect the creator", () => {
  for (const [role, membershipTier, selected] of [
    ["student", "standard", "standard"], ["student", "plus", "plus"], ["co-admin", "plus", "co-admin"]
  ]) {
    const html = renderControl({ id: "target", email: "target@example.test", role, membershipTier });
    assert.match(html, /<label[^>]*>用户身份<select/);
    assert.match(html, /<option value="co-admin"/);
    assert.match(html, new RegExp('value="' + selected + '" selected'));
    assert.match(html, /data-action="set-user-membership" data-id="target"/);
  }
  assert.equal(renderControl({ role: "admin" }), "");
});

test("beta user rows link to the authoritative main-site user list", () => {
  const url = "https://main.example.test/app?page=admin&section=users";
  const html = renderControl({ role: "student" }, url);
  assert.ok(html.includes('href="' + url + '"'));
  assert.doesNotMatch(html, /data-user-level|set-user-membership/);
});
