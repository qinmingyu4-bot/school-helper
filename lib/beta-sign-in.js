const { createHash, randomBytes } = require("node:crypto");

const lifetime = 60_000;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const randomToken = () => randomBytes(32).toString("base64url");
const challengeFor = verifier => createHash("sha256").update(verifier).digest("base64url");

// The main-site process owns the codes. A restart simply requires opening the entry again.
function createBetaSignInCodes(now = Date.now) {
  const pending = new Map();
  return {
    issue(challenge, identity) {
      for (const [code, row] of pending) {
        if (row.expires > now()) break;
        pending.delete(code);
      }
      if (pending.size >= 4096) throw Object.assign(new Error("请稍后重试。"), { statusCode: 503 });
      const code = randomToken();
      pending.set(code, { challenge, identity, expires: now() + lifetime });
      return code;
    },
    redeem(code, verifier) {
      if (!tokenPattern.test(code) || !tokenPattern.test(verifier)) return null;
      const row = pending.get(code);
      if (!row || row.expires <= now() || challengeFor(verifier) !== row.challenge) return null;
      pending.delete(code);
      return row.identity;
    }
  };
}

module.exports = { createBetaSignInCodes, challengeFor, randomToken, tokenPattern };
