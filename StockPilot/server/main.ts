import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./database.ts";
import type { Command } from "../src/commands.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
mkdirSync(join(root, "data"), { recursive: true });
const database = openDatabase(join(root, "data", "stockpilot.sqlite"));
const dist = join(root, "dist");
const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const json = (status: number, body: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (path === "/api/workspace" && request.method === "GET") return json(200, database.read());
  if (path === "/api/commands" && request.method === "POST") {
    try {
      let body = "";
      for await (const chunk of request) {
        body += String(chunk);
        if (body.length > 10000) throw new Error("Request is too large.");
      }
      return json(200, database.execute(JSON.parse(body) as Command));
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : "Could not save changes." });
    }
  }
  if (request.method !== "GET") return json(405, { error: "Method not allowed." });
  try {
    if (path === "/" || path === "/index.html") {
      const html = readFileSync(join(dist, "index.html"), "utf8")
        .replace("</head>", '<meta name="stockpilot-storage" content="server"></head>');
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
    } else if (/^\/assets\/[\w.-]+\.(js|css)$/.test(path)) {
      const content = readFileSync(join(dist, path.slice(1)));
      response.writeHead(200, { "Content-Type": path.endsWith(".css") ? "text/css" : "text/javascript" });
      response.end(content);
    } else {
      json(404, { error: "Not found." });
    }
  } catch {
    json(404, { error: "Build the app with npm run build first." });
  }
});
const port = Number(process.env.PORT ?? 4318);
server.listen(port, "127.0.0.1", () => console.log(`StockPilot is running at http://127.0.0.1:${port}`));
