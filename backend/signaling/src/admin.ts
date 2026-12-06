import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { query } from "./db/pool.js";
import { normalizePhone } from "./auth/phone.js";
import type { UsageMeter } from "./usage/meter.js";

const bodySchema = z.object({
  phone: z.string().min(6),
  plan: z.enum(["free", "premium"]),
  /** Days of premium from now; leave out for premium with no end date. */
  days: z.number().int().positive().max(3650).optional(),
});

function keyMatches(given: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(config.adminApiKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Set a person's plan by phone number. Payment will call this once it exists; until then you do. */
export function adminRouter(meter: UsageMeter): Router {
  const r = Router();
  r.get("/requests", async (req: Request, res: Response) => {
    if (config.adminApiKey.length < 24 || !keyMatches(req.header("x-admin-key") ?? "")) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const result = await query(
      `SELECT u.phone_e164 AS phone, u.display_name AS name, p.requested_at AS "requestedAt"
       FROM plan_requests p JOIN users u ON u.id::text = p.user_id ORDER BY p.requested_at`,
    );
    res.json({ requests: result.rows });
  });

  r.post("/plan", async (req: Request, res: Response) => {
    if (config.adminApiKey.length < 24 || !keyMatches(req.header("x-admin-key") ?? "")) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "phone, plan (free|premium) and optional days are required" });
      return;
    }
    let phone: string;
    try {
      phone = normalizePhone(parsed.data.phone);
    } catch {
      res.status(400).json({ error: "invalid phone number" });
      return;
    }
    const { plan, days } = parsed.data;
    const until = plan === "premium" && days ? new Date(Date.now() + days * 86_400_000) : null;
    const result = await query<{ id: string }>(
      `UPDATE users SET plan = $1, plan_until = $2 WHERE phone_e164 = $3 RETURNING id`,
      [plan, until, phone],
    );
    const user = result.rows[0];
    if (!user) {
      res.status(404).json({ error: "no user with that number" });
      return;
    }
    await query(`DELETE FROM plan_requests WHERE user_id = $1`, [user.id]);
    meter.setPremiumUntil(user.id, plan === "free" ? 0 : until ? until.getTime() : Infinity);
    res.json({ ok: true, plan, planUntil: until });
  });
  return r;
}
