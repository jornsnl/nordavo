/**
 * Links to candidate files (intro videos, CVs, assignments) and where the
 * portal can download them from (feedback Julius, 29 December 2026).
 *
 * Candidates send links to files in their own Drive, Loom or GitHub, and can
 * delete them at any time. The MCP tool save_candidate_file copies the file
 * into the private bucket. This module only decides, per link, what to
 * download and from which host; fetching happens in file-copy.ts. Pure, so
 * the rules are unit tested.
 *
 * Only known hosts are fetched (no open proxy): every redirect is checked
 * against the same list.
 */

export type FileProvider = "google_drive" | "google_docs" | "github" | "airtable" | "dropbox";

export type FileLink =
  | { ok: true; provider: FileProvider; downloadUrl: string; label: string; suggestedName: string | null }
  | { ok: false; reason: string };

/** Hosts a download may come from, also after a redirect. */
const ALLOWED_HOSTS = [
  "drive.google.com",
  "docs.google.com",
  "drive.usercontent.google.com",
  "github.com",
  "codeload.github.com",
  "dl.airtable.com",
  "www.dropbox.com",
  "dropbox.com",
  "dl.dropboxusercontent.com",
];

const ALLOWED_SUFFIXES = [".googleusercontent.com", ".airtableusercontent.com", ".dropboxusercontent.com"];

export function isAllowedDownloadHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ALLOWED_HOSTS.includes(host) || ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** Whether a URL may be fetched: https and a known host. */
export function isAllowedDownloadUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && isAllowedDownloadHost(url.hostname);
  } catch {
    return false;
  }
}

/** Gmail and Google wrap links in google.com/url?q=...; take the real link out. */
export function unwrapRedirect(value: string): string {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if ((host === "www.google.com" || host === "google.com") && url.pathname === "/url") {
      const target = url.searchParams.get("q") ?? url.searchParams.get("url");
      if (target) return target;
    }
    return url.toString();
  } catch {
    return value.trim();
  }
}

/** The file id in a Drive file link (file/d/<id>, open?id=, uc?id=). */
export function driveFileId(url: URL): string | null {
  const byPath = url.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/);
  if (byPath) return byPath[1];
  const byQuery = url.searchParams.get("id");
  if (byQuery && /^[A-Za-z0-9_-]{10,}$/.test(byQuery)) return byQuery;
  return null;
}

const DOCS_EXPORTS: Record<string, { format: string; ext: string; label: string }> = {
  document: { format: "pdf", ext: "pdf", label: "Google Doc as PDF" },
  presentation: { format: "pdf", ext: "pdf", label: "Google Slides as PDF" },
  spreadsheets: { format: "xlsx", ext: "xlsx", label: "Google Sheet as Excel" },
};

