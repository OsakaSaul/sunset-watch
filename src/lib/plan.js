// Plans (row 6169, Saul's prices 2026-12-21 13:59 JST). Free / Pro / Team, and a one-off exit-plan pack per company.
// Prices live in Stripe and on scriptsold.com/pricing only; everything else names the plan, never a price.
// A subscriber's plan is subscribers.plan, kept up to date by the Stripe webhook (src/api/billing.js). A Team owner's
// members (team_members, up to 4 addresses besides the owner) get the Team limits while the owner's plan is active.

export const PLAN_NAMES = { free: 'Free', pro: 'Pro', team: 'Team' };

export const PLAN_LIMITS = {
  free: { watchedProjects: 1, watchedCompanies: 3, savedProjects: 25, recheckHours: 168, webhook: false, exitPack: false, privateFixit: false, seats: 1 },
  pro: { watchedProjects: 10, watchedCompanies: 50, savedProjects: 100, recheckHours: 24, webhook: true, exitPack: true, privateFixit: true, seats: 1 },
  team: { watchedProjects: 50, watchedCompanies: 200, savedProjects: 300, recheckHours: 24, webhook: true, exitPack: true, privateFixit: true, seats: 5 },
};

// Live price ids (Stripe account acct_1T1QRQGtJvMqFsfx, created 2026-12-21 for row 6169). An env var of the same name
// overrides one, for a test mode deploy.
export const PRICE_IDS = {
  pro_monthly: 'price_1UoykEGtJvMqFsfxO9s1kOtW',
  pro_annual: 'price_1UoykHGtJvMqFsfx5hpdD6Zu',
  team_monthly: 'price_1UoykJGtJvMqFsfxfT2zL1k3',
  team_annual: 'price_1UoykPGtJvMqFsfxOaLhnu8M',
  exit_pack: 'price_1UoykMGtJvMqFsfx2zh8ozaG',
  whole_fix: 'price_1UrlUFGtJvMqFsfxLV34jzkU',   // row 7292: one time, the whole change in one project and a year of Pro
};
export const priceId = (env, key) => (env && env[`PRICE_${key.toUpperCase()}`]) || PRICE_IDS[key];

// Rows 7292 and 7306: what a whole fix is sold for, by the name of its page, and the ways out a buyer can choose (kit.js of that page).
export const FIXES = {
  __proto__: null,   // looked up with a piece of an address
  'google-custom-search': { name: 'Google Custom Search', ways: ['agent', 'brave', 'searxng', 'serpapi'], choose: 'Choose where the search goes first.' },
  'openai-tts-whisper': { name: 'OpenAI speech and transcription', ways: ['chat', 'realtime', 'elevenlabs', 'own'].flatMap((s) => ['openai', 'groq', 'own'].map((h) => `${s}.${h}`)), choose: 'Choose where speech and transcription go first.' },
  'firebase-dynamic-links': { name: 'Firebase Dynamic Links', ways: ['own'], choose: 'Open the page again and press the button there.' },   // row 7308
  'gemini-flash-vertex': { name: 'Gemini on Google Cloud', ways: ['hydrogen', 'flash38', 'hydrogen.sure', 'flash38.sure'], choose: 'Choose the next model first.' },   // row 7309
  'openai-gpt-image-2': { name: 'OpenAI image models', ways: ['flare', 'sunburst'], choose: 'Choose one of the two new models first.' },   // row 7310
  'gpt-4o': { name: 'OpenAI gpt-4o and gpt-4.1', ways: ['luna', 'sol'], choose: 'Choose the next model first.' },   // row 7307
};

/** The plan a Stripe price stands for, or null. */
export function planForPrice(env, id) {
  for (const key of ['pro_monthly', 'pro_annual', 'team_monthly', 'team_annual']) if (priceId(env, key) === id) {
    const [plan, cycle] = key.split('_');
    return { plan, cycle };
  }
  return null;
}

// Stripe subscription states that keep the plan. past_due keeps it while Stripe retries the card.
export const ACTIVE_STATES = new Set(['active', 'trialing', 'past_due']);

export const limitsOf = (plan) => PLAN_LIMITS[plan] || PLAN_LIMITS.free;

/** Row 7292: until when a whole-fix payment made with this email carries Pro, or null. The email of an account is confirmed. */
export async function fixProUntil(ctx, email) {
  const r = await ctx.db.prepare('SELECT max(pro_until) AS until FROM fix_purchases WHERE email = ? AND paid_at IS NOT NULL AND pro_until > ?').bind(String(email || '').toLowerCase(), new Date(ctx.now()).toISOString()).first();
  return r?.until || null;
}

/** The plan in force for this subscriber row: their own, Team through a team they were added to, or the year of Pro of a whole fix. */
export async function planOf(ctx, sub) {
  if (!sub) return 'free';
  const own = PLAN_LIMITS[sub.plan] && sub.plan !== 'free' ? sub.plan : 'free';
  if (own !== 'free') return own;
  const team = await ctx.db.prepare("SELECT s.id FROM team_members m JOIN subscribers s ON s.id = m.owner_id AND s.plan = 'team' WHERE m.email = ? LIMIT 1").bind(String(sub.email || '').toLowerCase()).first();
  if (team) return 'team';
  return await fixProUntil(ctx, sub.email) ? 'pro' : 'free';
}

/** The plan in force for the owner of a subscriber id. */
export async function planOfId(ctx, id) {
  const sub = await ctx.db.prepare('SELECT * FROM subscribers WHERE id = ?').bind(Number(id)).first();
  return planOf(ctx, sub);
}

/** The body of a 403 that a page shows next to the control that was refused, with its upgrade button. */
export function upgradeError(message, need = 'pro') {
  return { error: message, upgrade: { plan: need, name: PLAN_NAMES[need], pricing: 'https://scriptsold.com/pricing' } };
}

// SQL: true when subscriber row s has a paid plan, its own or through a team. For the recheck job.
export const PAID_SQL = "(s.plan IN ('pro', 'team') OR EXISTS (SELECT 1 FROM team_members m JOIN subscribers o ON o.id = m.owner_id AND o.plan = 'team' WHERE m.email = s.email) OR EXISTS (SELECT 1 FROM fix_purchases f WHERE f.email = s.email AND f.paid_at IS NOT NULL AND f.pro_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))";

// Watched-project buckets: companies (and games) are counted apart from repositories, websites and dependency files.
export const COMPANY_KINDS = ['vendor', 'game'];
export const isCompanyKind = (kind) => COMPANY_KINDS.includes(kind);

/** The watch limit for this kind of project on this plan, and the words for it. */
export function watchLimit(plan, kind) {
  const l = limitsOf(plan);
  return isCompanyKind(kind)
    ? { max: l.watchedCompanies, what: `${l.watchedCompanies} watched ${l.watchedCompanies === 1 ? 'company' : 'companies'}`, need: plan === 'pro' ? 'team' : 'pro' }
    : { max: l.watchedProjects, what: `${l.watchedProjects} watched ${l.watchedProjects === 1 ? 'project' : 'projects'}`, need: plan === 'pro' ? 'team' : 'pro' };
}
