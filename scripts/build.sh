#!/usr/bin/env bash
set -euo pipefail

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
dist_root="$project_root/dist"
mkdir -p "$dist_root/server" "$dist_root/.openai" "$dist_root/migrations"
node --input-type=module -e '
  import { readFileSync, writeFileSync } from "node:fs";
  const root = process.argv[1];
  const html = readFileSync(`${root}/index.html`, "utf8");
  const teamSection = html.split("var TEAMS=[")[1]?.split("\n  ];")[0] || "";
  const ids = [...teamSection.matchAll(/\bid:"(t\d+)"/g)].map((match) => match[1]);
  if (ids.length !== 76) throw new Error(`Expected 76 teams; found ${ids.length}`);
  const worker = readFileSync(`${root}/worker/index.js`, "utf8")
    .replace("__PAGE__", JSON.stringify(html))
    .replace("__TEAM_IDS__", JSON.stringify(ids));
  writeFileSync(`${root}/dist/server/index.js`, worker);
' "$project_root"
cp "$project_root/.openai/hosting.json" "$dist_root/.openai/hosting.json"
cp "$project_root"/migrations/*.sql "$dist_root/migrations/"
echo "Built $dist_root"
