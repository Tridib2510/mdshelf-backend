export type PlanName = "FREE" | "PAID";

/**
 * Whether an account has a paid plan right now. This is the one place that
 * decides it: a PAID plan counts until its expiry, and for good when it has none.
 */
export function isPaid(user: { plan: PlanName; planExpiresAt: Date | null }, now: Date = new Date()): boolean {
  if (user.plan !== "PAID") return false;
  return user.planExpiresAt === null || user.planExpiresAt.getTime() > now.getTime();
}
