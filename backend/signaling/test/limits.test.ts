// Run: npx tsx --test test/limits.test.ts
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { createMediaProxy } from "../src/media/proxy.js";
import { UsageMeter, type Limits, type UsageStore } from "../src/usage/meter.js";

const NO_LIMITS: Limits = {
  userDailyMs: 0,
  userMonthlyMs: 0,
  premiumDailyMs: 0,
  premiumMonthlyMs: 0,
  serviceMonthlyMs: 0,
  serviceMonthlyChars: 0,
  budgetUsd: 0,
  serviceDailyUsd: 0,
  newUserReserve: 0,
  welcomeMs: 0,
  sttUsdPerHour: 3_600_000, // one dollar for every millisecond of audio, to keep the sums small
  spokenUsdPerMChars: 0,
};
const frame = () => Buffer.alloc(8 + 640); // 20 ms of audio
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function memoryStore() {
  const premium = new Map<string, number>();
  const rows = new Map<string, { ms: number; chars: number }>();
  const store: UsageStore = {
    async load(userId, day) {
      const total = {
        userDayMs: 0,
        userMonthMs: 0,
        userLifetimeMs: 0,
        premiumUntilMs: premium.get(userId) ?? 0,
        serviceMonthMs: 0,
        serviceMonthChars: 0,
        serviceDayMs: 0,
        serviceDayChars: 0,
      };
      for (const [key, row] of rows) {
        const [id, when] = key.split("|");
        if (id === userId) total.userLifetimeMs += row.ms;
        if (when.slice(0, 7) !== day.slice(0, 7)) continue;
        total.serviceMonthMs += row.ms;
        total.serviceMonthChars += row.chars;
        if (when === day) {
          total.serviceDayMs += row.ms;
          total.serviceDayChars += row.chars;
        }
        if (id === userId) {
          total.userMonthMs += row.ms;
          if (when === day) total.userDayMs += row.ms;
        }
      }
      return total;
    },
    async add(userId, day, ms, chars) {
      const row = rows.get(`${userId}|${day}`) ?? { ms: 0, chars: 0 };
      rows.set(`${userId}|${day}`, { ms: row.ms + ms, chars: row.chars + chars });
    },
  };
  return { rows, store, premium };
}

async function listen(onConnection: (ws: WebSocket) => void) {
  const server = new WebSocketServer({ port: 0 });
  server.on("connection", onConnection);
  await new Promise((resolve) => server.once("listening", resolve));
  return { server, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function setup(limits: Partial<Limits>, maxStreams = 0, store = memoryStore()) {
  const received = { audio: 0, text: [] as string[] };
  const upstream = await listen((ws) => {
    ws.on("message", (data, isBinary) => {
      if (isBinary) received.audio += 1;
      else {
        received.text.push(data.toString());
        if (data.toString().includes('"say"')) {
          ws.send(JSON.stringify({ type: "subtitle_remote", is_final: true, text: "x".repeat(30) }));
        }
      }
    });
  });
  const meter = new UsageMeter({ ...NO_LIMITS, ...limits }, store.store);
  const proxy = createMediaProxy({
    orchestratorUrl: upstream.url,
    meter,
    maxStreams,
    isOnCall: (callId, userId) => callId === "call" && userId.startsWith("user"),
  });
  const gateway = await listen(proxy);
  const sockets: WebSocket[] = [];

  async function join(userId: string, callId = "call") {
    const ws = new WebSocket(gateway.url);
    sockets.push(ws);
    const messages: { type: string; reason?: string }[] = [];
    const closed = { code: 0 };
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));
    ws.on("close", (code) => (closed.code = code));
    await new Promise((resolve) => ws.once("open", resolve));
    ws.send(JSON.stringify({ type: "session.start", call_id: callId, peer_id: userId }));
    await sleep(80);
    return { ws, messages, closed };
  }

  async function stop() {
    for (const ws of sockets) ws.close();
    await sleep(80);
    gateway.server.close();
    upstream.server.close();
  }

  return { join, stop, received, meter, store };
}

test("a user's daily limit stops their audio but keeps the socket open", async () => {
  const t = await setup({ userDailyMs: 100 }); // five frames
  const a = await t.join("user-a");
  for (let i = 0; i < 20; i += 1) a.ws.send(frame());
  a.ws.send(JSON.stringify({ type: "ping" }));
  await sleep(120);
  assert.equal(t.received.audio, 5);
  assert.deepEqual(a.messages.map((m) => m.reason), ["user_day"]);
  assert.equal(a.ws.readyState, WebSocket.OPEN);
  assert.ok(t.received.text.some((m) => m.includes("ping")), "pings still reach the server");
  const b = await t.join("user-b");
  b.ws.send(frame());
  await sleep(80);
  assert.equal(t.received.audio, 6, "another user is not affected");
  await t.stop();
});

test("usage is saved and still counts after a restart", async () => {
  const store = memoryStore();
  const first = await setup({ userDailyMs: 100 }, 0, store);
  const a = await first.join("user-a");
  for (let i = 0; i < 5; i += 1) a.ws.send(frame());
  await sleep(80);
  await first.stop();
  assert.equal([...store.rows.values()][0].ms, 100);

  const second = await setup({ userDailyMs: 100 }, 0, store);
  const again = await second.join("user-a");
  again.ws.send(frame());
  await sleep(80);
  assert.equal(second.received.audio, 0);
  assert.equal(again.messages[0]?.reason, "user_day");
  await second.stop();
});

