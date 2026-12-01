import { getCollection, type CollectionEntry } from 'astro:content';
import { found, type Allergen } from './allergens';

export const TZ = 'America/New_York';
const DEFAULT_LENGTH_MIN = 120;

export type EventEntry = CollectionEntry<'events'>;

export interface EventView {
  id: string;
  title: string;
  kind: EventEntry['data']['kind'];
  partner?: string;
  partnerShort?: string;
  /** "BB × CLA" for collabs, otherwise the event title */
  displayTitle: string;
  bake?: string;
  blurb?: string;
  allergens: Allergen[];
  mayContain: Allergen[];
  /** link to the full photo album */
  album?: string;
  /** "Collab" | "Bake night" | "Special" (shown on the night's page) */
  kindLabel: string;
  location?: string;
  date: string;
  time?: string;
  /** Start instant. With no time set (TBA), the start of that day in Princeton. */
  startISO: string;
  /** When the event counts as over. With no time set, the end of that day. */
  endISO: string;
  timeKnown: boolean;
  /** When sign-ups open, if set. */
  opensISO?: string;
  weekday: string; // "Wednesday"
  dateLabel: string; // "Wed, Nov 18"
  longDate: string; // "Wednesday, November 18, 2026"
  month: string; // "Nov"
  day: string; // "18"
  year: number;
  timeLabel: string; // "7 PM" | "Time TBA"
}

/** "-05:00" / "-04:00" for a given Princeton-local date. */
function nyOffset(date: string): string {
  const probe = new Date(`${date}T12:00:00Z`);
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(probe)
    .find((p) => p.type === 'timeZoneName')?.value; // "GMT-05:00"
  return name?.replace('GMT', '') || '-05:00';
}

function addMinutes(iso: string, min: number): string {
  return new Date(new Date(iso).getTime() + min * 60_000).toISOString();
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts });

export function toView(entry: EventEntry): EventView {
  const d = entry.data;
  const off = nyOffset(d.date);
  const timeKnown = Boolean(d.time);
  const startISO = new Date(`${d.date}T${d.time ?? '00:00'}:00${off}`).toISOString();
  let endISO: string;
  if (timeKnown && d.endTime) endISO = new Date(`${d.date}T${d.endTime}:00${off}`).toISOString();
  else if (timeKnown) endISO = addMinutes(startISO, DEFAULT_LENGTH_MIN);
  else endISO = addMinutes(startISO, 24 * 60);

  const noon = new Date(`${d.date}T12:00:00${off}`); // safe instant for date labels
  const start = new Date(startISO);
  const timeLabel = timeKnown
    ? fmt({ hour: 'numeric', minute: start.getUTCMinutes() ? '2-digit' : undefined }).format(start).replace(':00', '')
    : 'Time TBA';

  return {
    id: entry.id,
    title: d.title,
    kind: d.kind,
    partner: d.partner,
    partnerShort: d.partnerShort,
    displayTitle: d.kind === 'collab' && d.partner ? `BB × ${d.partnerShort ?? d.partner}` : d.title,
    bake: d.bake,
    blurb: d.blurb,
    allergens: d.allergens ?? [],
    mayContain: (d.mayContain ?? []).filter((a) => !d.allergens?.includes(a)),
    album: d.album,
    kindLabel: { 'bake-night': 'Bake night', collab: 'Collab', special: 'Special' }[d.kind],
    location: d.location,
    date: d.date,
    time: d.time,
    startISO,
    endISO,
    timeKnown,
    opensISO: d.signup && new Date(d.signup.opensAt).toISOString(),
    weekday: fmt({ weekday: 'long' }).format(noon),
    dateLabel: fmt({ weekday: 'short', month: 'short', day: 'numeric' }).format(noon),
    longDate: fmt({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(noon),
    month: fmt({ month: 'short' }).format(noon),
    day: fmt({ day: 'numeric' }).format(noon),
    year: Number(d.date.slice(0, 4)),
    timeLabel,
  };
}

/** Stops the build (warns in dev) if a recipe uses an allergen its event doesn't list. */
async function checkAllergens(events: EventView[]) {
  for (const { id, data } of await getCollection('recipes')) {
    const e = events.find((x) => x.id === id);
    if (!e) throw new Error(`src/content/recipes/${id}.yaml has no matching event file.`);
    const items = data.recipes.flatMap((r) => r.ingredients.flatMap((g) => g.items));
    const missing = found(items).filter((a) => !e.allergens.includes(a) && !e.mayContain.includes(a));
    if (!missing.length) continue;
    const msg = `Allergens: the recipe for ${id} uses ${missing.join(', ')}. Add it to "allergens" in src/content/events/${id}.yaml.`;
    if (import.meta.env.PROD) throw new Error(msg);
    // a dev server started before the schema changed can hold old event data
    console.warn(`${msg} (Already there? Stop the dev server, run "npm run clean", and start it again.)`);
  }
}

export async function getEvents() {
  const all = (await getCollection('events')).map(toView).sort((a, b) => a.startISO.localeCompare(b.startISO));
  await checkAllergens(all);
  const now = Date.now();
  const upcoming = all.filter((e) => new Date(e.endISO).getTime() > now);
  const past = all.filter((e) => new Date(e.endISO).getTime() <= now).reverse(); // newest first
  return { all, upcoming, past };
}

export function monthYear(e: EventView) {
  return `${e.month} ${e.day}, ${e.year}`;
}
