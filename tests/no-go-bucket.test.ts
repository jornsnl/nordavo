import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createNordavoMcpServer } from "@/lib/mcp/server";
import type { McpDb } from "@/lib/mcp/shared";
import type { McpTokenContext } from "@/lib/mcp/tokens";
import { inboxTab, inboxTabOption, inboxTabs, summarizeBuckets, summarizeSourceLists, type InboxLead } from "@/lib/sales/triage";

// NO GO companies out of Incoming (ticket "NO GO bedrijven automatisch uit
// Incoming", supabase/migrations/20261129000000_no_go_bucket.sql). The rules
// themselves are tested in supabase/tests/no_go_bucket.test.sql.

const OWNER = "00000000-0000-4000-8000-0000000000aa";
const COMPANY = "00000000-0000-4000-8000-0000000000c1";

type Row = Record<string, unknown>;

/** A fake secret key client: from() answers with fixed rows, rpc() calls are recorded. */
function fakeDb(tables: Record<string, Row[]>) {
  const rpcCalls: { fn: string; args: Row }[] = [];
  const db = {
    from(table: string) {
      const rows = tables[table] ?? [];
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "eq", "in", "neq", "is", "not", "order", "limit", "or", "ilike", "range", "gte", "lte", "update", "insert"]) builder[op] = () => builder;
      builder.single = async () => ({ data: rows[0] ?? null, error: null });
      builder.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      return builder;
    },
    async rpc(fn: string, args: Row) {
      rpcCalls.push({ fn, args });
      return { data: null, error: null };
    },
  };
  return { db: db as unknown as McpDb, rpcCalls };
}

async function call(db: McpDb, name: string, args: Row) {
  const ctx: McpTokenContext = {
    tokenId: "00000000-0000-4000-8000-000000000001",
    tokenName: "Test",
    userId: OWNER,
    access: "write",
    name: "Julius",
    email: "julius@nordavo.nl",
    role: "admin",
  };
  const server = createNordavoMcpServer(ctx, db, "https://portal.nordavo.nl");
  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text: string }[])[0].text;
    return { isError: Boolean(result.isError), text, json: () => JSON.parse(text) };
  } finally {
    await client.close();
    await server.close();
  }
}

const lead = (id: string, bucket: InboxLead["bucket"], icp: InboxLead["icp"], extra: Partial<InboxLead> = {}): InboxLead => ({
  id,
  bucket,
  source_list: "Apify week 48",
  worker: null,
  icp,
  lead_status: icp === "GO" ? "ready" : icp === "NO_GO" ? "no_go" : "new",
  ...extra,
});

// ---------------------------------------------------------------------------
// Incoming and To judge
// ---------------------------------------------------------------------------

test("Incoming holds GO only; no verdict is To judge; NO_GO and do not contact are in neither", () => {
  assert.equal(inboxTab(lead("1", "incoming", "GO")), "incoming");
  assert.equal(inboxTab(lead("2", "incoming", null)), "to_judge");
  assert.equal(inboxTab(lead("3", "incoming", "NO_GO")), null);
  assert.equal(inboxTab(lead("4", "incoming", "GO", { lead_status: "do_not_contact" })), null);
  assert.equal(inboxTab(lead("5", "incoming", null, { lead_status: "do_not_contact" })), null);
  // Other buckets are their own tab, whatever the verdict.
  assert.equal(inboxTab(lead("6", "no_go", "NO_GO")), "no_go");
  assert.equal(inboxTab(lead("7", "call", null)), "call");
});

test("the tabs: Incoming, then To judge, then the other buckets", () => {
  assert.deepEqual(
    inboxTabs.slice(0, 3).map((t) => t.value),
    ["incoming", "to_judge", "find_number"],
  );
  assert.equal(inboxTabOption("to_judge").label, "To judge");
  assert.equal(inboxTabOption("nonsense").value, "incoming");
});

test("summarizeBuckets counts Incoming (GO) and To judge apart and leaves NO_GO in incoming out", () => {
  const out = summarizeBuckets([
    lead("1", "incoming", "GO"),
    lead("2", "incoming", "GO"),
    lead("3", "incoming", null),
    lead("4", "incoming", "NO_GO"),
    lead("5", "no_go", "NO_GO"),
  ]);
  const count = (tab: string) => out.find((b) => b.bucket === tab)?.count;
  assert.equal(count("incoming"), 2);
  assert.equal(count("to_judge"), 1);
  assert.equal(count("no_go"), 1);
  assert.equal(out[1].bucket, "to_judge");
});

test("per source list: total, GO, NO GO, to judge and GO without destination", () => {
  const out = summarizeSourceLists([
    lead("1", "incoming", "GO"),
    lead("2", "call", "GO"),
    lead("3", "incoming", null),
    lead("4", "no_go", "NO_GO"),
    lead("5", "incoming", "NO_GO"),
    lead("6", "incoming", "GO", { source_list: "Apify week 47" }),
    lead("7", "free", "GO", { source_list: "Partner X" }),
  ]);
  assert.deepEqual(out[0], { name: "Apify week 48", total: 5, go: 2, noGo: 2, toJudge: 1, incoming: 1 });
  assert.deepEqual(out[1], { name: "Apify week 47", total: 1, go: 1, noGo: 0, toJudge: 0, incoming: 1 });
  assert.deepEqual(out.at(-1), { name: "Partner X", total: 1, go: 1, noGo: 0, toJudge: 0, incoming: 0 });
});

