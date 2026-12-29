import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkFileForKind,
  classifyFileLink,
  fileNameFromDisposition,
  finalFileName,
  isAllowedDownloadUrl,
  unwrapRedirect,
} from "@/lib/recruitment/file-links";
import { candidateColumns, onlyEmpty } from "@/lib/mcp/candidate-tools";

// ---------------------------------------------------------------------------
// Links to candidate files
// ---------------------------------------------------------------------------

test("a Drive file link becomes a direct download that skips the virus scan page", () => {
  for (const link of [
    "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view?usp=sharing",
    "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv",
    "https://drive.google.com/uc?id=1AbCdEfGhIjKlMnOpQrStUv&export=download",
  ]) {
    const result = classifyFileLink(link);
    assert.ok(result.ok, link);
    assert.equal(result.provider, "google_drive");
    assert.equal(result.downloadUrl, "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUv&export=download&confirm=t");
  }
});

test("a Drive folder is refused with the reason", () => {
  const result = classifyFileLink("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv");
  assert.equal(result.ok, false);
  assert.match(!result.ok ? result.reason : "", /folder/);
});

test("Google Docs, Slides and Sheets are exported", () => {
  const doc = classifyFileLink("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit");
  assert.ok(doc.ok);
  assert.equal(doc.downloadUrl, "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/export?format=pdf");
  const sheet = classifyFileLink("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/edit#gid=0");
  assert.ok(sheet.ok);
  assert.match(sheet.downloadUrl, /format=xlsx$/);
  assert.equal(classifyFileLink("https://docs.google.com/videos/d/1AbCdEfGhIjKlMnOpQrStUv/edit").ok, false);
});

test("a GitHub repository becomes a zip of its default branch or the branch in the link", () => {
  const repo = classifyFileLink("https://github.com/someone/agent-demo");
  assert.ok(repo.ok);
  assert.equal(repo.downloadUrl, "https://github.com/someone/agent-demo/archive/HEAD.zip");
  assert.equal(repo.suggestedName, "someone-agent-demo.zip");
  const branch = classifyFileLink("https://github.com/someone/agent-demo.git/tree/dev");
  assert.ok(branch.ok);
  assert.equal(branch.downloadUrl, "https://github.com/someone/agent-demo/archive/refs/heads/dev.zip");
  assert.equal(classifyFileLink("https://github.com/someone").ok, false);
});

test("Loom, YouTube, Veed and unknown hosts are refused: the candidate has to send the file", () => {
  for (const link of ["https://www.loom.com/share/abc123", "https://youtu.be/abc123", "https://www.veed.io/view/abc", "https://example.com/video.mp4"]) {
    const result = classifyFileLink(link);
    assert.equal(result.ok, false, link);
  }
  assert.equal(classifyFileLink("not a link").ok, false);
});

test("Airtable attachment urls and Dropbox links can be copied", () => {
  const airtable = classifyFileLink("https://v5.airtableusercontent.com/v3/u/1/1/abc/cv.pdf");
  assert.ok(airtable.ok);
  assert.equal(airtable.provider, "airtable");
  assert.equal(classifyFileLink("https://airtable.com/appX/tblY/recZ").ok, false);
  const dropbox = classifyFileLink("https://www.dropbox.com/s/abc/intro.mp4?dl=0");
  assert.ok(dropbox.ok);
  assert.match(dropbox.downloadUrl, /dl=1/);
});

test("a Google redirect wrapper is taken off first", () => {
  assert.equal(
    unwrapRedirect("https://www.google.com/url?q=https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view&sa=D"),
    "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view",
  );
});

test("downloads only go to known hosts over https", () => {
  assert.ok(isAllowedDownloadUrl("https://drive.usercontent.google.com/download?id=x"));
  assert.ok(isAllowedDownloadUrl("https://codeload.github.com/a/b/zip/refs/heads/main"));
  assert.ok(isAllowedDownloadUrl("https://doc-0s-1c-docs.googleusercontent.com/docs/x"));
  assert.equal(isAllowedDownloadUrl("http://drive.google.com/file/d/x"), false);
  assert.equal(isAllowedDownloadUrl("https://169.254.169.254/latest"), false);
  assert.equal(isAllowedDownloadUrl("https://evilgoogleusercontent.com/x"), false);
});

test("file names come from the download and get an extension", () => {
  assert.equal(fileNameFromDisposition('attachment; filename="Intro Ravi.mp4"'), "Intro Ravi.mp4");
  assert.equal(fileNameFromDisposition("attachment; filename*=UTF-8''Intro%20Ravi.mov"), "Intro Ravi.mov");
  assert.equal(fileNameFromDisposition(null), null);
  assert.equal(finalFileName(null, "video/mp4", "video-1234"), "video-1234.mp4");
  assert.equal(finalFileName("cv.pdf", "application/octet-stream", "x"), "cv.pdf");
});

test("a web page instead of a file, or the wrong kind of file, is refused", () => {
  assert.match(checkFileForKind("video", "download", "text/html") ?? "", /not shared/);
  assert.equal(checkFileForKind("video", "intro.mp4", "video/mp4"), null);
  assert.equal(checkFileForKind("video", "intro.m4a", "audio/mp4"), null);
  assert.ok(checkFileForKind("video", "slides.pdf", "application/pdf"));
  assert.equal(checkFileForKind("cv", "cv.docx", null), null);
  assert.ok(checkFileForKind("cv", "photo.png", "image/png"));
  assert.equal(checkFileForKind("assignment", "repo.zip", "application/zip"), null);
});

// ---------------------------------------------------------------------------
// Candidate fields from a hiring sheet
// ---------------------------------------------------------------------------

test("sheet values become candidate columns, cleaned", () => {
  const row = candidateColumns({
    full_name: "Ravi Kumar",
    email: " Ravi.Kumar@Example.com ",
    github_score: 7.5,
    years_experience: 3.6,
    skills: ["n8n", "N8N", "Claude Code"],
    notice_period: "Immediate",
  });
  assert.equal(row.email, "ravi.kumar@example.com");
  assert.equal(row.github_score, 75);
  assert.equal(row.years_experience, 4);
  assert.deepEqual(row.skills, ["n8n", "Claude Code"]);
  assert.ok(row.notice_period);
  assert.equal("phone" in row, false);
});

test("without overwrite only empty fields are filled", () => {
  const existing = { email: "a@b.com", location: null, skills: [], summary: "Old" };
  const update = onlyEmpty(existing, { email: "c@d.com", location: "Pune", skills: ["n8n"], summary: "New" });
  assert.deepEqual(update, { location: "Pune", skills: ["n8n"] });
});
