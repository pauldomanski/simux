


import type { Seat, SeatUsage } from './seats';
import { isPublicEdition } from './edition';

/** One family's answer from one host. `BatteryReading` in `TopBarBattery` is
 *  this shape plus its own callbacks; naming the shape here rather than
 *  importing that type keeps a lib module free of a component import. */
export interface AccountReading {
  /** Blank is the workspace server, as it is in every seat command. */
  host: string;
  family: string;
  usage: SeatUsage | null;
}

/** Homes a host carries that no reading covers, told once rather than drawn. */
export interface UnreadHomes {
   
  carrier: string;
  /** The home names, in the host's own order. */
  names: string[];
}

/** The merged answer for one family. */
export interface EstateAccounts {
  /** The one list the family draws, estate rows first, in the estate's order. */
  seats: Seat[];
  /** The estate's own answer with `seats` above in place of its rows, ready to
   *  hand to the panel. Null while the estate read is still out, so the surface
   *  keeps saying READING THE METER rather than drawing an empty table; an
   *  estate answer that failed is passed through untouched, failure and all,
   *  because a tray that cannot read the estate has nothing honest to draw. */
  usage: SeatUsage | null;
  

  unread: UnreadHomes[];
}

/** The identity two lists are matched on: the account's own name first, then
 *  its email, both case folded. The name is the estate's key everywhere else in
 *  this app; the email is the fallback because a box home may be spelled
 *  differently from the estate's row for the same account, and the measured
 *  case is exactly that (claude-acme on the box, email
 *  user@example.com). */
const fold = (value: string | undefined | null): string => (value ?? '').trim().toLowerCase();

/** Has this row a figure of its own in any window? A host that reads its own
 *  meters answers yes and its numbers are kept; the measured case, a box with
 *  no Headroom checkout, answers no on every row. */
const hasReading = (row: Seat): boolean => [row.fiveHour, row.sevenDay, row.scoped, row.fable]
  .some((figure) => figure !== null && figure !== undefined);

/**
 * Merge every host's answer for one family into the estate's one list.
 *
 * @param readings every host's answer, every family; the other families are
 *   ignored here so a caller can hand the whole array down as it already does.
 * @param family the family this list is for.
 * @param hostName how the reader knows a host. The app's own rule is
 *   `hostLabel`, the PROJECT'S NAME where one project names the host. It names
 *   the host only in the one foot sentence about homes with no reading.
 */
/** The login two rows are the same ACCOUNT on, or null when this row carries no
 *  readable one.
 *
 *  AN ADDRESS MUST LOOK LIKE ONE. The estate's `email` is a slug (`claude-gamma`)
 *  and a client box's `email` is a real address, so the field alone decides
 *  nothing and the `@` is what separates a login from a label. A reader too old
 *  to send `login` therefore still matches on a box's real address and never on
 *  a slug.
 *
 *  NULL IS NEVER A KEY. Two homes whose addresses could not be read are not the
 *  same account; they are two unknowns. */
const loginKey = (seat: { login?: string | null; email?: string }): string | null => {
  for (const candidate of [seat.login, seat.email]) {
    const value = fold(candidate);
    if (value.includes('@')) return value;
  }
  return null;
};

/** Fold one row's identity into the row already standing for that login.
 *
 *  A FIGURE IS KEPT WHERE THERE IS ONE. The measured case is the estate's own
 *  `gmail` and `deltaco`: one login, two homes, and only one of them has a
 *  reading because the other is unpaid and absent from the published usage. The
 *  row that can show numbers is the row that survives. */
function foldInto(known: Seat, row: Seat): void {
  const names = new Set([...(known.alsoKnownAs ?? []), row.name].filter(Boolean));
  names.delete(known.name);
  known.alsoKnownAs = [...names];
  if (!hasReading(known) && hasReading(row)) {
    const kept = { name: known.name, alsoKnownAs: known.alsoKnownAs };
    Object.assign(known, row, kept);
  }
}

/**
 * THE PUBLIC EDITION'S LIST: EACH SEAT WITH ITS OWN MACHINE'S READING
 * (onboarding T2.6b).
 *
 * A stranger has no estate. A seat is a folder on one machine, signed in there
 * and read there, so the same login in folders on two machines is two seats,
 * each with its own reading, and never one row that borrows a figure from the
 * other machine. So nothing is folded across machines here.
 *
 * The machines come in the order `batteryHostsFor` reads them (the agent on
 * screen's machine, else This Mac, first). With seats from one machine no row
 * names its machine; with seats from several, every row names its own
 * (`Seat.machine`, public only). A row with no reading is still a seat and is
 * drawn blind, never as room. With no machine listing a seat, the first
 * machine's answer is the list's. The blank host is no machine here and is
 * skipped.
 */
