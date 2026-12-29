import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AttachmentKind, Database, EntityType } from "@/lib/database.types";
import {
  checkFileForKind,
  classifyFileLink,
  fileNameFromDisposition,
  finalFileName,
  isAllowedDownloadUrl,
  MAX_FILE_BYTES,
  unwrapRedirect,
  type CandidateFileKind,
} from "@/lib/recruitment/file-links";
import { readStoredCv } from "@/lib/screening/cv-read";
import { ATTACHMENTS_BUCKET, buildStoragePath } from "@/lib/storage";

/**
 * Copy a candidate file from a link into the private bucket (feedback Julius,
 * 29 December 2026): intro video, CV or assignment. The file becomes an
 * attachment of the candidate (or of the application, for an assignment),
 * with the link it came from, so the candidate can no longer delete it.
 * A CV also becomes the candidate's CV and is read into cv_text.
 */

type Db = SupabaseClient<Database>;

export type CopyFileInput = {
  candidateId: string;
  applicationId: string | null;
  kind: CandidateFileKind;
  url: string;
  fileName?: string | null;
  /** Copy again although this link was copied before. */
  force?: boolean;
  actorId: string;
};

export type CopyFileResult =
  | {
      ok: true;
      outcome: "copied" | "already_copied";
      attachment_id: string;
      file_name: string;
      size_bytes: number | null;
      source: string;
      cv_text_status?: string | null;
    }
  | { ok: false; reason: string };

const ATTACHMENT_KIND: Record<CandidateFileKind, AttachmentKind> = {
  cv: "cv",
  video: "video",
  assignment: "test_result",
  other: "other",
};

const MAX_REDIRECTS = 6;
/** Files up to this size are read into memory first; larger ones are streamed. */
const BUFFER_LIMIT = 50 * 1024 * 1024;
const TIMEOUT_MS = 10 * 60 * 1000;

/** Fetch with redirects followed by hand, so every hop stays on an allowed host. */
async function fetchAllowed(start: string, signal: AbortSignal): Promise<Response> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isAllowedDownloadUrl(current)) throw new Error(`The download went to a host the portal does not fetch from (${safeHost(current)}).`);
    const response = await fetch(current, { redirect: "manual", signal, headers: { "user-agent": "NordavoPortal/1.0" } });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new Error("The download redirected without a target.");
      current = new URL(location, current).toString();
      continue;
    }
    return response;
  }
  throw new Error("Too many redirects.");
}

function safeHost(value: string) {
  try {
    return new URL(value).hostname;
  } catch {
    return "unknown";
  }
}

