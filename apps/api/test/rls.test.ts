import { createHash } from "node:crypto";

import { createId } from "@groundwork/shared";
import type { Kysely } from "kysely";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readAppDatabaseUrl, readAuthDatabaseUrl, readDatabaseUrl } from "../src/config.js";
import { createDb, createPool } from "../src/db/client.js";
import { listUpMigrations, migrate } from "../src/db/migrate.js";
import type { Database } from "../src/db/types.js";
import { TenantRoleError, withWorkspaceContext } from "../src/db/workspace.js";
import { startQueue } from "../src/queue.js";

const TENANT_TABLES = [
  "counters",
  "file",
  "audit_log",
  "usage_event",
  "client",
  "contact",
  "location",
  "job",
  "job_note",
  "job_task",
  "job_file",
  "takeoff",
  "measurement",
  "estimate",
  "line_item",
  "detection_run",
  "detection_feature",
  "proposal_template",
  "proposal",
  "signature",
  "work_order",
  "planset_sheet",
  "schedule_extraction",
  "schedule_draft",
  "sheet_viewport",
] as const;
const AUTH_TABLES = [
  "app_user",
  "session",
  "account",
  "verification",
  "workspace",
  "member",
  "invitation",
  "role",
] as const;
type TenantTable = (typeof TENANT_TABLES)[number];

let admin: pg.Pool | undefined;
let appPool: pg.Pool | undefined;
let db: Kysely<Database> | undefined;

async function connect(): Promise<void> {
  admin = createPool(readDatabaseUrl());
  appPool = createPool(readAppDatabaseUrl());
  db = createDb(appPool);
}

async function disconnect(): Promise<void> {
  await appPool?.end();
  appPool = undefined;
  db = undefined;
  await admin?.end();
  admin = undefined;
}

function requireAdmin(): pg.Pool {
  if (!admin) {
    throw new Error("Admin pool is not connected.");
  }
  return admin;
}

function requireApp(): pg.Pool {
  if (!appPool) {
    throw new Error("App pool is not connected.");
  }
  return appPool;
}

function requireDb(): Kysely<Database> {
  if (!db) {
    throw new Error("Tenant database is not connected.");
  }
  return db;
}

beforeAll(async () => {
  await migrate("up");
  await connect();
});

afterAll(async () => {
  await disconnect();
});

