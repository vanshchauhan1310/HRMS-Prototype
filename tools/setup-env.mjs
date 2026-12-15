// Writes .env with random local secrets for the compose stack.
// It never prints the values. Re-running keeps an existing .env.
import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = join(root, ".env");
if (existsSync(file)) {
  console.log(".env already exists, kept as it is.");
  process.exit(0);
}
const secret = () => randomBytes(32).toString("base64url");
writeFileSync(
  file,
  [
    "# Local secrets for the ROQIT HRMS prototype. Never commit, print or share.",
    `DB_PASSWORD=${secret()}`,
    `SESSION_SECRET=${secret()}`,
    `SSO_SECRET=${secret()}`,
    "",
  ].join("\n"),
);
console.log(".env written (values not shown).");
