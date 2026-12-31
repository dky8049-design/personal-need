const { createHash, randomBytes, scrypt: scryptCallback, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");

const scrypt = promisify(scryptCallback);
const passwordKeyLength = 64;
const passwordParameters = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validEmail(value) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function accountIdForEmail(email) {
  return createHash("sha256").update(email).digest("base64url");
}

function normalizeGoogleProfile(profile = {}) {
  const name = typeof profile.name === "string" ? profile.name.trim().slice(0, 100) : "";
  let picture = "";
  if (typeof profile.picture === "string" && profile.picture.length <= 2048) {
    try {
      const url = new URL(profile.picture);
      if (url.protocol === "https:" && !url.username && !url.password &&
          (!url.port || url.port === "443") && /(^|\.)googleusercontent\.com$/i.test(url.hostname)) {
        picture = url.href;
      }
    } catch {
      picture = "";
    }
  }
  return { name, picture };
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, passwordKeyLength, passwordParameters);
  return `scrypt$${passwordParameters.N}$${passwordParameters.r}$${passwordParameters.p}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

async function verifyPassword(password, storedHash) {
  const [algorithm, n, r, p, saltValue, hashValue] = String(storedHash || "").split("$");
  if (algorithm !== "scrypt" || n !== String(passwordParameters.N) ||
      r !== String(passwordParameters.r) || p !== String(passwordParameters.p) ||
      !saltValue || !hashValue) return false;
  const salt = Buffer.from(saltValue, "base64url");
  const expected = Buffer.from(hashValue, "base64url");
  if (salt.length !== 16 || expected.length !== passwordKeyLength) return false;
  const actual = await scrypt(password, salt, expected.length, passwordParameters);
  return timingSafeEqual(actual, expected);
}

async function findOrCreateGoogleAccount(db, email, googleSub, profile = {}) {
  const accounts = db.collection("accounts");
  const { name, picture } = normalizeGoogleProfile(profile);
  const profileFields = {};
  if (name) profileFields.displayName = name;
  if (picture) profileFields.picture = picture;
  let account = await accounts.findOne({ _id: email });
  if (account) {
    if (account.googleSub && account.googleSub !== googleSub) {
      const error = new Error("This email is already linked to a different Google account.");
      error.statusCode = 409;
      throw error;
    }
    if (!account.googleSub) {
      const unset = { verificationTokenHash: "", verificationExpiresAt: "" };
      if (!account.emailVerified) unset.passwordHash = "";
      await accounts.updateOne(
        { _id: email, googleSub: { $exists: false } },
        {
          $set: { googleSub, emailVerified: true, updatedAt: new Date(), ...profileFields },
          $unset: unset
        }
      );
      account = await accounts.findOne({ _id: email });
      if (!account || account.googleSub !== googleSub) {
        const error = new Error("This email is linked to a different Google account.");
        error.statusCode = 409;
        throw error;
      }
    } else if (Object.keys(profileFields).length > 0) {
      await accounts.updateOne(
        { _id: email, googleSub },
        { $set: { ...profileFields, updatedAt: new Date() } }
      );
      account = { ...account, ...profileFields };
    }
    return account;
  }

  const newAccount = {
    _id: email,
    accountId: accountIdForEmail(email),
    googleSub,
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...profileFields
  };
  try {
    await accounts.insertOne(newAccount);
    return newAccount;
  } catch (error) {
    if (error.code !== 11000) throw error;
    account = await accounts.findOne({ _id: email });
    if (!account || (account.googleSub && account.googleSub !== googleSub)) {
      const conflict = new Error("This Google account could not be linked to the existing email account.");
      conflict.statusCode = 409;
      throw conflict;
    }
    return findOrCreateGoogleAccount(db, email, googleSub, profile);
  }
}

module.exports = {
  accountIdForEmail,
  findOrCreateGoogleAccount,
  hashPassword,
  normalizeGoogleProfile,
  normalizeEmail,
  validEmail,
  verifyPassword
};
