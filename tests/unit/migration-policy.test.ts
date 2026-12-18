import { describe, expect, it } from "vitest";
import { migrationDatabaseUrl, migrationDecision } from "../../scripts/migration-policy";

describe("migrationDecision", () => {
  it("always migrates production", () => {
    expect(migrationDecision({ VERCEL_ENV: "production" }).migrate).toBe(true);
    expect(migrationDecision({ VERCEL_ENV: "production", MIGRATE_PREVIEWS: "0" }).migrate).toBe(true);
  });

  it("migrates a preview only with MIGRATE_PREVIEWS=1", () => {
    expect(migrationDecision({ VERCEL_ENV: "preview", MIGRATE_PREVIEWS: "1" }).migrate).toBe(true);
    expect(migrationDecision({ VERCEL_ENV: "preview" })).toMatchObject({
      migrate: false,
      reason: expect.stringContaining("MIGRATE_PREVIEWS"),
    });
    expect(migrationDecision({ VERCEL_ENV: "preview", MIGRATE_PREVIEWS: "true" }).migrate).toBe(false);
  });

  it("migrates outside Vercel", () => {
    expect(migrationDecision({}).migrate).toBe(true);
    expect(migrationDecision({ VERCEL_ENV: "development" }).migrate).toBe(true);
  });
});

describe("migrationDatabaseUrl", () => {
  it("prefers the unpooled connection", () => {
    expect(migrationDatabaseUrl({ DATABASE_URL: "pooled", DATABASE_URL_UNPOOLED: "direct" })).toBe("direct");
    expect(migrationDatabaseUrl({ DATABASE_URL: "pooled", DATABASE_URL_UNPOOLED: "" })).toBe("pooled");
    expect(migrationDatabaseUrl({})).toBeUndefined();
  });
});
