import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { PM_AMM_PROGRAM_ID } from "@shield/sdk";

const app = new Hono();
const startedAt = Date.now();

app.get("/health", (c) =>
  c.json({ ok: true, uptimeSecs: Math.round((Date.now() - startedAt) / 1000), pmAmm: PM_AMM_PROGRAM_ID }),
);

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`keeper listening on :${port}`);
