const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createProductionEntry } = require("../lib/production-entry");

const production = { environment: "production", baseUrl: "https://studybridge.ink/" };

function request(options, method, url, remoteAddress) {
  const response = {};
  const handled = createProductionEntry(options)({
    method, url, socket: { remoteAddress }
  }, {
    writeHead(status, headers) { Object.assign(response, { status, headers }); },
    end(body) { response.body = body; }
  });
  return { handled, ...response };
}

test("the public HTTP login and workspace redirect to the official HTTPS origin", () => {
  for (const [method, path] of [["GET", "/login?page=study"], ["HEAD", "/app?page=schedule"]]) {
    const response = request(production, method, path, "192.0.2.20");
    assert.equal(response.handled, true);
    assert.equal(response.status, 308);
    assert.equal(response.headers.location, production.baseUrl.slice(0, -1) + path);
    assert.equal(response.headers["cache-control"], "no-store");
  }
  for (const path of ["//other.example/login", "http://other.example/login"]) {
    const response = request(production, "GET", path, "192.0.2.20");
    assert.equal(new URL(response.headers.location).origin, "https://studybridge.ink");
  }
});

test("the public HTTP port rejects API and write requests before authentication", () => {
  for (const [method, path] of [["POST", "/api/auth/login"], ["GET", "/api/me?view=workspace"], ["POST", "/app"]]) {
    const response = request(production, method, path, "::ffff:192.0.2.20");
    assert.equal(response.handled, true);
    assert.equal(response.status, 403);
    assert.equal(response.headers.location, undefined);
    assert.match(JSON.parse(response.body).error, /https:\/\/studybridge\.ink/);
  }
});

test("the HTTPS proxy, local probes, beta, and self-hosted deployments keep their current routing", () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    assert.equal(request(production, "GET", "/api/health", address).handled, false);
    assert.equal(request(production, "POST", "/api/auth/login", address).handled, false);
  }
  for (const options of [
    { ...production, privateBeta: true },
    { ...production, environment: "development" },
    { ...production, baseUrl: "https://example.test" }
  ]) {
    assert.equal(request(options, "GET", "/login", "192.0.2.20").handled, false);
  }
});
