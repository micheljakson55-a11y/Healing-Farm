import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

app.use((req, res, next) => {
  const blocked = new Set(["/server.js", "/package.json", "/package-lock.json", "/generate-icons.py", "/README.md"]);
  if (blocked.has(req.path)) return res.status(404).end();
  return next();
});

app.use(express.static(__dirname, { dotfiles: "ignore" }));

app.use((req, res, next) => {
  if (req.method === "GET" && req.accepts("html")) {
    return res.sendFile(path.join(__dirname, "index.html"));
  }
  return next();
});

app.listen(PORT, HOST, () => {
  console.log(`Healing Farm server running at http://${HOST}:${PORT}`);
});
