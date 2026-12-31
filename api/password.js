const { accountIdForEmail, hashPassword, verifyPassword } = require("../lib/accounts");
const { database, getSession, json, requestBody } = require("../lib/server");
const { isSameOrigin } = require("./session");

function createPasswordHandler({ getDatabase = database } = {}) {
  return async function handler(req, res) {
    const user = getSession(req);
    if (!user) return json(res, 401, { error: "Sign in before managing your password." });
    if (req.method !== "PUT") {
      return json(res, 405, { error: "Method not allowed." }, { Allow: "PUT" });
    }
    if (!isSameOrigin(req)) return json(res, 403, { error: "Password changes must start from this website." });
    const body = requestBody(req);
    const newPassword = body && typeof body.newPassword === "string" ? body.newPassword : "";
    const currentPassword = body && typeof body.currentPassword === "string" ? body.currentPassword : "";
    if (newPassword.length < 8 || newPassword.length > 1024) {
      return json(res, 400, { error: "Use a password with at least 8 characters." });
    }

    try {
      const accounts = (await getDatabase()).collection("accounts");
      const account = await accounts.findOne({ _id: user.email, accountId: user.id });
      if (!account || accountIdForEmail(user.email) !== user.id) {
        return json(res, 404, { error: "The signed-in account could not be found." });
      }
      if (account.passwordHash &&
          !(await verifyPassword(currentPassword, account.passwordHash))) {
        return json(res, 401, { error: "Enter your current password to change it." });
      }
      await accounts.updateOne(
        { _id: user.email, accountId: user.id },
        { $set: { passwordHash: await hashPassword(newPassword), updatedAt: new Date() } }
      );
      return json(res, 200, { saved: true });
    } catch (error) {
      console.error("Could not update account password.", error.name || "UnknownError");
      return json(res, 500, { error: "Could not update the password. Try again." });
    }
  };
}

module.exports = createPasswordHandler();
module.exports.createPasswordHandler = createPasswordHandler;