describe("row level security", () => {
  it("enables postgis, pgcrypto, and citext", async () => {
    const result = await requireAdmin().query<{ extname: string }>(
      "select extname from pg_extension where extname = any($1::text[])",
      [["postgis", "pgcrypto", "citext"]],
    );
    expect(result.rows.map((row) => row.extname).sort()).toEqual(["citext", "pgcrypto", "postgis"]);
  });

  it("connects Better Auth as groundwork_auth without superuser or row-security bypass", async () => {
    const catalog = await requireAdmin().query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcanlogin: boolean;
      app_can_assume: boolean;
    }>(`
      select rolsuper, rolbypassrls, rolcanlogin,
        pg_has_role('groundwork_app', 'groundwork_auth', 'member') as app_can_assume
      from pg_roles
      where rolname = 'groundwork_auth'
    `);
    const role = catalog.rows[0];
    expect(role?.rolsuper).toBe(false);
    expect(role?.rolbypassrls).toBe(false);
    expect(role?.rolcanlogin).toBe(true);
    expect(role?.app_can_assume).toBe(false);

    const auth = createPool(readAuthDatabaseUrl());
    try {
      const connected = await auth.query<{
        current_user: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
      }>("select current_user, rolsuper, rolbypassrls from pg_roles where rolname = current_user");
      expect(connected.rows[0]?.current_user).toBe("groundwork_auth");
      expect(connected.rows[0]?.rolsuper).toBe(false);
      expect(connected.rows[0]?.rolbypassrls).toBe(false);
    } finally {
      await auth.end();
    }
  });

  it("refuses session, account, and verification reads from the app role", async () => {
    const userId = createId();
    const sessionId = createId();
    const accountId = createId();
    const verificationId = createId();
    const admin = requireAdmin();
    await admin.query(`insert into app_user (id, name, email) values ($1, 'Hidden', $2)`, [
      userId,
      `${userId}@example.com`,
    ]);
    await admin.query(
      `insert into session (id, user_id, token, expires_at)
       values ($1, $2, $3, now() + interval '1 day')`,
      [sessionId, userId, `token-${sessionId}`],
    );
    await admin.query(
      `insert into account (id, account_id, provider_id, user_id)
       values ($1, $2, 'credential', $3)`,
      [accountId, userId, userId],
    );
    await admin.query(
      `insert into verification (id, identifier, value, expires_at)
       values ($1, $2, 'secret', now() + interval '1 day')`,
      [verificationId, `${userId}@example.com`],
    );

    const app = await requireApp().connect();
    const auth = createPool(readAuthDatabaseUrl());
    try {
      for (const table of ["session", "account", "verification"] as const) {
        await expect(app.query(`select count(*)::int as n from ${table}`)).rejects.toThrow(
          /permission denied/i,
        );
      }
      await app.query("begin");
      try {
        await app.query("select set_config('app.workspace_id', $1, true)", [createId()]);
        await app.query("select set_config('app.user_id', $1, true)", [userId]);
        await expect(
          app.query("select id from session where id = $1", [sessionId]),
        ).rejects.toThrow(/permission denied/i);
      } finally {
        await app.query("rollback");
      }

      const sessions = await auth.query<{ id: string }>("select id from session where id = $1", [
        sessionId,
      ]);
      const accounts = await auth.query<{ id: string }>("select id from account where id = $1", [
        accountId,
      ]);
      const verifications = await auth.query<{ id: string }>(
        "select id from verification where id = $1",
        [verificationId],
      );
      expect(sessions.rows.map((row) => row.id)).toEqual([sessionId]);
      expect(accounts.rows.map((row) => row.id)).toEqual([accountId]);
      expect(verifications.rows.map((row) => row.id)).toEqual([verificationId]);
    } finally {
      app.release();
      await auth.end();
      await admin.query("delete from verification where id = $1", [verificationId]);
      await admin.query("delete from account where id = $1", [accountId]);
      await admin.query("delete from session where id = $1", [sessionId]);
      await admin.query("delete from app_user where id = $1", [userId]);
    }
  });

  it("connects the app as a role that cannot bypass row security", async () => {
    const result = await requireApp().query<{
      current_user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>("select current_user, rolsuper, rolbypassrls from pg_roles where rolname = current_user");
    const role = result.rows[0];
    expect(role?.current_user).toBe("groundwork_app");
    expect(role?.rolsuper).toBe(false);
    expect(role?.rolbypassrls).toBe(false);
  });

  it("forces row security on the tenant tables", async () => {
    const result = await requireAdmin().query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `
        select c.relname, c.relrowsecurity, c.relforcerowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any($1::text[])
      `,
      [TENANT_TABLES],
    );
    expect(result.rows).toHaveLength(TENANT_TABLES.length);
    for (const row of result.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it("grants crm tables to groundwork_app only and leaves parcel_cache global", async () => {
    const tables = [
      "client",
      "contact",
      "location",
      "job",
      "job_note",
      "job_task",
      "job_file",
      "parcel_cache",
    ];
    for (const table of tables) {
      const result = await requireAdmin().query<{ app: boolean; auth: boolean }>(
        `select has_table_privilege('groundwork_app', $1, 'select') as app,
                has_table_privilege('groundwork_auth', $1, 'select') as auth`,
        [`public.${table}`],
      );
      expect(result.rows[0]?.app).toBe(true);
      expect(result.rows[0]?.auth).toBe(false);
    }
    const parcel = await requireAdmin().query<{ relrowsecurity: boolean }>(
      "select relrowsecurity from pg_class where relname = 'parcel_cache'",
    );
    expect(parcel.rows[0]?.relrowsecurity).toBe(false);
  });

  it("returns no tenant rows when app.workspace_id is unset or blank", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    await insertFixtures(workspaceA, workspaceB);

    const client = await requireApp().connect();
    try {
      for (const table of TENANT_TABLES) {
        const unset = await client.query<{ n: number }>(`select count(*)::int as n from ${table}`);
        expect(unset.rows[0]?.n).toBe(0);
      }
      await client.query("begin");
      await client.query("select set_config('app.workspace_id', '', true)");
      const blank = await client.query<{ n: number }>("select count(*)::int as n from file");
      await client.query("rollback");
      expect(blank.rows[0]?.n).toBe(0);
    } finally {
      client.release();
    }
  });

  it("hides workspace B from a raw query in workspace A", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const ids = await insertFixtures(workspaceA, workspaceB);

    for (const table of TENANT_TABLES) {
      const seen = await visibleIds(table, workspaceA, [ids[table].a, ids[table].b]);
      expect(seen).toEqual([ids[table].a]);
      const other = await visibleIds(table, workspaceB, [ids[table].a, ids[table].b]);
      expect(other).toEqual([ids[table].b]);
    }
  });

  it("keeps the workspace setting inside withWorkspaceContext and drops it after", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const fileA = createId();
    const fileB = createId();
    const database = requireDb();

    await withWorkspaceContext(database, workspaceA, async (trx) => {
      await trx
        .insertInto("file")
        .values({
          id: fileA,
          workspace_id: workspaceA,
          storage_key: `workspaces/${workspaceA}/${fileA}`,
          status: "ready",
        })
        .execute();
      const rows = await trx.selectFrom("file").select(["id"]).execute();
      expect(rows.map((row) => row.id)).toContain(fileA);
      expect(rows.map((row) => row.id)).not.toContain(fileB);
    });

    await withWorkspaceContext(database, workspaceB, async (trx) => {
      await trx
        .insertInto("file")
        .values({
          id: fileB,
          workspace_id: workspaceB,
          storage_key: `workspaces/${workspaceB}/${fileB}`,
          status: "ready",
        })
        .execute();
      const rows = await trx.selectFrom("file").select(["id", "workspace_id"]).execute();
      expect(rows.every((row) => row.workspace_id === workspaceB)).toBe(true);
      expect(rows.map((row) => row.id)).not.toContain(fileA);
    });

    await expect(
      withWorkspaceContext(database, workspaceA, async (trx) => {
        await trx
          .insertInto("file")
          .values({
            id: createId(),
            workspace_id: workspaceB,
            storage_key: `workspaces/${workspaceB}/${createId()}`,
            status: "ready",
          })
          .execute();
      }),
    ).rejects.toThrow();

    const leaked = await database.selectFrom("file").select("id").execute();
    expect(leaked).toEqual([]);
  });

  it("rejects tenant queries on the database owner connection", async () => {
    const owner = createDb(requireAdmin());
    await expect(
      withWorkspaceContext(owner, createId(), async () => "nope"),
    ).rejects.toBeInstanceOf(TenantRoleError);
  });

  it("applies nothing the second time", async () => {
    const result = await migrate("up");
    expect(result.applied).toEqual([]);
  });

  it("starts the pg-boss worker against the owner database", async () => {
    const boss = await startQueue(readDatabaseUrl(), () => undefined);
    const schema = await requireAdmin().query<{ owner: string; app_usage: boolean }>(`
      select r.rolname as owner,
             has_schema_privilege('groundwork_app', n.nspname, 'usage') as app_usage
      from pg_namespace n
      join pg_roles r on r.oid = n.nspowner
      where n.nspname = 'pgboss'
    `);
    expect(schema.rows[0]?.owner).not.toBe("groundwork_app");
    expect(schema.rows[0]?.owner).not.toBe("groundwork_auth");
    expect(schema.rows[0]?.app_usage).toBe(false);
    await boss.stop({ graceful: true, close: true, timeout: 10_000 });
  });

  it("forces row security on the auth tables", async () => {
    const result = await requireAdmin().query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `
        select c.relname, c.relrowsecurity, c.relforcerowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any($1::text[])
      `,
      [AUTH_TABLES],
    );
    expect(result.rows).toHaveLength(AUTH_TABLES.length);
    for (const row of result.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it("hides workspaces, members, and custom roles until the tenant setting is present", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const userA = createId();
    const userB = createId();
    const memberA = createId();
    const memberB = createId();
    const customRole = createId();
    const admin = requireAdmin();
    await admin.query(
      `insert into app_user (id, name, email) values ($1, 'A', $2), ($3, 'B', $4)`,
      [userA, `${userA}@example.com`, userB, `${userB}@example.com`],
    );
    await admin.query(
      `insert into workspace (id, name, slug) values ($1, 'A', $2), ($3, 'B', $4)`,
      [workspaceA, `a-${workspaceA.slice(0, 8)}`, workspaceB, `b-${workspaceB.slice(0, 8)}`],
    );
    await admin.query(
      `insert into member (id, workspace_id, user_id, role, role_id, status)
       values ($1, $2, $3, 'owner', '018f3c2e-7b10-7000-8000-000000000001', 'active'),
              ($4, $5, $6, 'owner', '018f3c2e-7b10-7000-8000-000000000001', 'active')`,
      [memberA, workspaceA, userA, memberB, workspaceB, userB],
    );
    await admin.query(
      `insert into "role" (id, workspace_id, name, permissions, is_system)
       values ($1, $2, 'custom', array[]::text[], false)`,
      [customRole, workspaceA],
    );

    const app = await requireApp().connect();
    const auth = createPool(readAuthDatabaseUrl());
    try {
      const hiddenWorkspaces = await app.query<{ n: number }>(
        "select count(*)::int as n from workspace",
      );
      const hiddenMembers = await app.query<{ n: number }>("select count(*)::int as n from member");
      const hiddenInvites = await app.query<{ n: number }>(
        "select count(*)::int as n from invitation",
      );
      const systemRoles = await app.query<{ n: number }>(
        `select count(*)::int as n from "role" where is_system`,
      );
      const customHidden = await app.query<{ n: number }>(
        `select count(*)::int as n from "role" where id = $1`,
        [customRole],
      );
      expect(hiddenWorkspaces.rows[0]?.n).toBe(0);
      expect(hiddenMembers.rows[0]?.n).toBe(0);
      expect(hiddenInvites.rows[0]?.n).toBe(0);
      expect(systemRoles.rows[0]?.n).toBe(6);
      expect(customHidden.rows[0]?.n).toBe(0);

      await app.query("begin");
      await app.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const seenWorkspaces = await app.query<{ id: string }>("select id from workspace");
      const seenMembers = await app.query<{ id: string }>("select id from member");
      const seenCustom = await app.query<{ id: string }>(
        `select id from "role" where not is_system`,
      );
      await app.query("rollback");
      expect(seenWorkspaces.rows.map((row) => row.id)).toEqual([workspaceA]);
      expect(seenMembers.rows.map((row) => row.id)).toEqual([memberA]);
      expect(seenCustom.rows.map((row) => row.id)).toEqual([customRole]);

      const asAuth = await auth.query<{ n: number }>(
        "select count(*)::int as n from app_user where id = $1",
        [userA],
      );
      const asApp = await app.query<{ n: number }>(
        "select count(*)::int as n from app_user where id = $1",
        [userB],
      );
      expect(asAuth.rows[0]?.n).toBe(1);
      expect(asApp.rows[0]?.n).toBe(0);
    } finally {
      app.release();
      await auth.end();
      await admin.query(`delete from "role" where id = $1`, [customRole]);
      await admin.query("delete from member where id = any($1::text[])", [[memberA, memberB]]);
      await admin.query("delete from workspace where id = any($1::text[])", [
        [workspaceA, workspaceB],
      ]);
      await admin.query("delete from app_user where id = any($1::text[])", [[userA, userB]]);
    }
  });

  it("reverts every applied migration and applies them again", async () => {
    await disconnect();
    const versions = listUpMigrations().map((name) => name.replace(/\.sql$/, ""));
    const reverted: string[] = [];
    for (let index = 0; index < versions.length; index += 1) {
      const result = await migrate("down");
      reverted.push(...result.reverted);
    }
    expect(reverted).toEqual([...versions].reverse());

    const check = createPool(readDatabaseUrl());
    const missing = await check.query<{ name: string | null }>(
      "select to_regclass('public.app_user')::text as name",
    );
    const file = await check.query<{ name: string | null }>(
      "select to_regclass('public.file')::text as name",
    );
    expect(missing.rows[0]?.name).toBeNull();
    expect(file.rows[0]?.name).toBeNull();
    const imagery = await check.query<{ name: string | null }>(
      "select to_regclass('public.imagery_capture')::text as name",
    );
    expect(imagery.rows[0]?.name).toBeNull();
    const clientTable = await check.query<{ name: string | null }>(
      "select to_regclass('public.client')::text as name",
    );
    expect(clientTable.rows[0]?.name).toBeNull();
    await check.end();

    const applied = await migrate("up");
    expect(applied.applied).toEqual(versions);
    await connect();

    const workspaceA = createId();
    await insertFixtures(workspaceA, createId());
    const client = await requireApp().connect();
    try {
      const result = await client.query<{ n: number }>("select count(*)::int as n from file");
      expect(result.rows[0]?.n).toBe(0);
    } finally {
      client.release();
    }
  });
});

