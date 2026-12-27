import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

const WORK = ["draft", "kontrak", "berjalan", "serah_terima", "selesai", "dibatalkan"];
const TYPES = ["jasa", "alat", "campuran"];
const PHOTO_KINDS = ["pekerjaan", "barang", "serah_terima", "bukti_bayar"];
const DOC_KINDS = ["kontrak", "bast", "invoice", "bukti_bayar", "lainnya"];
const ROLES = ["superadmin", "bos", "pelaksana"];
const ROLE_LABEL: Record<string, string> = { superadmin: "Superadmin", bos: "Bos/Pemilik", pelaksana: "Pelaksana" };
const WORK_LABEL: Record<string, string> = { draft: "Draft", kontrak: "Kontrak", berjalan: "Berjalan", serah_terima: "Serah terima", selesai: "Selesai", dibatalkan: "Dibatalkan" };
const PAY_LABEL: Record<string, string> = { belum_ditagih: "Belum ditagih", menunggu_bayar: "Menunggu bayar", sebagian: "Sebagian", lunas: "Lunas", jatuh_tempo: "Jatuh tempo" };
const JENIS_LABEL: Record<string, string> = { jasa: "Jasa", alat: "Pembelian alat", campuran: "Campuran" };
const DEFAULT_SETTINGS: Record<string, string> = { nama_pt: "PT Pantau Pengadaan", nama_direktur: "", alamat: "", telepon: "", email: "", logo_file: "" };
const SESSION_DAYS = 14;
const MAX_UPLOAD = 12 * 1024 * 1024;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
  "Access-Control-Expose-Headers": "content-disposition",
};

const sb = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
  auth: { persistSession: false, autoRefreshToken: false },
});

class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function fail(message: string, status = 400): never {
  throw new HttpError(message, status);
}

function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) fail(result.error.message, 500);
  return result.data;
}

function jakartaParts(date = new Date()) {
  const text = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => text.find((part) => part.type === type)?.value ?? "00";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, stamp: `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}` };
}

function today() {
  return jakartaParts().day;
}

function nowIso() {
  return jakartaParts().stamp;
}

function addDays(isoDay: string, days: number) {
  const date = new Date(`${isoDay}T00:00:00+07:00`);
  date.setDate(date.getDate() + days);
  return jakartaParts(date).day;
}

function parseDay(value: unknown) {
  const text = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function emptyToNull(value: unknown) {
  const text = String(value ?? "").trim();
  return text || null;
}

function num(value: unknown) {
  return Number(value || 0);
}

function publicUser(user: Record<string, unknown>) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    role_label: ROLE_LABEL[String(user.role)] || user.role,
  };
}

