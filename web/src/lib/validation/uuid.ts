import { z } from "zod";

/**
 * Postgres `uuid` accepts any 8-4-4-4-12 hex form. Zod's `.uuid()` is RFC 4122
 * (version/variant nibbles). Our seeded catalog id
 * `11111111-1111-1111-1111-111111111111` is valid in Postgres but fails RFC checks —
 * use this helper for DB-facing IDs so checkout/configure cannot break on seed data.
 */
export const uuidLike = z
  .string()
  .regex(
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
    "Invalid UUID",
  );
