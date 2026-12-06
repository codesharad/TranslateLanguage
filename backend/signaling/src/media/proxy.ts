/**
 * Node media gateway: clients open ws://signaling/v1/media and we proxy
 * binary PCM + JSON control to the Python orchestrator (Silero + STT/MT/TTS).
 * One public host, ML stays in Python.
 *
 * This is also where cost is controlled: only someone on a live call may open a stream,
 * the number of streams is capped, and microphone audio stops being forwarded once a
 * usage limit is reached. The socket stays open so the other person's translations still arrive.
 */
import { WebSocket, type RawData } from "ws";
import type { Blocked, UsageMeter } from "../usage/meter.js";

const HEADER_BYTES = 8;
const BYTES_PER_MS = 32; // 16 kHz, 16-bit, mono

const MESSAGES: Record<Blocked | "busy" | "not_on_call" | "unavailable", string> = {
  user_day: "You have used today's free translation minutes. Please try again tomorrow.",
  user_month: "You have used this month's free translation minutes.",
  service_month: "Free translation is used up for this month. Please try again next month.",
  service_day: "Free translation is very busy today. Please try again tomorrow.",
  reserve: "Free translation is limited to new users for the rest of this month. Please try again next month.",
  busy: "All translation lines are busy. Please try again in a few minutes.",
  not_on_call: "Translation is only available during a call.",
  unavailable: "Translation is temporarily unavailable.",
};

export interface MediaGate {
  orchestratorUrl: string;
  meter: UsageMeter;
  /** Most streams open at once (two per call). 0 means no cap. */
  maxStreams: number;
  isOnCall(callId: string, userId: string): boolean;
}

export function createMediaProxy(gate: MediaGate): (client: WebSocket) => void {
  const streams = new Map<string, WebSocket>();

  return (client: WebSocket): void => {
    let upstream: WebSocket | null = null;
    let userId = "";
    let key = "";
    let starting = false;
    let blocked = false;
    const pending: (Buffer | string)[] = [];

    const refuse = (code: keyof typeof MESSAGES): void => {
      if (client.readyState !== WebSocket.OPEN) return;
      client.send(JSON.stringify({ type: "error", code: "quota", reason: code, message: MESSAGES[code] }));
    };

    const forward = (frame: Buffer | string): void => {
      if (typeof frame !== "string") {
        if (blocked) return;
        const reason = gate.meter.check(userId);
        if (reason) {
          blocked = true;
          console.log(`[usage] ${userId.slice(0, 8)} blocked: ${reason}`);
          refuse(reason);
          return;
        }
        gate.meter.addAudio(userId, Math.max(0, frame.length - HEADER_BYTES) / BYTES_PER_MS);
      }
      upstream?.send(frame);
    };

    const flushPending = (): void => {
      if (upstream?.readyState !== WebSocket.OPEN) return;
      for (const frame of pending.splice(0)) forward(frame);
    };

    const countSpokenText = (data: RawData, isBinary: boolean): void => {
      if (isBinary) return;
      try {
        const message = JSON.parse(data.toString());
        if (message.type === "subtitle_remote" && message.is_final) {
          gate.meter.addSpokenText(userId, String(message.text ?? "").length);
        }
      } catch {
        /* not JSON */
      }
    };

    const connect = (): void => {
      upstream = new WebSocket(gate.orchestratorUrl);
      upstream.on("open", flushPending);
      upstream.on("message", (data, isBinary) => {
        countSpokenText(data, isBinary);
        if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
      });
      upstream.on("close", (code, reason) => {
        if (client.readyState !== WebSocket.OPEN) return;
        // 1005 and 1006 may not be sent in a close frame.
        client.close(code === 1005 || code === 1006 ? 1011 : code, reason.toString());
      });
      upstream.on("error", () => {
        if (client.readyState === WebSocket.OPEN) client.close(1011, "orchestrator");
      });
    };

    /** The first message names the call and the speaker; both are checked before any cost. */
    const start = async (raw: string): Promise<void> => {
      let callId = "";
      try {
        const message = JSON.parse(raw);
        if (message.type === "session.start") {
          callId = String(message.call_id ?? "");
          userId = String(message.peer_id ?? "");
        }
      } catch {
        /* handled below */
      }
      if (!callId || !userId || !gate.isOnCall(callId, userId)) {
        refuse("not_on_call");
        client.close(4403, "not_on_call");
        return;
      }
      key = `${callId}|${userId}`;
      const previous = streams.get(key);
      if (!previous && gate.maxStreams > 0 && streams.size >= gate.maxStreams) {
        refuse("busy");
        client.close(4429, "busy");
        return;
      }
      streams.set(key, client);
      previous?.close(4001, "replaced");
      try {
        await gate.meter.open(userId);
      } catch (err) {
        // Without the usage record there is no way to limit cost, so do not start.
        console.error("[usage] cannot read usage", err);
        refuse("unavailable");
        client.close(1011, "usage");
        return;
      }
      if (client.readyState !== WebSocket.OPEN) return;
      const reason = gate.meter.check(userId);
      if (reason) {
        blocked = true;
        console.log(`[usage] ${userId.slice(0, 8)} blocked: ${reason}`);
        refuse(reason);
      }
      connect();
    };

    client.on("message", (data, isBinary) => {
      const frame = isBinary ? (data as Buffer) : data.toString();
      if (!starting) {
        starting = true;
        pending.push(frame);
        void start(typeof frame === "string" ? frame : "");
        return;
      }
      if (upstream?.readyState === WebSocket.OPEN) forward(frame);
      else if (pending.length < 500) pending.push(frame); // about 10 s of audio
    });
    client.on("close", () => {
      if (key && streams.get(key) === client) streams.delete(key);
      if (upstream && upstream.readyState <= WebSocket.OPEN) upstream.close();
      void gate.meter.flush();
    });
  };
}
