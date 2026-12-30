import type { User as AuthUser } from "@supabase/supabase-js";
import { db } from "../db.ts";
import type { User } from "../generated/prisma/client.ts";
import { isPaid } from "../plan.ts";

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : undefined);

/**
 * Make or refresh our row for someone Supabase has just signed in. The plan is
 * never touched here: a new row gets the schema's default, FREE.
 */
export async function upsertFromAuth(auth: AuthUser): Promise<User> {
  if (!auth.email) throw new Error("Supabase returned a user without an email address.");
  const meta = auth.user_metadata ?? {};
  const seen = {
    email: auth.email.toLowerCase(),
    provider: text(auth.app_metadata?.provider) ?? "email",
    lastLoginAt: new Date(),
  };
  const name = text(meta.full_name) ?? text(meta.name);
  const avatarUrl = text(meta.avatar_url) ?? text(meta.picture);
  return db.user.upsert({
    where: { id: auth.id },
    create: { id: auth.id, ...seen, name, avatarUrl },
    // A name or picture is filled in when Supabase has one, and otherwise left as it is.
    update: { ...seen, ...(name ? { name } : {}), ...(avatarUrl ? { avatarUrl } : {}) },
  });
}

export const findUser = (id: string) => db.user.findUnique({ where: { id } });

/** The account as the website sees it. */
export function publicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    provider: user.provider,
    plan: user.plan,
    planExpiresAt: user.planExpiresAt?.toISOString() ?? null,
    isPaid: isPaid(user),
    createdAt: user.createdAt.toISOString(),
  };
}

export type PublicUser = ReturnType<typeof publicUser>;
