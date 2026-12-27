import type { ScorableTransaction } from "@/lib/fraud-scoring";
import type { Card } from "@/lib/types";

// Every bank, card, merchant, and purchase in the public demo, all made up. Given the demo day, it
// plays about a year of card activity day by day: purchases, payments, and interest. The balances,
// the balance history, and the transactions the fraud detector was sent all come from this one run,
// so they agree. The same day always gives the same activity; scripts/save-demo-alerts.mjs and the
// demo both rely on that.

export const DEMO_BANKS = [
  { id: "demo-pretend-national", institution: "Pretend National Bank", cards: ["demo-everyday", "demo-travel"] },
  { id: "demo-make-believe", institution: "Make Believe Credit Union", cards: ["demo-transfer"] },
  { id: "demo-imaginary", institution: "Imaginary Store Bank", cards: ["demo-store"] },
];

type CardSpec = {
  id: string; name: string; mask: string; creditLimit: number; openingCents: number; minimumCents: number; dueDay: number; closeDay: number;
  // What the card really charges, and what its bank reports: the store's bank reports no APR, so
  // Snowball works it out from the interest charges.
  apr: number; aprs: (balance: number) => Card["aprs"];
};
const SPECS: CardSpec[] = [
  { id: "demo-everyday", name: "Everyday Cash", mask: "4821", creditLimit: 8500, openingCents: 278_000, minimumCents: 7_500, dueDay: 13, closeDay: 18,
    apr: 24.24, aprs: () => [{ percentage: 24.24, type: "purchase_apr" }] },
  { id: "demo-travel", name: "Travel Points", mask: "7730", creditLimit: 6000, openingCents: 78_000, minimumCents: 3_000, dueDay: 4, closeDay: 9,
    apr: 29.49, aprs: () => [{ percentage: 29.49, type: "purchase_apr" }] },
  { id: "demo-transfer", name: "Balance Transfer", mask: "1056", creditLimit: 7000, openingCents: 435_000, minimumCents: 4_500, dueDay: 28, closeDay: 3,
    apr: 0, aprs: (balance) => [{ percentage: 0, type: "balance_transfer_apr", balance }, { percentage: 21.99, type: "purchase_apr", balance: 0 }] },
  { id: "demo-store", name: "Home Store Card", mask: "3394", creditLimit: 3500, openingCents: 256_000, minimumCents: 6_500, dueDay: 17, closeDay: 22,
    apr: 27.99, aprs: () => [] },
];
const EVERYDAY = "demo-everyday";

// What the made-up person's plan pays each month, and how far short they fell last month.
export const DEMO_PAYMENT_CENTS = 62_000;
const SHORT_CENTS = 23_000;
// Roughly a month's interest on that month's new purchases.
const PURCHASE_INTEREST_CENTS = 900;
// How long before the demo day the activity starts and the plan was saved, in months.
const HISTORY_MONTHS = 12;
const PLAN_MONTHS = 6;

const DAY_MS = 86_400_000;
const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const toDate = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

// The two purchases the demo explains: a large one at a store never used before, the day before the
// demo day, and an ordinary grocery run the day before that.
export const FLAGGED_ID = "demo-everyday-large-online";
export const ORDINARY_ID = "demo-everyday-usual-groceries";

