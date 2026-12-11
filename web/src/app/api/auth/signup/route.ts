import { NextResponse } from "next/server";
import { performSignUp } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const formData = await request.formData();
  const result = await performSignUp(formData, request.headers.get("origin"));
  const status = result.error ? 400 : 200;
  return NextResponse.json(result, { status });
}
