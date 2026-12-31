const { MongoClient } = require("mongodb");
const crypto = require("crypto");
const { normalizeGoogleProfile } = require("./accounts");

let clientPromise;
let databasePromise;
const sessionCookie = "sadhana_session";
const nonceCookie = "sadhana_google_nonce";
const sessionDuration = 12 * 60 * 60 * 1000;

function json(res, status, value, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  Object.entries(headers).forEach(([name, value]) => res.setHeader(name, value));
  res.end(JSON.stringify(value));
}

function requestBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }
  return null;
}

function sessionSecret() {
  const secret = process.env.SESSION_SECRET;
  return typeof secret === "string" && secret.length >= 32 ? secret : null;
}

function sign(value) {
  return crypto.createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}

function safeEqual(first, second) {
  const left = crypto.createHash("sha256").update(String(first)).digest();
  const right = crypto.createHash("sha256").update(String(second)).digest();
  return crypto.timingSafeEqual(left, right);
}

function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || "").split(";");
  const match = cookies.map(item => item.trim()).find(item => item.startsWith(`${name}=`));
  if (!match) return "";
  try {
    return decodeURIComponent(match.slice(name.length + 1));
  } catch {
    return "";
  }
}

function googleNonce(req) {
  return cookieValue(req, nonceCookie);
}

function getSession(req) {
  const secret = sessionSecret();
  if (!secret) return null;
  const parts = cookieValue(req, sessionCookie).split(".");
  if (parts.length !== 2 || !safeEqual(parts[1], sign(parts[0]))) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (typeof payload.sub !== "string" || !payload.sub ||
        typeof payload.email !== "string" || !payload.email ||
        !Number.isFinite(payload.exp) || payload.exp <= Date.now()) return null;
    const user = { id: payload.sub, email: payload.email, method: payload.method === "password" ? "password" : "google" };
    const profile = normalizeGoogleProfile({ name: payload.name, picture: payload.picture });
    if (profile.name) user.name = profile.name;
    if (profile.picture) user.picture = profile.picture;
    return user;
  } catch {
    return null;
  }
}

function isAuthenticated(req) {
  return getSession(req) !== null;
}

function cookieOptions(req, maxAge) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function makeSessionCookie(req, user, clear = false) {
  if (clear) return `${sessionCookie}=; ${cookieOptions(req, 0)}`;
  const sessionPayload = {
    sub: user.id,
    email: user.email,
    method: user.method === "password" ? "password" : "google",
    exp: Date.now() + sessionDuration
  };
  const profile = normalizeGoogleProfile(user);
  if (profile.name) sessionPayload.name = profile.name;
  if (profile.picture) sessionPayload.picture = profile.picture;
  const payload = Buffer.from(JSON.stringify(sessionPayload)).toString("base64url");
  return `${sessionCookie}=${encodeURIComponent(`${payload}.${sign(payload)}`)}; ${cookieOptions(req, sessionDuration / 1000)}`;
}

function makeNonceCookie(req, nonce, clear = false) {
  return `${nonceCookie}=${clear ? "" : encodeURIComponent(nonce)}; ${cookieOptions(req, clear ? 0 : 300)}`;
}

async function database() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error("MONGODB_URI is not configured.");
  if (!clientPromise) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    clientPromise = client.connect().catch(error => {
      clientPromise = null;
      databasePromise = null;
      throw error;
    });
  }
  if (!databasePromise) {
    databasePromise = clientPromise.then(async client => {
      const uriDatabase = new URL(uri).pathname.slice(1);
      const db = client.db(process.env.MONGODB_DB || decodeURIComponent(uriDatabase) || "sadhana");
      await db.collection("accounts").createIndex(
        { googleSub: 1 },
        { unique: true, partialFilterExpression: { googleSub: { $type: "string" } } }
      );
      await db.collection("user_daily_entries").createIndex({ userId: 1, date: 1 }, { unique: true });
      return db;
    }).catch(error => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

module.exports = {
  database,
  googleNonce,
  getSession,
  isAuthenticated,
  json,
  makeNonceCookie,
  makeSessionCookie,
  nonceCookie,
  requestBody,
  safeEqual,
  sessionCookie,
  sessionSecret
};