describe("imagery row level security", () => {
  it("forces row security on the imagery tables", async () => {
    const result = await requireAdmin().query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `
        select c.relname, c.relrowsecurity, c.relforcerowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any($1::text[])
      `,
      [["imagery_source", "imagery_capture", "imagery_ingest_job"]],
    );
    expect(result.rows).toHaveLength(3);
    for (const row of result.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it("lets every workspace read a global row and hides another workspace's row", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const sourceA = createId();
    const sourceB = createId();
    await requireAdmin().query(
      `insert into imagery_source (id, workspace_id, provider, name, bands, allows_tracing, allows_ml_training)
       values ($1, $2, 'drone_upload', $3, 'RGB', false, false),
              ($4, $5, 'drone_upload', $6, 'RGB', false, false)`,
      [sourceA, workspaceA, `tenant-${sourceA}`, sourceB, workspaceB, `tenant-${sourceB}`],
    );

    const client = await requireApp().connect();
    try {
      const unset = await client.query<{ name: string }>(
        "select name from imagery_source where name = 'naip'",
      );
      expect(unset.rows.map((row) => row.name)).toEqual(["naip"]);

      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const visible = await client.query<{ id: string }>(
        "select id::text as id from imagery_source where id::text = any($1::text[]) order by id",
        [[sourceA, sourceB]],
      );
      const globalRow = await client.query<{ name: string }>(
        "select name from imagery_source where name = 'google_satellite'",
      );
      await client.query("rollback");
      expect(visible.rows.map((row) => row.id)).toEqual([sourceA]);
      expect(globalRow.rows).toHaveLength(1);
    } finally {
      client.release();
    }
  });

  it("refuses a global write from the app role and allows a tenant write", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const client = await requireApp().connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      await expect(
        client.query(
          `insert into imagery_source (id, workspace_id, provider, name, bands, allows_tracing, allows_ml_training)
           values ($1, null, 'other', $2, 'RGB', false, false)`,
          [createId(), `global-${createId()}`],
        ),
      ).rejects.toThrow(/row-level security/i);
      await client.query("rollback");

      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const tenantId = createId();
      await client.query(
        `insert into imagery_source (id, workspace_id, provider, name, bands, allows_tracing, allows_ml_training)
         values ($1, $2, 'drone_upload', $3, 'RGB', false, false)`,
        [tenantId, workspaceA, `tenant-${tenantId}`],
      );
      await expect(
        client.query(
          `insert into imagery_source (id, workspace_id, provider, name, bands, allows_tracing, allows_ml_training)
           values ($1, $2, 'drone_upload', $3, 'RGB', false, false)`,
          [createId(), workspaceB, `tenant-${createId()}`],
        ),
      ).rejects.toThrow(/row-level security/i);
      await client.query("rollback");

      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const updated = await client.query(
        "update imagery_source set allows_tracing = true where name = 'google_satellite'",
      );
      expect(updated.rowCount).toBe(0);
      await client.query("rollback");
    } finally {
      client.release();
    }

    const stillBlocked = await requireAdmin().query<{ allows_tracing: boolean }>(
      "select allows_tracing from imagery_source where name = 'google_satellite'",
    );
    expect(stillBlocked.rows[0]?.allows_tracing).toBe(false);
  });

  it("does not let imagery admin write a global source or capture", async () => {
    const workspaceA = createId();
    const client = await requireApp().connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      await client.query("select set_config('app.imagery_admin', 'on', true)");
      const visible = await client.query<{ name: string }>(
        "select name from imagery_source where name = 'naip'",
      );
      expect(visible.rows.map((row) => row.name)).toEqual(["naip"]);
      const updated = await client.query(
        "update imagery_source set notes = 'admin-probe' where name = 'naip'",
      );
      expect(updated.rowCount).toBe(0);
      await expect(
        client.query(
          `insert into imagery_source (id, workspace_id, provider, name, bands, allows_tracing, allows_ml_training)
           values ($1, null, 'other', $2, 'RGB', false, false)`,
          [createId(), `global-${createId()}`],
        ),
      ).rejects.toThrow(/row-level security/i);
      await client.query("rollback");

      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      await client.query("select set_config('app.imagery_admin', 'on', true)");
      await expect(
        client.query(
          `insert into imagery_capture (
             id, workspace_id, source_id, coverage, capture_date, gsd_cm, bands, leaf, status
           )
           select $1, null, id,
                  ST_SetSRID(ST_GeomFromText('MULTIPOLYGON(((0 0, 0.001 0, 0.001 0.001, 0 0.001, 0 0)))'), 4326),
                  '2024-01-01', 10, 'RGB', 'unknown', 'failed'
           from imagery_source
           where name = 'naip'`,
          [createId()],
        ),
      ).rejects.toThrow(/row-level security/i);
      await client.query("rollback");
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
    const notes = await requireAdmin().query<{ notes: string | null }>(
      "select notes from imagery_source where name = 'naip'",
    );
    expect(notes.rows[0]?.notes).not.toBe("admin-probe");
  });

  it("rejects an illegal detection run transition and keeps the function invoker-secure", async () => {
    const fn = await requireAdmin().query<{ prosecdef: boolean }>(
      "select prosecdef from pg_proc where proname = 'detection_run_before_update'",
    );
    expect(fn.rows[0]?.prosecdef).toBe(false);
    for (const table of ["detection_run", "detection_feature"]) {
      const priv = await requireAdmin().query<{ app: boolean; auth: boolean }>(
        `select has_table_privilege('groundwork_app', $1, 'select') as app,
                has_table_privilege('groundwork_auth', $1, 'select') as auth`,
        [`public.${table}`],
      );
      expect(priv.rows[0]?.app).toBe(true);
      expect(priv.rows[0]?.auth).toBe(false);
    }
    const policy = await requireAdmin().query<{ qual: string; with_check: string }>(
      "select qual, with_check from pg_policies where tablename = 'detection_run'",
    );
    expect(policy.rows[0]?.qual.toLowerCase()).toContain("nullif");
    expect(policy.rows[0]?.qual).toContain("app.workspace_id");
    expect(policy.rows[0]?.with_check.toLowerCase()).toContain("nullif");

    const client = await requireAdmin().connect();
    try {
      await client.query("begin");
      const workspace = createId();
      const job = createId();
      const takeoff = createId();
      const run = createId();
      await client.query(
        `insert into job (id, workspace_id, number, name, stage)
         values ($1, $2, 'J-1', 'A', 'lead')`,
        [job, workspace],
      );
      await client.query(
        `insert into takeoff (id, workspace_id, job_id, lineage_id, kind, status)
         values ($1, $2, $3, $1, 'planset', 'draft')`,
        [takeoff, workspace, job],
      );
      await client.query(
        `insert into detection_run (
           id, workspace_id, takeoff_id, mode, status, idempotency_key, request_hash
         ) values ($1, $2, $3, 'assist', 'queued', $4, repeat('c', 64))`,
        [run, workspace, takeoff, run],
      );
      await expect(
        client.query("update detection_run set status = 'succeeded' where id = $1", [run]),
      ).rejects.toThrow(/illegal detection run transition from queued to succeeded/);
      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  it("rejects an illegal proposal transition and grants proposal tables to the app role only", async () => {
    const fn = await requireAdmin().query<{ prosecdef: boolean }>(
      "select prosecdef from pg_proc where proname = 'proposal_before_update'",
    );
    expect(fn.rows[0]?.prosecdef).toBe(false);
    const pin = await requireAdmin().query<{ prosecdef: boolean }>(
      "select prosecdef from pg_proc where proname = 'proposal_pin_estimate'",
    );
    expect(pin.rows[0]?.prosecdef).toBe(false);
    const workOrderFn = await requireAdmin().query<{ prosecdef: boolean }>(
      "select prosecdef from pg_proc where proname = 'work_order_before_update'",
    );
    expect(workOrderFn.rows[0]?.prosecdef).toBe(false);
    for (const table of [
      "proposal_template",
      "proposal",
      "signature",
      "work_order",
      "proposal_token",
    ]) {
      const priv = await requireAdmin().query<{ app: boolean; auth: boolean }>(
        `select has_table_privilege('groundwork_app', $1, 'select') as app,
                has_table_privilege('groundwork_auth', $1, 'select') as auth`,
        [`public.${table}`],
      );
      expect(priv.rows[0]?.app).toBe(true);
      expect(priv.rows[0]?.auth).toBe(false);
    }
    const client = await requireApp().connect();
    try {
      await client.query("begin");
      const workspace = createId();
      const job = createId();
      const estimate = createId();
      const proposal = createId();
      await client.query("select set_config('app.workspace_id', $1, true)", [workspace]);
      await client.query(
        `insert into job (id, workspace_id, number, name, stage)
         values ($1, $2, 'J-9', 'A', 'lead')`,
        [job, workspace],
      );
      await client.query(
        `insert into estimate (id, workspace_id, job_id, number, status)
         values ($1, $2, $3, 'E-9', 'draft')`,
        [estimate, workspace, job],
      );
      await client.query(
        `insert into proposal (
           id, workspace_id, estimate_id, number, public_token_hash, estimate_version, snapshot
         ) values ($1, $2, $3, 'P-9', repeat('ef', 32), 1, '{"lines":[]}'::jsonb)`,
        [proposal, workspace, estimate],
      );
      await client.query("savepoint illegal_status");
      await expect(
        client.query("update proposal set status = 'signed' where id = $1", [proposal]),
      ).rejects.toThrow(/illegal proposal transition from draft to signed/);
      await client.query("rollback to savepoint illegal_status");
      const file = createId();
      await client.query(
        `insert into file (id, workspace_id, storage_key, status)
         values ($1, $2, $3, 'ready')`,
        [file, workspace, `rendered/${file}`],
      );
      await client.query(
        "update proposal set status = 'rendered', pdf_file_id = $2 where id = $1",
        [proposal, file],
      );
      await client.query(
        "update proposal set selected_optional_line_ids = array[$2]::uuid[] where id = $1",
        [proposal, createId()],
      );
      await client.query("savepoint illegal_intro");
      await expect(
        client.query("update proposal set intro = 'changed' where id = $1", [proposal]),
      ).rejects.toThrow(/only a draft proposal can be edited/);
      await client.query("rollback to savepoint illegal_intro");
      const order = createId();
      await client.query(
        `insert into work_order (id, workspace_id, job_id, estimate_id, proposal_id, title)
         values ($1, $2, $3, $4, $5, 'Ready')`,
        [order, workspace, job, estimate, proposal],
      );
      await expect(
        client.query("update work_order set status = 'done' where id = $1", [order]),
      ).rejects.toThrow(/illegal work order transition from ready to done/);
      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  it("resolves one proposal token by hash and hides the other workspace", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const jobA = createId();
    const jobB = createId();
    const estimateA = createId();
    const estimateB = createId();
    const proposalA = createId();
    const proposalB = createId();
    const hashA = createHash("sha256").update(proposalA).digest("hex");
    const hashB = createHash("sha256").update(proposalB).digest("hex");
    const pool = requireAdmin();
    await pool.query(
      `insert into job (id, workspace_id, number, name, stage)
       values ($1, $2, 'J-21', 'A', 'lead'), ($3, $4, 'J-21', 'B', 'lead')`,
      [jobA, workspaceA, jobB, workspaceB],
    );
    await pool.query(
      `insert into estimate (id, workspace_id, job_id, number, status)
       values ($1, $2, $3, 'E-21', 'draft'), ($4, $5, $6, 'E-21', 'draft')`,
      [estimateA, workspaceA, jobA, estimateB, workspaceB, jobB],
    );
    await pool.query(
      `insert into proposal (
         id, workspace_id, estimate_id, number, public_token_hash, estimate_version, snapshot
       ) values
         ($1, $2, $3, 'P-21', $4, 1, '{"lines":[]}'::jsonb),
         ($5, $6, $7, 'P-21', $8, 1, '{"lines":[]}'::jsonb)`,
      [proposalA, workspaceA, estimateA, hashA, proposalB, workspaceB, estimateB, hashB],
    );
    await pool.query(
      `insert into proposal_token (token_hash, workspace_id, proposal_id)
       values ($1, $2, $3), ($4, $5, $6)`,
      [hashA, workspaceA, proposalA, hashB, workspaceB, proposalB],
    );
    const client = await requireApp().connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.proposal_token_hash', $1, true)", [hashA]);
      const byHash = await client.query<{ token_hash: string }>(
        "select token_hash from proposal_token where token_hash = any($1::text[])",
        [[hashA, hashB]],
      );
      expect(byHash.rows.map((row) => row.token_hash)).toEqual([hashA]);
      await client.query("rollback");

      await client.query("begin");
      await client.query("select set_config('app.proposal_token_hash', $1, true)", [
        "33".repeat(32),
      ]);
      const missing = await client.query(
        "select token_hash from proposal_token where token_hash = any($1::text[])",
        [[hashA, hashB]],
      );
      expect(missing.rows).toHaveLength(0);
      await client.query("rollback");

      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const own = await client.query<{ token_hash: string }>(
        "select token_hash from proposal_token where token_hash = any($1::text[]) order by token_hash",
        [[hashA, hashB]],
      );
      expect(own.rows.map((row) => row.token_hash)).toEqual([hashA]);
      await client.query("rollback");
    } finally {
      client.release();
    }
  });

  it("rejects a ready capture moving to failed", async () => {
    const client = await requireAdmin().connect();
    try {
      await client.query("begin");
      await expect(
        client.query(
          `update imagery_capture
           set status = 'failed'
           where id = (
             select c.id from imagery_capture c
             join imagery_source s on s.id = c.source_id
             where s.name = 'fixture_rgbir' and c.status = 'ready'
             limit 1
           )`,
        ),
      ).rejects.toThrow(/illegal imagery capture transition from ready to failed/);
      await client.query("rollback");
    } finally {
      client.release();
    }
  });
});

type FixtureIds = Record<TenantTable, { a: string; b: string }> & {
  sheetMeasurement: { a: string; b: string };
};

async function insertFixtures(workspaceA: string, workspaceB: string): Promise<FixtureIds> {
  const ids: FixtureIds = {
    counters: { a: createId(), b: createId() },
    file: { a: createId(), b: createId() },
    audit_log: { a: "", b: "" },
    usage_event: { a: "", b: "" },
    client: { a: createId(), b: createId() },
    contact: { a: createId(), b: createId() },
    location: { a: createId(), b: createId() },
    job: { a: createId(), b: createId() },
    job_note: { a: createId(), b: createId() },
    job_task: { a: createId(), b: createId() },
    job_file: { a: createId(), b: createId() },
    takeoff: { a: createId(), b: createId() },
    measurement: { a: createId(), b: createId() },
    sheetMeasurement: { a: createId(), b: createId() },
    estimate: { a: createId(), b: createId() },
    line_item: { a: createId(), b: createId() },
    detection_run: { a: createId(), b: createId() },
    detection_feature: { a: createId(), b: createId() },
    proposal_template: { a: createId(), b: createId() },
    proposal: { a: createId(), b: createId() },
    signature: { a: createId(), b: createId() },
    work_order: { a: createId(), b: createId() },
    planset_sheet: { a: createId(), b: createId() },
    schedule_extraction: { a: createId(), b: createId() },
    schedule_draft: { a: createId(), b: createId() },
    sheet_viewport: { a: createId(), b: createId() },
  };
  const takeoffItem = { a: createId(), b: createId() };
  const pool = requireAdmin();
  await pool.query(
    `insert into counters (id, workspace_id, prefix, last_value)
     values ($1, $2, 'J', 1), ($3, $4, 'J', 1)`,
    [ids.counters.a, workspaceA, ids.counters.b, workspaceB],
  );
  await pool.query(
    `insert into file (id, workspace_id, storage_key, status)
     values ($1, $2, $3, 'ready'), ($4, $5, $6, 'ready')`,
    [
      ids.file.a,
      workspaceA,
      `workspaces/${workspaceA}/${ids.file.a}`,
      ids.file.b,
      workspaceB,
      `workspaces/${workspaceB}/${ids.file.b}`,
    ],
  );
  ids.audit_log = {
    a: await insertReturningId(pool, "audit_log", workspaceA),
    b: await insertReturningId(pool, "audit_log", workspaceB),
  };
  ids.usage_event = {
    a: await insertReturningId(pool, "usage_event", workspaceA),
    b: await insertReturningId(pool, "usage_event", workspaceB),
  };
  await pool.query(
    `insert into client (id, workspace_id, type, name)
     values ($1, $2, 'residential', 'A'), ($3, $4, 'commercial', 'B')`,
    [ids.client.a, workspaceA, ids.client.b, workspaceB],
  );
  await pool.query(
    `insert into contact (id, workspace_id, client_id, name)
     values ($1, $2, $3, 'A'), ($4, $5, $6, 'B')`,
    [ids.contact.a, workspaceA, ids.client.a, ids.contact.b, workspaceB, ids.client.b],
  );
  await pool.query(
    `insert into location (id, workspace_id, client_id, address)
     values ($1, $2, $3, '{"line1":"1 A St"}'::jsonb), ($4, $5, $6, '{"line1":"1 B St"}'::jsonb)`,
    [ids.location.a, workspaceA, ids.client.a, ids.location.b, workspaceB, ids.client.b],
  );
  await pool.query(
    `insert into job (id, workspace_id, number, client_id, location_id, name, stage)
     values ($1, $2, 'J-1', $3, $4, 'A', 'lead'), ($5, $6, 'J-1', $7, $8, 'B', 'lead')`,
    [
      ids.job.a,
      workspaceA,
      ids.client.a,
      ids.location.a,
      ids.job.b,
      workspaceB,
      ids.client.b,
      ids.location.b,
    ],
  );
  await pool.query(
    `insert into job_note (id, workspace_id, job_id, body)
     values ($1, $2, $3, 'A'), ($4, $5, $6, 'B')`,
    [ids.job_note.a, workspaceA, ids.job.a, ids.job_note.b, workspaceB, ids.job.b],
  );
  await pool.query(
    `insert into job_task (id, workspace_id, job_id, title)
     values ($1, $2, $3, 'A'), ($4, $5, $6, 'B')`,
    [ids.job_task.a, workspaceA, ids.job.a, ids.job_task.b, workspaceB, ids.job.b],
  );
  await pool.query(
    `insert into job_file (id, workspace_id, job_id, file_id)
     values ($1, $2, $3, $4), ($5, $6, $7, $8)`,
    [
      ids.job_file.a,
      workspaceA,
      ids.job.a,
      ids.file.a,
      ids.job_file.b,
      workspaceB,
      ids.job.b,
      ids.file.b,
    ],
  );
  await pool.query(
    `insert into takeoff_item (id, workspace_id, name, measure_kind, default_unit)
     values ($1, $2, 'A', 'area', 'ft2'), ($3, $4, 'B', 'area', 'ft2')`,
    [takeoffItem.a, workspaceA, takeoffItem.b, workspaceB],
  );
  await pool.query(
    `insert into takeoff (
       id, workspace_id, job_id, location_id, lineage_id, kind, status, version
     ) values
       ($1, $2, $3, $4, $1, 'planset', 'draft', 1),
       ($5, $6, $7, $8, $5, 'planset', 'draft', 1)`,
    [
      ids.takeoff.a,
      workspaceA,
      ids.job.a,
      ids.location.a,
      ids.takeoff.b,
      workspaceB,
      ids.job.b,
      ids.location.b,
    ],
  );
  await pool.query(
    `insert into measurement (
       id, workspace_id, takeoff_id, takeoff_item_id, kind, geom, value_m2, source
     ) values
       ($1, $2, $3, $4, 'area',
        ST_SetSRID(ST_GeomFromText('POLYGON((0 0, 0.001 0, 0.001 0.001, 0 0.001, 0 0))'), 4326),
        ST_Area(ST_SetSRID(ST_GeomFromText('POLYGON((0 0, 0.001 0, 0.001 0.001, 0 0.001, 0 0))'), 4326)::geography)::numeric(14, 4),
        'manual'),
       ($5, $6, $7, $8, 'area',
        ST_SetSRID(ST_GeomFromText('POLYGON((1 1, 1.001 1, 1.001 1.001, 1 1.001, 1 1))'), 4326),
        ST_Area(ST_SetSRID(ST_GeomFromText('POLYGON((1 1, 1.001 1, 1.001 1.001, 1 1.001, 1 1))'), 4326)::geography)::numeric(14, 4),
        'manual')`,
    [
      ids.measurement.a,
      workspaceA,
      ids.takeoff.a,
      takeoffItem.a,
      ids.measurement.b,
      workspaceB,
      ids.takeoff.b,
      takeoffItem.b,
    ],
  );
  await pool.query(
    `insert into estimate (id, workspace_id, job_id, takeoff_id, number, version, status)
     values
       ($1, $2, $3, $4, 'E-1', 1, 'draft'),
       ($5, $6, $7, $8, 'E-1', 1, 'draft')`,
    [
      ids.estimate.a,
      workspaceA,
      ids.job.a,
      ids.takeoff.a,
      ids.estimate.b,
      workspaceB,
      ids.job.b,
      ids.takeoff.b,
    ],
  );
  await pool.query(
    `insert into line_item (
       id, workspace_id, estimate_id, description, qty, unit,
       unit_cost_cents, unit_price_cents, cost_cents, price_cents, source,
       measurement_ids
     ) values
       ($1, $2, $3, 'A', 1, 'ea', 0, 0, 0, 0, 'manual', array[$7::uuid]),
       ($4, $5, $6, 'B', 1, 'ea', 0, 0, 0, 0, 'manual', array[$8::uuid])`,
    [
      ids.line_item.a,
      workspaceA,
      ids.estimate.a,
      ids.line_item.b,
      workspaceB,
      ids.estimate.b,
      ids.sheetMeasurement.a,
      ids.sheetMeasurement.b,
    ],
  );
  await pool.query(
    `insert into detection_run (
       id, workspace_id, takeoff_id, mode, status, idempotency_key, request_hash
     ) values
       ($1, $2, $3, 'assist', 'queued', $4, repeat('a', 64)),
       ($5, $6, $7, 'assist', 'queued', $8, repeat('b', 64))`,
    [
      ids.detection_run.a,
      workspaceA,
      ids.takeoff.a,
      ids.detection_run.a,
      ids.detection_run.b,
      workspaceB,
      ids.takeoff.b,
      ids.detection_run.b,
    ],
  );
  await pool.query(
    `insert into detection_feature (id, workspace_id, run_id, geom)
     values
       ($1, $2, $3, ST_SetSRID(ST_GeomFromText('POLYGON((0 0, 0.001 0, 0.001 0.001, 0 0.001, 0 0))'), 4326)),
       ($4, $5, $6, ST_SetSRID(ST_GeomFromText('POLYGON((1 1, 1.001 1, 1.001 1.001, 1 1.001, 1 1))'), 4326))`,
    [
      ids.detection_feature.a,
      workspaceA,
      ids.detection_run.a,
      ids.detection_feature.b,
      workspaceB,
      ids.detection_run.b,
    ],
  );
  await pool.query(
    `insert into proposal_template (id, workspace_id, name)
     values ($1, $2, 'A'), ($3, $4, 'B')`,
    [ids.proposal_template.a, workspaceA, ids.proposal_template.b, workspaceB],
  );
  const proposalHashA = createHash("sha256").update(ids.proposal.a).digest("hex");
  const proposalHashB = createHash("sha256").update(ids.proposal.b).digest("hex");
  await pool.query(
    `insert into proposal (
       id, workspace_id, estimate_id, template_id, number, public_token_hash,
       estimate_version, snapshot
     ) values
       ($1, $2, $3, $4, 'P-1', $5, 1, '{"lines":[]}'::jsonb),
       ($6, $7, $8, $9, 'P-1', $10, 1, '{"lines":[]}'::jsonb)`,
    [
      ids.proposal.a,
      workspaceA,
      ids.estimate.a,
      ids.proposal_template.a,
      proposalHashA,
      ids.proposal.b,
      workspaceB,
      ids.estimate.b,
      ids.proposal_template.b,
      proposalHashB,
    ],
  );
  await pool.query(
    `insert into signature (id, workspace_id, proposal_id, signer_name)
     values ($1, $2, $3, 'A'), ($4, $5, $6, 'B')`,
    [ids.signature.a, workspaceA, ids.proposal.a, ids.signature.b, workspaceB, ids.proposal.b],
  );
  await pool.query(
    `insert into work_order (id, workspace_id, job_id, estimate_id, proposal_id, title)
     values ($1, $2, $3, $4, $5, 'A'), ($6, $7, $8, $9, $10, 'B')`,
    [
      ids.work_order.a,
      workspaceA,
      ids.job.a,
      ids.estimate.a,
      ids.proposal.a,
      ids.work_order.b,
      workspaceB,
      ids.job.b,
      ids.estimate.b,
      ids.proposal.b,
    ],
  );
  await pool.query(
    `insert into planset_sheet (
       id, workspace_id, takeoff_id, file_id, page_index, name,
       width_pt, height_pt, page_kind, status
     ) values
       ($1, $2, $3, $4, 0, 'Sheet A', 612, 792, 'vector', 'ready'),
       ($5, $6, $7, $8, 0, 'Sheet B', 612, 792, 'vector', 'ready')`,
    [
      ids.planset_sheet.a,
      workspaceA,
      ids.takeoff.a,
      ids.file.a,
      ids.planset_sheet.b,
      workspaceB,
      ids.takeoff.b,
      ids.file.b,
    ],
  );
  await pool.query(
    `insert into schedule_extraction (
       id, workspace_id, takeoff_id, sheet_id, outcome, message
     ) values
       ($1, $2, $3, $4, 'no_text_layer', 'no text layer'),
       ($5, $6, $7, $8, 'no_text_layer', 'no text layer')`,
    [
      ids.schedule_extraction.a,
      workspaceA,
      ids.takeoff.a,
      ids.planset_sheet.a,
      ids.schedule_extraction.b,
      workspaceB,
      ids.takeoff.b,
      ids.planset_sheet.b,
    ],
  );
  await pool.query(
    `insert into schedule_draft (
       id, workspace_id, takeoff_id, sheet_id, row_index, status,
       quantity, proposed_name, bbox_x, bbox_y, bbox_width, bbox_height
     ) values
       ($1, $2, $3, $4, 0, 'draft', 12, 'White Oak', 72, 496, 400, 12),
       ($5, $6, $7, $8, 0, 'draft', 4, 'Catch basin', 72, 400, 300, 12)`,
    [
      ids.schedule_draft.a,
      workspaceA,
      ids.takeoff.a,
      ids.planset_sheet.a,
      ids.schedule_draft.b,
      workspaceB,
      ids.takeoff.b,
      ids.planset_sheet.b,
    ],
  );
  await pool.query(
    `insert into sheet_viewport (
       id, workspace_id, takeoff_id, sheet_id, name, min_x, min_y, max_x, max_y
     ) values
       ($1, $2, $3, $4, 'Region A', 0, 0, 10, 10),
       ($5, $6, $7, $8, 'Region B', 0, 0, 10, 10)`,
    [
      ids.sheet_viewport.a,
      workspaceA,
      ids.takeoff.a,
      ids.planset_sheet.a,
      ids.sheet_viewport.b,
      workspaceB,
      ids.takeoff.b,
      ids.planset_sheet.b,
    ],
  );
  await pool.query(
    `insert into measurement (
       id, workspace_id, takeoff_id, takeoff_item_id, kind, geom, sheet_id, sheet_geom,
       value_m2, source
     ) values
       ($1, $2, $3, $4, 'area', null, $5,
        ST_SetSRID(ST_GeomFromText('POLYGON((0 0, 360 0, 360 144, 0 144, 0 0))'), 0),
        1, 'manual'),
       ($6, $7, $8, $9, 'area', null, $10,
        ST_SetSRID(ST_GeomFromText('POLYGON((0 0, 72 0, 72 72, 0 72, 0 0))'), 0),
        1, 'manual')`,
    [
      ids.sheetMeasurement.a,
      workspaceA,
      ids.takeoff.a,
      takeoffItem.a,
      ids.planset_sheet.a,
      ids.sheetMeasurement.b,
      workspaceB,
      ids.takeoff.b,
      takeoffItem.b,
      ids.planset_sheet.b,
    ],
  );
  return ids;
}

async function insertReturningId(
  pool: pg.Pool,
  table: "audit_log" | "usage_event",
  workspaceId: string,
): Promise<string> {
  const column = table === "audit_log" ? "action" : "kind";
  const result = await pool.query<{ id: string }>(
    `insert into ${table} (workspace_id, ${column}) values ($1, 'test') returning id::text as id`,
    [workspaceId],
  );
  const id = result.rows[0]?.id;
  if (!id) {
    throw new Error(`Insert into ${table} did not return an id.`);
  }
  return id;
}

async function visibleIds(
  table: TenantTable,
  workspaceId: string,
  ids: string[],
): Promise<string[]> {
  const client = await requireApp().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    const result = await client.query<{ id: string }>(
      `select id::text as id from ${table} where id::text = any($1::text[]) order by id`,
      [ids],
    );
    await client.query("rollback");
    return result.rows.map((row) => row.id);
  } finally {
    client.release();
  }
}

describe("catalog row level security", () => {
  it("isolates catalog and recipe rows and does not grant them to groundwork_auth", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const takeoffA = createId();
    const takeoffB = createId();
    const catalogA = createId();
    const catalogB = createId();
    const recipeA = createId();
    const recipeB = createId();
    const componentA = createId();
    const admin = requireAdmin();
    await admin.query(
      `insert into takeoff_item (id, workspace_id, name, measure_kind, default_unit)
       values ($1, $2, 'A', 'area', 'ft2'), ($3, $4, 'B', 'area', 'ft2')`,
      [takeoffA, workspaceA, takeoffB, workspaceB],
    );
    await admin.query(
      `insert into catalog_item (id, workspace_id, kind, name, unit, unit_cost_cents, sku)
       values ($1, $2, 'material', 'A', 'ton', 100, 'A'),
              ($3, $4, 'material', 'B', 'ton', 100, 'B')`,
      [catalogA, workspaceA, catalogB, workspaceB],
    );
    await admin.query(
      `insert into cost_recipe (id, workspace_id, family_id, name, takeoff_item_id, input_unit)
       values ($1, $2, $1, 'A', $3, 'ft2'), ($4, $5, $4, 'B', $6, 'ft2')`,
      [recipeA, workspaceA, takeoffA, recipeB, workspaceB, takeoffB],
    );
    await admin.query(
      `insert into recipe_component (id, workspace_id, recipe_id, catalog_item_id, qty_formula)
       values ($1, $2, $3, $4, 'qty')`,
      [componentA, workspaceA, recipeA, catalogA],
    );

    const app = await requireApp().connect();
    const auth = createPool(readAuthDatabaseUrl());
    try {
      const unset = await app.query<{ n: number }>("select count(*)::int as n from catalog_item");
      expect(unset.rows[0]?.n).toBe(0);

      await app.query("begin");
      await app.query("select set_config('app.workspace_id', '', true)");
      const blank = await app.query<{ n: number }>("select count(*)::int as n from cost_recipe");
      await app.query("rollback");
      expect(blank.rows[0]?.n).toBe(0);

      await app.query("begin");
      await app.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const seen = await app.query<{ id: string }>(
        "select id::text as id from catalog_item order by id",
      );
      const recipes = await app.query<{ id: string }>(
        "select id::text as id from cost_recipe order by id",
      );
      const components = await app.query<{ id: string }>(
        "select id::text as id from recipe_component",
      );
      await expect(
        app.query(
          `insert into catalog_item (id, workspace_id, kind, name, unit, unit_cost_cents)
           values ($1, $2, 'fee', 'Leak', 'ea', 1)`,
          [createId(), workspaceB],
        ),
      ).rejects.toThrow(/row-level security|new row violates/i);
      await app.query("rollback");

      expect(seen.rows.map((row) => row.id)).toEqual([catalogA]);
      expect(recipes.rows.map((row) => row.id)).toEqual([recipeA]);
      expect(components.rows.map((row) => row.id)).toEqual([componentA]);

      await expect(auth.query("select id from catalog_item")).rejects.toThrow(/permission denied/i);
      await expect(auth.query("select id from takeoff_item")).rejects.toThrow(/permission denied/i);
      await expect(auth.query("select id from cost_recipe")).rejects.toThrow(/permission denied/i);
      await expect(auth.query("select id from recipe_component")).rejects.toThrow(
        /permission denied/i,
      );
    } finally {
      app.release();
      await auth.end();
      await admin.query("delete from recipe_component where id = $1", [componentA]);
      await admin.query("delete from cost_recipe where id = any($1::uuid[])", [[recipeA, recipeB]]);
      await admin.query("delete from catalog_item where id = any($1::uuid[])", [
        [catalogA, catalogB],
      ]);
      await admin.query("delete from takeoff_item where id = any($1::uuid[])", [
        [takeoffA, takeoffB],
      ]);
    }
  });
});

describe("takeoff row level security", () => {
  it("isolates takeoff and measurement rows and does not grant them to groundwork_auth", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const ids = await insertFixtures(workspaceA, workspaceB);
    const app = await requireApp().connect();
    const auth = createPool(readAuthDatabaseUrl());
    try {
      const unset = await app.query<{ n: number }>("select count(*)::int as n from takeoff");
      expect(unset.rows[0]?.n).toBe(0);

      await app.query("begin");
      await app.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const takeoffs = await app.query<{ id: string }>(
        "select id::text as id from takeoff where id = any($1::uuid[]) order by id",
        [[ids.takeoff.a, ids.takeoff.b]],
      );
      const measurements = await app.query<{ id: string }>(
        "select id::text as id from measurement where id = any($1::uuid[]) order by id",
        [[ids.measurement.a, ids.measurement.b]],
      );
      const sheetMeasurements = await app.query<{ id: string }>(
        "select id::text as id from measurement where id = any($1::uuid[]) order by id",
        [[ids.sheetMeasurement.a, ids.sheetMeasurement.b]],
      );
      const sources = await app.query<{ id: string }>(
        `select m.id::text as id
         from line_item li
         join measurement m on m.id = any(li.measurement_ids)
         order by m.id`,
      );
      const sheetTotals = await app.query<{ sheet_id: string }>(
        `select s.id::text as sheet_id
         from measurement m
         join planset_sheet s on s.id = m.sheet_id
         group by s.id
         order by s.id`,
      );
      await expect(
        app.query(
          `insert into takeoff (
             id, workspace_id, job_id, location_id, lineage_id, kind, status, version
           ) values ($1, $2, $3, $4, $1, 'planset', 'draft', 1)`,
          [createId(), workspaceB, ids.job.b, ids.location.b],
        ),
      ).rejects.toThrow(/row-level security|new row violates/i);
      await app.query("rollback");

      expect(takeoffs.rows.map((row) => row.id)).toEqual([ids.takeoff.a]);
      expect(measurements.rows.map((row) => row.id)).toEqual([ids.measurement.a]);
      expect(sheetMeasurements.rows.map((row) => row.id)).toEqual([ids.sheetMeasurement.a]);
      expect(sources.rows.map((row) => row.id)).toEqual([ids.sheetMeasurement.a]);
      expect(sheetTotals.rows.map((row) => row.sheet_id)).toEqual([ids.planset_sheet.a]);
      await expect(auth.query("select id from takeoff")).rejects.toThrow(/permission denied/i);
      await expect(auth.query("select id from measurement")).rejects.toThrow(/permission denied/i);
    } finally {
      app.release();
      await auth.end();
    }
  });
});

