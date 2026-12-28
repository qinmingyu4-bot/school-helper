"use strict";
const { randomUUID, createHash } = require("node:crypto");
const { audience } = require("./admin-audience");
const { reportWindow, summarize } = require("./usage-analytics");
const { membershipTier } = require("./membership");
const { pages, operations } = require("../shared/presentation").feedbackContext;

const modules = ["overview","online","features","members","health","feedback","ideas","invites","releases"];
const requires = { triage: "feedback", suggest: "ideas", accept: "releases" };
const rights = [...modules, ...Object.keys(requires)];
const featureNames = ["study","schedule","grades","mailbox","office","community","classmates"];
const defaults = { rights, limit: 3, revision: 0 };
const policy = (team, id) => team?.policies?.[id] ?? defaults;
const key = id => createHash("sha256").update(id).digest("hex").slice(0, 24);
const today = () => new Date().toISOString();
const fail = statusCode => { throw Object.assign(new Error("Invalid workspace operation"), { statusCode }); };
const pick = (allowed, value) => allowed.includes(value) ? value : fail(400);
function line(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max) fail(400);
  return value.trim();
}

function issueView(issue, team) {
  // Do not pass through free text, contacts, traces, raw IDs or diagnostic fields.
  const id = key(issue.id);
  return { id, area: Object.hasOwn(pages, issue.area) ? issue.area : "other",
    action: Object.hasOwn(operations, issue.action) ? issue.action : "other",
    code: /^(?:HTTP-[45]\d\d|UPLOAD_PARSE|CONNECTION|STREAM)$/.test(issue.code) ? issue.code : "",
    date: new Date(issue.lastAt).toISOString().slice(0, 10),
    source: issue.source === "user" ? "user" : "auto", count: Number(issue.count) || 1,
    resolved: issue.status === "resolved", ...team?.triage?.[id] };
}

function mutate(state, actor, body, roleOf, issues, hosted) {
  const actorRow = state.users[actor.id];
  if (!actorRow || roleOf(actorRow) !== actor.role) fail(403);
  const team = state.teamWorkspace ||= { policies: {}, ideas: [], triage: {}, audit: [] };
  const admin = actor.role === "admin";
  const can = name => admin || actor.role === "co-admin" && policy(team, actor.id).rights.includes(name);
  const at = today();
  let target, change;
  if (body.op === "policy") {
    if (!admin) fail(403);
    target = line(body.id, 128);
    if (state.users[target]?.id !== target || roleOf(state.users[target]) !== "co-admin") fail(404);
    const previous = policy(team, target);
    if (body.revision !== previous.revision) fail(409);
    if (!Array.isArray(body.rights) || body.rights.length > rights.length ||
        !body.rights.every(r => rights.includes(r) && (!requires[r] || body.rights.includes(requires[r]))) ||
        !Number.isInteger(body.limit) || body.limit < 0 || body.limit > 30 || hosted && body.limit !== previous.limit) fail(400);
    const next = { rights: rights.filter(r => body.rights.includes(r)), limit: body.limit, revision: previous.revision + 1 };
    team.policies[target] = next;
    change = { before: previous, after: next };
  } else if (body.op === "suggest") {
    if (!can("suggest")) fail(403);
    if (team.ideas.length >= 200) fail(409);
    const text = line(body.text, 360);
    target = randomUUID();
    team.ideas.unshift({ id: target, text, at, status: "new", revision: 0 });
  } else if (body.op === "stage") {
    if (!admin) fail(403);
    const idea = team.ideas.find(row => row.id === body.id);
    if (!idea) fail(404);
    if (body.revision !== idea.revision) fail(409);
    target = idea.id;
    idea.status = pick(["new","planned","building","testing","shipped","deferred"], body.status);
    idea.revision++;
    change = { status: idea.status };
  } else if (body.op === "triage") {
    if (!can("triage")) fail(403);
    target = issues.find(row => key(row.id) === body.id)?.id;
    if (!target) fail(404);
    target = key(target);
    const revision = team.triage[target]?.revision || 0;
    if (body.revision !== revision) fail(409);
    const item = { status: pick(["new","reproduced","working","verify","escalated"], body.status),
      category: pick(["other","bug","usability","request"], body.category),
      priority: pick(["normal","high","low"], body.priority),
      note: body.note ? line(body.note, 200) : "", at, revision: revision + 1 };
    team.triage[target] = item;
    change = { status: item.status, priority: item.priority };
    for (const [id, row] of Object.entries(team.triage)) {
      if (Date.parse(row.at) < Date.now() - 90 * 86400000) delete team.triage[id];
    }
  } else fail(400);
  team.audit.unshift({ at, actor: actor.id, op: body.op, target, change });
  team.audit.length = Math.min(200, team.audit.length);
}

