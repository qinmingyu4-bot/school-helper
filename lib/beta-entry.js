// The shareable entry lives on the main site. Only the beta host handles sign-in.
function redirectBetaEntry(req, res, pathname, destination = "https://beta.studybridge.ink/beta") {
  if (pathname !== "/testing_server" && pathname !== "/testing_server/") return false;

  if (req.method === "GET" || req.method === "HEAD") {
    res.writeHead(302, { location: destination, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  } else {
    res.writeHead(405, { allow: "GET, HEAD" });
  }
  res.end();
  return true;
}

module.exports = { redirectBetaEntry };
