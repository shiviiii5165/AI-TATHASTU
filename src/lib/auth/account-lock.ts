import "server-only";

import { eq, or, sql } from "drizzle-orm";
import { cache } from "react";

import { db } from "@/db";
import { onboardingState, users, type OnboardingState, type User } from "@/db/schema";

/**
 * Whether this sign-in would land on an account being deleted. By id AND address: for an
 * identity not linked yet, Auth.js passes the provider's user, whose id means nothing, and
 * Google's email linking would then attach it to the tombstoned row.
 */
export async function isSignInLocked(user: { id?: string | null; email?: string | null }) {
  const email = user.email?.toLowerCase().trim();
  const matches = [
    ...(user.id && /^[0-9a-f-]{36}$/i.test(user.id) ? [eq(users.id, user.id)] : []),
    ...(email ? [sql`lower(${users.email}) = ${email}`] : []),
  ];
  if (!matches.length) return false;
  const rows = await db.select({ deletedAt: users.deletedAt }).from(users).where(or(...matches));
  return rows.some((row) => row.deletedAt !== null);
}

/**
 * The session user's row and onboarding row in one statement, once per request (React cache).
 * auth()'s session-version check and the DAL (lib/dal.ts) both read it, so a page pays one
 * round trip for both instead of three statements in two sequential round trips. Outside a
 * React request scope (route handlers) cache() doesn't dedupe, and each caller reads once.
 */
export const loadSessionAccount = cache(async (userId: string): Promise<{ user: User; state: OnboardingState | null } | null> => {
  const [row] = await db
    .select({ user: users, state: onboardingState })
    .from(users)
    .leftJoin(onboardingState, eq(onboardingState.userId, users.id))
    .where(eq(users.id, userId));
  return row ?? null;
});

/**
 * The session version of an account that may hold a session; null if it's gone or being
 * deleted. Runs on every auth(), so no route using it, however bare, can serve a deleted user.
 */
export async function liveSessionVersion(userId: string) {
  const row = await loadSessionAccount(userId);
  return row && !row.user.deletedAt ? row.user.sessionVersion : null;
}
