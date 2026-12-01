import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const html = await readFile(join(root, "index.html"));
const seed = JSON.parse(await readFile(join(root, "seed.json"), "utf8"));
const teamIds = Object.keys(seed.teams);
const port = Number(process.env.PORT || 8080);
const login = process.env.APP_LOGIN;
const password = process.env.APP_PASSWORD;
const databaseUrl = process.env.DATABASE_URL;

if (!login || !password || !databaseUrl) {
  throw new Error("Set APP_LOGIN, APP_PASSWORD, and DATABASE_URL in the hosting environment.");
}

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: /sslmode=disable/.test(databaseUrl) ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

const hash = (value) => createHash("sha256").update(value).digest("hex");
const json = (res, status, value, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(value));
};
const cookie = (req) => (req.headers.cookie || "").match(/(?:^|;\s*)ap_session=([a-f0-9]{64})(?:;|$)/)?.[1];

async function initialize() {
  await pool.query(`CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS team_scores (
    team_id TEXT PRIMARY KEY, payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  const result = await pool.query("SELECT COUNT(*)::int AS count FROM team_scores");
  if (result.rows[0].count === 0) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const [teamId, payload] of Object.entries(seed.teams)) {
        await client.query("INSERT INTO team_scores (team_id, payload) VALUES ($1, $2::jsonb) ON CONFLICT (team_id) DO NOTHING", [teamId, JSON.stringify(cleanTeam(payload))]);
      }
      await client.query("COMMIT");
      console.log(`Imported ${teamIds.length} teams from seed.json`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
}

function cleanTeam(value) {
  const team = value && typeof value === "object" ? value : {};
  const scores = {};
  for (const [key, score] of Object.entries(team.scores || {})) {
    if (/^b[1-5]_\d+$/.test(key) && ["0", "1", "2", 0, 1, 2].includes(score)) scores[key] = String(score);
  }
  const notes = {};
  for (const [key, note] of Object.entries(team.notes || {})) {
    if (/^b[1-5]_\d+$/.test(key) && typeof note === "string") notes[key] = note.slice(0, 5000);
  }
  return { scores, notes, teamComment: typeof team.teamComment === "string" ? team.teamComment.slice(0, 12000) : "" };
}

async function readJson(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 1_000_000) throw Object.assign(new Error("request_too_large"), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("invalid_json"), { status: 400 }); }
}

async function authorized(req) {
  const token = cookie(req);
  if (!token) return false;
  const result = await pool.query("SELECT 1 FROM sessions WHERE token_hash = $1 AND expires_at > NOW()", [hash(token)]);
  return result.rowCount > 0;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/healthz") return json(res, 200, { ok: true });
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      return res.end(html);
    }
    if (url.pathname === "/api/login" && req.method === "POST") {
      const body = await readJson(req);
      const suppliedLogin = Buffer.from(String(body.username || "").trim());
      const expectedLogin = Buffer.from(login.trim());
      const suppliedPassword = Buffer.from(String(body.password || "").trim());
      const expectedPassword = Buffer.from(password.trim());
      const goodLogin = suppliedLogin.length === expectedLogin.length && timingSafeEqual(suppliedLogin, expectedLogin);
      const goodPassword = suppliedPassword.length === expectedPassword.length && timingSafeEqual(suppliedPassword, expectedPassword);
      if (!goodLogin || !goodPassword) return json(res, 401, { error: "invalid_credentials" });
      const token = randomBytes(32).toString("hex");
      await pool.query("INSERT INTO sessions (token_hash, expires_at) VALUES ($1, NOW() + INTERVAL '72 hours')", [hash(token)]);
      return json(res, 200, { ok: true }, { "set-cookie": `ap_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=259200` });
    }
    if (url.pathname === "/api/session" && req.method === "GET") {
      return (await authorized(req)) ? json(res, 200, { ok: true }) : json(res, 401, { error: "unauthorized" });
    }
    if (url.pathname === "/api/logout" && req.method === "POST") {
      const token = cookie(req);
      if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hash(token)]);
      return json(res, 200, { ok: true }, { "set-cookie": "ap_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" });
    }
    if (!url.pathname.startsWith("/api/")) return json(res, 404, { error: "not_found" });
    if (!(await authorized(req))) return json(res, 401, { error: "unauthorized" });

    if (url.pathname === "/api/state" && req.method === "GET") {
      const teams = Object.fromEntries(teamIds.map((id) => [id, { scores: {}, notes: {}, teamComment: "" }]));
      const result = await pool.query("SELECT team_id, payload FROM team_scores");
      for (const row of result.rows) if (teams[row.team_id]) teams[row.team_id] = cleanTeam(row.payload);
      return json(res, 200, { teams });
    }
    if (url.pathname === "/api/state" && req.method === "PUT") {
      const body = await readJson(req);
      if (!body?.teams || typeof body.teams !== "object") return json(res, 400, { error: "invalid_state" });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const id of teamIds) {
          await client.query("INSERT INTO team_scores (team_id, payload, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (team_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()", [id, JSON.stringify(cleanTeam(body.teams[id]))]);
        }
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
      return json(res, 200, { ok: true, updated_at: new Date().toISOString() });
    }
    const match = url.pathname.match(/^\/api\/team\/(t\d+)$/);
    if (match && req.method === "PUT") {
      const id = match[1];
      if (!teamIds.includes(id)) return json(res, 404, { error: "unknown_team" });
      const payload = cleanTeam(await readJson(req));
      await pool.query("INSERT INTO team_scores (team_id, payload, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (team_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()", [id, JSON.stringify(payload)]);
      return json(res, 200, { ok: true, updated_at: new Date().toISOString() });
    }
    return json(res, 404, { error: "not_found" });
  } catch (error) {
    console.error("Request failed", error);
    return json(res, error.status || 500, { error: error.message === "invalid_json" || error.message === "request_too_large" ? error.message : "server_error" });
  }
});

await initialize();
server.listen(port, "0.0.0.0", () => console.log(`Scoring app listening on ${port}`));
process.on("SIGTERM", () => server.close(() => pool.end()));
