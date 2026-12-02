import "server-only";

import { eq } from "drizzle-orm";
import { cache } from "react";

import { db } from "@/db";
import { profileViews } from "@/db/schema";

/**
 * The user's computed profile_views row, read once per request (React cache). The dashboard page and
 * getLiveDashboardData both need the view document, the largest row the dashboard reads, and used to fetch it twice.
 */
export const profileViewRow = cache(async (userId: string) => {
  const [row] = await db.select().from(profileViews).where(eq(profileViews.userId, userId));
  return row ?? null;
});