async function hashPassword(password: string, salt?: string) {
  const used = salt || [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(used), iterations: 120000 }, key, 256);
  const hex = [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${used}$${hex}`;
}

async function verifyPassword(password: string, stored: string) {
  const salt = stored.split("$")[0];
  if (!salt || !stored.includes("$")) return false;
  const actual = await hashPassword(password, salt);
  if (actual.length !== stored.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ stored.charCodeAt(i);
  return diff === 0;
}

function routePath(url: URL) {
  let path = decodeURIComponent(url.pathname);
  const marker = "/functions/v1/api";
  const index = path.indexOf(marker);
  if (index >= 0) path = path.slice(index + marker.length) || "/";
  if (path.startsWith("/api/")) path = path.slice(4);
  if (!path.startsWith("/")) path = `/${path}`;
  return path;
}

function tokenFrom(req: Request, url: URL) {
  const header = req.headers.get("authorization") || "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return url.searchParams.get("access_token") || "";
}

async function currentUser(req: Request, url: URL) {
  const token = tokenFrom(req, url);
  if (!token) return null;
  const session = must(await sb.from("sessions").select("user_id, expires_at").eq("token", token).maybeSingle());
  if (!session || String(session.expires_at) <= nowIso()) return null;
  return must(await sb.from("users").select("*").eq("id", session.user_id).maybeSingle());
}

function allow(user: Record<string, unknown>, ...roles: string[]) {
  if (!roles.includes(String(user.role))) fail("Akun ini tidak memiliki izin untuk tindakan tersebut");
}

async function all(table: string, columns = "*") {
  return must(await sb.from(table).select(columns)) as Record<string, unknown>[];
}

async function getSettings() {
  const data = { ...DEFAULT_SETTINGS };
  for (const row of await all("settings", "key, value")) {
    if (row.key && String(row.key) in DEFAULT_SETTINGS) data[String(row.key)] = String(row.value ?? "");
  }
  return {
    ...data,
    logo_url: data.logo_file ? `/branding/logo?v=${encodeURIComponent(data.logo_file)}` : "",
  };
}

async function paidTotal(projectId: number) {
  const rows = must(await sb.from("payments").select("jumlah").eq("project_id", projectId)) as { jumlah: number }[];
  return rows.reduce((sum, row) => sum + num(row.jumlah), 0);
}

async function countRows(table: string, filters: Record<string, unknown>) {
  let query = sb.from(table).select("id", { count: "exact", head: true });
  for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
  const result = await query;
  if (result.error) fail(result.error.message, 500);
  return result.count || 0;
}

async function photoCount(projectId: number, kinds?: string[]) {
  let query = sb.from("photos").select("id", { count: "exact", head: true }).eq("project_id", projectId);
  if (kinds?.length) query = query.in("kategori", kinds);
  const result = await query;
  if (result.error) fail(result.error.message, 500);
  return result.count || 0;
}

async function refreshPaymentStatus(projectId: number) {
  const project = must(await sb.from("projects").select("*").eq("id", projectId).maybeSingle());
  if (!project) return "belum_ditagih";
  const paid = await paidTotal(projectId);
  const nilai = num(project.nilai_kontrak);
  const invoices = await countRows("invoices", { project_id: projectId });
  let due = parseDay(project.tgl_jatuh_tempo);
  const invoiceRows = must(await sb.from("invoices").select("jatuh_tempo").eq("project_id", projectId)) as { jatuh_tempo: string | null }[];
  const invoiceDue = invoiceRows.map((row) => parseDay(row.jatuh_tempo)).filter(Boolean).sort()[0] || "";
  if (invoiceDue && (!due || invoiceDue < due)) due = invoiceDue;
  let status = "belum_ditagih";
  if (nilai > 0 && paid >= nilai) status = "lunas";
  else if (paid > 0) status = "sebagian";
  else if (invoices > 0) status = "menunggu_bayar";
  if (status !== "lunas" && due && due < today() && (invoices > 0 || paid > 0 || project.status_kerja === "selesai")) status = "jatuh_tempo";
  must(await sb.from("projects").update({ status_bayar: status, updated_at: nowIso() }).eq("id", projectId));
  return status;
}

async function refreshAllPayments() {
  const projects = must(await sb.from("projects").select("id")) as { id: number }[];
  for (const project of projects) await refreshPaymentStatus(project.id);
}

async function syncProjectJenis(projectId: number) {
  const items = must(await sb.from("items").select("jenis").eq("project_id", projectId)) as { jenis: string }[];
  const kinds = new Set(items.map((item) => item.jenis));
  if (!kinds.size) return null;
  const jenis = kinds.size === 1 ? [...kinds][0] : "campuran";
  const current = must(await sb.from("projects").select("jenis").eq("id", projectId).maybeSingle());
  if (current && current.jenis !== jenis) {
    must(await sb.from("projects").update({ jenis, updated_at: nowIso() }).eq("id", projectId));
  }
  return jenis;
}

async function kelengkapan(project: Record<string, unknown>) {
  const projectId = num(project.id);
  const checks = {
    item: (await countRows("items", { project_id: projectId })) > 0,
    foto: (await photoCount(projectId)) > 0,
    kontrak: (await countRows("documents", { project_id: projectId, jenis: "kontrak" })) > 0,
    bast: (await countRows("documents", { project_id: projectId, jenis: "bast" })) > 0 || (await photoCount(projectId, ["serah_terima"])) > 0,
    invoice: (await countRows("invoices", { project_id: projectId })) > 0,
    selesai: project.status_kerja === "selesai",
    lunas: project.status_bayar === "lunas",
  };
  const siap = Object.values(checks).filter(Boolean).length;
  const total = Object.keys(checks).length;
  return { cek: checks, siap, total, persen: Math.round((siap * 100) / total) };
}

async function projectPayload(projectId: number, detail = false) {
  const project = must(await sb.from("projects").select("*").eq("id", projectId).maybeSingle());
  if (!project) return null;
  const instansi = must(await sb.from("instansi").select("nama, pic_nama, pic_telepon").eq("id", project.instansi_id).maybeSingle());
  const data: Record<string, unknown> = {
    ...project,
    instansi_nama: instansi?.nama || "",
    instansi_pic: instansi?.pic_nama || "",
    instansi_telepon: instansi?.pic_telepon || "",
  };
  const paid = await paidTotal(projectId);
  data.total_dibayar = paid;
  data.sisa_tagihan = Math.max(0, num(data.nilai_kontrak) - paid);
  data.jumlah_foto = await photoCount(projectId);
  data.jumlah_invoice = await countRows("invoices", { project_id: projectId });
  data.status_kerja_label = WORK_LABEL[String(data.status_kerja)] || data.status_kerja;
  data.status_bayar_label = PAY_LABEL[String(data.status_bayar)] || data.status_bayar;
  data.perlu_tagih = data.status_kerja === "selesai" && ["belum_ditagih", "menunggu_bayar", "sebagian", "jatuh_tempo"].includes(String(data.status_bayar));
  const target = parseDay(data.tgl_target);
  data.terlambat = Boolean(target && target < today() && !["selesai", "dibatalkan"].includes(String(data.status_kerja)));
  data.pekerjaan_selesai = data.status_kerja === "selesai";
  data.sudah_lunas = data.status_bayar === "lunas";
  data.jumlah_dokumen = await countRows("documents", { project_id: projectId });
  data.kelengkapan = await kelengkapan(data);
  if (detail) {
    const photos = must(await sb.from("photos").select("*").eq("project_id", projectId).order("id", { ascending: false })) as Record<string, unknown>[];
    const items = must(await sb.from("items").select("*").eq("project_id", projectId).order("id")) as Record<string, unknown>[];
    data.items = items.map((item) => ({ ...item, photos: photos.filter((photo) => photo.item_id === item.id) }));
    data.photos = photos;
    data.documents = must(await sb.from("documents").select("*").eq("project_id", projectId).order("id", { ascending: false }));
    data.invoices = must(await sb.from("invoices").select("*").eq("project_id", projectId).order("tanggal", { ascending: false }).order("id", { ascending: false }));
    data.payments = must(await sb.from("payments").select("*").eq("project_id", projectId).order("tanggal", { ascending: false }).order("id", { ascending: false }));
    const logs = must(await sb.from("status_logs").select("*").eq("project_id", projectId).order("id", { ascending: false })) as Record<string, unknown>[];
    const users = await all("users", "id, name");
    const names = new Map(users.map((user) => [user.id, user.name]));
    data.logs = logs.map((log) => ({ ...log, user_name: names.get(log.user_id) || null }));
  }
  return data;
}

async function listProjects(query: URLSearchParams) {
  const projects = must(await sb.from("projects").select("id, nama, kode, jenis, status_kerja, status_bayar, instansi_id, pic_internal, updated_at").order("updated_at", { ascending: false }).order("id", { ascending: false })) as Record<string, unknown>[];
  const instansi = await all("instansi", "id, nama");
  const names = new Map(instansi.map((row) => [row.id, String(row.nama || "")]));
  const q = (query.get("q") || "").trim().toLowerCase();
  let ids = projects.filter((project) => {
    if (q) {
      const hay = `${project.nama} ${project.kode} ${names.get(project.instansi_id) || ""} ${project.pic_internal}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    for (const field of ["status_kerja", "status_bayar", "jenis"]) {
      const value = (query.get(field) || "").trim();
      if (value && project[field] !== value) return false;
    }
    const instansiId = (query.get("instansi_id") || "").trim();
    if (instansiId && String(project.instansi_id) !== instansiId) return false;
    return true;
  }).map((project) => num(project.id));
  let payload = [];
  for (const id of ids) {
    const item = await projectPayload(id);
    if (item) payload.push(item);
  }
  const alert = (query.get("alert") || "").trim();
  if (alert === "selesai_belum_lunas") payload = payload.filter((project) => project.status_kerja === "selesai" && project.status_bayar !== "lunas");
  else if (alert === "jatuh_tempo") payload = payload.filter((project) => project.status_bayar === "jatuh_tempo");
  else if (alert === "terlambat") payload = payload.filter((project) => project.terlambat);
  else if (alert === "hampir_deadline") {
    const limit = addDays(today(), 7);
    payload = payload.filter((project) => {
      const target = parseDay(project.tgl_target);
      return target && !["selesai", "dibatalkan"].includes(String(project.status_kerja)) && today() <= target && target <= limit;
    });
  } else if (alert === "perlu_foto") {
    payload = payload.filter((project) => num(project.jumlah_foto) === 0 && !["draft", "dibatalkan"].includes(String(project.status_kerja)));
  }
  return payload;
}

function alertItem(project: Record<string, unknown>, jenis: string, pesan: string) {
  return {
    jenis,
    pesan,
    project_id: project.id,
    kode: project.kode,
    nama: project.nama,
    instansi: project.instansi_nama,
    status_kerja: project.status_kerja,
    status_bayar: project.status_bayar,
    sisa_tagihan: project.sisa_tagihan,
  };
}

