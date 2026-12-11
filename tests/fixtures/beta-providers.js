// Only the isolated beta regression uses these provider responses.
if (process.env.NODE_ENV !== "test") throw new Error("Test transport only");
const assert = require("node:assert/strict");
require("./google-login-transport");
const googleOrLocal = global.fetch;
global.fetch = async (input, options) => {
  if (String(input) === "https://api.deepseek.com/chat/completions") {
    assert.equal(options.headers.authorization, "Bearer test-deepseek");
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "deepseek-flash");
    assert.equal(body.messages.length, 2);
    assert.deepEqual(body.messages[1], { role: "user", content: "Explain supply." });
    assert.equal(body.service_tier, undefined);
    assert.equal(body.max_completion_tokens, undefined);
    const usage = { prompt_tokens: 1000, prompt_cache_hit_tokens: 500, prompt_cache_miss_tokens: 500, completion_tokens: 200 };
    if (body.stream) {
      assert.equal(body.max_tokens, 8192);
      assert.deepEqual(body.thinking, { type: "enabled" });
      assert.equal(body.reasoning_effort, "low");
      assert.deepEqual(body.stream_options, { include_usage: true });
      const chunks = [
        { choices: [{ delta: { reasoning_content: "sample internal reasoning" } }] },
        { choices: [{ delta: { content: "DeepSeek beta answer" } }] },
        { choices: [{ delta: {}, finish_reason: "stop" }], usage }
      ];
      return new Response(chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } });
    }
    assert.equal(body.max_tokens, 4096);
    assert.deepEqual(body.thinking, { type: "disabled" });
    assert.equal(body.reasoning_effort, undefined);
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: "DeepSeek beta answer" } }], usage });
  }
  if (String(input) === "https://api.openai.com/v1/chat/completions") {
    return Response.json({ choices: [{ message: { content: "Beta AI response" } }], usage: { prompt_tokens: 10, completion_tokens: 3 } });
  }
  if (String(input).startsWith("https://api.openai.com/")) throw new Error("Unexpected AI test route: " + input);
  return googleOrLocal(input, options);
};
require("./usage-transport").install();
