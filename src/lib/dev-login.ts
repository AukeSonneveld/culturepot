// Gating for the local "Sign in as demo user" provider. Kept free of Auth.js
// imports so the rule is unit-testable.

type Env = { NODE_ENV?: string; AUTH_DEV_LOGIN?: string };

/**
 * Demo-user sign-in is on only outside production AND with AUTH_DEV_LOGIN=1.
 * `next build` inlines NODE_ENV as "production", so a production build can never
 * turn it on, whatever AUTH_DEV_LOGIN says.
 */
export function isDevLoginEnabled(
  // The literal `process.env.NODE_ENV` is what the bundler inlines; keep it spelled out.
  env: Env = { NODE_ENV: process.env.NODE_ENV, AUTH_DEV_LOGIN: process.env.AUTH_DEV_LOGIN },
): boolean {
  return env.NODE_ENV !== "production" && env.AUTH_DEV_LOGIN === "1";
}

/** Only the seeded demo users can be picked, never a real account. */
export const DEMO_EMAIL_PATTERN = /^demo-[a-z0-9-]+@[a-z0-9.-]+$/;

export function isDemoEmail(email: string): boolean {
  return DEMO_EMAIL_PATTERN.test(email.trim().toLowerCase());
}