/** A stream that errors once more than max bytes went through. */
function limitStream(body: ReadableStream<Uint8Array>, max: number, counter: { bytes: number }) {
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        counter.bytes += chunk.byteLength;
        if (counter.bytes > max) {
          controller.error(new Error(`The file is larger than ${Math.round(max / 1024 / 1024)} MB.`));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

async function alreadyCopied(db: Db, entityType: EntityType, entityId: string, sourceUrl: string) {
  const { data } = await db
    .from("attachments")
    .select("id, file_name, size_bytes")
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .eq("source_url", sourceUrl)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

export async function copyCandidateFile(db: Db, input: CopyFileInput): Promise<CopyFileResult> {
  const link = classifyFileLink(input.url);
  if (!link.ok) return { ok: false, reason: link.reason };
  const sourceUrl = unwrapRedirect(input.url).slice(0, 2000);

  // An assignment belongs to the application of that vacancy; everything else to the candidate.
  const entityType: EntityType = input.kind === "assignment" && input.applicationId ? "application" : "candidate";
  const entityId = entityType === "application" ? input.applicationId! : input.candidateId;

  if (!input.force) {
    const existing = await alreadyCopied(db, entityType, entityId, sourceUrl);
    if (existing) {
      return { ok: true, outcome: "already_copied", attachment_id: existing.id, file_name: existing.file_name, size_bytes: existing.size_bytes, source: link.label };
    }
  }

  const max = MAX_FILE_BYTES[input.kind];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let path: string | null = null;
  try {
    const response = await fetchAllowed(link.downloadUrl, controller.signal);
    if (response.status === 404) return { ok: false, reason: "The file was not found (404). It may have been deleted." };
    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: "No access to the file. It must be shared with 'Anyone with the link'." };
    }
    if (!response.ok || !response.body) return { ok: false, reason: `The download failed (HTTP ${response.status}).` };

    const mime = (response.headers.get("content-type") ?? "").split(";")[0].trim() || null;
    const length = Number(response.headers.get("content-length")) || null;
    const name = finalFileName(
      input.fileName?.trim() || fileNameFromDisposition(response.headers.get("content-disposition")) || link.suggestedName,
      mime,
      `${input.kind}-${input.candidateId.slice(0, 8)}`,
    );
    const wrongKind = checkFileForKind(input.kind, name, mime);
    if (wrongKind) {
      await response.body.cancel();
      return { ok: false, reason: wrongKind };
    }
    if (length !== null && length > max) {
      await response.body.cancel();
      return { ok: false, reason: `The file is ${Math.round(length / 1024 / 1024)} MB, more than the ${Math.round(max / 1024 / 1024)} MB the portal stores for this kind.` };
    }

    path = buildStoragePath(entityType, entityId, name);
    const counter = { bytes: 0 };
    const limited = limitStream(response.body, max, counter);
    const contentType = mime ?? "application/octet-stream";
    let uploadError: { message: string } | null;
    if (length !== null && length <= BUFFER_LIMIT) {
      const bytes = new Uint8Array(await new Response(limited).arrayBuffer());
      ({ error: uploadError } = await db.storage.from(ATTACHMENTS_BUCKET).upload(path, bytes, { contentType, upsert: false }));
    } else {
      ({ error: uploadError } = await db.storage.from(ATTACHMENTS_BUCKET).upload(path, limited, { contentType, upsert: false, duplex: "half" }));
    }
    if (uploadError) {
      path = null;
      return { ok: false, reason: `Storing the file failed: ${uploadError.message}` };
    }
    const size = counter.bytes || length;
    if (!size) {
      await db.storage.from(ATTACHMENTS_BUCKET).remove([path]);
      path = null;
      return { ok: false, reason: "The file is empty." };
    }

    const { data: row, error: rowError } = await db
      .from("attachments")
      .insert({
        entity_type: entityType,
        entity_id: entityId,
        storage_path: path,
        file_name: name.slice(0, 200),
        mime_type: mime,
        size_bytes: size,
        kind: ATTACHMENT_KIND[input.kind],
        uploaded_by: input.actorId,
        source_url: sourceUrl,
      })
      .select("id")
      .single();
    if (rowError || !row) {
      await db.storage.from(ATTACHMENTS_BUCKET).remove([path]);
      path = null;
      return { ok: false, reason: `Saving the file failed: ${rowError?.message ?? "unknown error"}` };
    }
    // From here on the file is saved: never remove it on a later error.
    const storedPath = path;
    path = null;

    let cvStatus: string | null = null;
    if (input.kind === "cv") {
      const { error } = await db.from("candidates").update({ cv_path: storedPath }).eq("id", input.candidateId);
      if (error) return { ok: false, reason: `The CV was stored but not set as the candidate's CV: ${error.message}` };
      try {
        cvStatus = (await readStoredCv(db, input.candidateId)).status;
      } catch (error) {
        cvStatus = `not read: ${error instanceof Error ? error.message : "unknown error"}`;
      }
    }
    if (input.kind === "video") {
      // The original link stays visible as the video link when there was none.
      await db.from("candidates").update({ video_url: sourceUrl.slice(0, 500) }).eq("id", input.candidateId).is("video_url", null);
    }

    return { ok: true, outcome: "copied", attachment_id: row.id, file_name: name, size_bytes: size, source: link.label, ...(input.kind === "cv" ? { cv_text_status: cvStatus } : {}) };
  } catch (error) {
    if (path) await db.storage.from(ATTACHMENTS_BUCKET).remove([path]);
    if (controller.signal.aborted) return { ok: false, reason: "The download took longer than 10 minutes and was stopped." };
    return { ok: false, reason: error instanceof Error ? error.message : "The copy failed." };
  } finally {
    clearTimeout(timer);
  }
}
