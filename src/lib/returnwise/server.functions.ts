import { createServerFn } from "@tanstack/react-start";
import { cleanRows, mapHeaders, projectRow, REQUIRED_COLUMNS, sha256, type CleanStats, type Problem } from "./cleaning";
import { MAX_FILE_BYTES, MAX_FILES_PER_SESSION } from "./config";
import { generateDemoRows } from "./demo";
import type { Line } from "./analytics";
import { AI_BATCH_SIZE, needsAi, reasonKey, resolveReason, scrubPII, type Classification } from "./reasons";

type FileStat = CleanStats & { name: string };
export interface SessionStats { files: FileStat[] }
export interface SessionInfo {
  createdAt: string;
  expiresAt: string;
  isDemo: boolean;
  confirmed: boolean;
  fileCount: number;
  stats: SessionStats;
}

function randomToken(bytes = 32): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // Every request first deletes expired sessions and everything attached to them.
  await supabaseAdmin.rpc("rw_purge_expired");
  return supabaseAdmin;
}

const tokenInput = (i: { token: string }) => {
  if (typeof i?.token !== "string" || i.token.length < 20 || i.token.length > 200) throw new Error("Invalid Session ID");
  return { token: i.token.trim() };
};

async function loadSession(db: Awaited<ReturnType<typeof admin>>, token: string) {
  const { data } = await db.from("rw_sessions").select("*").eq("token_hash", await sha256(token)).gt("expires_at", new Date().toISOString()).maybeSingle();
  return data;
}
async function requireSession(db: Awaited<ReturnType<typeof admin>>, token: string) {
  const s = await loadSession(db, token);
  if (!s) throw new Error("SESSION_EXPIRED");
  return s;
}

async function insertClean(db: Awaited<ReturnType<typeof admin>>, sessionId: string, rows: Awaited<ReturnType<typeof cleanRows>>["clean"]) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("rw_order_lines").insert(rows.slice(i, i + 500).map((r) => ({ ...r, session_id: sessionId })));
    if (error) throw new Error("Could not save cleaned data");
  }
}
async function insertProblems(db: Awaited<ReturnType<typeof admin>>, sessionId: string, fileName: string, problems: Problem[]) {
  for (let i = 0; i < problems.length; i += 500) {
    await db.from("rw_rejected_rows").insert(problems.slice(i, i + 500).map((p) => ({ ...p, session_id: sessionId, file_name: fileName })));
  }
}

type Db = Awaited<ReturnType<typeof admin>>;

async function loadReasonCache(db: Db, sessionId: string): Promise<Map<string, Classification>> {
  const cache = new Map<string, Classification>();
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from("rw_reason_cache").select("reason_key,issue_label,theme,confidence").eq("session_id", sessionId).range(from, from + 999);
    data?.forEach((r) => cache.set(r.reason_key, { issue_label: r.issue_label, theme: r.theme, confidence: r.confidence as Classification["confidence"] }));
    if (!data || data.length < 1000) break;
  }
  return cache;
}

/**
 * Classifies every unique, not-yet-cached return reason of the session with AI.
 * Only scrubbed reason text and product category are sent. Returns false if AI was unavailable.
 */
async function classifySession(db: Db, sessionId: string): Promise<boolean> {
  const cache = await loadReasonCache(db, sessionId);
  const todo = new Map<string, { text: string; category: string }>();
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from("rw_order_lines").select("return_reason,category").eq("session_id", sessionId).eq("returned", true).order("id").range(from, from + 999);
    for (const r of data ?? []) {
      if (!r.return_reason?.trim()) continue;
      const key = reasonKey(r.return_reason, r.category);
      if (!cache.has(key) && !todo.has(key)) todo.set(key, { text: r.return_reason, category: r.category });
    }
    if (!data || data.length < 1000) break;
  }
  if (!todo.size) return true;
  const { classifyBatch } = await import("./ai.server");
  const themes = new Set([...cache.values()].map((c) => c.theme));
  const labels = new Set([...cache.values()].map((c) => c.issue_label));
  const entries = [...todo];
  let ok = true;
  for (let i = 0; i < entries.length; i += AI_BATCH_SIZE) {
    const batch = entries.slice(i, i + AI_BATCH_SIZE);
    try {
      const res = await classifyBatch(batch.map(([, v], j) => ({ id: j, text: scrubPII(v.text).slice(0, 300), category: v.category })), [...themes], [...labels].slice(0, 200));
      const rows = batch.flatMap(([key], j) => {
        const c = res.get(j);
        if (!c) { ok = false; return []; }
        themes.add(c.theme);
        labels.add(c.issue_label);
        return [{ session_id: sessionId, reason_key: key, ...c }];
      });
      if (rows.length) await db.from("rw_reason_cache").upsert(rows, { onConflict: "session_id,reason_key", ignoreDuplicates: true });
    } catch {
      return false;
    }
  }
  return ok;
}

