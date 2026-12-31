const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.SESSION_SECRET = "test-secret-with-at-least-thirty-two-characters";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_USER = "mailer@example.test";
process.env.SMTP_PASSWORD = "not-a-real-password";
process.env.SMTP_FROM = "Sadhana <mailer@example.test>";
const { getSession, isAuthenticated, makeNonceCookie, makeSessionCookie, safeEqual } = require("../lib/server");
const { normalizeGoogleProfile } = require("../lib/accounts");
const stateHandler = require("../api/state");
const { createSessionHandler } = require("../api/session");
const { createVerifyEmailHandler } = require("../api/verify-email");
const { createPasswordHandler } = require("../api/password");

function createAccountDatabase() {
  const accounts = new Map();
  return {
    collection(name) {
      assert.equal(name, "accounts");
      return {
        findOne: async filter => {
          if (filter._id) {
            const account = accounts.get(filter._id);
            if (!account) return null;
            if (filter.accountId && account.accountId !== filter.accountId) return null;
            if (filter.googleSub && account.googleSub !== filter.googleSub) return null;
            if (filter.emailVerified === false && account.emailVerified !== false) return null;
            if (filter.verificationTokenHash && account.verificationTokenHash !== filter.verificationTokenHash) return null;
            if (filter.verificationExpiresAt && !(account.verificationExpiresAt > filter.verificationExpiresAt.$gt)) return null;
            return { ...account };
          }
          for (const account of accounts.values()) {
            if (account.verificationTokenHash !== filter.verificationTokenHash) continue;
            if (account.emailVerified !== filter.emailVerified) continue;
            if (!(account.verificationExpiresAt > filter.verificationExpiresAt.$gt)) continue;
            return { ...account };
          }
          return null;
        },
        insertOne: async account => {
          if (accounts.has(account._id)) {
            const error = new Error("Duplicate account.");
            error.code = 11000;
            throw error;
          }
          accounts.set(account._id, { ...account });
        },
        replaceOne: async (filter, replacement) => {
          const current = accounts.get(filter._id);
          if (!current || (filter.emailVerified && current.emailVerified === true)) return { matchedCount: 0 };
          accounts.set(filter._id, { ...replacement });
          return { matchedCount: 1 };
        },
        updateOne: async (filter, update) => {
          const current = accounts.get(filter._id);
          if (!current) return { matchedCount: 0, modifiedCount: 0 };
          if (filter.googleSub && typeof filter.googleSub === "object" && filter.googleSub.$exists === false && current.googleSub) return { matchedCount: 0, modifiedCount: 0 };
          if (filter.googleSub && typeof filter.googleSub === "string" && current.googleSub !== filter.googleSub) return { matchedCount: 0, modifiedCount: 0 };
          if (filter.verificationTokenHash && current.verificationTokenHash !== filter.verificationTokenHash) return { matchedCount: 0, modifiedCount: 0 };
          if (filter.emailVerified === false && current.emailVerified !== false) return { matchedCount: 0, modifiedCount: 0 };
          Object.assign(current, update.$set || {});
          for (const key of Object.keys(update.$unset || {})) delete current[key];
          return { matchedCount: 1, modifiedCount: 1 };
        }
      };
    }
  };
}

function mockResponse() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = JSON.parse(value); }
  };
}

function signedCookie(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(encoded).digest("base64url");
  return `sadhana_session=${encoded}.${signature}`;
}

test("session accepts a correctly signed, unexpired cookie", () => {
  const user = { id: "google-account-1", email: "hare@example.com", method: "google" };
  const cookie = makeSessionCookie({ headers: {} }, user);
  const req = { headers: { cookie } };
  assert.equal(isAuthenticated(req), true);
  assert.deepEqual(getSession(req), user);
});

test("Google profile data is retained in sessions and image URLs are restricted", () => {
  const profile = { name: "  Hare Dāsa  ", picture: "https://lh3.googleusercontent.com/a/profile" };
  assert.deepEqual(normalizeGoogleProfile(profile), {
    name: "Hare Dāsa",
    picture: "https://lh3.googleusercontent.com/a/profile"
  });
  assert.deepEqual(normalizeGoogleProfile({ name: "Hare", picture: "https://example.com/avatar.png" }), {
    name: "Hare",
    picture: ""
  });
  const user = { id: "google-account-1", email: "hare@example.com", method: "google", ...profile };
  const cookie = makeSessionCookie({ headers: {} }, user);
  assert.deepEqual(getSession({ headers: { cookie } }), {
    ...user,
    name: "Hare Dāsa"
  });
});

test("session rejects expired, malformed, and forged cookies", () => {
  assert.equal(isAuthenticated({ headers: { cookie: signedCookie({ sub: "x", email: "x@example.com", exp: Date.now() - 1 }) } }), false);
  assert.equal(isAuthenticated({ headers: { cookie: "sadhana_session=%" } }), false);
  assert.equal(isAuthenticated({ headers: { cookie: "sadhana_session=9999999999999.forged" } }), false);
});

