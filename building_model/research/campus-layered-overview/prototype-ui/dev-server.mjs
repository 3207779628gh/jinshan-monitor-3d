import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const prototypeDir = resolve(fileURLToPath(new URL(".", import.meta.url)));
const researchRoot = resolve(prototypeDir, "..", "..");
const port = Number.parseInt(process.env.CAMPUS_PROTOTYPE_PORT || "8092", 10);
const mime = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    let path = resolve(researchRoot, `.${decodeURIComponent(url.pathname)}`);
    if (path !== researchRoot && !path.startsWith(`${researchRoot}${sep}`)) {
      response.writeHead(403).end("Forbidden");
      return;
    }
    const info = await stat(path);
    if (info.isDirectory()) path = resolve(path, "index.html");
    const body = await readFile(path);
    response.writeHead(200, {
      "Content-Type": mime[extname(path).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(body);
  } catch (error) {
    response.writeHead(error?.code === "ENOENT" ? 404 : 500, {
      "Content-Type": "text/plain; charset=utf-8",
    });
    response.end(error?.code === "ENOENT" ? "Not found" : "Server error");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`Campus prototype: http://127.0.0.1:${port}/campus-layered-overview/prototype-ui/`);
});
