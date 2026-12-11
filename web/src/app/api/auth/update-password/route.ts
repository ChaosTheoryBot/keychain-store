import { NextResponse } from "next/server";
import { performPasswordUpdate } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const formData = await request.formData();
  const result = await performPasswordUpdate(formData);
  const status = result.error ? 400 : 200;
  return NextResponse.json(result, { status });
}
