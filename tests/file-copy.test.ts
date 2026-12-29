import { test } from "node:test";
import assert from "node:assert/strict";
import { copyCandidateFile } from "@/lib/recruitment/file-copy";

/** A fake database that records storage uploads and attachment rows. */
function fakeDb() {
  const uploads: { path: string; bytes: number }[] = [];
  const removed: string[] = [];
  const rows: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const chain = (result: unknown) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "in", "order", "limit"]) q[m] = () => q;
    q.maybeSingle = async () => result;
    q.single = async () => result;
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve);
    return q;
  };
  const db = {
    storage: {
      from: () => ({
        upload: async (path: string, body: unknown) => {
          const bytes = body instanceof Uint8Array ? body.byteLength : (await new Response(body as ReadableStream).arrayBuffer()).byteLength;
          uploads.push({ path, bytes });
          return { error: null };
        },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { error: null };
        },
      }),
    },
    from: (table: string) => ({
      select: () => chain({ data: null }),
      insert: (row: Record<string, unknown>) => {
        rows.push({ table, ...row });
        return chain({ data: { id: "att-1" }, error: null });
      },
      update: (row: Record<string, unknown>) => {
        updates.push({ table, ...row });
        return chain({ error: null });
      },
    }),
  };
  return { db: db as never, uploads, removed, rows, updates };
}

const input = { candidateId: "11111111-1111-4111-8111-111111111111", applicationId: null, actorId: "22222222-2222-4222-8222-222222222222" };
const realFetch = globalThis.fetch;

function mockFetch(responses: Record<string, () => Response>) {
  globalThis.fetch = (async (url: string | URL) => {
    const key = String(url);
    const make = responses[key];
    if (!make) throw new Error(`unexpected fetch ${key}`);
    return make();
  }) as typeof fetch;
}

test("a shared Drive video is copied, following the redirect", async (t) => {
  t.after(() => (globalThis.fetch = realFetch));
  mockFetch({
    "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUv&export=download&confirm=t": () =>
      new Response(null, { status: 303, headers: { location: "https://doc-0k-docs.googleusercontent.com/file" } }),
    "https://doc-0k-docs.googleusercontent.com/file": () =>
      new Response(new Uint8Array(1000), { headers: { "content-type": "video/mp4", "content-length": "1000", "content-disposition": 'attachment; filename="intro.mp4"' } }),
  });
  const { db, uploads, rows, updates } = fakeDb();
  const result = await copyCandidateFile(db, { ...input, kind: "video", url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view" });
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.outcome, "copied");
  assert.equal(uploads[0].bytes, 1000);
  assert.equal(rows[0].kind, "video");
  assert.equal(rows[0].file_name, "intro.mp4");
  assert.equal(rows[0].source_url, "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view");
  assert.ok(updates.some((u) => "video_url" in u));
});

test("a file that is not shared (a login page) is refused and nothing is stored", async (t) => {
  t.after(() => (globalThis.fetch = realFetch));
  mockFetch({
    "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUv&export=download&confirm=t": () =>
      new Response("<html>Sign in</html>", { headers: { "content-type": "text/html; charset=utf-8" } }),
  });
  const { db, uploads, rows } = fakeDb();
  const result = await copyCandidateFile(db, { ...input, kind: "video", url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view" });
  assert.equal(result.ok, false);
  assert.match(!result.ok ? result.reason : "", /not shared/);
  assert.equal(uploads.length, 0);
  assert.equal(rows.length, 0);
});

test("a redirect to an unknown host is refused", async (t) => {
  t.after(() => (globalThis.fetch = realFetch));
  mockFetch({
    "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUv&export=download&confirm=t": () =>
      new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } }),
  });
  const { db, uploads } = fakeDb();
  const result = await copyCandidateFile(db, { ...input, kind: "video", url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view" });
  assert.equal(result.ok, false);
  assert.match(!result.ok ? result.reason : "", /host/);
  assert.equal(uploads.length, 0);
});

test("a file over the limit is refused before the download", async (t) => {
  t.after(() => (globalThis.fetch = realFetch));
  mockFetch({
    "https://github.com/someone/repo/archive/HEAD.zip": () =>
      new Response(new Uint8Array(10), { headers: { "content-type": "application/zip", "content-length": String(500 * 1024 * 1024) } }),
  });
  const { db, uploads } = fakeDb();
  const result = await copyCandidateFile(db, { ...input, kind: "assignment", url: "https://github.com/someone/repo" });
  assert.equal(result.ok, false);
  assert.match(!result.ok ? result.reason : "", /MB/);
  assert.equal(uploads.length, 0);
});

test("a download without a size is streamed and stopped at the limit", async (t) => {
  t.after(() => (globalThis.fetch = realFetch));
  const chunk = new Uint8Array(1024 * 1024);
  mockFetch({
    "https://github.com/someone/repo/archive/HEAD.zip": () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(chunk);
          },
        }),
        { headers: { "content-type": "application/zip" } },
      ),
  });
  const { db, rows } = fakeDb();
  const result = await copyCandidateFile(db, { ...input, kind: "assignment", url: "https://github.com/someone/repo" });
  assert.equal(result.ok, false);
  assert.match(!result.ok ? result.reason : "", /larger than 100 MB/);
  assert.equal(rows.length, 0);
});
