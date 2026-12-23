"use strict";

const { SESSION_TTL_MS, returningBrowserCookie, createId, createSessionToken, hashToken, normalizeEmail,
  sessionCookie } = require("../security");
const { verifyGoogleOAuth, clearGoogleOAuthCookie } = require("../google-oauth");

module.exports = function createSignIn({
  db, googleClientId, googleClientSecret, hostedBeta, port, sendRedirect, signupRole,
  validateInviteForRegistration
}) {
  function appBaseUrl(req) {
    const configured = String(process.env.APP_BASE_URL || process.env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
    if (configured) return configured;
    const protocol = req.headers["x-forwarded-proto"] || (process.env.NODE_ENV === "production" ? "https" : "http");
    const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${port}`;
    return `${protocol}://${host}`.replace(/\/+$/, "");
  }

  function googleRedirectUri(req) {
    return String(process.env.GOOGLE_REDIRECT_URI || "").trim() || `${appBaseUrl(req)}/api/auth/google/callback`;
  }

  function googleAuthEnabled() {
    return Boolean(googleClientId && googleClientSecret);
  }

  function authRedirect(req, params = {}) {
    if (params.googleAuth === "ok" && params.continue === "testing_server") return "/testing_server";
    const target = new URL(params.googleAuth === "ok" ? "/app" : "/login", appBaseUrl(req));
    for (const [key, value] of Object.entries(params)) {
      if (value) target.searchParams.set(key, value);
    }
    return target.toString();
  }

  async function linkGoogleIdentity(user, googleProfile) {
    if (user.googleSub && user.googleSub !== googleProfile.sub) throw new Error("This email is already linked to a different Google account.");
    return db.updateUser(user.id, { googleSub: googleProfile.sub, authProvider: user.authProvider || "google" });
  }

  async function signInWithGoogle(req, res, url) {
    let statePayload;
    const redirect = (params, session) => sendRedirect(res, authRedirect(req, { ...statePayload?.target, ...params }), {
      "set-cookie": session ? [clearGoogleOAuthCookie(), sessionCookie(session), returningBrowserCookie()] : clearGoogleOAuthCookie()
    });
    if (!googleAuthEnabled()) {
      return redirect({ authError: "Google login is not configured yet." });
    }

    try {
      statePayload = verifyGoogleOAuth(url.searchParams.get("state"), req.headers.cookie);
    } catch (error) {
      return redirect({ authError: error.message });
    }

    const code = url.searchParams.get("code");
    if (!code) return redirect({ authError: "Google did not return an authorization code." });

    try {
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: googleClientId,
          client_secret: googleClientSecret,
          code_verifier: statePayload.codeVerifier,
          redirect_uri: googleRedirectUri(req),
          grant_type: "authorization_code"
        })
      });
      const tokenPayload = await tokenResponse.json();
      if (!tokenResponse.ok || !tokenPayload.access_token) {
        throw new Error(tokenPayload.error_description || "Google login failed. Please try again.");
      }

      const profileResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { authorization: `Bearer ${tokenPayload.access_token}` }
      });
      const googleProfile = await profileResponse.json();
      if (!profileResponse.ok || !googleProfile.email) throw new Error("Google did not return an email address.");
      if (googleProfile.email_verified !== true || !googleProfile.sub) throw new Error("Google did not confirm a verified account identity.");

      const email = normalizeEmail(googleProfile.email);
      if (req.betaEmail && email !== req.betaEmail) throw new Error("请使用通过内测验证的邮箱登录。");
      const existing = await db.findUserByEmail(email, { consistent: true });
      let user = existing;

      if (user) {
        user = await linkGoogleIdentity(user, googleProfile);
      } else {
        try {
          const inviteGrant = await validateInviteForRegistration(statePayload.inviteCode, email);
          user = await db.createUser({
            id: createId("user"),
            name: String(googleProfile.name || email.split("@")[0] || "StudyBridge Student").trim().slice(0, 80),
            email,
            passwordHash: "",
            role: hostedBeta ? req.betaAccess.role : await signupRole(email, inviteGrant.invite),
            inviteCode: inviteGrant.code || inviteGrant.invite?.code || "",
            inviteId: inviteGrant.invite?.id || "",
            googleSub: googleProfile.sub || "",
            authProvider: "google",
            profile: {
              avatarUrl: googleProfile.picture || "",
              backgroundUrl: "",
              school: "",
              major: "",
              sbId: ""
            },
            preferences: {
              englishTerms: true,
              englishAnswers: false,
              chineseExplanations: false,
              customInstruction: ""
            }
          }, inviteGrant.invite, hostedBeta ? req.betaAccess : null);
        } catch (error) {
          const concurrent = await db.findUserByEmail(email, { consistent: true });
          if (!concurrent) throw error;
          user = await linkGoogleIdentity(concurrent, googleProfile);
        }
      }

      const token = createSessionToken();
      await db.createSession({ tokenHash: hashToken(token), userId: user.id, authMethod: "google", passwordVersion: Number(user.passwordVersion || 0), expiresAt: Date.now() + SESSION_TTL_MS });
      return redirect({ googleAuth: "ok" }, token);
    } catch (error) {
      return redirect({ authError: error.message || "Google login failed." });
    }
  }

  return {
    appBaseUrl, googleAuthEnabled, authRedirect, googleRedirectUri, signInWithGoogle
  };
};