function createTeamWorkspace({ db, usage, feedback, serviceHealth, withEffectiveRole, hostedBeta,
  requireAdminSession, feedbackJson, hashToken, readJson, sendError, sendJson }) {
  const roleOf = row => withEffectiveRole(row).role;
  const allowed = async (user, name) => user.role === "admin" || user.role === "co-admin" &&
    (db.dynamo ? ["invites","releases","accept"].includes(name) :
      await db.local.read(s => policy(s.teamWorkspace, user.id).rights.includes(name)));

  async function snapshot(user, days, scope) {
    const admin = user.role === "admin";
    const team = await db.local.read(s => s.teamWorkspace);
    const own = admin ? defaults : policy(team, user.id);
    const can = name => own.rights.includes(name);
    const out = { actorId: user.id, rights: own.rights, revision: own.revision, hosted: hostedBeta };
    if (scope === "access") return out;
    if (scope === "permissions") {
      if (!admin) fail(403);
      const users = await db.listUsers();
      out.staff = users.filter(u => roleOf(u) === "co-admin").map(u =>
        ({ id: u.id, name: u.name, email: u.email, ...policy(team, u.id) }));
      out.audit = team?.audit || [];
      return out;
    }
    if (!admin && (can("online") || can("overview") || can("members"))) {
      const users = await db.listUsers();
      if (can("online") || can("overview")) {
        const data = audience(users, can("online") ? await db.listUserActivity() : [], Date.now());
        if (can("online")) out.online = data.onlineCount;
        if (can("overview")) out.overview = { total: data.total, daily: data.daily.slice(-days) };
      }
      if (can("members")) {
        const counts = { standard: 0, plus: 0, pro: 0 };
        for (const u of users) {
          if (["admin","co-admin"].includes(roleOf(u))) continue;
          const tier = membershipTier(u);
          if (Object.hasOwn(counts, tier)) counts[tier]++;
        }
        out.members = Object.entries(counts).filter(([, n]) => !n || n >= 3).map(([tier, count]) => ({ tier, count }));
      }
    }
    if (!admin && (can("features") || can("overview"))) {
      const period = reportWindow(days, await usage.started());
      const rows = await db.listUsageDays(period.calendar);
      if (can("overview")) out.overview.active = new Set(rows.filter(r => r.active && r.day === period.through).map(r => r.userId)).size;
      if (can("features")) {
        const totals = summarize(rows);
        out.features = totals.features.filter(f => featureNames.includes(f.feature) && f.users >= 3);
        out.from = period.calendar[0] || period.through;
      }
    }
    if (!admin && can("health")) {
      const h = await serviceHealth();
      out.health = { database: !!h.database.ok };
      for (const name of ["study","mailbox","push"]) {
        const w = h.workers[name];
        out.health[name] = !w || w.enabled === false || w.configured === false || w.workerEnabled === false ? null : !!w.ok;
      }
    }
    if (scope === "stats") return out;
    if (can("feedback")) out.issues = (await feedback.list()).issues.map(i => ({
      ...issueView(i, team), ...(admin ? { original: i.id } : {})
    }));
    if (can("ideas")) out.ideas = team?.ideas || [];
    return out;
  }

  async function handle(req, res, url, method) {
    const auth = await requireAdminSession(req, res, { allowCoAdmin: true });
    if (!auth) return;
    if (db.dynamo) return sendError(res, 503, "Team workspace requires local storage.");
    const csrfToken = hashToken("team-workspace:" + auth.tokenHash);
    const headers = { "cache-control": "private, no-store" };
    try {
      if (method === "POST") {
        if (!feedbackJson(req) || req.headers["x-csrf-token"] !== csrfToken) fail(403);
        const body = await readJson(req, 4096);
        if (body?.actorId !== auth.user.id) fail(409);
        const issues = body.op === "triage" && await allowed(auth.user, "triage") ? (await feedback.list()).issues : [];
        await db.local.write(state => mutate(state, auth.user, body, roleOf, issues, hostedBeta),
          { tables: ["users","teamWorkspace"] });
        return sendJson(res, 200, { ok: true }, headers);
      }
      if (method !== "GET") fail(405);
      const result = await snapshot(auth.user, url.searchParams.get("days") === "30" ? 30 : 7, url.searchParams.get("scope"));
      if (auth.user.role === "co-admin" && result.revision !== await db.local.read(s => policy(s.teamWorkspace, auth.user.id).revision)) fail(409);
      return sendJson(res, 200, { ...result, csrfToken }, headers);
    } catch (err) {
      if (![400,403,404,405,409].includes(err.statusCode)) throw err;
      return sendError(res, err.statusCode, "Workspace update unavailable. Refresh and check permissions.");
    }
  }
  return { allowed, handle };
}
module.exports = { createTeamWorkspace, policy, mutate, issueView };
