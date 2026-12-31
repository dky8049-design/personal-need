const crypto = require("node:crypto");
const { OAuth2Client } = require("google-auth-library");
const {
  database,
  getSession,
  googleNonce,
  json,
  makeNonceCookie,
  makeSessionCookie,
  requestBody,
  sessionSecret
} = require("../lib/server");
const {
  accountIdForEmail,
  findOrCreateGoogleAccount,
  hashPassword,
  normalizeGoogleProfile,
  normalizeEmail,
  validEmail,
  verifyPassword
} = require("../lib/accounts");
const { isSmtpConfigured, sendVerificationEmail } = require("../lib/mailer");

const passwordAttempts = new Map();
const passwordWindowMs = 15 * 60 * 1000;
const maxPasswordAttempts = 10;

function isConfigured() {
  return Boolean(
    (process.env.MONGODB_URI || process.env.MONGO_URI) &&
    process.env.GOOGLE_CLIENT_ID &&
    sessionSecret()
  );
}

function isSameOrigin(req) {
  try {
    const origin = new URL(req.headers.origin);
    return origin.origin === `${origin.protocol}//${req.headers.host}` &&
      ["http:", "https:"].includes(origin.protocol);
  } catch {
    return false;
  }
}

function checkPasswordRateLimit(req, email) {
  const ip = req.socket && req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const keys = [ip, `${ip}:${email}`];
  return keys.every(key => {
    const attempts = (passwordAttempts.get(key) || []).filter(time => now - time < passwordWindowMs);
    passwordAttempts.set(key, attempts);
    return attempts.length < maxPasswordAttempts;
  });
}

function recordPasswordAttempt(req, email) {
  const ip = req.socket && req.socket.remoteAddress || "unknown";
  for (const key of [ip, `${ip}:${email}`]) {
    const attempts = passwordAttempts.get(key) || [];
    attempts.push(Date.now());
    passwordAttempts.set(key, attempts);
  }
  if (passwordAttempts.size > 5000) {
    for (const [attemptKey, values] of passwordAttempts) {
      if (values.every(time => Date.now() - time >= passwordWindowMs)) passwordAttempts.delete(attemptKey);
    }
  }
}

function passwordError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function passwordSignIn(req, body, getDatabase, sendVerification) {
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!validEmail(email) || password.length === 0 || password.length > 1024) {
    throw passwordError(400, "Enter a valid email address and password.");
  }
  if (!checkPasswordRateLimit(req, email)) {
    throw passwordError(429, "Too many sign-in attempts. Wait 15 minutes and try again.");
  }
  recordPasswordAttempt(req, email);
  const db = await getDatabase();
  const accounts = db.collection("accounts");

  if (body.action === "password_register") {
    if (password.length < 8) {
      throw passwordError(400, "Use a password with at least 8 characters.");
    }
    const existing = await accounts.findOne({ _id: email });
    if (existing && existing.emailVerified) {
      throw passwordError(409, "An account with this email already exists. Sign in using its existing method.");
    }
    if (!isSmtpConfigured()) throw passwordError(503, "Email verification is not configured. Ask the site owner to set up SMTP.");
    const token = crypto.randomBytes(32).toString("base64url");
    const now = new Date();
    const account = {
      _id: email,
      accountId: accountIdForEmail(email),
      passwordHash: await hashPassword(password),
      emailVerified: false,
      verificationTokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      verificationExpiresAt: new Date(now.getTime() + 30 * 60 * 1000),
      createdAt: existing && existing.createdAt || now,
      updatedAt: now
    };
    if (existing) {
      await accounts.replaceOne({ _id: email, emailVerified: { $ne: true } }, account);
    } else {
      try {
        await accounts.insertOne(account);
      } catch (error) {
        if (error.code === 11000) throw passwordError(409, "An account with this email already exists. Sign in using its existing method.");
        throw error;
      }
    }
    await sendVerification(email, `${new URL(req.headers.origin).origin}/?verify=${encodeURIComponent(token)}`);
    return { pendingVerification: true };
  }

  if (body.action !== "password_login") throw passwordError(400, "Choose sign in or create account.");
  const account = await accounts.findOne({ _id: email });
  const passwordMatches = account && account.emailVerified === true && account.passwordHash
    ? await verifyPassword(password, account.passwordHash)
    : false;
  if (!passwordMatches) {
    throw passwordError(401, "Email or password is incorrect. If you registered with Google, use Google sign-in.");
  }
  const profile = normalizeGoogleProfile({ name: account.displayName, picture: account.picture });
  return { id: account.accountId, email, method: "password", ...profile };
}

