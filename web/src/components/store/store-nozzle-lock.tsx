import { STORE_NOZZLE_MM } from "@/config/nozzle";

/** Customer-facing lock: the shop prints with one nozzle and does not offer a picker. */
export function StoreNozzleLock({
  className = "",
}: {
  className?: string;
}) {
  return (
    <p
      className={`text-sm text-muted ${className}`.trim()}
      data-testid="store-nozzle-lock"
    >
      Printed with a {STORE_NOZZLE_MM} mm nozzle. No other nozzle size is
      available.
    </p>
  );
}
