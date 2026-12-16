// REQ-005 #6: sign-in is OTP only, so no source file in src/ or tools/ may mention the old sign-in secret
// (its hash column, helpers or minimum length). The Postgres credential (DB_ + the word) is the one allowed exception.
// The word is built at run time so this file passes its own check, and `grep -rni` over src/ stays clean.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const WORD = ["pass", "word"].join("");
const ROOT = resolve(__dirname, "../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("REQ-005 #6 no sign-in secret left in the code", () => {
  it("src/ and tools/ mention it only as DB_" + WORD.toUpperCase(), () => {
    const hits: string[] = [];
    for (const f of [...files(join(ROOT, "src")), ...files(join(ROOT, "tools"))]) {
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          const rest = line.replace(new RegExp(`DB_${WORD}`, "gi"), "");
          if (rest.toLowerCase().includes(WORD)) hits.push(`${relative(ROOT, f)}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it("the schema has no hash column for it", () => {
    const schema = readFileSync(join(ROOT, "src/db/schema.ts"), "utf8");
    expect(schema.includes(`${WORD}_hash`)).toBe(false);
    expect(schema.includes(`${WORD}Hash`)).toBe(false);
  });
});