type Shop = { merchant: string; primary: string; detailed: string; channel: "in store" | "online" };
const GROCER: Shop = { merchant: "Pretend Grocer", primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES", channel: "in store" };
const ELECTRONICS: Shop = { merchant: "Made Up Electronics", primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_ELECTRONICS", channel: "online" };
// Regular purchases: every so many days, counted from a fixed day, for an amount in a range (cents).
const HABITS: { shop: Shop; every: number; on: number; from: number; to: number }[] = [
  { shop: GROCER, every: 7, on: 2, from: 5_200, to: 9_400 },
  { shop: { merchant: "Imaginary Cafe", primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE", channel: "in store" }, every: 5, on: 1, from: 600, to: 1_100 },
  { shop: { merchant: "Make Believe Diner", primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_RESTAURANT", channel: "in store" }, every: 9, on: 4, from: 2_400, to: 4_600 },
  { shop: { merchant: "Fictional Fuel", primary: "TRANSPORTATION", detailed: "TRANSPORTATION_GAS", channel: "in store" }, every: 10, on: 7, from: 3_400, to: 4_900 },
  { shop: { merchant: "Pretend Pharmacy", primary: "MEDICAL", detailed: "MEDICAL_PHARMACIES_AND_SUPPLEMENTS", channel: "in store" }, every: 23, on: 3, from: 1_200, to: 2_800 },
  { shop: { merchant: "Imaginary Goods", primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_SUPERSTORES", channel: "in store" }, every: 19, on: 11, from: 2_800, to: 6_500 },
];

// A steady number from 0 to 1 for a day and a habit.
function steady(day: number, salt: number): number {
  let value = Math.imul(day ^ (salt * 7919), 2_654_435_761) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 2_246_822_519) >>> 0;
  return ((value ^ (value >>> 13)) >>> 0) / 4_294_967_296;
}

type Purchase = { id: string; shop: Shop; cents: number };
function purchasesOn(day: number, demoDay: number): Purchase[] {
  if (day === demoDay - 1) return [{ id: FLAGGED_ID, shop: ELECTRONICS, cents: 115_000 }];
  if (day === demoDay - 2) return [{ id: ORDINARY_ID, shop: GROCER, cents: 6_842 }];
  return HABITS.flatMap(({ shop, every, on, from, to }, index) => {
    // The last week's groceries are the ordinary purchase above.
    if (day % every !== on || (shop === GROCER && day > demoDay - 7)) return [];
    return [{ id: `demo-everyday-${toDate(day)}-${index}`, shop, cents: Math.round(from + steady(day, index + 1) * (to - from)) }];
  });
}

export type DemoLedger = {
  // Every transaction up to the day before the demo day, oldest first.
  transactions: ScorableTransaction[];
  // The day the made-up person saved their plan.
  planSavedOn: string;
  // Each card as its bank would report it at the end of a day.
  cardsAt: (date: string) => Card[];
};

export function demoLedger(demoDate: string): DemoLedger {
  const demoDay = toDay(demoDate);
  const [year, month] = [Number(demoDate.slice(0, 4)), Number(demoDate.slice(5, 7)) - 1];
  const first = Date.UTC(year, month - HISTORY_MONTHS, 1) / DAY_MS;
  // The last day of a month, so the plan's first full month comes next.
  const planDay = Date.UTC(year, month - PLAN_MONTHS + 1, 0) / DAY_MS;
  const shortMonth = new Date(Date.UTC(year, month - 1, 1)).getUTCMonth();

  const transactions: ScorableTransaction[] = [];
  const add = (id: string, cardId: string, day: number, cents: number, name: string, category: { primary: string; detailed: string }, shop?: Shop) =>
    transactions.push({ transactionId: id, accountId: cardId, date: toDate(day), authorizedDate: toDate(day), amount: cents / 100, name,
      merchantName: shop?.merchant ?? null, paymentChannel: shop?.channel ?? "other", pending: false, pendingTransactionId: null,
      category: category.detailed, personalFinanceCategory: { ...category, confidenceLevel: "HIGH" } });

  const cards = SPECS.map((spec) => ({ spec, cents: spec.openingCents, accrued: 0, statement: null as { day: number; cents: number } | null }));
  type State = (typeof cards)[number];
  const byDay = new Map<number, { cents: number; statement: State["statement"] }[]>();
  const pay = (card: State, day: number, wanted: number, what: string) => {
    const cents = Math.min(wanted, card.cents);
    if (cents <= 0) return 0;
    card.cents -= cents;
    add(`${card.spec.id}-${toDate(day)}-${what}`, card.spec.id, day, -cents, "PAYMENT - THANK YOU", { primary: "LOAN_PAYMENTS", detailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" });
    return cents;
  };

  let left = 0, unpaidPurchases = 0, interestDue = 0, target: State | undefined;
  for (let day = first; day < demoDay; day++) {
    const date = new Date(day * DAY_MS);
    const dayOfMonth = date.getUTCDate(), days = daysIn(date.getUTCFullYear(), date.getUTCMonth());
    const planned = day > planDay;
    const slipped = planned && day > planDay + 40 && date.getUTCMonth() === shortMonth;
    if (dayOfMonth === 1) {
      unpaidPurchases = 0;
      // From the plan on, the monthly payment covers the minimums and the rest goes to the highest
      // APR, as the plan does. Before it, only the minimums were paid.
      left = planned ? DEMO_PAYMENT_CENTS - (slipped ? SHORT_CENTS : 0) : 0;
      target = [...cards].sort((a, b) => b.spec.apr - a.spec.apr).find((card) => card.cents > 0);
    }
    for (const purchase of purchasesOn(day, demoDay)) {
      const card = cards.find(({ spec }) => spec.id === EVERYDAY)!;
      card.cents += purchase.cents;
      // The flagged purchase isn't one the person paid for along with the others.
      if (purchase.id !== FLAGGED_ID) unpaidPurchases += purchase.cents;
      add(purchase.id, EVERYDAY, day, purchase.cents, purchase.shop.merchant.toUpperCase(), { primary: purchase.shop.primary, detailed: purchase.shop.detailed }, purchase.shop);
    }
    for (const card of cards) if (card.spec.dueDay === dayOfMonth) left -= pay(card, day, card.spec.minimumCents, "minimum");
    if (planned && target?.spec.dueDay === dayOfMonth) {
      let extra = left - cards.reduce((sum, card) => card.spec.dueDay > dayOfMonth ? sum + Math.min(card.spec.minimumCents, card.cents) : sum, 0);
      for (const card of [...cards].sort((a, b) => b.spec.apr - a.spec.apr)) {
        const paid = pay(card, day, extra, "extra");
        extra -= paid; left -= paid;
      }
    }
    // New purchases are paid for on the month's last day: all of them once there is a plan, and only
    // some before it, which is how the debt grew. Plans count neither the interest already building
    // up when they're saved nor interest on new purchases, so this payment covers those too.
    if (dayOfMonth === days) {
      const share = planned || day === planDay ? 1 : 0.8;
      pay(cards.find(({ spec }) => spec.id === EVERYDAY)!, day, Math.round(unpaidPurchases * share) + interestDue + (planned ? PURCHASE_INTEREST_CENTS : 0), "purchases");
      interestDue = 0;
    }
    for (const card of cards) {
      card.accrued += (card.cents + card.accrued) * card.spec.apr / 36500;
      if (card.spec.closeDay !== dayOfMonth) continue;
      const interest = Math.round(card.accrued);
      card.accrued = 0;
      if (interest > 0) {
        card.cents += interest;
        add(`${card.spec.id}-${toDate(day)}-interest`, card.spec.id, day, interest, "INTEREST CHARGE", { primary: "BANK_FEES", detailed: "BANK_FEES_INTEREST_CHARGE" });
      }
      card.statement = { day, cents: card.cents };
    }
    if (day === planDay) interestDue = cards.reduce((sum, card) => sum + Math.round(card.accrued), 0);
    byDay.set(day, cards.map(({ cents, statement }) => ({ cents, statement })));
  }

  // The first due day after a statement closed.
  const dueAfter = (closed: number, dueDay: number) => { let day = closed + 1; while (new Date(day * DAY_MS).getUTCDate() !== dueDay) day++; return toDate(day); };
  const cardsAt = (date: string): Card[] => {
    const states = byDay.get(toDay(date));
    if (!states) throw new Error(`The demo has no activity on ${date}.`);
    return SPECS.map((spec, index) => {
      const { cents, statement } = states[index];
      const dueOn = statement && dueAfter(statement.day, spec.dueDay);
      return { id: spec.id, name: spec.name, mask: spec.mask, balance: cents / 100, creditLimit: spec.creditLimit, currency: "USD",
        minimumPayment: cents > 0 ? spec.minimumCents / 100 : 0, dueDate: cents > 0 ? dueOn : null, aprs: spec.aprs(cents / 100),
        statement: statement && { closedOn: toDate(statement.day), balance: statement.cents / 100, dueOn, paidSince: null, interestCharged: null } };
    });
  };
  return { transactions, planSavedOn: toDate(planDay), cardsAt };
}