const toInfo = (s: { created_at: string; expires_at: string; is_demo: boolean; confirmed: boolean; file_count: number; stats: unknown }): SessionInfo => ({
  createdAt: s.created_at, expiresAt: s.expires_at, isDemo: s.is_demo, confirmed: s.confirmed,
  fileCount: s.file_count, stats: (s.stats as SessionStats)?.files ? (s.stats as SessionStats) : { files: [] },
});

export const startSession = createServerFn({ method: "POST" })
  .validator((i: { demo?: boolean }) => ({ demo: !!i?.demo }))
  .handler(async ({ data }) => {
    const db = await admin();
    const token = randomToken();
    const { data: s, error } = await db.from("rw_sessions")
      .insert({ token_hash: await sha256(token), is_demo: data.demo })
      .select("id").single();
    if (error || !s) throw new Error("Could not start a session");
    if (data.demo) {
      const { clean, problems, stats } = await cleanRows(generateDemoRows(600), new Set(), 2, s.id);
      await insertClean(db, s.id, clean);
      await insertProblems(db, s.id, "Synthetic demo data", problems);
      await db.from("rw_sessions").update({
        confirmed: true, file_count: 1,
        stats: { files: [{ name: "Synthetic demo data", ...stats }] },
      }).eq("id", s.id);
      await classifySession(db, s.id);
    }
    return { token };
  });

export const openSession = createServerFn({ method: "POST" })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const db = await admin();
    const s = await loadSession(db, data.token);
    if (!s) return { ok: false as const };
    return { ok: true as const, info: toInfo(s) };
  });

function looksLikeXlsx(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return false;
  // Zip entry names are stored uncompressed; a real workbook has [Content_Types].xml and xl/workbook.xml.
  const text = new TextDecoder("latin1").decode(bytes.length > 4_000_000 ? bytes.subarray(bytes.length - 4_000_000) : bytes);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200_000));
  return (text.includes("xl/workbook.xml") || head.includes("xl/workbook.xml")) && (text.includes("[Content_Types].xml") || head.includes("[Content_Types].xml"));
}

export type UploadResult =
  | { ok: true; name: string; stats: CleanStats; sheets?: string[]; skippedSheets?: string[] }
  | { ok: false; name: string; error: string; missing?: string[]; templateMismatch?: boolean };

