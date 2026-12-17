const formatterCache = new Map<string, Intl.DateTimeFormat>();

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  }
  formatterCache.set(timeZone, formatter);
  return formatter;
}

/** Décompose une date UTC dans le fuseau horaire demandé. */
export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = getPartsFormatter(timeZone).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((part) => part.type === type);
    return found ? Number(found.value) : 0;
  };
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
    second: read("second"),
  };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Date locale AAAA-MM-JJ à une instante donnée. */
export function formatLocalDate(date: Date, timeZone: string): string {
  const parts = getZonedParts(date, timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/** Heure locale HH:MM à une instante donnée. */
export function formatLocalTime(date: Date, timeZone: string): string {
  const parts = getZonedParts(date, timeZone);
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** Ajoute des jours à une date calendaire AAAA-MM-JJ (sans dérive de fuseau). */
export function addDaysToDateStr(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate(),
  )}`;
}

/** Décalage du fuseau (ms) à une instante donnée : heure locale - UTC. */
function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const truncated = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

/**
 * Convertit une date et une heure locales (dans `timeZone`) en instante UTC.
 * Itère sur le décalage pour gérer correctement les changements d'heure.
 */
export function zonedDateTimeToUtc(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour, minute] = timeStr.split(":").map(Number);
  const naive = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = new Date(naive);
  for (let index = 0; index < 4; index += 1) {
    const offset = getTimeZoneOffsetMs(guess, timeZone);
    const next = new Date(naive - offset);
    if (next.getTime() === guess.getTime()) break;
    guess = next;
  }
  return guess;
}

export interface DayBounds {
  localDate: string;
  start: Date;
  end: Date;
}

/** Bornes UTC de la journée locale (minuit à minuit) contenant `date`. */
export function getDayBoundsUtc(date: Date, timeZone: string): DayBounds {
  const localDate = formatLocalDate(date, timeZone);
  const start = zonedDateTimeToUtc(localDate, "00:00", timeZone);
  const end = zonedDateTimeToUtc(addDaysToDateStr(localDate, 1), "00:00", timeZone);
  return { localDate, start, end };
}

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Formate une instante en français dans le fuseau indiqué. */
export function formatDateTime(
  value: string | Date,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  },
): string {
  return new Intl.DateTimeFormat("fr-FR", { ...options, timeZone }).format(
    toDate(value),
  );
}

/** Date longue en français, par exemple « mercredi 17 décembre 2026 ». */
export function formatLongDate(value: string | Date, timeZone: string): string {
  const formatted = new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  }).format(toDate(value));
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

/** Libellé court d'un créneau planifié : « Aujourd'hui, 18:00 », « Demain, … ». */
export function formatSlotLabel(
  localDate: string,
  localTime: string,
  todayLocalDate: string,
): string {
  if (localDate === todayLocalDate) return `Aujourd'hui, ${localTime}`;
  if (localDate === addDaysToDateStr(todayLocalDate, 1)) {
    return `Demain, ${localTime}`;
  }
  const date = new Date(`${localDate}T12:00:00.000Z`);
  const label = new Intl.DateTimeFormat("fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(date);
  return `${label}, ${localTime}`;
}
