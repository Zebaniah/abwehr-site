import { NextResponse } from "next/server.js";
import { requireApiSession } from "../../../lib/auth.js";
import { getIntelSnapshot } from "../../../lib/intel-feed.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireApiSession("view_intel");
  if (response) return response;
  return NextResponse.json(await getIntelSnapshot(), {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