export const uploadFile = createServerFn({ method: "POST" })
  .validator((i: { token: string; fileName: string; base64: string; consent: boolean }) => {
    const t = tokenInput(i);
    if (typeof i.fileName !== "string" || typeof i.base64 !== "string") throw new Error("Invalid upload");
    return { ...t, fileName: i.fileName.slice(0, 200), base64: i.base64, consent: i.consent === true };
  })
  .handler(async ({ data }): Promise<UploadResult> => {
    const name = data.fileName;
    const db = await admin();
    const s = await requireSession(db, data.token);
    if (!data.consent) return { ok: false, name, error: "Please confirm you are authorised to upload this data." };
    if (s.is_demo) return { ok: false, name, error: "The demo session cannot accept uploads. Start a new analysis instead." };
    if (s.confirmed) return { ok: false, name, error: "This analysis is already confirmed. Start a new analysis to upload more files." };
    if (s.file_count >= MAX_FILES_PER_SESSION) return { ok: false, name, error: `Maximum ${MAX_FILES_PER_SESSION} files per session.` };
    if (!name.toLowerCase().endsWith(".xlsx")) return { ok: false, name, error: "Only .xlsx files are accepted." };

    let bytes: Uint8Array;
    try {
      const bin = atob(data.base64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } catch {
      return { ok: false, name, error: "Upload failed: the file could not be read." };
    }
    if (bytes.length > MAX_FILE_BYTES) return { ok: false, name, error: "File is larger than 10 MB." };
    if (!looksLikeXlsx(bytes)) return { ok: false, name, error: "This is not a real Excel (.xlsx) file, even though the name ends in .xlsx." };

    const XLSX = await import("xlsx");
    type Sheet = { sheet: string; rows: Record<string, unknown>[]; map: ReturnType<typeof mapHeaders>["map"]; missing: string[] };
    const sheets: Sheet[] = [];
    try {
      const wb = XLSX.read(bytes, { type: "array", cellDates: true });
      for (const sheet of wb.SheetNames) {
        const ws = wb.Sheets[sheet];
        if (!ws) continue;
        const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
        const headers = ((aoa[0] ?? []) as unknown[]).map((h) => String(h ?? "").trim());
        // Row keys are the raw header text; trim them too so "Platform " still matches "Platform".
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null, raw: true, blankrows: true })
          .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim(), v])));
        sheets.push({ sheet, rows, ...mapHeaders(headers) });
      }
    } catch {
      return { ok: false, name, error: "Upload failed: the workbook could not be opened." };
    }
    // Every sheet that has all template columns is read (e.g. one sheet per platform); other sheets such as notes are skipped.
    const usable = sheets.filter((sh) => !sh.missing.length && sh.rows.length);
    if (!usable.length) {
      const best = [...sheets].sort((a, b) => a.missing.length - b.missing.length)[0];
      const missing = (best?.missing ?? [...REQUIRED_COLUMNS]) as typeof REQUIRED_COLUMNS;
      if (missing.length === REQUIRED_COLUMNS.length) return { ok: false, name, error: "This file doesn't match the ReturnWise template.", missing, templateMismatch: true };
      if (missing.length) return { ok: false, name, error: `Missing required column(s): ${missing.join(", ")}. This file was not processed.`, missing };
      return { ok: false, name, error: "The file has no data rows." };
    }

    const seen = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const { data: keys } = await db.from("rw_order_lines").select("dedupe_key").eq("session_id", s.id).range(from, from + 999);
      keys?.forEach((k) => seen.add(k.dedupe_key));
      if (!keys || keys.length < 1000) break;
    }
    const total: CleanStats = { uploaded: 0, valid: 0, duplicates: 0, corrected: 0, rejected: 0, flagged: 0 };
    const fileStats: Record<string, string | number>[] = [];
    for (const sh of usable) {
      // Drop all non-standard columns before anything is saved.
      const projected = sh.rows.map((r) => projectRow(r, sh.map));
      sh.rows = [];
      const source = usable.length > 1 ? `${name} › ${sh.sheet}` : name;
      const { clean, problems, stats } = await cleanRows(projected, seen, 2, s.id);
      await insertClean(db, s.id, clean);
      await insertProblems(db, s.id, source, problems);
      fileStats.push({ name: source, ...stats });
      for (const k of Object.keys(total) as (keyof CleanStats)[]) total[k] += stats[k];
    }
    const skipped = sheets.filter((sh) => !usable.includes(sh)).map((sh) => sh.sheet);
    const prev = toInfo(s).stats;
    await db.from("rw_sessions").update({
      file_count: s.file_count + 1,
      stats: { files: [...prev.files.map((f) => ({ ...f })), ...fileStats] },
    }).eq("id", s.id);
    return { ok: true, name, stats: total, sheets: usable.map((sh) => sh.sheet), skippedSheets: skipped };
  });

