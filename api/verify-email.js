const crypto = require("node:crypto");
const { accountIdForEmail } = require("../lib/accounts");
const { database, json, makeSessionCookie, requestBody } = require("../lib/server");
const { isSameOrigin } = require("./session");

function createVerifyEmailHandler({ getDatabase = database } = {}) {
  return async function handler(req, res) {
    if (req.method !== "POST") {
      return json(res, 405, { error: "Method not allowed." }, { Allow: "POST" });
    }
    if (!isSameOrigin(req)) return json(res, 403, { error: "Email verification must start from this website." });
    const body = requestBody(req);
    const token = body && typeof body.token === "string" ? body.token : "";
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
      return json(res, 400, { error: "This verification link is invalid or expired. Request a new one." });
    }

    try {
      const accounts = (await getDatabase()).collection("accounts");
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      const account = await accounts.findOne({
        verificationTokenHash: tokenHash,
        verificationExpiresAt: { $gt: new Date() },
        emailVerified: false
      });
      if (!account || !account.passwordHash) {
        return json(res, 400, { error: "This verification link is invalid or expired. Request a new one." });
      }
      const updated = await accounts.updateOne(
        { _id: account._id, verificationTokenHash: tokenHash, emailVerified: false },
        {
          $set: { emailVerified: true, updatedAt: new Date() },
          $unset: { verificationTokenHash: "", verificationExpiresAt: "" }
        }
      );
      if (updated.modifiedCount !== 1) {
        return json(res, 400, { error: "This verification link has already been used or expired." });
      }
      const user = { id: account.accountId || accountIdForEmail(account._id), email: account._id, method: "password" };
      return json(res, 200, { authenticated: true, user }, {
        "Set-Cookie": makeSessionCookie(req, user)
      });
    } catch (error) {
      console.error("Email verification failed.", error.name || "UnknownError");
      return json(res, 500, { error: "Email verification could not be completed. Try again." });
    }
  };
}

module.exports = createVerifyEmailHandler();
module.exports.createVerifyEmailHandler = createVerifyEmailHandler;
