const page = __PAGE__;
const TEAM_IDS = __TEAM_IDS__;
const SESSION_SECONDS = 60 * 60 * 72;

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
});

async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function validSession(request, env) {
  const match = request.headers.get("cookie")?.match(/(?:^|;\s*)ap_session=([a-f0-9-]+)/);
  if (!match) return false;
  const hash = await digest(match[1]);
  const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE token_hash = ?")
    .bind(hash).first();
  return Boolean(row && row.expires_at > Math.floor(Date.now() / 1000));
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

async function saveTeam(env, id, value, updatedAt) {
  await env.DB.prepare("INSERT INTO team_scores (team_id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(team_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at")
    .bind(id, JSON.stringify(cleanTeam(value)), updatedAt).run();
}

export default {
  async fetch(request, env, ctx) {
    void env;
    void ctx;

    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });

    if (url.pathname === "/api/login" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
      if (String(body.username || "").trim() !== String(env.APP_LOGIN || "").trim() || String(body.password || "").trim() !== String(env.APP_PASSWORD || "").trim()) return json({ error: "invalid_credentials" }, 401);
      const token = crypto.randomUUID() + "-" + crypto.randomUUID();
      const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
      await env.DB.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)")
        .bind(await digest(token), expiresAt).run();
      return json({ ok: true }, 200, { "set-cookie": `ap_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}` });
    }
    if (url.pathname === "/api/session" && request.method === "GET") {
      return (await validSession(request, env)) ? json({ ok: true }) : json({ error: "unauthorized" }, 401);
    }
    if (url.pathname === "/api/logout" && request.method === "POST") {
      const match = request.headers.get("cookie")?.match(/(?:^|;\s*)ap_session=([a-f0-9-]+)/);
      if (match) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(match[1])).run();
      return json({ ok: true }, 200, { "set-cookie": "ap_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" });
    }
    if (!(await validSession(request, env))) return json({ error: "unauthorized" }, 401);

    if (url.pathname === "/api/state" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT team_id, payload FROM team_scores").all();
      const teams = Object.fromEntries(TEAM_IDS.map((id) => [id, { scores: {}, notes: {}, teamComment: "" }]));
      for (const row of rows.results || []) if (teams[row.team_id]) {
        try { teams[row.team_id] = cleanTeam(JSON.parse(row.payload)); } catch {}
      }
      return json({ teams });
    }
    if (url.pathname === "/api/state" && request.method === "PUT") {
      let body;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
      if (!body?.teams || typeof body.teams !== "object") return json({ error: "invalid_state" }, 400);
      const now = new Date().toISOString();
      const statements = TEAM_IDS.map((id) => env.DB.prepare("INSERT INTO team_scores (team_id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(team_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at")
        .bind(id, JSON.stringify(cleanTeam(body.teams[id])), now));
      await env.DB.batch(statements);
      return json({ ok: true, updated_at: now });
    }
    const teamMatch = url.pathname.match(/^\/api\/team\/(t\d+)$/);
    if (teamMatch && request.method === "PUT") {
      if (!TEAM_IDS.includes(teamMatch[1])) return json({ error: "unknown_team" }, 404);
      let body;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
      const now = new Date().toISOString();
      await saveTeam(env, teamMatch[1], body, now);
      return json({ ok: true, updated_at: now });
    }
    return new Response("Not found", { status: 404 });
  },
};