function mergeMachineAccounts(
  readings: readonly AccountReading[],
  family: string,
  hostName: (host: string) => string,
): EstateAccounts {
  const ofFamily = readings.filter((reading) => reading.family === family && reading.host.trim() !== '');
  const first = ofFamily[0] ?? null;
  const listing = ofFamily.filter((reading) => reading.usage?.kind === 'seats' && reading.usage.seats.length > 0);
  const marked = listing.length > 1;
  const seats: Seat[] = [];
  let base: Extract<SeatUsage, { kind: 'seats' }> | null = null;
  for (const reading of ofFamily) {
    if (reading.usage?.kind !== 'seats') continue;
    base = base ?? reading.usage;
    const machine = marked ? hostName(reading.host) : null;
    for (const row of reading.usage.seats) seats.push(machine === null ? { ...row } : { ...row, machine });
  }
  /* NO MACHINE LISTED A SEAT: the list says what the first machine said, a
   * reading still out while any is out, and nothing at all with no machine. */
  const usage: SeatUsage | null = base !== null
    ? { ...base, seats }
    : ofFamily.some((reading) => reading.usage === null) ? null : first?.usage ?? null;
  return { seats, usage, unread: [] };
}

export function mergeEstateAccounts(
  readings: readonly AccountReading[],
  family: string,
  hostName: (host: string) => string = (host) => host,
): EstateAccounts {
  if (isPublicEdition()) return mergeMachineAccounts(readings, family, hostName);
  const ofFamily = readings.filter((reading) => reading.family === family);
  const estate = ofFamily.find((reading) => !reading.host);
  const estateUsage = estate?.usage ?? null;
  const source: Seat[] = estateUsage?.kind === 'seats'
    ? estateUsage.seats.map((seat) => ({ ...seat })) : [];
  const seats: Seat[] = [];
  const unread: UnreadHomes[] = [];
  const noteUnread = (label: string, name: string): void => {
    let entry = unread.find((each) => each.carrier === label);
    if (!entry) { entry = { carrier: label, names: [] }; unread.push(entry); }
    if (!entry.names.includes(name)) entry.names.push(name);
  };
  /* ONE LOGIN IS ONE ROW (the steward's ruling of 2026-09-21). The provider
   * meters a LOGIN, not a home, so the row is the login and every home bound to
   * it rides underneath. The old index was by name and by the slug in `email`,
   * which is exactly why nothing matched across hosts. */
  const byLogin = new Map<string, Seat>();

  

  for (const row of source) {
    const key = loginKey(row);
    if (!key) { seats.push(row); continue; }
    const known = byLogin.get(key);
    if (known) { foldInto(known, row); continue; }
    byLogin.set(key, row);
    seats.push(row);
  }

  for (const reading of ofFamily) {
    if (!reading.host || reading.usage?.kind !== 'seats') continue;
    const label = hostName(reading.host);
    for (const row of reading.usage.seats) {
      const key = loginKey(row);
      /* A HOME WHOSE ADDRESS CANNOT BE READ DRAWS ITS OWN ROW, MARKED UNBOUND,
       * and is never merged into anything. The ruling is explicit and the reason
       * is that the alternative is guessing: an unreadable home matched on its
       * NAME is how his personal Google account would land on a Acme
       * client row, because the box's `claude-acme` and the estate's
       * `claude-acme` differ by one hyphen and are different accounts. */
      if (!key) {
        /* No figure and no login: nothing to draw and nothing to fold onto. Told once. */
        if (!hasReading(row)) { noteUnread(label, row.name); continue; }
        seats.push({ ...row, unbound: true as const });
        continue;
      }
      const known = byLogin.get(key);
      if (known) {
        foldInto(known, row);
        continue;
      }
      /* An account only a box carries joins the same list. A host that reads
       * its own meters keeps its numbers; one with none is told once. */
      if (!hasReading(row)) { noteUnread(label, row.name); continue; }
      const added = { ...row };
      seats.push(added);
      byLogin.set(key, added);
    }
  }

  return {
    seats,
    usage: estateUsage?.kind === 'seats' ? { ...estateUsage, seats } : estateUsage,
    unread,
  };
}