async function verifyGoogleCredential(credential) {
  const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
  const ticket = await client.verifyIdToken({
    idToken: credential,
    audience: process.env.GOOGLE_CLIENT_ID
  });
  return ticket.getPayload();
}

function createSessionHandler({
  getDatabase = database,
  verifyGoogle = verifyGoogleCredential,
  sendVerification = sendVerificationEmail
} = {}) {
  return async function handler(req, res) {
    if (req.method === "GET") {
      const user = getSession(req);
      const configured = isConfigured();
      const nonce = configured && !user ? crypto.randomBytes(32).toString("base64url") : "";
      const headers = nonce ? { "Set-Cookie": makeNonceCookie(req, nonce) } : {};
      return json(res, 200, {
        configured,
        authenticated: configured && Boolean(user),
        user: configured ? user : null,
        clientId: configured ? process.env.GOOGLE_CLIENT_ID : null,
        nonce: nonce || null,
        emailConfigured: isSmtpConfigured()
      }, headers);
    }

    if (req.method === "DELETE") {
      return json(res, 200, { authenticated: false }, {
        "Set-Cookie": [makeSessionCookie(req, null, true), makeNonceCookie(req, "", true)]
      });
    }

    if (req.method !== "POST") {
      return json(res, 405, { error: "Method not allowed." }, { Allow: "GET, POST, DELETE" });
    }
    if (!isConfigured()) {
      return json(res, 503, { error: "Google and password sign-in are not configured. Set GOOGLE_CLIENT_ID and SESSION_SECRET." });
    }
    if (!isSameOrigin(req)) return json(res, 403, { error: "Sign-in must start from this website." });

    const body = requestBody(req);
    if (!body) return json(res, 400, { error: "Invalid sign-in request." });
    try {
      let user;
      if (body.action === "password_login" || body.action === "password_register") {
        user = await passwordSignIn(req, body, getDatabase, sendVerification);
      } else {
        const credential = typeof body.credential === "string" ? body.credential : "";
        const expectedNonce = googleNonce(req);
        if (!credential || !expectedNonce) {
          return json(res, 401, { error: "Start Google sign-in again and try once more." });
        }
        const payload = await verifyGoogle(credential);
        const verifiedEmail = payload && (payload.email_verified === true || payload.email_verified === "true");
        if (!payload || payload.nonce !== expectedNonce || !payload.sub ||
            typeof payload.email !== "string" || !verifiedEmail) {
          return json(res, 401, { error: "Google could not verify this account. Try signing in again." });
        }
        const email = normalizeEmail(payload.email);
        if (!validEmail(email)) return json(res, 401, { error: "Google did not provide a valid email address." });
        const profile = normalizeGoogleProfile(payload);
        const account = await findOrCreateGoogleAccount(await getDatabase(), email, payload.sub, profile);
        user = {
          id: account.accountId,
          email,
          method: "google",
          name: account.displayName || profile.name,
          picture: account.picture || profile.picture
        };
      }

      if (user.pendingVerification) {
        return json(res, 200, { verificationSent: true });
      }
      return json(res, 200, { authenticated: true, user }, {
        "Set-Cookie": [
          makeSessionCookie(req, user),
          ...(body.credential ? [makeNonceCookie(req, "", true)] : [])
        ]
      });
    } catch (error) {
      if (error.statusCode) return json(res, error.statusCode, { error: error.message });
      console.error("Sign-in failed.", error.name || "UnknownError");
      return json(res, 500, { error: "Sign-in could not be completed. Try again." });
    }
  };
}

module.exports = createSessionHandler();
module.exports.createSessionHandler = createSessionHandler;
module.exports.isConfigured = isConfigured;
module.exports.isSameOrigin = isSameOrigin;
module.exports.passwordSignIn = passwordSignIn;