test("DELETE session signs the user out and clears session cookies", async () => {
  const response = mockResponse();
  await createSessionHandler()({ method: "DELETE", headers: {} }, response);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { authenticated: false });
  assert.equal(response.headers["Set-Cookie"].length, 2);
  assert.ok(response.headers["Set-Cookie"].every(cookie => cookie.includes("Max-Age=0")));
});

test("Google session cookies and constant-time comparisons are safe", () => {
  assert.equal(safeEqual("same secret", "same secret"), true);
  assert.equal(safeEqual("secret", "different"), false);
  const cookie = makeSessionCookie(
    { headers: { "x-forwarded-proto": "https" } },
    { id: "google-account-1", email: "hare@example.com", method: "google" }
  );
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /; Secure/);
  assert.match(makeNonceCookie({ headers: {} }, "nonce-value"), /Max-Age=300/);
});

test("Mongo state validation accepts valid entries and rejects malformed dates", () => {
  const state = {
    settings: { activities: [{ id: "japa" }] },
    days: { "2026-12-30": { japa: true } },
    submitted: {}
  };
  assert.equal(stateHandler.validState(state), true);
  assert.equal(stateHandler.validState({ ...state, days: { "not-a-date": {} } }), false);
  assert.equal(stateHandler.validState({ ...state, settings: { activities: [] }, days: [] }), false);
});

