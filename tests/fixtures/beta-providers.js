// Only the isolated beta regression uses these provider responses.
if (process.env.NODE_ENV !== "test") throw new Error("Test transport only");
require("./google-login-transport");
const googleOrLocal = global.fetch;
global.fetch = async (input, options) => {
  if (String(input) === "https://api.openai.com/v1/chat/completions") {
    return Response.json({ choices: [{ message: { content: "Beta AI response" } }], usage: { prompt_tokens: 10, completion_tokens: 3 } });
  }
  if (String(input).startsWith("https://api.openai.com/")) throw new Error("Unexpected AI test route: " + input);
  return googleOrLocal(input, options);
};
require("./usage-transport").install();
