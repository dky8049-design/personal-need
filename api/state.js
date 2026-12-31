const { database, getSession, json, requestBody } = require("../lib/server");
const { loadUserState, saveUserState } = require("../lib/tracker-state");

function validState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (!value.settings || typeof value.settings !== "object" || !Array.isArray(value.settings.activities)) return false;
  if (!value.days || typeof value.days !== "object" || Array.isArray(value.days)) return false;
  if (!value.submitted || typeof value.submitted !== "object" || Array.isArray(value.submitted)) return false;
  if (value.settings.activities.length > 100) return false;
  const entries = Object.entries(value.days);
  if (entries.length > 20000 || entries.some(([date, data]) => !/^\d{4}-\d{2}-\d{2}$/.test(date) || !data || typeof data !== "object" || Array.isArray(data))) return false;
  return Buffer.byteLength(JSON.stringify(value), "utf8") <= 4_000_000;
}

module.exports = async function handler(req, res) {
  const user = getSession(req);
  if (!user) return json(res, 401, { error: "Sign in with Google to continue." });
  if (req.method !== "GET" && req.method !== "PUT") {
    return json(res, 405, { error: "Method not allowed." }, { Allow: "GET, PUT" });
  }

  try {
    const db = await database();
    if (req.method === "GET") {
      return json(res, 200, { state: await loadUserState(db, user.id) });
    }

    const body = requestBody(req);
    if (!validState(body)) return json(res, 400, { error: "The saved tracker data is invalid or too large." });
    await saveUserState(db, user.id, body, body.replaceAll === true);
    return json(res, 200, { saved: true });
  } catch (error) {
    console.error("Sādhana database request failed.", error.name || "UnknownError");
    return json(res, 500, { error: "Could not reach MongoDB. Check the server configuration and try again." });
  }
};

module.exports.validState = validState;
