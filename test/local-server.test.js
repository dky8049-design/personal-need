const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { makeSessionCookie } = require("../lib/server");
const { createLocalServer } = require("../local-server");

process.env.SESSION_SECRET = "local-test-secret-with-at-least-thirty-two-characters";
process.env.MONGODB_URI = "mongodb://localhost:27017/iskcon_local";
process.env.GOOGLE_CLIENT_ID = "local-test-client.apps.googleusercontent.com";

function createMemoryDatabase() {
  const settings = new Map();
  const entries = new Map();
  return {
    collection(name) {
      if (name === "user_tracker_settings") {
        return {
          findOne: async filter => settings.get(filter._id) || null,
          replaceOne: async (filter, replacement) => { settings.set(filter._id, replacement); }
        };
      }
      return {
        find: filter => ({
          toArray: async () => Array.from(entries.values()).filter(entry => entry.userId === filter.userId)
        }),
        bulkWrite: async operations => {
          for (const { replaceOne } of operations) {
            entries.set(replaceOne.filter._id, replaceOne.replacement);
          }
        },
        deleteMany: async filter => {
          for (const id of filter._id.$in) {
            const entry = entries.get(id);
            if (entry && entry.userId === filter.userId) entries.delete(id);
          }
        }
      };
    }
  };
}

async function startServer(t, server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function cookieFor(id, email) {
  return makeSessionCookie({ headers: {} }, { id, email }).split(";")[0];
}

test("local server serves the app and isolates each Google account's MongoDB planner", async t => {
  const db = createMemoryDatabase();
  const server = createLocalServer({ getDatabase: async () => db });
  const origin = await startServer(t, server);
  const aliceCookie = cookieFor("google-alice", "alice@example.com");
  const bobCookie = cookieFor("google-bob", "bob@example.com");

  const session = await fetch(`${origin}/api/session`);
  assert.equal(session.status, 200);
  assert.equal((await session.json()).configured, true);

  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Sādhana/);

  const unauthenticated = await fetch(`${origin}/api/state`);
  assert.equal(unauthenticated.status, 401);

  const aliceState = {
    days: { "2026-12-30": { japa: true } },
    submitted: {},
    settings: { activities: [{ id: "alice-field" }] },
    replaceAll: true
  };
  const savedAlice = await fetch(`${origin}/api/state`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      Cookie: aliceCookie
    },
    body: JSON.stringify(aliceState)
  });
  assert.equal(savedAlice.status, 200);

  const loadedAlice = await fetch(`${origin}/api/state`, { headers: { Cookie: aliceCookie } });
  assert.deepEqual((await loadedAlice.json()).state, {
    days: aliceState.days,
    submitted: aliceState.submitted,
    settings: aliceState.settings
  });

  const bobInitially = await fetch(`${origin}/api/state`, { headers: { Cookie: bobCookie } });
  assert.equal((await bobInitially.json()).state, null);
  const bobState = { days: {}, submitted: {}, settings: { activities: [{ id: "bob-field" }] } };
  const savedBob = await fetch(`${origin}/api/state`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: origin, Cookie: bobCookie },
    body: JSON.stringify(bobState)
  });
  assert.equal(savedBob.status, 200);
  const loadedBob = await fetch(`${origin}/api/state`, { headers: { Cookie: bobCookie } });
  assert.deepEqual((await loadedBob.json()).state.settings, bobState.settings);

  const replacedAlice = await fetch(`${origin}/api/state`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: origin, Cookie: aliceCookie },
    body: JSON.stringify({ ...aliceState, days: {}, replaceAll: true })
  });
  assert.equal(replacedAlice.status, 200);
  const afterReplaceAlice = await fetch(`${origin}/api/state`, { headers: { Cookie: aliceCookie } });
  assert.deepEqual((await afterReplaceAlice.json()).state.days, {});
  const afterReplaceBob = await fetch(`${origin}/api/state`, { headers: { Cookie: bobCookie } });
  assert.deepEqual((await afterReplaceBob.json()).state.settings, bobState.settings);

  const invalid = await fetch(`${origin}/api/state`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: origin, Cookie: aliceCookie },
    body: JSON.stringify({ days: [] })
  });
  assert.equal(invalid.status, 400);

  const crossOrigin = await fetch(`${origin}/api/state`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: "http://example.com", Cookie: aliceCookie },
    body: JSON.stringify(aliceState)
  });
  assert.equal(crossOrigin.status, 403);
});
