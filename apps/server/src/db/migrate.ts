/**
 * Applies the migrations in `drizzle/` that the database doesn't have
 * yet, all or nothing. `pnpm db:migrate` runs it, on Render too, before
 * each deploy goes live (render.yaml). The tests import it to set up
 * their database.
 *
 * Not `drizzle-kit migrate`, which doesn't say why a migration failed.
 */
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

// Not from env.ts, which needs the server's other settings too.
const { DATABASE_URL } = process.env;
if (!DATABASE_URL) throw new Error("Missing env: DATABASE_URL");

// Neon's docs advise against migrating through its pooled address, so
// this takes the direct one, as the seed does.
const client = postgres(DATABASE_URL.replace("-pooler", ""), {
  max: 1,
  // Each run would note that the table of past migrations exists.
  onnotice: () => {},
});
await migrate(drizzle(client), {
  migrationsFolder: fileURLToPath(
    new URL("../../../../drizzle", import.meta.url),
  ),
});
await client.end();
console.log("The database is up to date.");
