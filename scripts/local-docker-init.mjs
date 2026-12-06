import crypto from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import postgres from "postgres";

const databaseUrl = process.env.DATABASE_URL;
const authUrl = process.env.AUTH_URL;
const jwtSecret = process.env.JWT_SECRET;
const configDir = process.env.LOCAL_CONFIG_DIR ?? "/run/local-config";
const seedEmail = "farmA@test.ch";
const seedPassword = "123456";
const placeholderUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

for (const [name, value] of Object.entries({ databaseUrl, authUrl, jwtSecret })) {
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
}

function signJwt(role) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({ role, iss: "supabase", iat: now, exp: now + 60 * 60 * 24 * 365 * 10 }),
  ).toString("base64url");
  const signature = crypto.createHmac("sha256", jwtSecret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

const adminKey = signJwt("service_role");
const anonKey = signJwt("anon");
await mkdir(configDir, { recursive: true });
await writeFile(`${configDir}/service-role-key`, adminKey, { mode: 0o600 });
await writeFile(`${configDir}/anon-key`, anonKey, { mode: 0o644 });

const db = postgres(databaseUrl, { prepare: false, max: 1 });
try {
  console.log("[local] Applying local RLS, PostGIS and auth-trigger setup...");
  const setupSql = await readFile("scripts/setup-test-db.sql", "utf8");
  await db.unsafe(setupSql);

  console.log("[local] Applying Drizzle migrations...");
  const migration = spawnSync("yarn", ["db:migrate"], { stdio: "inherit", env: process.env });
  if (migration.error) throw migration.error;
  if (migration.status !== 0) throw new Error(`Drizzle migration exited with status ${migration.status}`);

  console.log("[local] Applying post-migration grants and profile trigger...");
  await db.unsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'on_auth_user_created') THEN
        CREATE TRIGGER on_auth_user_created
          AFTER INSERT ON auth.users
          FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
      END IF;
    END $$;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
    REVOKE UPDATE ON public.profiles FROM authenticated;
    GRANT UPDATE (full_name) ON public.profiles TO authenticated;
  `);

  const existingUser = await db`SELECT id FROM auth.users WHERE email = ${seedEmail} LIMIT 1`;
  let userId = existingUser[0]?.id;
  if (!userId) {
    console.log(`[local] Creating seeded login ${seedEmail}...`);
    const response = await fetch(`${authUrl}/signup`, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: seedEmail, password: seedPassword }),
    });
    const result = await response.json();
    if (!response.ok || !result?.user?.id) {
      throw new Error(`GoTrue signup failed (${response.status}): ${JSON.stringify(result)}`);
    }
    userId = result.user.id;
  }

  const seededFarm = await db`SELECT 1 FROM public.farms WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01' LIMIT 1`;
  if (seededFarm.length === 0) {
    console.log("[local] Loading sample farm and domain seed data...");
    const seedSql = (await readFile("supabase/seed.sql", "utf8")).replaceAll(placeholderUserId, userId);
    await db.unsafe(seedSql);
  } else {
    console.log("[local] Seed farm already exists; keeping persisted local data.");
  }

  console.log("[local] Bootstrap complete.");
  console.log(`[local] Login: ${seedEmail} / ${seedPassword}`);
  console.log(`[local] Local Supabase anon key (for password login): ${anonKey}`);
} finally {
  await db.end();
}
