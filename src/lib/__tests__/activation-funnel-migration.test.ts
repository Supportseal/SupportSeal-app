import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The activation-funnel migration (issue #65, docs/analytics.md) backfills
 * existing Workspaces from the data that is still stored: the earliest
 * Conversation and the oldest loaded-host signal. Refusals do not count.
 */
describe("activation funnel migration backfill", () => {
  it("fills first Conversation and first widget load from stored rows only", async () => {
    const pglite = new PGlite("memory://");
    await pglite.waitReady;
    const dir = path.join(process.cwd(), "prisma", "migrations");
    const migrations = (await fs.readdir(dir)).filter((e) => /^\d+_/u.test(e)).sort();
    const funnel = migrations.findIndex((m) => m.endsWith("_workspace_activation_funnel"));
    expect(funnel).toBeGreaterThan(0);
    for (const m of migrations.slice(0, funnel)) {
      await pglite.exec(await fs.readFile(path.join(dir, m, "migration.sql"), "utf8"));
    }
    await pglite.exec(`
      INSERT INTO workspaces (id, name, "updatedAt") VALUES ('w1', 'One', now()), ('w2', 'Two', now()), ('w3', 'Empty', now());
      INSERT INTO products (id, "workspaceId", name, "widgetPublicKey", "updatedAt")
        VALUES ('p1', 'w1', 'P1', 'k1', now()), ('p1b', 'w1', 'P1b', 'k1b', now()), ('p2', 'w2', 'P2', 'k2', now());
      INSERT INTO contacts (id, "workspaceId", "updatedAt") VALUES ('c1', 'w1', now());
      INSERT INTO conversations (id, "workspaceId", "productId", "contactId", channel, "ticketNumber", "createdAt", "updatedAt") VALUES
        ('late',  'w1', 'p1', 'c1', 'CHAT',  2, '2026-03-03', now()),
        ('first', 'w1', 'p1', 'c1', 'EMAIL', 1, '2026-01-01', now());
      INSERT INTO widget_host_signals (id, "productId", host, outcome, "lastSeenAt") VALUES
        ('s1', 'p1',  'a.example.com', 'LOADED',   '2026-02-10'),
        ('s2', 'p1b', 'b.example.com', 'LOADED',   '2026-02-01'),
        ('s3', 'p2',  'x.example.com', 'REJECTED', '2026-01-15');
    `);
    await pglite.exec(await fs.readFile(path.join(dir, migrations[funnel], "migration.sql"), "utf8"));

    const rows = await pglite.query<Record<string, string | null>>(`
      SELECT id,
        to_char("firstConversationAt", 'YYYY-MM-DD') AS conv,
        to_char("widgetFirstSeenAt", 'YYYY-MM-DD') AS widget,
        "checkoutStartedAt" AS checkout,
        "subscribedAt" AS subscribed
      FROM workspaces ORDER BY id`);
    expect(rows.rows).toEqual([
      { id: "w1", conv: "2026-01-01", widget: "2026-02-01", checkout: null, subscribed: null },
      { id: "w2", conv: null, widget: null, checkout: null, subscribed: null },
      { id: "w3", conv: null, widget: null, checkout: null, subscribed: null },
    ]);
    await pglite.close();
  });
});
