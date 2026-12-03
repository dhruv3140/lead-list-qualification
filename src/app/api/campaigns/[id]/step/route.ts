import { NextResponse } from "next/server";
import { approve, step, summary } from "@/lib/pipeline";

export const maxDuration = 60;
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    if (body?.action === "approve") await approve(id);
    const result = await step(id);
    return NextResponse.json({ ...result, summary: await summary(id) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Step failed." }, { status: 500 });
  }
}
