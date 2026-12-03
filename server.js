/**
 * Serves the web interface and the off-chain document store.
 *   node server.js   ->   http://localhost:3000
 *
 * Off-chain storage: production details and certificates are saved as JSON files
 * in ./offchain, named by their keccak256 hash. Only that hash goes on-chain, so
 * anyone can recompute it and detect a document that was changed later.
 *   POST /api/docs          body: JSON document  ->  { hash }
 *   GET  /api/docs/<hash>   ->  the stored document, exactly as it was hashed
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { keccak256, toUtf8Bytes } = require("ethers");

const PORT = process.env.PORT || 3000;
const DOCS = path.join(__dirname, "offchain");
const FILES = {
  "/": path.join(__dirname, "frontend", "index.html"),
  "/deployment.json": path.join(__dirname, "frontend", "deployment.json"),
  "/ethers.js": path.join(__dirname, "node_modules", "ethers", "dist", "ethers.umd.min.js"),
};
const TYPES = { ".html": "text/html", ".json": "application/json", ".js": "text/javascript" };

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

http
  .createServer((req, res) => {
    const url = req.url.split("?")[0];

    // Save a document off-chain and return its hash
    if (req.method === "POST" && url === "/api/docs") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        try {
          const text = JSON.stringify(JSON.parse(body));
          const hash = keccak256(toUtf8Bytes(text));
          fs.mkdirSync(DOCS, { recursive: true });
          fs.writeFileSync(path.join(DOCS, `${hash}.json`), text);
          send(res, 200, JSON.stringify({ hash }));
        } catch {
          send(res, 400, JSON.stringify({ error: "Invalid JSON" }));
        }
      });
      return;
    }

    // Fetch a stored document by hash
    const doc = url.match(/^\/api\/docs\/(0x[0-9a-fA-F]{64})$/);
    if (doc) {
      const file = path.join(DOCS, `${doc[1].toLowerCase()}.json`);
      return fs.existsSync(file) ? send(res, 200, fs.readFileSync(file)) : send(res, 404, "{}");
    }

    // Static files
    const file = FILES[url];
    if (!file || !fs.existsSync(file)) return send(res, 404, file ? "Run the deploy script first." : "Not found", "text/plain");
    send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || "text/plain");
  })
  .listen(PORT, () => console.log(`Web interface: http://localhost:${PORT}`));