// ---------------------------------------------------------------------------
// MCP
// ---------------------------------------------------------------------------

test("set_icp_verdict answers with the new bucket", async () => {
  const { db, rpcCalls } = fakeDb({
    companies: [{ id: COMPANY, lead_status: "no_go", segment: null, icp_score: null, bucket: "no_go", bucket_reason: "ICP NO GO: Geen eigen IT team" }],
  });
  const res = await call(db, "set_icp_verdict", { company_id: COMPANY, decision: "NO_GO", reason: "Geen eigen IT team" });
  assert.equal(res.isError, false, res.text);
  const body = res.json();
  assert.equal(body.bucket, "no_go");
  assert.equal(body.bucket_reason, "ICP NO GO: Geen eigen IT team");
  assert.equal(body.lead_status, "no_go");
  // The move itself is the database's: the tool only writes the verdict.
  assert.equal(rpcCalls.filter((c) => c.fn === "sales_triage").length, 0);
});

test("list_incoming gives per source list GO, NO GO and without verdict, and Incoming only GO", async () => {
  const company = (id: string, bucket: string, icp: string | null, lead_status = "new") => ({
    id,
    name: `Bedrijf ${id}`,
    city: null,
    icp_decision: icp,
    icp_score: null,
    lead_status,
    bucket,
    source_list: "Apify week 48",
    created_at: `2026-11-23T0${id}:00:00Z`,
  });
  const { db } = fakeDb({
    companies: [
      company("1", "incoming", "GO", "ready"),
      company("2", "incoming", null),
      company("3", "incoming", "NO_GO", "no_go"),
      company("4", "no_go", "NO_GO", "no_go"),
      company("5", "incoming", null, "do_not_contact"),
    ],
  });
  const res = await call(db, "list_incoming", {});
  assert.equal(res.isError, false, res.text);
  const body = res.json();
  assert.deepEqual(body.source_lists[0], { name: "Apify week 48", total: 5, go: 1, no_go: 2, without_verdict: 2, incoming: 1 });
  assert.deepEqual(body.incoming.map((r: { id: string }) => r.id), ["1"]);
  assert.deepEqual(body.to_judge.map((r: { id: string }) => r.id), ["2"]);
  assert.equal(body.buckets.find((b: { bucket: string }) => b.bucket === "incoming").count, 1);
  assert.equal(body.buckets.find((b: { bucket: string }) => b.bucket === "to_judge").count, 1);
});

// ---------------------------------------------------------------------------
// The migration and the cleanup script
// ---------------------------------------------------------------------------

test("the migration moves through sales_set_bucket, keeps the exceptions and moves no data", () => {
  const sql = readFileSync("supabase/migrations/20261129000000_no_go_bucket.sql", "utf8");
  assert.match(sql, /perform public\.sales_set_bucket\(\s*v_company\.id, 'no_go'/);
  assert.match(sql, /'ICP NO GO: ' \|\| nullif\(btrim\(v_company\.icp_reason\), ''\)/);
  assert.match(sql, /p_company\.own_contact/);
  assert.match(sql, /p_company\.pipeline_stage <> 'lost'/);
  assert.match(sql, /p_company\.lead_status = 'do_not_contact'/);
  assert.match(sql, /perform public\.sales_set_bucket\(new\.id, 'incoming'/);
  // Trigger functions and the helper are not for the API.
  for (const fn of ["companies_icp_bucket()", "companies_icp_lead_status()", "sales_icp_no_go_bucket(uuid, text)"]) {
    assert.match(sql, new RegExp(`revoke execute on function public\\.${fn.replace(/[()]/g, "\\$&")} from public, anon, authenticated`));
  }
  // No data move in the migration: no update of companies outside functions.
  const outsideFunctions = sql.replace(/\$\$[\s\S]*?\$\$/g, "");
  assert.doesNotMatch(outsideFunctions, /update public\.companies|delete from|truncate/i);
});

test("the cleanup script counts first, then moves through sales_icp_no_go_bucket in one transaction", () => {
  const sql = readFileSync("scripts/sql/2026-11-29-no-go-cleanup.sql", "utf8");
  const counts = sql.indexOf("1. Counts (read only)");
  const move = sql.indexOf("2. The move");
  assert.ok(counts > 0 && move > counts, "counts come before the move");
  assert.doesNotMatch(sql.slice(counts, move), /^\s*(update|insert|delete)\b/im);
  const moveSection = sql.slice(move, sql.indexOf("3. Optional"));
  assert.match(moveSection, /^begin;/m);
  assert.match(moveSection, /^commit;/m);
  assert.match(moveSection, /public\.sales_icp_no_go_bucket\(c\.id/);
  assert.match(moveSection, /not public\.sales_icp_bucket_exempt\(c\)/);
  // Companies without a verdict stay: the optional section is commented out.
  for (const line of sql.slice(sql.lastIndexOf("\n", sql.indexOf("3. Optional")) + 1).split("\n")) {
    assert.ok(line.trim() === "" || line.startsWith("--"), `not commented out: ${line}`);
  }
});