async function buildAlerts(projects?: Record<string, unknown>[]) {
  const list = projects || await listProjects(new URLSearchParams());
  const alerts = [];
  const limit = addDays(today(), 7);
  const payLimit = addDays(today(), 3);
  for (const project of list) {
    if (project.status_kerja === "dibatalkan") continue;
    if (project.status_kerja === "selesai" && project.status_bayar === "belum_ditagih") alerts.push(alertItem(project, "tagih", "Pekerjaan selesai, invoice belum dibuat"));
    if (project.status_kerja === "selesai" && ["menunggu_bayar", "sebagian"].includes(String(project.status_bayar))) alerts.push(alertItem(project, "bayar", "Pekerjaan selesai, pembayaran belum lunas"));
    if (project.status_bayar === "jatuh_tempo") alerts.push(alertItem(project, "jatuh_tempo", "Tagihan sudah melewati jatuh tempo"));
    if (project.terlambat) alerts.push(alertItem(project, "terlambat", "Target selesai sudah lewat dan pekerjaan belum selesai"));
    const target = parseDay(project.tgl_target);
    if (target && !["selesai", "dibatalkan"].includes(String(project.status_kerja)) && today() <= target && target <= limit) alerts.push(alertItem(project, "deadline", "Target selesai dalam 7 hari"));
    const due = parseDay(project.tgl_jatuh_tempo);
    if (due && project.status_bayar !== "lunas" && today() <= due && due <= payLimit) alerts.push(alertItem(project, "jatuh_tempo_dekat", "Jatuh tempo pembayaran dalam 3 hari"));
    if (num(project.jumlah_foto) === 0 && !["draft", "dibatalkan"].includes(String(project.status_kerja))) alerts.push(alertItem(project, "foto", "Belum ada dokumentasi foto pekerjaan atau barang"));
    if (["serah_terima", "selesai"].includes(String(project.status_kerja)) && (await photoCount(num(project.id), ["serah_terima", "pekerjaan", "barang"])) === 0) {
      alerts.push(alertItem(project, "foto", "Serah terima belum dilengkapi foto dokumentasi"));
    }
  }
  const order: Record<string, number> = { jatuh_tempo: 0, tagih: 1, terlambat: 2, bayar: 3, foto: 4, deadline: 5, jatuh_tempo_dekat: 6 };
  alerts.sort((a, b) => (order[a.jenis] ?? 9) - (order[b.jenis] ?? 9));
  return alerts;
}

async function pantauanInstansi(projects: Record<string, unknown>[]) {
  const rows = [];
  const instansi = must(await sb.from("instansi").select("*").order("nama")) as Record<string, unknown>[];
  for (const row of instansi) {
    const milik = projects.filter((project) => project.instansi_id === row.id && project.status_kerja !== "dibatalkan");
    const belumSelesai = milik.filter((project) => project.status_kerja !== "selesai");
    const belumLunas = milik.filter((project) => project.status_bayar !== "lunas");
    rows.push({
      id: row.id,
      nama: row.nama,
      pic_nama: row.pic_nama,
      jumlah_proyek: milik.length,
      belum_selesai: belumSelesai.length,
      belum_lunas: belumLunas.length,
      sisa_tagihan: milik.reduce((sum, project) => sum + num(project.sisa_tagihan), 0),
      pekerjaan_beres: milik.length > 0 && belumSelesai.length === 0,
      pembayaran_beres: milik.length > 0 && belumLunas.length === 0,
    });
  }
  return rows;
}

function agendaProyek(projects: Record<string, unknown>[]) {
  const items = [];
  const horizon = addDays(today(), 14);
  for (const project of projects) {
    if (project.status_kerja === "dibatalkan") continue;
    const target = parseDay(project.tgl_target);
    const due = parseDay(project.tgl_jatuh_tempo);
    if (target && project.status_kerja !== "selesai" && target <= horizon) {
      items.push({ project_id: project.id, tanggal: project.tgl_target, jenis: "target_selesai", judul: "Target selesai", nama: project.nama, instansi: project.instansi_nama, terlambat: target < today() });
    }
    if (due && project.status_bayar !== "lunas" && due <= horizon) {
      items.push({ project_id: project.id, tanggal: project.tgl_jatuh_tempo, jenis: "jatuh_tempo", judul: "Jatuh tempo pembayaran", nama: project.nama, instansi: project.instansi_nama, terlambat: due < today() });
    }
  }
  items.sort((a, b) => String(a.tanggal || "9999").localeCompare(String(b.tanggal || "9999")) || String(a.nama).localeCompare(String(b.nama)));
  return items;
}

async function dashboardPayload() {
  const projects = await listProjects(new URLSearchParams());
  const active = projects.filter((project) => !["selesai", "dibatalkan"].includes(String(project.status_kerja)));
  const doneUnpaid = projects.filter((project) => project.status_kerja === "selesai" && project.status_bayar !== "lunas");
  const overdue = projects.filter((project) => project.status_bayar === "jatuh_tempo");
  const late = projects.filter((project) => project.terlambat);
  const near = await listProjects(new URLSearchParams({ alert: "hampir_deadline" }));
  const noPhoto = await listProjects(new URLSearchParams({ alert: "perlu_foto" }));
  const piutang = projects.filter((project) => project.status_bayar !== "lunas" && project.status_kerja !== "dibatalkan").reduce((sum, project) => sum + num(project.sisa_tagihan), 0);
  const alerts = await buildAlerts(projects);
  return {
    ringkasan: {
      proyek_aktif: active.length,
      selesai_belum_lunas: doneUnpaid.length,
      jatuh_tempo: overdue.length,
      terlambat: late.length,
      hampir_deadline: near.length,
      perlu_foto: noPhoto.length,
      total_piutang: piutang,
      total_proyek: projects.length,
    },
    prioritas: projects.filter((project) => project.perlu_tagih || project.status_bayar === "jatuh_tempo" || project.terlambat || num(project.jumlah_foto) === 0)
      .sort((a, b) => (a.status_bayar === "jatuh_tempo" ? 0 : 1) - (b.status_bayar === "jatuh_tempo" ? 0 : 1) || (a.perlu_tagih ? 0 : 1) - (b.perlu_tagih ? 0 : 1) || num(b.sisa_tagihan) - num(a.sisa_tagihan))
      .slice(0, 8),
    alerts: alerts.slice(0, 12),
    terbaru: projects.slice(0, 8),
    pantauan: await pantauanInstansi(projects),
    agenda: agendaProyek(projects),
  };
}

async function reportsPayload(instansiId?: string) {
  let instansi = null;
  const query = new URLSearchParams();
  if (instansiId) {
    instansi = must(await sb.from("instansi").select("*").eq("id", Number(instansiId)).maybeSingle());
    if (!instansi) fail("Instansi tidak ditemukan");
    query.set("instansi_id", instansiId);
  }
  const projects = await listProjects(query);
  const byInstansi: Record<string, Record<string, unknown>> = {};
  for (const project of projects) {
    const key = String(project.instansi_id);
    const bucket = byInstansi[key] || { instansi_id: project.instansi_id, instansi: project.instansi_nama, jumlah_proyek: 0, proyek_aktif: 0, nilai_kontrak: 0, total_dibayar: 0, sisa_tagihan: 0 };
    bucket.jumlah_proyek = num(bucket.jumlah_proyek) + 1;
    if (!["selesai", "dibatalkan"].includes(String(project.status_kerja))) bucket.proyek_aktif = num(bucket.proyek_aktif) + 1;
    if (project.status_kerja !== "dibatalkan") {
      bucket.nilai_kontrak = num(bucket.nilai_kontrak) + num(project.nilai_kontrak);
      bucket.total_dibayar = num(bucket.total_dibayar) + num(project.total_dibayar);
      bucket.sisa_tagihan = num(bucket.sisa_tagihan) + num(project.sisa_tagihan);
    }
    byInstansi[key] = bucket;
  }
  const selesaiBelumLunas = projects.filter((project) => project.status_kerja === "selesai" && project.status_bayar !== "lunas");
  const piutang = projects.filter((project) => num(project.sisa_tagihan) > 0 && project.status_kerja !== "dibatalkan");
  const terlambat = projects.filter((project) => project.terlambat);
  const aktif = projects.filter((project) => !["selesai", "dibatalkan"].includes(String(project.status_kerja)));
  return {
    perusahaan: await getSettings(),
    instansi,
    lingkup: instansi ? instansi.nama : "Semua instansi",
    ringkasan: {
      jumlah_proyek: projects.length,
      proyek_aktif: aktif.length,
      selesai_belum_lunas: selesaiBelumLunas.length,
      terlambat: terlambat.length,
      nilai_kontrak: projects.filter((project) => project.status_kerja !== "dibatalkan").reduce((sum, project) => sum + num(project.nilai_kontrak), 0),
      total_dibayar: projects.filter((project) => project.status_kerja !== "dibatalkan").reduce((sum, project) => sum + num(project.total_dibayar), 0),
      total_piutang: piutang.reduce((sum, project) => sum + num(project.sisa_tagihan), 0),
    },
    per_instansi: Object.values(byInstansi).sort((a, b) => num(b.sisa_tagihan) - num(a.sisa_tagihan)),
    proyek: projects,
    selesai_belum_lunas: selesaiBelumLunas,
    piutang,
    terlambat,
    dibuat_pada: nowIso(),
  };
}