test("Mongo state API rejects requests without a valid session", async () => {
  const response = mockResponse();
  await stateHandler({ method: "GET", headers: {} }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(response.body.error, "Sign in with Google to continue.");
});

test("Google session advertises sign-in config and requires a same-origin nonce", async () => {
  process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/test";
  process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
  const response = mockResponse();
  const handler = createSessionHandler({
    getDatabase: async () => createAccountDatabase(),
    verifyGoogle: async () => { throw new Error("Google verification should not be reached."); }
  });
  await handler({ method: "GET", headers: {} }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.configured, true);
  assert.equal(typeof response.body.nonce, "string");
  assert.match(response.headers["Set-Cookie"], /sadhana_google_nonce/);

  const crossOrigin = mockResponse();
  await handler({ method: "POST", headers: { origin: "https://evil.example", host: "app.example" }, body: { credential: "invalid" } }, crossOrigin);
  assert.equal(crossOrigin.statusCode, 403);

  const missingNonce = mockResponse();
  await handler({
    method: "POST",
    headers: { origin: "https://app.example", host: "app.example" },
    body: { credential: "unverified" }
  }, missingNonce);
  assert.equal(missingNonce.statusCode, 401);
});

test("Google sign-in verifies the nonce and creates a per-account session", async () => {
  process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/test";
  process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
  const nonce = "one-time-google-nonce";
  const db = createAccountDatabase();
  const handler = createSessionHandler({
    getDatabase: async () => db,
    verifyGoogle: async () => ({
      sub: "google-account-42",
      email: "Hare@example.com",
      email_verified: true,
      name: "Hare Dāsa",
      picture: "https://lh3.googleusercontent.com/a/hare",
      nonce
    })
  });
  const response = mockResponse();
  await handler({
      method: "POST",
      headers: {
        origin: "https://app.example",
        host: "app.example",
        cookie: makeNonceCookie({ headers: {} }, nonce).split(";")[0]
      },
      body: { credential: "verified-by-mock" }
  }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.user.email, "hare@example.com");
  assert.equal(response.body.user.method, "google");
  assert.equal(response.body.user.name, "Hare Dāsa");
  assert.equal(response.body.user.picture, "https://lh3.googleusercontent.com/a/hare");
  const sessionCookie = response.headers["Set-Cookie"][0];
  assert.deepEqual(getSession({ headers: { cookie: sessionCookie } }), response.body.user);
});

test("email registration requires verification, then Google and password share one account", async () => {
  const db = createAccountDatabase();
  const sentEmails = [];
  const handler = createSessionHandler({
    getDatabase: async () => db,
    verifyGoogle: async () => ({
      sub: "google-linked-account",
      email: "hare@example.com",
      email_verified: true,
      name: "Hare Prabhu",
      picture: "https://lh3.googleusercontent.com/a/prabhu",
      nonce: "google-link-nonce"
    }),
    sendVerification: async (email, link) => sentEmails.push({ email, link })
  });
  const origin = "https://app.example";
  const request = (action, password) => ({
    method: "POST",
    headers: { origin, host: "app.example" },
    socket: { remoteAddress: "127.0.0.1" },
    body: { action, email: "Hare@example.com", password }
  });
  const shortPassword = mockResponse();
  await handler(request("password_register", "short7!"), shortPassword);
  assert.equal(shortPassword.statusCode, 400);

  const registration = mockResponse();
  await handler(request("password_register", "eight888"), registration);
  assert.equal(registration.statusCode, 200);
  assert.equal(registration.body.verificationSent, true);
  assert.equal(sentEmails.length, 1);
  const token = new URL(sentEmails[0].link).searchParams.get("verify");

  const beforeVerification = mockResponse();
  await handler(request("password_login", "eight888"), beforeVerification);
  assert.equal(beforeVerification.statusCode, 401);

  const verified = mockResponse();
  await createVerifyEmailHandler({ getDatabase: async () => db })({
    method: "POST",
    headers: { origin, host: "app.example" },
    body: { token }
  }, verified);
  assert.equal(verified.statusCode, 200);
  const accountId = verified.body.user.id;

  const google = mockResponse();
  await handler({
    method: "POST",
    headers: {
      origin,
      host: "app.example",
      cookie: makeNonceCookie({ headers: {} }, "google-link-nonce").split(";")[0]
    },
    body: { credential: "verified-token" }
  }, google);
  assert.equal(google.statusCode, 200);
  assert.equal(google.body.user.id, accountId);
  assert.equal(google.body.user.name, "Hare Prabhu");
  assert.equal(google.body.user.picture, "https://lh3.googleusercontent.com/a/prabhu");

  const password = mockResponse();
  await handler(request("password_login", "eight888"), password);
  assert.equal(password.statusCode, 200);
  assert.equal(password.body.user.id, accountId);
  assert.equal(password.body.user.email, google.body.user.email);
  assert.equal(password.body.user.name, google.body.user.name);
  assert.equal(password.body.user.picture, google.body.user.picture);
});

test("an unverified password reservation is discarded when its verified Google owner signs in", async () => {
  const db = createAccountDatabase();
  const sentEmails = [];
  const handler = createSessionHandler({
    getDatabase: async () => db,
    verifyGoogle: async () => ({
      sub: "google-owner",
      email: "reserved@example.com",
      email_verified: true,
      nonce: "reserved-nonce"
    }),
    sendVerification: async (email, link) => sentEmails.push(link)
  });
  const origin = "https://app.example";
  const registration = mockResponse();
  await handler({
    method: "POST",
    headers: { origin, host: "app.example" },
    socket: { remoteAddress: "127.0.0.2" },
    body: { action: "password_register", email: "reserved@example.com", password: "attacker password" }
  }, registration);
  assert.equal(registration.body.verificationSent, true);

  const google = mockResponse();
  await handler({
    method: "POST",
    headers: {
      origin,
      host: "app.example",
      cookie: makeNonceCookie({ headers: {} }, "reserved-nonce").split(";")[0]
    },
    body: { credential: "verified-token" }
  }, google);
  assert.equal(google.statusCode, 200);
  const account = await db.collection("accounts").findOne({ _id: "reserved@example.com" });
  assert.equal(account.emailVerified, true);
  assert.equal(account.passwordHash, undefined);
  const oldPassword = mockResponse();
  await handler({
    method: "POST",
    headers: { origin, host: "app.example" },
    socket: { remoteAddress: "127.0.0.2" },
    body: { action: "password_login", email: "reserved@example.com", password: "attacker password" }
  }, oldPassword);
  assert.equal(oldPassword.statusCode, 401);
});

test("Google users can attach a password and changing it requires the current one", async () => {
  const db = createAccountDatabase();
  const handler = createPasswordHandler({ getDatabase: async () => db });
  const email = "google-user@example.com";
  const accountId = crypto.createHash("sha256").update(email).digest("base64url");
  const accounts = db.collection("accounts");
  await accounts.insertOne({ _id: email, accountId, emailVerified: true, googleSub: "google-user" });
  const request = password => ({
    method: "PUT",
    headers: {
      origin: "https://app.example",
      host: "app.example",
      cookie: makeSessionCookie({ headers: {} }, { id: accountId, email, method: "google" }).split(";")[0]
    },
    body: password
  });
  const saved = mockResponse();
  await handler(request({ newPassword: "a secure new passphrase" }), saved);
  assert.equal(saved.statusCode, 200);

  const rejectedChange = mockResponse();
  await handler(request({ currentPassword: "incorrect password", newPassword: "another secure phrase" }), rejectedChange);
  assert.equal(rejectedChange.statusCode, 401);

  const tooShort = mockResponse();
  await handler(request({ newPassword: "short7!" }), tooShort);
  assert.equal(tooShort.statusCode, 400);

  const correctChange = mockResponse();
  await handler(request({ currentPassword: "a secure new passphrase", newPassword: "another secure phrase" }), correctChange);
  assert.equal(correctChange.statusCode, 200);
});
