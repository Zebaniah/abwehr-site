import { NextResponse } from "next/server.js";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

export function jsonNoStore(body, init = {}) {
  return NextResponse.json(body, {
    ...init,
    headers: {
      ...NO_STORE_HEADERS,
      ...(init.headers || {}),
    },
  });
}
