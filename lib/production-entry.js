const productionOrigin = "https://studybridge.ink";
const loopbackAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function createProductionEntry({ environment, privateBeta, baseUrl }) {
  if (environment !== "production" || privateBeta || String(baseUrl || "").trim().replace(/\/+$/, "") !== productionOrigin) {
    return () => false;
  }

  return (req, res) => {
    // The HTTPS proxy and deployment probes use loopback. The old public port bypasses the proxy.
    if (loopbackAddresses.has(req.socket.remoteAddress)) return false;

    const target = req.url.startsWith("/") ? req.url : "/";
    const navigation = (req.method === "GET" || req.method === "HEAD") && !/^\/api(?:\/|\?|$)/.test(target);
    const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
    if (navigation) {
      res.writeHead(308, { ...headers, location: productionOrigin + target });
      res.end();
    } else {
      res.writeHead(403, { ...headers, "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "请从 https://studybridge.ink 打开 StudyBridge 后重试。" }));
    }
    return true;
  };
}

module.exports = { createProductionEntry };
