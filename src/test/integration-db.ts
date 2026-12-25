import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";

import { PrismaClient } from "@/generated/prisma/client";
import { PRISMA_TEST_CLIENT_GLOBAL_KEY } from "@/lib/prisma-constants";

export type TestDb = {
  pglite: PGlite;
  prisma: PrismaClient;
};

const MIGRATIONS_DIR = path.join(process.cwd(), "prisma", "migrations");
const SNAPSHOT_DIR = path.join(process.cwd(), "node_modules", ".cache", "supportseal-test-db");

async function readMigrations(): Promise<string[]> {
  let entries: string[] = [];
  try {
    entries = await fs.readdir(MIGRATIONS_DIR);
  } catch {
    entries = [];
  }
  return Promise.all(
    entries
      .filter((e) => /^\d+_/u.test(e))
      .sort()
      .map((e) => fs.readFile(path.join(MIGRATIONS_DIR, e, "migration.sql"), "utf8")),
  );
}

/**
 * Creating a database (initdb plus every migration) costs about 3 s of CPU and
 * 70+ test files need one, so the migrated data directory is saved once and
 * loaded by the rest. The file name hashes the PGlite version and all
 * migration SQL: any change to either builds a new snapshot.
 */
async function openMigratedDb(): Promise<PGlite> {
  const migrations = await readMigrations();
  const pgliteEntry = createRequire(import.meta.url).resolve("@electric-sql/pglite");
  const hash = createHash("sha256").update(await fs.readFile(path.join(path.dirname(pgliteEntry), "..", "package.json")));
  for (const sql of migrations) hash.update("\0").update(sql);
  const name = `${hash.digest("hex").slice(0, 32)}.tar`;
  const file = path.join(SNAPSHOT_DIR, name);

  const saved = await loadSnapshot(file);
  if (saved) return saved;

  const pglite = new PGlite("memory://");
  await pglite.waitReady;
  for (const sql of migrations) await pglite.exec(sql);
  await saveSnapshot(pglite, name);
  return pglite;
}

/** The saved database, or null when there is none or it cannot be loaded. */
async function loadSnapshot(file: string): Promise<PGlite | null> {
  const saved = await fs.readFile(file).catch(() => null);
  if (!saved) return null;
  try {
    const pglite = new PGlite({ dataDir: "memory://", loadDataDir: new Blob([saved]) });
    await pglite.waitReady;
    return pglite;
  } catch (error) {
    console.warn(`Rebuilding the test database: ${file} could not be loaded.`, error);
    return null;
  }
}

/** Saving only speeds up later files, so a full or read-only disk fails no test. */
async function saveSnapshot(pglite: PGlite, name: string): Promise<void> {
  const file = path.join(SNAPSHOT_DIR, name);
  // Rename is atomic, so a parallel worker never loads a half-written file.
  const partial = `${file}.${process.pid}.${randomUUID()}`;
  try {
    const dump = Buffer.from(await (await pglite.dumpDataDir("none")).arrayBuffer());
    await fs.mkdir(SNAPSHOT_DIR, { recursive: true });
    // Snapshots of older migrations are 40 MB each; keep only the current one,
    // and drop partial files that a killed run left behind.
    for (const old of await fs.readdir(SNAPSHOT_DIR)) {
      const oldPath = path.join(SNAPSHOT_DIR, old);
      if (old === name || (/\.tar\../u.test(old) && !(await isStale(oldPath)))) continue;
      await fs.rm(oldPath, { force: true });
    }
    await fs.writeFile(partial, dump);
    await fs.rename(partial, file);
  } catch (error) {
    await fs.rm(partial, { force: true }).catch(() => undefined);
    console.warn("Could not save the test database snapshot.", error);
  }
}

/** A recent partial file may belong to a worker that is still writing it. */
async function isStale(file: string): Promise<boolean> {
  const stat = await fs.stat(file).catch(() => null);
  return stat !== null && Date.now() - stat.mtimeMs > 10 * 60 * 1000;
}

/** Open an in-memory PGlite with prisma/migrations applied, share the client via globalThis. */
export async function startTestDb(): Promise<TestDb> {
  const pglite = await openMigratedDb();

  const prisma = new PrismaClient({ adapter: new PrismaPGlite(pglite) });
  (globalThis as Record<string, unknown>)[PRISMA_TEST_CLIENT_GLOBAL_KEY] = prisma;
  return { pglite, prisma };
}

export async function stopTestDb({ pglite, prisma }: TestDb): Promise<void> {
  delete (globalThis as Record<string, unknown>)[PRISMA_TEST_CLIENT_GLOBAL_KEY];
  await prisma.$disconnect();
  await pglite.close();
}

/** Create a user directly (bypasses better-auth; for tenant fixtures). */
export async function createTestUser(
  prisma: PrismaClient,
  input: { id?: string; name?: string; email: string },
) {
  return prisma.user.create({
    data: {
      id: input.id ?? `user_${input.email}`,
      name: input.name ?? input.email.split("@")[0],
      email: input.email,
      emailVerified: false,
    },
  });
}