describe("estimate row level security", () => {
  it("isolates estimate and line_item rows and does not grant them to groundwork_auth", async () => {
    const workspaceA = createId();
    const workspaceB = createId();
    const ids = await insertFixtures(workspaceA, workspaceB);
    const app = await requireApp().connect();
    const auth = createPool(readAuthDatabaseUrl());
    try {
      const unset = await app.query<{ n: number }>("select count(*)::int as n from estimate");
      expect(unset.rows[0]?.n).toBe(0);

      await app.query("begin");
      await app.query("select set_config('app.workspace_id', $1, true)", [workspaceA]);
      const estimates = await app.query<{ id: string }>(
        "select id::text as id from estimate where id = any($1::uuid[]) order by id",
        [[ids.estimate.a, ids.estimate.b]],
      );
      const lines = await app.query<{ id: string }>(
        "select id::text as id from line_item where id = any($1::uuid[]) order by id",
        [[ids.line_item.a, ids.line_item.b]],
      );
      await expect(
        app.query(
          `insert into estimate (id, workspace_id, job_id, number, status)
           values ($1, $2, $3, 'E-9', 'draft')`,
          [createId(), workspaceB, ids.job.b],
        ),
      ).rejects.toThrow(/row-level security|new row violates/i);
      await app.query("rollback");

      expect(estimates.rows.map((row) => row.id)).toEqual([ids.estimate.a]);
      expect(lines.rows.map((row) => row.id)).toEqual([ids.line_item.a]);
      await expect(auth.query("select id from estimate")).rejects.toThrow(/permission denied/i);
      await expect(auth.query("select id from line_item")).rejects.toThrow(/permission denied/i);
    } finally {
      app.release();
      await auth.end();
    }
  });
});
