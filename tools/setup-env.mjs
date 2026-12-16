// Writes .env with random local secrets for the compose stack.
// It never prints the values. Re-running keeps existing values and only appends keys that are missing.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = join(root, ".env");
const secret = () => randomBytes(32).toString("base64url");
// Every key the stack needs a random local value for. OTP_PEPPER keys the hash of sign-in codes.
const KEYS = ["DB_PASSWORD", "SESSION_SECRET", "SSO_SECRET", "OTP_PEPPER"];

if (!existsSync(file)) {
  writeFileSync(
    file,
    ["# Local secrets for the ROQIT HRMS prototype. Never commit, print or share.", ...KEYS.map((k) => `${k}=${secret()}`), ""].join("\n"),
  );
  console.log(".env written (values not shown).");
  process.exit(0);
}

const text = readFileSync(file, "utf8");
const present = new Set(
  text
    .split(/\r?\n/)
    .map((l) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1])
    .filter(Boolean),
);
const missing = KEYS.filter((k) => !present.has(k));
if (missing.length === 0) {
  console.log(".env already has every key, kept as it is.");
  process.exit(0);
}
const lead = text.length > 0 && !text.endsWith("\n") ? "\n" : "";
appendFileSync(file, lead + missing.map((k) => `${k}=${secret()}`).join("\n") + "\n");
console.log(`.env kept; added ${missing.join(", ")} (values not shown).`);
