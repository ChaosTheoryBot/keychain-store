import { NextResponse } from "next/server";
import { performSignUp } from "@/lib/auth/service";
import {
  evaluateCheckoutRateLimit,
  recordCheckoutAttempt,
} from "@/lib/checkout/rate-limit";

export const dynamic = "force-dynamic";

function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip");
}

export async function POST(request: Request) {
  const ip = clientIp(request) ?? "unknown";
  const key = `signup:ip:${ip}`;
  const rateOpts = { windowMs: 60_000, maxAttempts: 8 };
  const decision = evaluateCheckoutRateLimit(key, Date.now(), rateOpts);
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error: "Too many sign-up attempts. Please wait and try again.",
        code: "rate_limited",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.ceil(decision.retryAfterMs / 1000)),
        },
      },
    );
  }
  recordCheckoutAttempt(key, Date.now(), { windowMs: rateOpts.windowMs });

  const formData = await request.formData();
  const result = await performSignUp(formData, request.headers.get("origin"));
  const status = result.error ? 400 : 200;
  return NextResponse.json(result, { status });
}