function rupiahText(value: unknown) {
  return "Rp " + Math.round(num(value)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function reportFilename(settings: Record<string, string>, extension: string, instansiName?: string | null) {
  const slug = (settings.nama_pt || "PT").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "PT";
  if (instansiName) {
    const instansiSlug = instansiName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "Instansi";
    return `Laporan-${slug}-${instansiSlug}-${today()}.${extension}`;
  }
  return `Laporan-${slug}-${today()}.${extension}`;
}

function xmlEscape(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[ch] || ch));
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: { name: string; data: Uint8Array }[]) {
  const chunks: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  const encoder = new TextEncoder();
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(8, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, file.data.length, true);
    view.setUint32(22, file.data.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    chunks.push(local, file.data);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, file.data.length, true);
    centralView.setUint32(24, file.data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length + file.data.length;
  }
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  const total = offset + centralSize + end.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of [...chunks, ...centrals, end]) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

function sheetXml(rows: unknown[][]) {
  const body = rows.map((row, rowIndex) => {
    const cells = row.map((value, colIndex) => {
      const ref = `${String.fromCharCode(65 + colIndex)}${rowIndex + 1}`;
      if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(value)}</t></is></c>`;
    }).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

function buildExcel(payload: Record<string, unknown>) {
  const settings = payload.perusahaan as Record<string, string>;
  const summary = payload.ringkasan as Record<string, number>;
  const sheets: { name: string; rows: unknown[][] }[] = [
    {
      name: "Identitas",
      rows: [
        [settings.nama_pt],
        [`Laporan ${payload.lingkup || "Semua instansi"}`],
        [`Direktur: ${settings.nama_direktur || "-"}`],
        [`Dicetak ${payload.dibuat_pada}`],
        [],
        ["Alamat", settings.alamat || "-"],
        ["Telepon", settings.telepon || "-"],
        ["Email", settings.email || "-"],
        [],
        ["Jumlah proyek", summary.jumlah_proyek],
        ["Proyek aktif", summary.proyek_aktif],
        ["Selesai belum lunas", summary.selesai_belum_lunas],
        ["Pekerjaan terlambat", summary.terlambat],
        ["Nilai kontrak", summary.nilai_kontrak],
        ["Total dibayar", summary.total_dibayar],
        ["Total piutang", summary.total_piutang],
      ],
    },
    {
      name: "Piutang instansi",
      rows: [["Instansi", "Jumlah proyek", "Proyek aktif", "Nilai kontrak", "Dibayar", "Sisa tagihan"], ...(payload.per_instansi as Record<string, unknown>[]).map((row) => [row.instansi, row.jumlah_proyek, row.proyek_aktif, row.nilai_kontrak, row.total_dibayar, row.sisa_tagihan])],
    },
  ];
  const projectRows = (projects: Record<string, unknown>[]) => projects.map((project) => [project.kode, project.instansi_nama, project.nama, JENIS_LABEL[String(project.jenis)] || project.jenis, project.status_kerja_label, project.status_bayar_label, project.nilai_kontrak, project.total_dibayar, project.sisa_tagihan, project.tgl_target || "-", project.tgl_jatuh_tempo || "-"]);
  const headers = ["Kode", "Instansi", "Proyek", "Jenis", "Status kerja", "Status bayar", "Nilai kontrak", "Dibayar", "Sisa", "Target", "Jatuh tempo"];
  sheets.push({ name: "Semua proyek", rows: [headers, ...projectRows(payload.proyek as Record<string, unknown>[])] });
  sheets.push({ name: "Selesai belum lunas", rows: [headers, ...projectRows(payload.selesai_belum_lunas as Record<string, unknown>[])] });
  sheets.push({ name: "Terlambat", rows: [headers, ...projectRows(payload.terlambat as Record<string, unknown>[])] });
  sheets.push({ name: "Piutang", rows: [headers, ...projectRows(payload.piutang as Record<string, unknown>[])] });
  const encoder = new TextEncoder();
  const files = [
    { name: "[Content_Types].xml", data: encoder.encode(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`) },
    { name: "_rels/.rels", data: encoder.encode(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: "xl/workbook.xml", data: encoder.encode(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets></workbook>`) },
    { name: "xl/_rels/workbook.xml.rels", data: encoder.encode(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}</Relationships>`) },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: encoder.encode(sheetXml(sheet.rows)) })),
  ];
  return zipStore(files);
}

async function buildPdf(payload: Record<string, unknown>) {
  const settings = payload.perusahaan as Record<string, string>;
  const summary = payload.ringkasan as Record<string, number>;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageSize: [number, number] = [841.89, 595.28];
  let page = pdf.addPage(pageSize);
  let y = 560;
  const ink = rgb(0.07, 0.2, 0.24);
  const draw = (text: string, size: number, face = font, color = ink) => {
    page.drawText(text.slice(0, 140), { x: 28, y, size, font: face, color });
    y -= size + 6;
  };
  const ensure = (need: number) => {
    if (y < need) {
      page = pdf.addPage(pageSize);
      y = 560;
    }
  };
  if (settings.logo_file) {
    const downloaded = await sb.storage.from("pantau").download(settings.logo_file);
    if (downloaded.data) {
      try {
        const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
        const image = settings.logo_file.toLowerCase().endsWith(".png") ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        page.drawImage(image, { x: 28, y: 530, width: 42, height: 42 });
        y = 520;
      } catch {
        y = 560;
      }
    }
  }
  draw(settings.nama_pt || "PT", 16, bold);
  draw(`Direktur: ${settings.nama_direktur || "-"}`, 10);
  draw(`Laporan ${payload.lingkup || "Semua instansi"}`, 10);
  draw(`Dicetak ${payload.dibuat_pada}`, 9);
  y -= 6;
  draw(`Proyek ${summary.jumlah_proyek} | Aktif ${summary.proyek_aktif} | Selesai belum lunas ${summary.selesai_belum_lunas} | Terlambat ${summary.terlambat}`, 9, bold);
  draw(`Nilai kontrak ${rupiahText(summary.nilai_kontrak)} | Dibayar ${rupiahText(summary.total_dibayar)} | Piutang ${rupiahText(summary.total_piutang)}`, 9);
  const section = (title: string, rows: string[]) => {
    ensure(40);
    y -= 8;
    draw(title, 11, bold);
    for (const row of rows) {
      ensure(18);
      draw(row, 8);
    }
  };
  section("Piutang per instansi", (payload.per_instansi as Record<string, unknown>[]).map((row) => `${row.instansi} | proyek ${row.jumlah_proyek} | sisa ${rupiahText(row.sisa_tagihan)}`));
  const projectLine = (project: Record<string, unknown>) => `${project.kode} | ${project.instansi_nama} | ${project.nama} | ${project.status_kerja_label} | ${project.status_bayar_label} | sisa ${rupiahText(project.sisa_tagihan)}`;
  section("Semua proyek", (payload.proyek as Record<string, unknown>[]).map(projectLine));
  section("Selesai, belum lunas", (payload.selesai_belum_lunas as Record<string, unknown>[]).map(projectLine));
  section("Pekerjaan terlambat", (payload.terlambat as Record<string, unknown>[]).map(projectLine));
  section("Piutang berjalan", (payload.piutang as Record<string, unknown>[]).map(projectLine));
  return await pdf.save();
}

