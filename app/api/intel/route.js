import { getSessionPreview, requireApiSession } from "../../../lib/auth.js";
import { jsonNoStore } from "../../../lib/api-response.js";
import { getIntelSnapshot, getPublicIntelSnapshot } from "../../../lib/intel-feed.js";
import { hasCapability } from "../../../lib/permissions.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const preview = await getSessionPreview();
  if (hasCapability(preview, "view_intel")) {
    const { response } = await requireApiSession("view_intel");
    if (response) return response;
    return jsonNoStore(await getIntelSnapshot());
  }
  return jsonNoStore(await getPublicIntelSnapshot());
}