test("the service limit blocks everyone, from audio or from spoken characters", async () => {
  const minutes = await setup({ serviceMonthlyMs: 40 });
  const a = await minutes.join("user-a");
  for (let i = 0; i < 4; i += 1) a.ws.send(frame());
  await sleep(80);
  const b = await minutes.join("user-b");
  b.ws.send(frame());
  await sleep(80);
  assert.equal(minutes.received.audio, 2);
  assert.equal(b.messages[0]?.reason, "service_month");
  await minutes.stop();

  const chars = await setup({ serviceMonthlyChars: 50 });
  const c = await chars.join("user-c");
  c.ws.send(JSON.stringify({ type: "say" }));
  c.ws.send(JSON.stringify({ type: "say" }));
  await sleep(80);
  c.ws.send(frame());
  await sleep(80);
  assert.equal(chars.received.audio, 0);
  assert.ok(c.messages.some((m) => m.reason === "service_month"));
  await chars.stop();
});

test("only people on the call get a stream, and streams are capped", async () => {
  const t = await setup({}, 1);
  const stranger = await t.join("user-a", "made-up-call");
  assert.equal(stranger.closed.code, 4403);
  const a = await t.join("user-a");
  const b = await t.join("user-b");
  assert.equal(b.closed.code, 4429);
  const again = await t.join("user-a"); // the same phone reconnecting replaces its stream
  assert.equal(a.closed.code, 4001);
  assert.equal(again.ws.readyState, WebSocket.OPEN);
  await t.stop();
});

test("daily and monthly counters reset on a new day and month", async () => {
  let now = new Date("2026-12-30T23:00:00Z");
  const meter = new UsageMeter({ ...NO_LIMITS, userDailyMs: 100, userMonthlyMs: 150 }, memoryStore().store, () => now);
  await meter.open("u");
  meter.addAudio("u", 100);
  assert.equal(meter.check("u"), "user_day");
  now = new Date("2026-12-31T00:01:00Z");
  assert.equal(meter.check("u"), null);
  meter.addAudio("u", 60);
  assert.equal(meter.check("u"), "user_month");
  now = new Date("2027-01-01T00:01:00Z");
  assert.equal(meter.check("u"), null);
});

test("the dollar budget stops everyone once the estimated spend reaches it", async () => {
  const meter = new UsageMeter({ ...NO_LIMITS, budgetUsd: 100 }, memoryStore().store);
  await meter.open("u");
  meter.addAudio("u", 99);
  assert.equal(meter.check("u"), null);
  meter.addAudio("u", 1);
  assert.equal(meter.check("u"), "service_month");
  assert.equal(meter.monthSpendUsd(), 100);
});

test("the daily ceiling pauses free calls for the day and lifts the next day", async () => {
  let now = new Date("2026-12-10T10:00:00Z");
  const meter = new UsageMeter({ ...NO_LIMITS, budgetUsd: 1000, serviceDailyUsd: 50 }, memoryStore().store, () => now);
  await meter.open("u");
  meter.addAudio("u", 50);
  assert.equal(meter.check("u"), "service_day");
  now = new Date("2026-12-11T10:00:00Z");
  assert.equal(meter.check("u"), null);
});

test("the last part of the budget is kept for people on their first free minutes", async () => {
  const { store } = memoryStore();
  await store.add("veteran", "2026-12-01", 50, 0);
  const meter = new UsageMeter(
    { ...NO_LIMITS, budgetUsd: 100, newUserReserve: 0.3, welcomeMs: 40 },
    store,
    () => new Date("2026-12-10T10:00:00Z"),
  );
  await meter.open("veteran");
  await meter.open("newcomer");
  assert.equal(meter.check("veteran"), null, "the reserve starts at 70, spend is 50");
  meter.addAudio("newcomer", 20); // spend 70, newcomer has used 20 of 40 welcome ms
  assert.equal(meter.check("veteran"), "reserve");
  assert.equal(meter.check("newcomer"), null);
  meter.addAudio("newcomer", 20); // newcomer reaches the welcome allowance
  assert.equal(meter.check("newcomer"), "reserve");
  meter.addAudio("newcomer", 20); // spend reaches the budget
  assert.equal(meter.check("newcomer"), "service_month");
});

test("premium members get their own limits and skip the free-call budget", async () => {
  const { store, premium } = memoryStore();
  premium.set("paid", Infinity);
  const meter = new UsageMeter(
    { ...NO_LIMITS, userDailyMs: 10, premiumDailyMs: 100, budgetUsd: 50, serviceDailyUsd: 50 },
    store,
    () => new Date("2026-12-10T10:00:00Z"),
  );
  await meter.open("paid");
  await meter.open("free");
  meter.addAudio("paid", 60); // the free budget (50) is already passed
  assert.equal(meter.check("free"), "service_month");
  assert.equal(meter.check("paid"), null);
  assert.ok(meter.isPremium("paid"));
  meter.addAudio("paid", 40);
  assert.equal(meter.check("paid"), "user_day", "the premium daily limit still applies");
});

test("premium ends on its date and can be switched on or off while running", async () => {
  let now = new Date("2026-12-10T10:00:00Z");
  const { store, premium } = memoryStore();
  premium.set("p", new Date("2026-12-11T00:00:00Z").getTime());
  const meter = new UsageMeter({ ...NO_LIMITS, userDailyMs: 10, premiumDailyMs: 100 }, store, () => now);
  await meter.open("p");
  meter.addAudio("p", 50);
  assert.equal(meter.check("p"), null);
  now = new Date("2026-12-11T01:00:00Z");
  meter.addAudio("p", 20);
  assert.equal(meter.check("p"), "user_day", "back on the free limit after the end date");
  meter.setPremiumUntil("p", Infinity);
  assert.equal(meter.check("p"), null);
  meter.setPremiumUntil("p", 0);
  assert.equal(meter.check("p"), "user_day");
});
