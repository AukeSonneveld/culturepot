import { describe, expect, it } from "vitest";
import { migrationDatabaseUrl, migrationDecision, productionDatabaseRefusal } from "../../scripts/migration-policy";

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

describe("productionDatabaseRefusal", () => {
  const prodDirect = "postgres://u:p@ep-prod-123.eu-central-1.aws.neon.tech/neondb?sslmode=require";
  const prodPooled = "postgres://u:p@ep-prod-123-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require";
  const branch = "postgres://u:p@ep-branch-456.eu-central-1.aws.neon.tech/neondb?sslmode=require";
  const guarded = { PRODUCTION_DATABASE_HOST: "ep-prod-123.eu-central-1.aws.neon.tech" };

  it("refuses the production host outside a production deploy", () => {
    expect(productionDatabaseRefusal({ ...guarded, VERCEL_ENV: "preview" }, prodDirect)).toMatch(/production database/);
    expect(productionDatabaseRefusal({ ...guarded, VERCEL_ENV: "development" }, prodDirect)).not.toBeNull();
    expect(productionDatabaseRefusal(guarded, prodDirect)).not.toBeNull(); // locally, VERCEL_ENV unset
  });

  it("treats Neon's pooled and direct hosts as one, case-insensitively", () => {
    expect(productionDatabaseRefusal({ ...guarded, VERCEL_ENV: "preview" }, prodPooled)).not.toBeNull();
    const pooledGuard = { PRODUCTION_DATABASE_HOST: "EP-PROD-123-pooler.eu-central-1.aws.neon.tech", VERCEL_ENV: "preview" };
    expect(productionDatabaseRefusal(pooledGuard, prodDirect)).not.toBeNull();
  });

  it("lets production, other hosts and an unset guard through", () => {
    expect(productionDatabaseRefusal({ ...guarded, VERCEL_ENV: "production" }, prodDirect)).toBeNull();
    expect(productionDatabaseRefusal({ ...guarded, VERCEL_ENV: "preview" }, branch)).toBeNull();
    expect(productionDatabaseRefusal({ VERCEL_ENV: "preview" }, prodDirect)).toBeNull();
    expect(productionDatabaseRefusal({ PRODUCTION_DATABASE_HOST: " ", VERCEL_ENV: "preview" }, prodDirect)).toBeNull();
  });
});
