/**
 * The one plan, and the only place its price is written. Paid once, and it
 * does not run out. `amount` is in paise: 15000 is ₹150.
 */
export const PLAN = {
  id: "lifetime",
  name: "mdshelf, everything",
  description: "All six books and all four rooms. Paid once.",
  amount: 15000,
  currency: "INR",
} as const;