export const getReview = createServerFn({ method: "POST" })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const db = await admin();
    const s = await requireSession(db, data.token);
    const problems: { file_name: string; row_number: number; kind: string; reason: string }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data: p } = await db.from("rw_rejected_rows").select("file_name,row_number,kind,reason")
        .eq("session_id", s.id).order("id").range(from, from + 999);
      if (p) problems.push(...p);
      if (!p || p.length < 1000) break;
    }
    // Same definitions as the analysis pages: orders = unique order refs, order lines = stored rows.
    const refs = new Set<string>();
    let orderLines = 0;
    for (let from = 0; ; from += 1000) {
      const { data: r } = await db.from("rw_order_lines").select("order_ref").eq("session_id", s.id).order("id").range(from, from + 999);
      r?.forEach((x) => refs.add(x.order_ref));
      orderLines += r?.length ?? 0;
      if (!r || r.length < 1000) break;
    }
    return { info: toInfo(s), problems, counts: { orders: refs.size, orderLines } };
  });

export const confirmAnalysis = createServerFn({ method: "POST" })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const db = await admin();
    const s = await requireSession(db, data.token);
    const { count } = await db.from("rw_order_lines").select("id", { count: "exact", head: true }).eq("session_id", s.id);
    if (!count) throw new Error("There are no valid rows to analyse. Upload a file with valid data first.");
    await db.from("rw_sessions").update({ confirmed: true }).eq("id", s.id);
    const aiOk = await classifySession(db, s.id);
    return { ok: true, aiOk };
  });

export const retryClassification = createServerFn({ method: "POST" })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const db = await admin();
    const s = await requireSession(db, data.token);
    return { aiOk: await classifySession(db, s.id) };
  });

export const getLines = createServerFn({ method: "POST" })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const db = await admin();
    const s = await requireSession(db, data.token);
    const cache = await loadReasonCache(db, s.id);
    const lines: Line[] = [];
    let aiUnavailable = false;
    for (let from = 0; ; from += 1000) {
      const { data: rows } = await db.from("rw_order_lines")
        .select("order_ref,platform,product_id,product_name,category,order_date,price,quantity,discount,payment_type,returned,returned_qty,return_reason")
        .eq("session_id", s.id).order("id").range(from, from + 999);
      for (const { return_reason, ...r } of rows ?? []) {
        const c = r.returned ? resolveReason(return_reason, r.category, cache) : null;
        if (r.returned && needsAi(return_reason, r.category, cache)) aiUnavailable = true;
        lines.push({
          ...r, price: Number(r.price), discount: Number(r.discount),
          reason_category: c?.theme ?? null, reason_label: c?.issue_label ?? null, reason_confidence: c?.confidence ?? null,
        });
      }
      if (!rows || rows.length < 1000) break;
    }
    return { info: toInfo(s), lines, aiUnavailable };
  });

export const endSession = createServerFn({ method: "POST" })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const db = await admin();
    await db.from("rw_sessions").delete().eq("token_hash", await sha256(data.token));
    return { ok: true };
  });

export const saveReport = createServerFn({ method: "POST" })
  .validator((i: { token: string; pdfBase64: string }) => {
    const t = tokenInput(i);
    if (typeof i.pdfBase64 !== "string" || i.pdfBase64.length > 8_000_000) throw new Error("Invalid report");
    return { ...t, pdfBase64: i.pdfBase64 };
  })
  .handler(async ({ data }) => {
    const db = await admin();
    const s = await requireSession(db, data.token);
    const reportToken = randomToken(32);
    const { error } = await db.from("rw_reports").insert({ session_id: s.id, token: reportToken, pdf_base64: data.pdfBase64 });
    if (error) throw new Error("Could not create the link");
    return { reportToken, expiresAt: s.expires_at };
  });

/** "Ask ReturnWise" typed questions: the browser sends only aggregate facts it already shows the seller. */
export const askAssistant = createServerFn({ method: "POST" })
  .validator((i: { token: string; question: string; facts: string }) => {
    const t = tokenInput(i);
    if (typeof i.question !== "string" || !i.question.trim() || i.question.length > 400) throw new Error("Please ask a shorter question.");
    if (typeof i.facts !== "string" || i.facts.length > 30_000) throw new Error("Invalid request");
    return { ...t, question: i.question.trim(), facts: i.facts };
  })
  .handler(async ({ data }) => {
    const db = await admin();
    await requireSession(db, data.token);
    const { answerQuestion } = await import("./ai.server");
    const r = await answerQuestion(scrubPII(data.question), data.facts);
    return r ? { ok: true as const, ...r } : { ok: false as const };
  });
