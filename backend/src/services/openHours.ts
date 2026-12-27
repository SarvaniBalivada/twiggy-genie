// Open-hours helpers. The app operates in IST (UTC+5:30); the server may run in UTC.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function isWithinOpenHours(openHours: string | null | undefined): boolean {
  if (!openHours) return true;
  const match = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.test(openHours);
  if (!match) return true;
  const parts = openHours.split("-");
  const [sh, sm] = parts[0].trim().split(":").map(Number);
  const [eh, em] = parts[1].trim().split(":").map(Number);

  const now = new Date();
  const istTime = new Date(now.getTime() + IST_OFFSET_MS);

  const start = new Date(istTime.getFullYear(), istTime.getMonth(), istTime.getDate(), sh, sm);
  const end = new Date(istTime.getFullYear(), istTime.getMonth(), istTime.getDate(), eh, em);
  const t = istTime.getTime();
  return t >= start.getTime() && t <= end.getTime();
}

/** Filter a list of restaurants to those currently accepting orders. */
export function filterOpenNow<T extends { openHours: string; isOpen: boolean }>(
  restaurants: T[]
): T[] {
  return restaurants.filter((r) => r.isOpen && isWithinOpenHours(r.openHours));
}