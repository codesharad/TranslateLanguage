import { Router, type Request, type Response } from "express";
import { requireAuth, type AuthedRequest } from "../auth/routes.js";
import { query } from "../db/pool.js";
import type { UsageMeter } from "./meter.js";

const minutes = (ms: number) => Math.round((ms / 60_000) * 10) / 10;

/** What the signed-in person has used, and a way to ask for the premium plan. */
export function usageRouter(meter: UsageMeter): Router {
  const r = Router();

  r.get("/", requireAuth, async (req: Request, res: Response) => {
    const userId = (req as AuthedRequest).user.sub;
    try {
      await meter.open(userId);
    } catch {
      res.status(503).json({ error: "Usage is temporarily unavailable." });
      return;
    }
    const s = meter.snapshot(userId);
    const asked = await query(`SELECT 1 FROM plan_requests WHERE user_id = $1`, [userId]);
    res.json({
      plan: s.plan,
      dayUsedMin: minutes(s.dayUsedMs),
      dayLimitMin: minutes(s.dayLimitMs),
      monthUsedMin: minutes(s.monthUsedMs),
      monthLimitMin: minutes(s.monthLimitMs),
      premiumRequested: asked.rows.length > 0,
    });
  });

  // No payment yet: this records interest so you can see who wants premium and set their plan.
  r.post("/premium-request", requireAuth, async (req: Request, res: Response) => {
    const userId = (req as AuthedRequest).user.sub;
    await query(
      `INSERT INTO plan_requests (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );
    res.json({ ok: true });
  });

  return r;
}
