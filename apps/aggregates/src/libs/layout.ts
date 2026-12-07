export type PrefixCount = { count: number; prefix: Buffer };

export type LayoutDecision = {
  prefix: Buffer | null;
  score: number;
  status: 'ambiguous' | 'decided';
};

export const HOLDERS_LOCK = 4_120_001;
export const MIN_EVENTS = 10;
export const MIN_SCORE = 0.5;
export const MIN_ACCOUNTS = 3;
export const MIN_SHARE = 0.7;
export const DOMINANCE = 2;

const ambiguous = (score: number): LayoutDecision => ({
  prefix: null,
  score,
  status: 'ambiguous',
});

const lead = (counts: PrefixCount[]) => {
  const sorted = [...counts].sort((a, b) => b.count - a.count);

  return { best: sorted[0], second: sorted[1] };
};

const dominant = (best: PrefixCount, second?: PrefixCount) =>
  !second || best.count >= second.count * DOMINANCE;

export const decideFromEvents = (
  counts: PrefixCount[],
  total: number,
): LayoutDecision => {
  if (!counts.length || total <= 0) return ambiguous(0);

  const { best, second } = lead(counts);
  const score = best.count / total;

  if (score >= MIN_SCORE && dominant(best, second)) {
    return { prefix: best.prefix, score, status: 'decided' };
  }

  return ambiguous(score);
};

export const decideFromAccounts = (
  counts: PrefixCount[],
  total: number,
): LayoutDecision => {
  if (!counts.length || total <= 0) return ambiguous(0);

  const { best, second } = lead(counts);
  const score = best.count / total;

  if (
    best.count >= MIN_ACCOUNTS &&
    score >= MIN_SHARE &&
    dominant(best, second)
  ) {
    return { prefix: best.prefix, score, status: 'decided' };
  }

  return ambiguous(score);
};

export const decideLayout = (input: {
  accounts: PrefixCount[];
  accountTotal: number;
  events: PrefixCount[];
  eventTotal: number;
}): LayoutDecision =>
  input.eventTotal >= MIN_EVENTS
    ? decideFromEvents(input.events, input.eventTotal)
    : decideFromAccounts(input.accounts, input.accountTotal);

export const sameLayout = (
  previous: { key_prefix: Buffer | null; status: string } | undefined,
  next: LayoutDecision,
): boolean => {
  if (!previous || previous.status !== next.status) return false;

  if (previous.key_prefix === null || next.prefix === null) {
    return previous.key_prefix === next.prefix;
  }

  return previous.key_prefix.equals(next.prefix);
};

export const keepDecided = (
  previous:
    | { key_prefix: Buffer | null; score: number | string; status: string }
    | undefined,
  next: LayoutDecision,
): LayoutDecision => {
  if (
    previous?.status === 'decided' &&
    previous.key_prefix &&
    next.status === 'ambiguous'
  ) {
    return {
      prefix: previous.key_prefix,
      score: Number(previous.score),
      status: 'decided',
    };
  }

  return next;
};
