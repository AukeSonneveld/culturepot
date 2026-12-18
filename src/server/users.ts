import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { type User, users } from "@/db/schema";
import { normalizeEmail } from "./rules";

/** Creates or refreshes the user signing in; the email is matched lowercased. */
export async function upsertUser(
  db: Db,
  input: { email: string; name: string; image?: string | null },
): Promise<User> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim() || email.split("@")[0];
  const [user] = await db
    .insert(users)
    .values({ email, name, image: input.image ?? null })
    .onConflictDoUpdate({ target: users.email, set: { name, image: input.image ?? null } })
    .returning();
  return user;
}

export async function getUserByEmail(db: Db, email: string): Promise<User | null> {
  const [user] = await db.select().from(users).where(eq(users.email, normalizeEmail(email)));
  return user ?? null;
}

export async function getUserById(db: Db, id: string): Promise<User | null> {
  const [user] = await db.select().from(users).where(eq(users.id, id));
  return user ?? null;
}
