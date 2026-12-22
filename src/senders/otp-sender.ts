import { Logger } from "@nestjs/common";

/** How a code reaches a person. Swap implementations without touching auth logic. */
export interface OtpSender {
  send(to: string, kind: "phone" | "email", code: string, ttlSeconds: number): Promise<void>;
}

export const OTP_SENDER = Symbol("OTP_SENDER");

/** Development only: prints the code to the server log. */
export class ConsoleSender implements OtpSender {
  private readonly log = new Logger("ConsoleSender");
  async send(to: string, kind: "phone" | "email", code: string, ttlSeconds: number) {
    this.log.log(`[dev] ${kind} ${to}: your code is ${code} (valid ${Math.round(ttlSeconds / 60)} min)`);
  }
}

/**
 * Posts { to, channel, message } to a webhook. Point it at your SMS or email
 * gateway (Termii, Twilio, SES, a queue worker) without changing this service.
 */
export class WebhookSender implements OtpSender {
  constructor(private readonly url: string, private readonly timeoutMs = 5000) {}

  async send(to: string, kind: "phone" | "email", code: string, ttlSeconds: number) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to, channel: kind === "phone" ? "sms" : "email", message: `Your code is ${code}. It expires in ${Math.round(ttlSeconds / 60)} minutes. Never share it.` }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`OTP webhook answered ${res.status}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
