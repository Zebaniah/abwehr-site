import { NextResponse } from "next/server";
import { buildDiscordAuthorizeUrl } from "../../../../lib/discord";

export async function GET() {
  return NextResponse.redirect(buildDiscordAuthorizeUrl());
}
