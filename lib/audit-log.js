import crypto from "node:crypto";
import { appendJsonl, readJsonl } from "./repo-store.js";

const SITE_AUDIT_PATH = "data/audit/site-audit.jsonl";
const SITE_NOTES_PATH = "data/operations/site-notes.jsonl";

export function listSiteAudit() {
  return readJsonl(SITE_AUDIT_PATH).reverse();
}

export function appendSiteAudit(entry) {
  const payload = {
    auditId: `audit_${crypto.randomBytes(6).toString("hex")}`,
    ts: new Date().toISOString(),
    ...entry,
  };
  appendJsonl(SITE_AUDIT_PATH, payload);
  return payload;
}

export function listSiteNotes() {
  return readJsonl(SITE_NOTES_PATH).reverse();
}

export function appendSiteNote(entry) {
  const payload = {
    noteId: `note_${crypto.randomBytes(6).toString("hex")}`,
    createdAtUtc: new Date().toISOString(),
    ...entry,
  };
  appendJsonl(SITE_NOTES_PATH, payload);
  return payload;
}
