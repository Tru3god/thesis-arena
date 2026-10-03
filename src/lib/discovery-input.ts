import { z } from "zod";

export const discoveryInput = z.object({
  term: z
    .string()
    .trim()
    .min(1)
    .max(25)
    .regex(/^[@$]?[a-zA-Z0-9_]+$/, "Enter a username or ticker."),
  page: z.number().int().min(0).max(100000).default(0),
});
export function discoveryPlan(term: string) {
  const value = term.replace(/^[@$]/, "");
  return {
    username:
      !term.startsWith("$") && /^[a-zA-Z0-9_]{1,24}$/.test(value)
        ? value.toLowerCase().replaceAll("_", "\\_") + "%"
        : null,
    ticker: !term.startsWith("@") && /^[a-zA-Z0-9]{1,10}$/.test(value) ? value.toUpperCase() : null,
  };
}
