import { NextResponse } from "next/server";
import { performSignIn } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const formData = await request.formData();
  const result = await performSignIn(formData);
  if (result.redirectTo) {
    return NextResponse.json(result, { status: 200 });
  }
  const status = result.error ? 400 : 200;
  return NextResponse.json(result, { status });
}
