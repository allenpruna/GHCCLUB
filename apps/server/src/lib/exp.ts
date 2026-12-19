import { q, withTx } from "./db.js";
import { levelForExp, EXP_REWARDS, classMultiplier } from "./config.js";

/** Normalize for duplicate detection: trim, collapse whitespace, case-fold. */
export const normalizeContent = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export interface ExpResult { exp: number; level: number; leveledUp: boolean; awarded: number; unlocked: string[] }

/**
 * Award EXP exactly once per dedupeKey (unique constraint = idempotency).
 * Runs in a transaction; unlocks any channels whose threshold is now met.
 */
export async function awardExp(userId: string, amount: number, reason: string, dedupeKey: string,
  opts: { channelId?: string; messageId?: string } = {}): Promise<ExpResult> {
  return withTx(async (c) => {
    const ins = await c.query(
      `INSERT INTO experience_transactions(user_id,amount,reason,dedupe_key,channel_id,message_id)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [userId, amount, reason, dedupeKey, opts.channelId ?? null, opts.messageId ?? null]);
    const cur = await c.query<{ exp: number; level: number }>(`SELECT exp,level FROM users WHERE id=$1 FOR UPDATE`, [userId]);
    const before = cur.rows[0];
    if (!ins.rows[0] || amount <= 0) return { exp: before.exp, level: before.level, leveledUp: false, awarded: 0, unlocked: [] };
    const mult = classMultiplier(before.exp ?? 0);
    const adjAmount = Math.floor(amount * mult);
    const newExp = before.exp + adjAmount;
    const lvl = levelForExp(newExp);
    await c.query(`UPDATE users SET exp=$2, level=$3, updated_at=now() WHERE id=$1`, [userId, newExp, lvl.level]);
    const unlocked: string[] = [];
    const ch = await c.query<{ id: string }>(
      `INSERT INTO channel_memberships(user_id,channel_id) SELECT $1,id FROM channels WHERE required_exp<=$2
       ON CONFLICT DO NOTHING RETURNING channel_id`, [userId, newExp]);
    for (const r of (ch.rows as any[])) unlocked.push(r.channel_id);
    return { exp: newExp, level: lvl.level, leveledUp: lvl.level > before.level, awarded: adjAmount, unlocked };
  });
}

export async function userHasChannel(userId: string, channelId: string): Promise<boolean> {
  const { rows } = await q(`SELECT role FROM users WHERE id=$1`, [userId]);
  if (rows[0]?.role === 'hunter' || rows[0]?.role === 'creator' || rows[0]?.role === 'admin' || rows[0]?.role === 'moderator') return true;
  const r = await q(`SELECT 1 FROM channel_memberships WHERE user_id=$1 AND channel_id=$2`, [userId, channelId]);
  return r.rows.length > 0;
}

export async function getChannelsForUser(userId: string) {
  const { rows } = await q(
    `SELECT c.id,c.display_name,c.description,c.required_exp,c.sort_order,
            (m.user_id IS NOT NULL) AS unlocked
     FROM channels c LEFT JOIN channel_memberships m ON m.channel_id=c.id AND m.user_id=$1
     ORDER BY c.sort_order ASC`, [userId]);
  return rows;
}

export async function userExp(userId: string): Promise<{ exp: number; username: string } | null> {
  const { rows } = await q<{ exp: number; username: string }>(`SELECT exp,username FROM users WHERE id=$1`, [userId]);
  return rows[0] ?? null;
}

export const rewards = EXP_REWARDS;
