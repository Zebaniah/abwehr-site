import { NextResponse } from "next/server.js";
import { clearSessionCookie, SESSION_COOKIE_NAME } from "../../../../lib/auth.js";

function createLogoutRedirect(request) {
  const url = request?.nextUrl?.clone?.() || new URL(request.url);
  url.pathname = "/";
  url.search = "";
  return NextResponse.redirect(url, 303);
}

export async function GET(request) {
  const response = createLogoutRedirect(request);
  response.cookies.set("abwehr_session_v2", "", clearSessionCookie(request));
  response.cookies.set(SESSION_COOKIE_NAME, "", clearSessionCookie(request));
  return response;
}

export async function POST(request) {
  const response = createLogoutRedirect(request);
  response.cookies.set("abwehr_session_v2", "", clearSessionCookie(request));
  response.cookies.set(SESSION_COOKIE_NAME, "", clearSessionCookie(request));
  return response;
}
