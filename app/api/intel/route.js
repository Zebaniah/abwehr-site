import { NextResponse } from "next/server";
import { requireSession } from "../../../lib/auth";
import { getIntelSnapshot } from "../../../lib/intel-feed";

export const dynamic = "force-dynamic";

export async function GET() {
  await requireSession();
  return NextResponse.json(getIntelSnapshot(), {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