function download(data: Uint8Array, mime: string, filename: string) {
  const ascii = filename.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-|-$/g, "") || "laporan";
  return new Response(data, {
    headers: {
      ...cors,
      "Content-Type": mime,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}

async function readJson(req: Request) {
  const text = await req.text();
  if (!text) return {};
  return JSON.parse(text);
}

function requireFields(data: Record<string, unknown>, fields: string[]) {
  const missing = fields.filter((field) => String(data[field] ?? "").trim() === "");
  if (missing.length) fail("Lengkapi data: " + missing.join(", "));
}

async function nextSequence(table: string, column: string, prefix: string) {
  const rows = must(await sb.from(table).select(column)) as Record<string, string>[];
  let highest = 0;
  for (const row of rows) {
    const value = String(row[column] || "");
    if (!value.startsWith(prefix)) continue;
    const tail = Number(value.split("-").pop());
    if (Number.isFinite(tail)) highest = Math.max(highest, tail);
  }
  return `${prefix}${String(highest + 1).padStart(3, "0")}`;
}

async function logChange(projectId: number, userId: unknown, field: string, oldValue: unknown, newValue: unknown, catatan = "") {
  must(await sb.from("status_logs").insert({ project_id: projectId, user_id: userId, field, old_value: oldValue, new_value: newValue, catatan, created_at: nowIso() }));
}

async function removeUpload(filename: string) {
  const name = filename.split("/").pop() || "";
  if (name) await sb.storage.from("pantau").remove([name]);
}

async function saveUpload(file: File, allowed: string[]) {
  const original = file.name || "berkas";
  const ext = original.includes(".") ? `.${original.split(".").pop()?.toLowerCase()}` : "";
  if (!allowed.includes(ext)) fail("Format berkas tidak didukung");
  if (!file.size || file.size > MAX_UPLOAD) fail("Ukuran unggahan tidak valid atau melebihi 12 MB");
  return { original, ext, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type || "application/octet-stream" };
}

async function storeFile(filename: string, bytes: Uint8Array, type: string) {
  const result = await sb.storage.from("pantau").upload(filename, bytes, { contentType: type, upsert: true });
  if (result.error) fail(result.error.message, 500);
}

function mimeOf(name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  return ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", pdf: "application/pdf" } as Record<string, string>)[ext || ""] || "application/octet-stream";
}

async function serveStored(filename: string) {
  const name = filename.split("/").pop() || "";
  const result = await sb.storage.from("pantau").download(name);
  if (result.error || !result.data) return json({ error: "Berkas tidak ditemukan" }, 404);
  return new Response(result.data, { headers: { ...cors, "Content-Type": mimeOf(name), "Cache-Control": "no-store" } });
}

async function handle(req: Request) {
  const url = new URL(req.url);
  const path = routePath(url);
  const method = req.method.toUpperCase();

  if (path === "/branding/logo" && method === "GET") {
    const settings = await getSettings();
    if (!settings.logo_file) return json({ error: "Logo PT belum diunggah" }, 404);
    return serveStored(settings.logo_file);
  }
  if (path === "/brand" && method === "GET") {
    const settings = await getSettings();
    return json({ nama_pt: settings.nama_pt, nama_direktur: settings.nama_direktur || "", logo_url: settings.logo_url || "" });
  }
  if (path === "/login" && method === "POST") {
    const data = await readJson(req);
    const username = String(data.username || "").trim();
    const password = String(data.password || "");
    const user = must(await sb.from("users").select("*").eq("username", username).maybeSingle());
    if (!user || !(await verifyPassword(password, String(user.password_hash)))) return json({ error: "Nama pengguna atau kata sandi salah" }, 401);
    const token = [...crypto.getRandomValues(new Uint8Array(24))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const expires = jakartaParts(new Date(Date.now() + SESSION_DAYS * 86400000)).stamp;
    must(await sb.from("sessions").insert({ token, user_id: user.id, expires_at: expires }));
    return json({ user: publicUser(user), token });
  }

  if (path.startsWith("/uploads/") && method === "GET") {
    const user = await currentUser(req, url);
    if (!user) return json({ error: "Silakan masuk terlebih dahulu" }, 401);
    return serveStored(path.slice("/uploads/".length));
  }

  const user = await currentUser(req, url);
  if (!user) return json({ error: "Silakan masuk terlebih dahulu" }, 401);

  if (path === "/logout" && method === "POST") {
    const token = tokenFrom(req, url);
    if (token) must(await sb.from("sessions").delete().eq("token", token));
    return json({ ok: true });
  }
  if (path === "/me" && method === "GET") return json({ user: publicUser(user) });

  if ((path === "/reports/excel" || path === "/reports/pdf") && method === "GET") {
    await refreshAllPayments();
    const payload = await reportsPayload(url.searchParams.get("instansi_id") || undefined);
    const instansiName = payload.instansi ? String((payload.instansi as Record<string, unknown>).nama) : null;
    if (path.endsWith("/excel")) return download(buildExcel(payload), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", reportFilename(payload.perusahaan as Record<string, string>, "xlsx", instansiName));
    return download(await buildPdf(payload), "application/pdf", reportFilename(payload.perusahaan as Record<string, string>, "pdf", instansiName));
  }

  if (path === "/dashboard" && method === "GET") {
    await refreshAllPayments();
    return json(await dashboardPayload());
  }
  if (path === "/alerts" && method === "GET") return json({ alerts: await buildAlerts() });
  if (path === "/reports" && method === "GET") {
    await refreshAllPayments();
    return json(await reportsPayload(url.searchParams.get("instansi_id") || undefined));
  }
  if (path === "/settings" && method === "GET") return json(await getSettings());
  if (path === "/settings" && method === "PUT") {
    allow(user, "superadmin");
    const data = await readJson(req);
    const namaPt = String(data.nama_pt || "").trim();
    const namaDirektur = String(data.nama_direktur || "").trim();
    if (namaPt.length < 2) fail("Nama PT wajib diisi");
    if (namaPt.length > 120) fail("Nama PT maksimal 120 karakter");
    if (namaDirektur.length < 2) fail("Nama direktur wajib diisi");
    if (namaDirektur.length > 80) fail("Nama direktur maksimal 80 karakter");
    const values = { nama_pt: namaPt, nama_direktur: namaDirektur, alamat: String(data.alamat || "").trim(), telepon: String(data.telepon || "").trim(), email: String(data.email || "").trim() };
    for (const [key, value] of Object.entries(values)) must(await sb.from("settings").upsert({ key, value }));
    return json(await getSettings());
  }
  if (path === "/settings/logo" && method === "POST") {
    allow(user, "superadmin");
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) fail("Pilih berkas logo PT terlebih dahulu");
    const saved = await saveUpload(file, [".png", ".jpg", ".jpeg", ".webp"]);
    const settings = await getSettings();
    const filename = `company-logo${saved.ext}`;
    await storeFile(filename, saved.bytes, saved.type);
    if (settings.logo_file && settings.logo_file !== filename) await removeUpload(settings.logo_file);
    must(await sb.from("settings").upsert({ key: "logo_file", value: filename }));
    return json(await getSettings());
  }
  if (path === "/users" && method === "GET") {
    allow(user, "superadmin");
    const users = must(await sb.from("users").select("*").order("id")) as Record<string, unknown>[];
    return json({ users: users.map(publicUser) });
  }
  if (path === "/users" && method === "POST") {
    allow(user, "superadmin");
    const data = await readJson(req);
    requireFields(data, ["username", "password", "name", "role"]);
    if (!ROLES.includes(String(data.role))) fail("Peran tidak valid");
    if (String(data.password).length < 6) fail("Kata sandi minimal 6 karakter");
    const inserted = await sb.from("users").insert({ username: String(data.username).trim(), password_hash: await hashPassword(String(data.password)), name: String(data.name).trim(), role: data.role, created_at: nowIso() });
    if (inserted.error) fail(inserted.error.code === "23505" ? "Nama pengguna sudah dipakai" : inserted.error.message);
    const users = must(await sb.from("users").select("*").order("id")) as Record<string, unknown>[];
    return json({ users: users.map(publicUser) }, 201);
  }
  if (path === "/password" && method === "POST") {
    const data = await readJson(req);
    requireFields(data, ["lama", "baru"]);
    const current = must(await sb.from("users").select("*").eq("id", user.id).maybeSingle());
    if (!current || !(await verifyPassword(String(data.lama), String(current.password_hash)))) fail("Kata sandi lama tidak sesuai");
    if (String(data.baru).length < 6) fail("Kata sandi baru minimal 6 karakter");
    must(await sb.from("users").update({ password_hash: await hashPassword(String(data.baru)) }).eq("id", user.id));
    return json({ ok: true });
  }

  if (path === "/instansi" && method === "GET") {
    const rows = must(await sb.from("instansi").select("*").order("nama")) as Record<string, unknown>[];
    const result = [];
    for (const row of rows) {
      const projects = [];
      const ids = must(await sb.from("projects").select("id").eq("instansi_id", row.id)) as { id: number }[];
      for (const item of ids) {
        const payload = await projectPayload(item.id);
        if (payload) projects.push(payload);
      }
      result.push({
        ...row,
        jumlah_proyek: projects.length,
        proyek_aktif: projects.filter((project) => !["selesai", "dibatalkan"].includes(String(project.status_kerja))).length,
        sisa_tagihan: projects.filter((project) => project.status_kerja !== "dibatalkan").reduce((sum, project) => sum + num(project.sisa_tagihan), 0),
        belum_selesai: projects.filter((project) => !["selesai", "dibatalkan"].includes(String(project.status_kerja))).length,
        belum_lunas: projects.filter((project) => project.status_kerja !== "dibatalkan" && project.status_bayar !== "lunas").length,
      });
    }
    return json({ instansi: result });
  }
  if (path === "/instansi" && method === "POST") {
    allow(user, "superadmin", "bos", "pelaksana");
    const data = await readJson(req);
    requireFields(data, ["nama"]);
    const inserted = must(await sb.from("instansi").insert({
      nama: String(data.nama).trim(),
      alamat: String(data.alamat || "").trim(),
      pic_nama: String(data.pic_nama || "").trim(),
      pic_telepon: String(data.pic_telepon || "").trim(),
      catatan: String(data.catatan || "").trim(),
      created_at: nowIso(),
    }).select("*").single());
    return json({ instansi: inserted }, 201);
  }
  const instansiMatch = path.match(/^\/instansi\/(\d+)$/);
  if (instansiMatch && method === "GET") {
    const row = must(await sb.from("instansi").select("*").eq("id", Number(instansiMatch[1])).maybeSingle());
    if (!row) return json({ error: "Instansi tidak ditemukan" }, 404);
    const ids = must(await sb.from("projects").select("id").eq("instansi_id", row.id).order("id", { ascending: false })) as { id: number }[];
    const projects = [];
    for (const item of ids) {
      const payload = await projectPayload(item.id);
      if (payload) projects.push(payload);
    }
    return json({ instansi: { ...row, projects, sisa_tagihan: projects.filter((project) => project.status_kerja !== "dibatalkan").reduce((sum, project) => sum + num(project.sisa_tagihan), 0) } });
  }
  if (instansiMatch && method === "PUT") {
    allow(user, "superadmin", "bos", "pelaksana");
    const data = await readJson(req);
    requireFields(data, ["nama"]);
    must(await sb.from("instansi").update({
      nama: String(data.nama).trim(),
      alamat: String(data.alamat || "").trim(),
      pic_nama: String(data.pic_nama || "").trim(),
      pic_telepon: String(data.pic_telepon || "").trim(),
      catatan: String(data.catatan || "").trim(),
    }).eq("id", Number(instansiMatch[1])));
    return json({ instansi: must(await sb.from("instansi").select("*").eq("id", Number(instansiMatch[1])).maybeSingle()) });
  }
  if (instansiMatch && method === "DELETE") {
    allow(user, "superadmin", "bos");
    const used = await countRows("projects", { instansi_id: Number(instansiMatch[1]) });
    if (used) fail("Instansi masih memiliki proyek");
    must(await sb.from("instansi").delete().eq("id", Number(instansiMatch[1])));
    return json({ ok: true });
  }

  if (path === "/projects" && method === "GET") {
    await refreshAllPayments();
    return json({ projects: await listProjects(url.searchParams) });
  }
  if (path === "/projects" && method === "POST") {
    allow(user, "superadmin", "bos", "pelaksana");
    const data = await readJson(req);
    requireFields(data, ["instansi_id", "nama", "jenis", "nilai_kontrak"]);
    if (!TYPES.includes(String(data.jenis))) fail("Jenis proyek tidak valid");
    const kode = String(data.kode || "").trim() || await nextSequence("projects", "kode", `PRJ-${today().slice(0, 4)}-`);
    const status = String(data.status_kerja || "draft");
    if (!WORK.includes(status)) fail("Status pekerjaan tidak valid");
    const inserted = must(await sb.from("projects").insert({
      kode,
      instansi_id: Number(data.instansi_id),
      nama: String(data.nama).trim(),
      jenis: data.jenis,
      nilai_kontrak: Number(data.nilai_kontrak),
      tgl_mulai: emptyToNull(data.tgl_mulai),
      tgl_target: emptyToNull(data.tgl_target),
      tgl_jatuh_tempo: emptyToNull(data.tgl_jatuh_tempo),
      status_kerja: status,
      status_bayar: "belum_ditagih",
      pic_internal: String(data.pic_internal || "").trim(),
      catatan: String(data.catatan || "").trim(),
      created_at: nowIso(),
      updated_at: nowIso(),
    }).select("id").single());
    await logChange(inserted.id, user.id, "status_kerja", null, status, "Proyek dibuat");
    return json({ project: await projectPayload(inserted.id, true) }, 201);
  }

  const projectMatch = path.match(/^\/projects\/(\d+)$/);
  if (projectMatch && method === "GET") {
    const projectId = Number(projectMatch[1]);
    await refreshPaymentStatus(projectId);
    const payload = await projectPayload(projectId, true);
    if (!payload) return json({ error: "Proyek tidak ditemukan" }, 404);
    return json({ project: payload });
  }
  if (projectMatch && method === "PUT") {
    allow(user, "superadmin", "bos", "pelaksana");
    const projectId = Number(projectMatch[1]);
    const current = must(await sb.from("projects").select("id").eq("id", projectId).maybeSingle());
    if (!current) return json({ error: "Proyek tidak ditemukan" }, 404);
    const data = await readJson(req);
    requireFields(data, ["nama", "jenis", "nilai_kontrak", "instansi_id"]);
    must(await sb.from("projects").update({
      instansi_id: Number(data.instansi_id),
      nama: String(data.nama).trim(),
      jenis: data.jenis,
      nilai_kontrak: Number(data.nilai_kontrak),
      tgl_mulai: emptyToNull(data.tgl_mulai),
      tgl_target: emptyToNull(data.tgl_target),
      tgl_jatuh_tempo: emptyToNull(data.tgl_jatuh_tempo),
      pic_internal: String(data.pic_internal || "").trim(),
      catatan: String(data.catatan || "").trim(),
      updated_at: nowIso(),
    }).eq("id", projectId));
    await refreshPaymentStatus(projectId);
    return json({ project: await projectPayload(projectId, true) });
  }
  if (projectMatch && method === "DELETE") {
    allow(user, "superadmin", "bos");
    const projectId = Number(projectMatch[1]);
    const photos = must(await sb.from("photos").select("filename").eq("project_id", projectId)) as { filename: string }[];
    const docs = must(await sb.from("documents").select("filename").eq("project_id", projectId)) as { filename: string }[];
    must(await sb.from("projects").delete().eq("id", projectId));
    for (const photo of photos) await removeUpload(photo.filename);
    for (const doc of docs) await removeUpload(doc.filename);
    return json({ ok: true });
  }

  const statusMatch = path.match(/^\/projects\/(\d+)\/status$/);
  if (statusMatch && method === "POST") {
    allow(user, "superadmin", "bos", "pelaksana");
    const projectId = Number(statusMatch[1]);
    const data = await readJson(req);
    const status = String(data.status_kerja || "");
    if (!WORK.includes(status)) fail("Status pekerjaan tidak valid");
    const current = must(await sb.from("projects").select("*").eq("id", projectId).maybeSingle());
    if (!current) return json({ error: "Proyek tidak ditemukan" }, 404);
    if (["serah_terima", "selesai"].includes(status) && (await photoCount(projectId, ["pekerjaan", "barang", "serah_terima"])) === 0) {
      fail("Unggah minimal satu foto dokumentasi pekerjaan atau barang sebelum serah terima atau selesai");
    }
    must(await sb.from("projects").update({ status_kerja: status, updated_at: nowIso() }).eq("id", projectId));
    await logChange(projectId, user.id, "status_kerja", current.status_kerja, status, String(data.catatan || "").trim());
    await refreshPaymentStatus(projectId);
    return json({ project: await projectPayload(projectId, true) });
  }

  const itemsMatch = path.match(/^\/projects\/(\d+)\/items$/);
  if (itemsMatch && method === "POST") {
    allow(user, "superadmin", "bos", "pelaksana");
    const projectId = Number(itemsMatch[1]);
    const data = await readJson(req);
    requireFields(data, ["nama", "jenis"]);
    if (!["jasa", "alat"].includes(String(data.jenis))) fail("Jenis item tidak valid");
    const progress = Math.max(0, Math.min(100, Number(data.progress || 0)));
    const item = must(await sb.from("items").insert({
      project_id: projectId,
      jenis: data.jenis,
      nama: String(data.nama).trim(),
      qty: Number(data.qty || 1),
      satuan: String(data.satuan || "unit").trim(),
      status: String(data.status || "rencana").trim(),
      progress,
      catatan: String(data.catatan || "").trim(),
    }).select("*").single());
    await syncProjectJenis(projectId);
    must(await sb.from("projects").update({ updated_at: nowIso() }).eq("id", projectId));
    await logChange(projectId, user.id, "item", null, item.nama, "Item ditambahkan");
    return json({ item, project: await projectPayload(projectId, true) }, 201);
  }

  const itemMatch = path.match(/^\/items\/(\d+)$/);
  if (itemMatch && method === "PUT") {
    allow(user, "superadmin", "bos", "pelaksana");
    const current = must(await sb.from("items").select("*").eq("id", Number(itemMatch[1])).maybeSingle());
    if (!current) return json({ error: "Item tidak ditemukan" }, 404);
    const data = await readJson(req);
    requireFields(data, ["nama", "jenis"]);
    if (!["jasa", "alat"].includes(String(data.jenis))) fail("Jenis item tidak valid");
    const progress = Math.max(0, Math.min(100, Number(data.progress || 0)));
    must(await sb.from("items").update({
      jenis: data.jenis,
      nama: String(data.nama).trim(),
      qty: Number(data.qty || 1),
      satuan: String(data.satuan || "unit").trim(),
      status: String(data.status || "rencana").trim(),
      progress,
      catatan: String(data.catatan || "").trim(),
    }).eq("id", current.id));
    await syncProjectJenis(current.project_id);
    return json({ item: must(await sb.from("items").select("*").eq("id", current.id).maybeSingle()), project: await projectPayload(current.project_id, true) });
  }
  if (itemMatch && method === "DELETE") {
    allow(user, "superadmin", "bos", "pelaksana");
    const item = must(await sb.from("items").select("*").eq("id", Number(itemMatch[1])).maybeSingle());
    if (!item) return json({ error: "Item tidak ditemukan" }, 404);
    must(await sb.from("items").delete().eq("id", item.id));
    await syncProjectJenis(item.project_id);
    return json({ ok: true, project: await projectPayload(item.project_id, true) });
  }

  const photoPost = path.match(/^\/projects\/(\d+)\/photos$/);
  if (photoPost && method === "POST") {
    allow(user, "superadmin", "bos", "pelaksana");
    const projectId = Number(photoPost[1]);
    const project = must(await sb.from("projects").select("id").eq("id", projectId).maybeSingle());
    if (!project) return json({ error: "Proyek tidak ditemukan" }, 404);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) fail("Pilih berkas foto terlebih dahulu");
    const saved = await saveUpload(file, [".jpg", ".jpeg", ".png", ".webp", ".gif"]);
    const kategori = String(form.get("kategori") || "pekerjaan");
    if (!PHOTO_KINDS.includes(kategori)) fail("Kategori foto tidak valid");
    const filename = `${crypto.randomUUID().replaceAll("-", "")}${saved.ext}`;
    await storeFile(filename, saved.bytes, saved.type);
    const itemId = String(form.get("item_id") || "").trim();
    const photo = must(await sb.from("photos").insert({
      project_id: projectId,
      item_id: itemId ? Number(itemId) : null,
      kategori,
      filename,
      original_name: saved.original,
      caption: String(form.get("caption") || "").trim(),
      uploaded_by: user.id,
      created_at: nowIso(),
    }).select("*").single());
    must(await sb.from("projects").update({ updated_at: nowIso() }).eq("id", projectId));
    return json({ photo, project: await projectPayload(projectId, true) }, 201);
  }
  const photoDelete = path.match(/^\/photos\/(\d+)$/);
  if (photoDelete && method === "DELETE") {
    allow(user, "superadmin", "bos", "pelaksana");
    const photo = must(await sb.from("photos").select("*").eq("id", Number(photoDelete[1])).maybeSingle());
    if (!photo) return json({ error: "Foto tidak ditemukan" }, 404);
    must(await sb.from("photos").delete().eq("id", photo.id));
    await removeUpload(String(photo.filename));
    return json({ ok: true });
  }

  const docPost = path.match(/^\/projects\/(\d+)\/documents$/);
  if (docPost && method === "POST") {
    allow(user, "superadmin", "bos", "pelaksana");
    const projectId = Number(docPost[1]);
    const project = must(await sb.from("projects").select("id").eq("id", projectId).maybeSingle());
    if (!project) return json({ error: "Proyek tidak ditemukan" }, 404);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) fail("Pilih berkas dokumen terlebih dahulu");
    const saved = await saveUpload(file, [".pdf", ".jpg", ".jpeg", ".png", ".webp"]);
    const jenis = String(form.get("jenis") || "lainnya");
    if (!DOC_KINDS.includes(jenis)) fail("Jenis dokumen tidak valid");
    if (user.role === "pelaksana" && ["invoice", "bukti_bayar"].includes(jenis)) fail("Pelaksana tidak dapat mengunggah dokumen invoice atau bukti bayar");
    const filename = `doc-${crypto.randomUUID().replaceAll("-", "")}${saved.ext}`;
    await storeFile(filename, saved.bytes, saved.type);
    const document = must(await sb.from("documents").insert({
      project_id: projectId,
      jenis,
      filename,
      original_name: saved.original,
      keterangan: String(form.get("keterangan") || "").trim(),
      uploaded_by: user.id,
      created_at: nowIso(),
    }).select("*").single());
    must(await sb.from("projects").update({ updated_at: nowIso() }).eq("id", projectId));
    return json({ document, project: await projectPayload(projectId, true) }, 201);
  }
  const docDelete = path.match(/^\/documents\/(\d+)$/);
  if (docDelete && method === "DELETE") {
    allow(user, "superadmin", "bos", "pelaksana");
    const doc = must(await sb.from("documents").select("*").eq("id", Number(docDelete[1])).maybeSingle());
    if (!doc) return json({ error: "Dokumen tidak ditemukan" }, 404);
    if (user.role === "pelaksana" && ["invoice", "bukti_bayar"].includes(String(doc.jenis))) fail("Pelaksana tidak dapat menghapus dokumen invoice atau bukti bayar");
    must(await sb.from("documents").delete().eq("id", doc.id));
    await removeUpload(String(doc.filename));
    return json({ ok: true });
  }

  const invoiceDelete = path.match(/^\/invoices\/(\d+)$/);
  if (invoiceDelete && method === "DELETE") {
    allow(user, "superadmin", "bos");
    const invoice = must(await sb.from("invoices").select("*").eq("id", Number(invoiceDelete[1])).maybeSingle());
    if (!invoice) return json({ error: "Invoice tidak ditemukan" }, 404);
    must(await sb.from("invoices").delete().eq("id", invoice.id));
    await refreshPaymentStatus(invoice.project_id);
    return json({ project: await projectPayload(invoice.project_id, true) });
  }
  const invoicePost = path.match(/^\/projects\/(\d+)\/invoices$/);
  if (invoicePost && method === "POST") {
    allow(user, "superadmin", "bos");
    const projectId = Number(invoicePost[1]);
    const data = await readJson(req);
    requireFields(data, ["jumlah"]);
    const nomor = String(data.nomor || "").trim() || await nextSequence("invoices", "nomor", `INV-${today().slice(0, 4)}-`);
    must(await sb.from("invoices").insert({
      project_id: projectId,
      nomor,
      tanggal: emptyToNull(data.tanggal) || today(),
      jatuh_tempo: emptyToNull(data.jatuh_tempo),
      jumlah: Number(data.jumlah),
      keterangan: String(data.keterangan || "").trim(),
      created_at: nowIso(),
    }));
    if (data.jatuh_tempo) must(await sb.from("projects").update({ tgl_jatuh_tempo: data.jatuh_tempo, updated_at: nowIso() }).eq("id", projectId));
    await refreshPaymentStatus(projectId);
    await logChange(projectId, user.id, "invoice", null, nomor, "Invoice dibuat");
    return json({ nomor, project: await projectPayload(projectId, true) }, 201);
  }
  const paymentPost = path.match(/^\/projects\/(\d+)\/payments$/);
  if (paymentPost && method === "POST") {
    allow(user, "superadmin", "bos");
    const projectId = Number(paymentPost[1]);
    const data = await readJson(req);
    requireFields(data, ["tanggal", "jumlah"]);
    const jumlah = Number(data.jumlah);
    if (jumlah <= 0) fail("Jumlah pembayaran harus lebih dari nol");
    must(await sb.from("payments").insert({
      project_id: projectId,
      invoice_id: data.invoice_id ? Number(data.invoice_id) : null,
      tanggal: data.tanggal,
      jumlah,
      metode: String(data.metode || "transfer").trim(),
      keterangan: String(data.keterangan || "").trim(),
      created_at: nowIso(),
    }));
    const status = await refreshPaymentStatus(projectId);
    await logChange(projectId, user.id, "status_bayar", null, status, `Pembayaran ${jumlah}`);
    return json({ project: await projectPayload(projectId, true) }, 201);
  }
  const paymentDelete = path.match(/^\/payments\/(\d+)$/);
  if (paymentDelete && method === "DELETE") {
    allow(user, "superadmin", "bos");
    const payment = must(await sb.from("payments").select("*").eq("id", Number(paymentDelete[1])).maybeSingle());
    if (!payment) return json({ error: "Pembayaran tidak ditemukan" }, 404);
    must(await sb.from("payments").delete().eq("id", payment.id));
    await refreshPaymentStatus(payment.project_id);
    return json({ project: await projectPayload(payment.project_id, true) });
  }

  return json({ error: "Endpoint tidak ditemukan" }, 404);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    return await handle(req);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    const message = error instanceof Error ? error.message : "Terjadi kesalahan server";
    return json({ error: "Terjadi kesalahan server", detail: message }, 500);
  }
});
