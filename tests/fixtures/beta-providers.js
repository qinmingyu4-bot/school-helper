// Only the isolated beta regression uses these provider responses.
if (process.env.NODE_ENV !== "test") throw new Error("Test transport only");
require("./google-login-transport");
const { existsSync } = require("node:fs");
const googleOrLocal = global.fetch;
global.fetch = async (input, options) => {
  const legacyReleaseReview = process.env.BETA_LEGACY_RELEASE_REVIEW_FILE;
  if (legacyReleaseReview && String(input) === `${process.env.BETA_ROLE_ORIGIN}/api/internal/beta-release-review` &&
      existsSync(legacyReleaseReview)) {
    const { mark, legacy, email, grant } = JSON.parse(options.body);
    if (!mark || Object.hasOwn(mark, "hidden")) {
      const response = await googleOrLocal(input, { ...options, body: JSON.stringify({ legacy: legacy || [], email, grant }) });
      if (!response.ok) return response;
      if (mark) return Response.json({ error: "Invalid acceptance mark." }, { status: 400 });
      const { pending, ...report } = await response.json();
      return Response.json(pending ? { ...report, pending: pending.map(({ hidden, ...row }) => row) } : report);
    }
  }
  if (String(input) === "https://api.openai.com/v1/chat/completions") {
    return Response.json({ choices: [{ message: { content: "Beta AI response" } }], usage: { prompt_tokens: 10, completion_tokens: 3 } });
  }
  if (String(input).startsWith("https://api.openai.com/")) throw new Error("Unexpected AI test route: " + input);
  return googleOrLocal(input, options);
};
require("./usage-transport").install();
