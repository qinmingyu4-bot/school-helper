"use strict";
const { startGoogleOAuth } = require("../google-oauth");
const { NEXT } = require("./dispatch");

function createAuthRoute({
  sendJson, requireEmailVerification, verificationPolicy, googleAuthEnabled, sendRedirect, authRedirect,
  normalizeInviteCode, googleClientId, googleRedirectUri, signInWithGoogle, handleAuth
}) {
  return async function route(req, res, url, method) {
    if (url.pathname === "/api/auth/config" && method === "GET") {
      return sendJson(res, 200, { emailVerificationRequired: requireEmailVerification, inviteRequired: false, inviteGrantsPlus: true, resendAfter: verificationPolicy.resendSeconds, expiresIn: verificationPolicy.ttlMs / 1000 });
    }

    if (url.pathname === "/api/auth/google/config" && method === "GET") {
      return sendJson(res, 200, { enabled: googleAuthEnabled() });
    }

    if (url.pathname === "/api/auth/google/start" && method === "GET") {
      if (!googleAuthEnabled()) {
        return sendRedirect(res, authRedirect(req, { authError: "Google login is not configured yet." }));
      }
      const mode = url.searchParams.get("mode") === "register" ? "register" : "login";
      const inviteCode = normalizeInviteCode(url.searchParams.get("inviteCode"));
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      const oauth = startGoogleOAuth({ mode, inviteCode, target: Object.fromEntries(url.searchParams) });
      authUrl.searchParams.set("client_id", googleClientId);
      authUrl.searchParams.set("redirect_uri", googleRedirectUri(req));
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("prompt", "select_account");
      authUrl.searchParams.set("state", oauth.state);
      authUrl.searchParams.set("code_challenge", oauth.codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      return sendRedirect(res, authUrl.toString(), { "set-cookie": oauth.cookie });
    }

    if (url.pathname === "/api/auth/google/callback" && method === "GET") {
      return signInWithGoogle(req, res, url);
    }

    if (method === "POST" && url.pathname.startsWith("/api/auth/")) return handleAuth(req, res, url);
    return NEXT;
  };
}

module.exports = { createAuthRoute };
