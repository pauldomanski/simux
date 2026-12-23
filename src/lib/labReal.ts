/* THE LAB CARD'S FIGURES (task 393, parts 4 and 6): each way's account, plan and what is left, from what the app
 * already reads. The switch between ways ran a script on the estate's server, which SIMUX no longer calls.
 *
 * ALL MACS: pure over the meter rows and the api-credits reading. */
import { type ApiCredits } from './apiCredits';
import { LAB_MODELS, labModelsFor, type LabId, type LabRoute } from './labSwitch';
import { type Seat } from './seats';

/* ---- the card's real figures ---- */

const short = (name: string): string => name.replace(/^(claude|codex)-/, '');
const pct = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null);

const money = (v: number, currency: string): string => {
  const figure = Number.isInteger(v) ? String(v) : v.toFixed(2);
  return currency.toUpperCase() === 'USD' ? `$${figure}` : `${currency.toUpperCase()} ${figure}`;
};

/** A plan's route from the meter row: the account, its plan word, the week left and the five hours left. */
function seatRoute(seat: Seat | null, models: readonly string[], plainPlan: string): LabRoute | null {
  if (seat === null) return null;
  const week = pct(seat.sevenDay);
  return {
    account: short(seat.name),
    plan: seat.plan || plainPlan,
    left: week === null ? '' : `${week}% of this week`,
    leftShort: week === null ? '' : `${week}% left`,
    leftPct: week,
    models,
    five: pct(seat.fiveHour),
  };
}

/** THE CARD'S FIGURES FROM WHAT THE APP ALREADY READS: the account from the meter, API left from the api-credits file. */
export function buildLabRoutes(input: {
  claude: Seat | null; codex: Seat | null; credits: ApiCredits | null;
}): Partial<Record<LabId, LabRoute>> {
  const routes: Partial<Record<LabId, LabRoute>> = {};
  const claude = seatRoute(input.claude, labModelsFor('claude'), '');
  if (claude) routes.claude = claude;
  const codex = seatRoute(input.codex, labModelsFor('codex'), 'ChatGPT');
  if (codex) routes.codex = codex;
  const c = input.credits;
  if (c !== null && c.linked && c.left !== null) {
    const allowance = c.monthlyAllowance;
    routes['claude-api'] = {
      account: 'Pay as you go',
      plan: 'API credits',
      left: allowance === null ? money(c.left, c.currency) : `${money(c.left, c.currency)} of ${money(allowance, c.currency)}`,
      leftShort: `${money(c.left, c.currency)} left`,
      leftPct: allowance !== null && allowance > 0 ? pct((c.left / allowance) * 100) : null,
      models: LAB_MODELS['claude-api'],
    };
  }
  return routes;
}

/** Is the lab pick offered on a lane of this runtime? Claude and Codex lanes only: an Antigravity lane (or a shell) runs
 *  on neither account family, so it is never offered a switch. */
export function labOffersRuntime(runtime: string): boolean {
  return runtime === 'Claude Code' || runtime === 'Codex';
}
