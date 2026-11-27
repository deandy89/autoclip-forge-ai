import fs from "node:fs";
import path from "node:path";

// Load .env.local then .env before any database/queue modules evaluate process.env.
for (const envFile of [".env.local", ".env"]) {
  const fullPath = path.resolve(process.cwd(), envFile);
  if (fs.existsSync(fullPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(fullPath);
  }
}