/** Where to download the file behind this link, or why the portal cannot. */
export function classifyFileLink(raw: string): FileLink {
  const value = unwrapRedirect(raw);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "Not a valid link." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, reason: "Only web links (https) can be copied." };
  const host = url.hostname.toLowerCase().replace(/^www\./, "");

  if (host === "drive.google.com" || host === "drive.usercontent.google.com") {
    if (url.pathname.includes("/folders/") || url.pathname.includes("/drive/home") || url.pathname.includes("folderview")) {
      return { ok: false, reason: "This is a Drive folder, not a file. Give the link of the file inside the folder." };
    }
    const id = driveFileId(url);
    if (!id) return { ok: false, reason: "No Drive file id in this link." };
    return {
      ok: true,
      provider: "google_drive",
      // confirm=t skips the "too large to scan for viruses" page of big videos.
      downloadUrl: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
      label: "Google Drive file",
      suggestedName: null,
    };
  }

  if (host === "docs.google.com") {
    const match = url.pathname.match(/^\/(document|presentation|spreadsheets)\/d\/([A-Za-z0-9_-]{10,})/);
    if (match) {
      const exp = DOCS_EXPORTS[match[1]];
      return {
        ok: true,
        provider: "google_docs",
        downloadUrl: `https://docs.google.com/${match[1]}/d/${match[2]}/export?format=${exp.format}`,
        label: exp.label,
        suggestedName: `${match[1]}-${match[2].slice(0, 8)}.${exp.ext}`,
      };
    }
    if (url.pathname.startsWith("/videos/")) return { ok: false, reason: "Google Vids cannot be downloaded. Ask the candidate for the video file." };
    return { ok: false, reason: "This Google link cannot be downloaded. Use a Doc, Sheet, Slides or Drive file link." };
  }

  if (host === "github.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return { ok: false, reason: "This is a GitHub profile, not a repository. Give the link of the repository." };
    const [owner, repoRaw] = parts;
    const repo = repoRaw.replace(/\.git$/, "");
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return { ok: false, reason: "Not a valid GitHub repository link." };
    // /tree/<branch> keeps that branch; otherwise the default branch (HEAD).
    const ref = parts[2] === "tree" && parts[3] ? parts.slice(3).join("/") : "HEAD";
    return {
      ok: true,
      provider: "github",
      downloadUrl: `https://github.com/${owner}/${repo}/archive/${ref === "HEAD" ? "HEAD" : `refs/heads/${ref}`}.zip`,
      label: "GitHub repository as zip",
      suggestedName: `${owner}-${repo}.zip`,
    };
  }

  if (host === "dl.airtable.com" || host.endsWith(".airtableusercontent.com")) {
    return { ok: true, provider: "airtable", downloadUrl: url.toString(), label: "Airtable attachment", suggestedName: null };
  }
  if (host === "airtable.com") {
    return {
      ok: false,
      reason: "This Airtable link needs a login. Read the record with the Airtable connector and use the attachment's own download url.",
    };
  }

  if (host === "dropbox.com") {
    url.searchParams.set("dl", "1");
    return { ok: true, provider: "dropbox", downloadUrl: url.toString(), label: "Dropbox file", suggestedName: null };
  }

  if (host === "loom.com") return { ok: false, reason: "Loom videos cannot be downloaded by the portal. Ask the candidate for the video file (Drive or upload)." };
  if (host === "youtube.com" || host === "youtu.be" || host === "m.youtube.com") {
    return { ok: false, reason: "YouTube videos are not downloaded. Ask the candidate for the video file (Drive or upload)." };
  }
  if (host === "vimeo.com" || host === "veed.io" || host === "photos.google.com" || host === "photos.app.goo.gl" || host === "wetransfer.com" || host === "we.tl") {
    return { ok: false, reason: `Links on ${host} cannot be downloaded. Ask the candidate for the file (Drive or upload).` };
  }
  return { ok: false, reason: `The portal only copies files from Google Drive, Google Docs, GitHub, Airtable and Dropbox, not from ${host}.` };
}

/** File name from a Content-Disposition header (filename*= first). */
export function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = header.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // fall through to the plain name
    }
  }
  const plain = header.match(/filename\s*=\s*"?([^";]+)"?/);
  return plain ? plain[1].trim() : null;
}

export type CandidateFileKind = "cv" | "video" | "assignment" | "other";

const VIDEO_EXT = [".mp4", ".mov", ".webm", ".m4v", ".mkv", ".avi"];
const AUDIO_EXT = [".mp3", ".m4a", ".wav", ".ogg", ".aac"];
const CV_EXT = [".pdf", ".docx", ".doc"];

/** Largest file per kind: intro videos are big, CVs are not. */
export const MAX_FILE_BYTES: Record<CandidateFileKind, number> = {
  cv: 20 * 1024 * 1024,
  video: 200 * 1024 * 1024,
  assignment: 100 * 1024 * 1024,
  other: 50 * 1024 * 1024,
};

const extOf = (name: string) => {
  const m = name.toLowerCase().match(/\.[a-z0-9]{2,5}$/);
  return m ? m[0] : "";
};

/** Whether the downloaded file fits the kind. Returns an error or null. */
export function checkFileForKind(kind: CandidateFileKind, fileName: string, mime: string | null): string | null {
  const ext = extOf(fileName);
  const type = (mime ?? "").toLowerCase();
  if (type.startsWith("text/html")) return "The link gave a web page, not a file. The file is probably not shared with 'Anyone with the link'.";
  if (kind === "video") {
    const isVideo = type.startsWith("video/") || VIDEO_EXT.includes(ext);
    const isAudio = type.startsWith("audio/") || AUDIO_EXT.includes(ext);
    if (!isVideo && !isAudio) return `This is not a video (${fileName}${type ? `, ${type}` : ""}).`;
  }
  if (kind === "cv" && !CV_EXT.includes(ext) && !type.includes("pdf") && !type.includes("wordprocessingml") && !type.includes("msword")) {
    return `This is not a CV file (PDF, DOC or DOCX): ${fileName}.`;
  }
  return null;
}

/** A safe file name with an extension that matches the content type when the name has none. */
export function finalFileName(name: string | null, mime: string | null, fallback: string): string {
  const base = (name ?? "").trim() || fallback;
  if (extOf(base)) return base.slice(-150);
  const type = (mime ?? "").toLowerCase().split(";")[0];
  const byType: Record<string, string> = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
    "audio/mpeg": ".mp3",
    "application/pdf": ".pdf",
    "application/zip": ".zip",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  };
  return `${base.slice(-140)}${byType[type] ?? ""}`;
}
