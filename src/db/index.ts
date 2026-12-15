import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

function make() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { max: 5 });
  return { client, db: drizzle(client, { schema }) };
}

// One pool per process, also across Next.js dev reloads.
const g = globalThis as unknown as { __hrmsDb?: ReturnType<typeof make> };
const conn = (g.__hrmsDb ??= make());

export const db = conn.db;
export const sql = conn.client;
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;
