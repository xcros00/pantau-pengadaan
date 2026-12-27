const state = {
  user: null,
  tab: "home",
  page: "home",
  projectId: null,
  instansiId: null,
  detailTab: "ringkas",
  itemKind: "",
  filter: "",
  query: "",
  sheet: null,
  company: { nama_pt: "PT Pantau Pengadaan", nama_direktur: "", alamat: "", telepon: "", email: "", logo_url: "" },
  reportInstansi: "",
};

const WORK = { draft: "Draft", kontrak: "Kontrak", berjalan: "Berjalan", serah_terima: "Serah terima", selesai: "Selesai", dibatalkan: "Dibatalkan" };
const PAY = { belum_ditagih: "Belum ditagih", menunggu_bayar: "Menunggu bayar", sebagian: "Sebagian", lunas: "Lunas", jatuh_tempo: "Jatuh tempo" };
const JENIS = { jasa: "Jasa", alat: "Pembelian alat", campuran: "Campuran" };
const PHOTO = { pekerjaan: "Pekerjaan", barang: "Barang", serah_terima: "Serah terima", bukti_bayar: "Bukti bayar" };
const DOC = { kontrak: "Kontrak", bast: "BAST", invoice: "Invoice", bukti_bayar: "Bukti bayar", lainnya: "Lainnya" };
const CHECK = { item: "Item", foto: "Foto", kontrak: "Kontrak", bast: "BAST", invoice: "Invoice", selesai: "Selesai", lunas: "Lunas" };
const ALERT = { jatuh_tempo: "Jatuh tempo", tagih: "Perlu ditagih", terlambat: "Terlambat", bayar: "Belum lunas", foto: "Perlu foto", deadline: "Deadline dekat", jatuh_tempo_dekat: "Tempo dekat" };

const app = document.getElementById("app");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function rupiah(value) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value || 0);
}
function todayInput() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}
function toast(message) {
  const el = document.getElementById("toast");
  el.hidden = false;
  el.textContent = message;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 2600);
}
const ROLE = { superadmin: "Superadmin", bos: "Bos/Pemilik", pelaksana: "Pelaksana" };
function canOps() { return Boolean(state.user); }
function canKeu() { return state.user && (state.user.role === "superadmin" || state.user.role === "bos"); }
function docKinds() {
  if (state.user.role === "pelaksana") return [["kontrak", "Kontrak"], ["bast", "BAST"], ["lainnya", "Lainnya"]];
  return Object.entries(DOC);
}
function badge(value, map) { return `<span class="badge ${esc(value)}">${esc(map[value] || value)}</span>`; }
function appMark() { return `<img class="app-logo" src="${esc(Pantau.asset("app-logo.svg"))}" alt="Logo Pantau Pengadaan">`; }
function fileUrl(name) { return Pantau.fileUrl(name); }
function reportQuery(instansiId = state.reportInstansi) {
  return instansiId ? `?instansi_id=${encodeURIComponent(instansiId)}` : "";
}
function companyInitials(name) {
  return String(name || "PT").replace(/^PT\s+/i, "").trim().slice(0, 2).toUpperCase() || "PT";
}
function companyLogo(company = state.company) {
  if (company.logo_url) return `<img class="pt-logo" src="${esc(Pantau.logoUrl(company.logo_url))}" alt="Logo ${esc(company.nama_pt)}">`;
  return `<div class="pt-logo placeholder" aria-hidden="true">${esc(companyInitials(company.nama_pt))}</div>`;
}
function directorLabel(company = state.company) {
  return company.nama_direktur ? `Direktur ${company.nama_direktur}` : "Direktur belum diisi";
}

async function api(path, options = {}) {
  const response = await fetch(Pantau.url(path), {
    ...options,
    credentials: Pantau.local ? "same-origin" : "omit",
    headers: Pantau.headers(options.headers),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "/api/login" && path !== "/api/me") {
    state.user = null;
    Pantau.setToken("");
    renderLogin("Sesi berakhir. Masuk kembali.");
    throw new Error(data.error || "Sesi berakhir");
  }
  if (!response.ok) throw new Error(data.error || "Permintaan gagal");
  return data;
}

async function loadBrand() {
  try {
    const data = await fetch(Pantau.url("/api/brand"), { headers: Pantau.headers() }).then((response) => response.json());
    state.company = { ...state.company, ...data };
  } catch {}
}

function renderLogin(error = "") {
  app.innerHTML = `
    <div class="phone login">
      <div class="login-app">${appMark()}<span>Aplikasi Pantau Pengadaan</span></div>
      <div class="login-company">
        ${companyLogo()}
        <div>
          <h1>${esc(state.company.nama_pt || "PT Pantau Pengadaan")}</h1>
          <p>${esc(directorLabel())}</p>
        </div>
      </div>
      <form class="login-card stack" id="login-form">
        <h2>Masuk</h2>
        <p>Gunakan akun sesuai peran Anda.</p>
        <label>Nama pengguna<input name="username" autocomplete="username" required></label>
        <label>Kata sandi<input name="password" type="password" autocomplete="current-password" required></label>
        ${error ? `<div class="login-error">${esc(error)}</div>` : ""}
        <button class="btn" type="submit">Masuk</button>
        <a class="hint" href="${esc(Pantau.page("desktop"))}">Buka versi komputer</a>
      </form>
    </div>`;
  document.getElementById("login-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      const data = await api("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      if (data.token) Pantau.setToken(data.token);
      state.user = data.user;
      state.page = "home";
      state.tab = "home";
      await render();
    } catch (err) {
      renderLogin(err.message);
    }
  };
}

function shell(title, subtitle, body, options = {}) {
  const tabs = [
    ["home", `<svg viewBox="0 0 24 24"><path d="M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"/></svg>`, "Beranda"],
    ["proyek", `<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 5V4h8v1M8 11h8M8 15h5"/></svg>`, "Proyek"],
    ["instansi", `<svg viewBox="0 0 24 24"><path d="M4 20V8l8-4 8 4v12"/><path d="M9 20v-6h6v6"/></svg>`, "Instansi"],
    ["alert", `<svg viewBox="0 0 24 24"><path d="M12 4 3 20h18L12 4z"/><path d="M12 10v4M12 17h.01"/></svg>`, "Peringatan"],
    ["lain", `<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/></svg>`, "Lainnya"],
  ];
  app.innerHTML = `
    <div class="phone ${options.fab ? "has-fab" : ""}">
      <header class="top">
        <div class="company-mini">
          ${companyLogo()}
          <div>
            <strong>${esc(state.company.nama_pt || "PT Pantau Pengadaan")}</strong>
            <span>${esc(directorLabel())}</span>
          </div>
        </div>
        <div class="top-main">
          ${options.back ? `<button class="icon-btn" id="back">‹</button>` : ""}
          <div>
            <h1>${esc(title)}</h1>
            ${subtitle ? `<p>${esc(subtitle)}</p>` : ""}
          </div>
        </div>
      </header>
      <main class="screen">${body}</main>
      ${options.fab ? `<button class="fab" id="fab" aria-label="Tambah proyek">+</button>` : ""}
      <nav class="tabbar">
        ${tabs.map(([id, icon, label]) => `<button data-tab="${id}" class="${state.tab === id ? "active" : ""}">${icon}${label}</button>`).join("")}
      </nav>
      <div id="sheet"></div>
    </div>`;
  app.querySelectorAll("[data-tab]").forEach((button) => {
    button.onclick = () => {
      state.tab = button.dataset.tab;
      state.page = button.dataset.tab;
      state.projectId = null;
      state.instansiId = null;
      render();
    };
  });
  const back = document.getElementById("back");
  if (back) back.onclick = options.onBack;
  const fab = document.getElementById("fab");
  if (fab) fab.onclick = options.onFab;
  window.scrollTo(0, 0);
}

function projectCard(p) {
  return `
    <button class="item" data-project="${p.id}">
      <strong>${esc(p.nama)}</strong>
      <div class="sub">${esc(p.kode)} · ${esc(p.instansi_nama)}</div>
      <div class="row">
        <div>${badge(p.status_kerja, WORK)} ${badge(p.status_bayar, PAY)}</div>
        <div class="money">${rupiah(p.sisa_tagihan)}</div>
      </div>
    </button>`;
}

function bindProjects() {
  app.querySelectorAll("[data-project]").forEach((button) => {
    button.onclick = () => {
      state.page = "project";
      state.tab = "proyek";
      state.projectId = Number(button.dataset.project);
      state.detailTab = "ringkas";
      render();
    };
  });
}

async function renderHome() {
  const data = await api("/api/dashboard");
  const r = data.ringkasan;
  shell("Beranda", "Pekerjaan dan pembayaran hari ini", `
    <div class="metrics">
      <button class="metric" data-filter=""><span>Proyek aktif</span><strong>${r.proyek_aktif}</strong></button>
      <button class="metric warn" data-filter="selesai_belum_lunas"><span>Selesai, belum lunas</span><strong>${r.selesai_belum_lunas}</strong></button>
      <button class="metric alert" data-filter="jatuh_tempo"><span>Jatuh tempo</span><strong>${r.jatuh_tempo}</strong></button>
      <div class="metric"><span>Total piutang</span><strong class="money-sm">${rupiah(r.total_piutang)}</strong></div>
    </div>
    <div class="section-title">Pantauan instansi</div>
    <div class="list">
      ${data.pantauan.map((row) => `
        <button class="item" data-instansi="${row.id}">
          <strong>${esc(row.nama)}</strong>
          <div class="sub">${row.belum_selesai} belum selesai · ${row.belum_lunas} belum lunas</div>
          <div class="row">
            <div>${badge(row.pekerjaan_beres ? "selesai" : "belum", { selesai: "Pekerjaan beres", belum: "Pekerjaan belum" })} ${badge(row.pembayaran_beres ? "lunas" : "belum", { lunas: "Lunas", belum: "Belum lunas" })}</div>
            <div class="money">${rupiah(row.sisa_tagihan)}</div>
          </div>
        </button>`).join("")}
    </div>
    <div class="section-title">Perlu ditindaklanjuti</div>
    <div class="list">${data.prioritas.map(projectCard).join("") || `<div class="empty">Tidak ada prioritas.</div>`}</div>
  `);
  bindProjects();
  app.querySelectorAll("[data-instansi]").forEach((button) => {
    button.onclick = () => {
      state.page = "instansi-detail";
      state.tab = "instansi";
      state.instansiId = Number(button.dataset.instansi);
      render();
    };
  });
  app.querySelectorAll("[data-filter]").forEach((button) => {
    button.onclick = () => {
      state.filter = button.dataset.filter;
      state.page = "proyek";
      state.tab = "proyek";
      render();
    };
  });
}

async function renderProjects() {
  const params = new URLSearchParams();
  if (state.query) params.set("q", state.query);
  if (state.filter) params.set("alert", state.filter);
  const data = await api("/api/projects?" + params.toString());
  shell("Proyek", "Pilih filter untuk melihat kondisi tertentu", `
    <div class="chips">
      ${[["", "Semua"], ["selesai_belum_lunas", "Selesai belum lunas"], ["jatuh_tempo", "Jatuh tempo"], ["terlambat", "Terlambat"], ["perlu_foto", "Tanpa foto"]].map(([value, label]) => `<button class="chip ${state.filter === value ? "active" : ""}" data-chip="${value}">${label}</button>`).join("")}
    </div>
    <form id="search-form">
      <input id="q" name="q" enterkeyhint="search" placeholder="Cari proyek atau instansi" value="${esc(state.query)}">
    </form>
    <div class="list" style="margin-top:12px">${data.projects.map(projectCard).join("") || `<div class="empty">Tidak ada proyek.</div>`}</div>
  `, { fab: canOps(), onFab: openProjectSheet });
  bindProjects();
  app.querySelectorAll("[data-chip]").forEach((button) => {
    button.onclick = () => { state.filter = button.dataset.chip; render(); };
  });
  document.getElementById("search-form").onsubmit = (event) => {
    event.preventDefault();
    state.query = document.getElementById("q").value;
    render();
  };
}

async function openProjectSheet() {
  const instansi = (await api("/api/instansi")).instansi;
  const sheet = document.getElementById("sheet");
  sheet.innerHTML = `
    <div class="sheet" id="sheet-bg">
      <form class="sheet-card stack" id="project-form">
        <strong>Proyek baru</strong>
        <div class="hint">Kode proyek dibuat otomatis saat disimpan, contoh PRJ-2026-008.</div>
        <label>Instansi<select name="instansi_id">${instansi.map((i) => `<option value="${i.id}">${esc(i.nama)}</option>`).join("")}</select></label>
        <label>Nama proyek<input name="nama" required></label>
        <label>Jenis<select name="jenis"><option value="jasa">Jasa</option><option value="alat">Pembelian alat</option><option value="campuran">Campuran</option></select></label>
        <label>Nilai kontrak<input name="nilai_kontrak" type="number" required></label>
        <label>Target selesai<input name="tgl_target" type="date"></label>
        <label>Jatuh tempo<input name="tgl_jatuh_tempo" type="date"></label>
        <button class="btn" type="submit">Simpan proyek</button>
        <button class="btn secondary" type="button" id="close-sheet">Tutup</button>
      </form>
    </div>`;
  document.getElementById("close-sheet").onclick = () => { sheet.innerHTML = ""; };
  document.getElementById("sheet-bg").onclick = (event) => { if (event.target.id === "sheet-bg") sheet.innerHTML = ""; };
  document.getElementById("project-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.target).entries());
    form.instansi_id = Number(form.instansi_id);
    form.nilai_kontrak = Number(form.nilai_kontrak);
    try {
      const data = await api("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      toast("Proyek " + data.project.kode + " dibuat");
      state.page = "project";
      state.projectId = data.project.id;
      render();
    } catch (err) { toast(err.message); }
  };
}

async function renderProject() {
  const p = (await api("/api/projects/" + state.projectId)).project;
  const tabs = [["ringkas", "Ringkas"], ["item", "Item"], ["foto", "Foto"], ["dokumen", "Dokumen"], ["uang", "Uang"]];
  shell(p.nama, `${p.instansi_nama} · ${JENIS[p.jenis]}`, `
    <div class="metrics">
      <div class="metric ${p.pekerjaan_selesai ? "" : "warn"}"><span>Pekerjaan selesai?</span><strong>${p.pekerjaan_selesai ? "Ya" : "Belum"}</strong></div>
      <div class="metric ${p.sudah_lunas ? "" : "alert"}"><span>Sudah lunas?</span><strong>${p.sudah_lunas ? "Ya" : "Belum"}</strong></div>
    </div>
    <div class="hero">
      <div class="row" style="margin-top:0"><span>Sisa tagihan</span><span class="money">${rupiah(p.sisa_tagihan)}</span></div>
      <div class="sub">Dibayar ${rupiah(p.total_dibayar)} dari ${rupiah(p.nilai_kontrak)}</div>
    </div>
    <div class="tabs">${tabs.map(([id, label]) => `<button data-detail="${id}" class="${state.detailTab === id ? "active" : ""}">${label}</button>`).join("")}</div>
    <div id="detail-body"></div>
  `, {
    back: true,
    onBack: () => { state.page = "proyek"; state.tab = "proyek"; render(); },
  });
  app.querySelectorAll("[data-detail]").forEach((button) => {
    button.onclick = () => { state.detailTab = button.dataset.detail; render(); };
  });
  const body = document.getElementById("detail-body");
  if (state.detailTab === "ringkas") body.innerHTML = renderSummary(p);
  if (state.detailTab === "item") body.innerHTML = renderItems(p);
  if (state.detailTab === "foto") body.innerHTML = renderPhotos(p);
  if (state.detailTab === "dokumen") body.innerHTML = renderDocs(p);
  if (state.detailTab === "uang") body.innerHTML = renderMoney(p);
  bindProjectActions(p);
}

function renderSummary(p) {
  return `
    <div class="hero">
      <div class="section-title" style="margin-top:0">Kelengkapan ${p.kelengkapan.persen}%</div>
      <div class="check">${Object.entries(CHECK).map(([key, label]) => `<span class="${p.kelengkapan.cek[key] ? "done" : "todo"}">${label}</span>`).join("")}</div>
    </div>
    <div class="hero stack">
      <div><div class="sub">PIC instansi</div>${esc(p.instansi_pic || "-")} · ${esc(p.instansi_telepon || "-")}</div>
      <div><div class="sub">Target / jatuh tempo</div>${esc(p.tgl_target || "-")} / ${esc(p.tgl_jatuh_tempo || "-")}</div>
      <div><div class="sub">Catatan</div>${esc(p.catatan || "Tidak ada catatan.")}</div>
    </div>
    ${canOps() ? `
      <form class="hero stack" id="status-form">
        <label>Ubah status pekerjaan
          <select name="status_kerja">${Object.entries(WORK).map(([k, v]) => `<option value="${k}" ${p.status_kerja === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        </label>
        <button class="btn" type="submit">Simpan status</button>
        <div class="hint">Serah terima atau selesai perlu minimal satu foto.</div>
      </form>` : ""}`;
}

function renderItems(p) {
  return `
    <div class="hero">
      <div class="hint">Tambahan jasa atau barang dicatat di proyek ini. Jika keduanya ada, jenis proyek menjadi Campuran.</div>
      ${canOps() ? `<div class="actions" style="margin-top:10px">
        <button class="btn secondary" type="button" id="add-jasa">Tambah jasa</button>
        <button class="btn secondary" type="button" id="add-barang">Tambah barang</button>
      </div>` : ""}
    </div>
    <div class="list">
      ${p.items.map((item) => `
        <div class="item">
          <strong>${esc(item.nama)}</strong>
          <div class="sub">${item.jenis === "alat" ? "Barang" : "Jasa"} · ${item.qty} ${esc(item.satuan)} · ${esc(item.status)} · ${item.progress}%</div>
          <div class="gallery" style="margin-top:8px">${(item.photos || []).map((photo) => `<div class="photo"><img src="${esc(fileUrl(photo.filename))}" alt=""></div>`).join("")}</div>
        </div>`).join("") || `<div class="empty">Belum ada item.</div>`}
    </div>
    ${canOps() ? `
      <form class="hero stack" id="item-form" style="margin-top:12px">
        <strong>Tambah jasa atau barang</strong>
        <div class="hint">Jika nilai kontrak berubah, ubah juga nilai proyek di versi komputer.</div>
        <label>Nama<input name="nama" required></label>
        <label>Jenis<select name="jenis"><option value="jasa" ${(state.itemKind || (p.jenis === "alat" ? "alat" : "jasa")) === "jasa" ? "selected" : ""}>Jasa</option><option value="alat" ${(state.itemKind || (p.jenis === "alat" ? "alat" : "jasa")) === "alat" ? "selected" : ""}>Barang</option></select></label>
        <label>Jumlah<input name="qty" type="number" value="1"></label>
        <button class="btn" type="submit">Simpan item</button>
      </form>` : ""}`;
}

function renderPhotos(p) {
  return `
    <form class="hero stack" id="photo-form">
      <strong>Unggah foto</strong>
      <label class="file">Ambil atau pilih foto
        <input name="file" type="file" accept="image/*" required>
        <span>Pilih foto dari kamera atau galeri</span>
      </label>
      <label>Kategori<select name="kategori">${Object.entries(PHOTO).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
      <label>Item<select name="item_id"><option value="">Tidak dikaitkan</option>${p.items.map((item) => `<option value="${item.id}">${esc(item.nama)}</option>`).join("")}</select></label>
      <label>Keterangan<input name="caption" placeholder="Jenis barang atau tahap kerja"></label>
      <button class="btn accent" type="submit">Simpan foto</button>
    </form>
    <div class="gallery">${p.photos.map((photo) => `
      <div class="photo">
        <img src="${esc(fileUrl(photo.filename))}" alt="">
        <div>${esc(PHOTO[photo.kategori])}<br>${esc(photo.caption || photo.original_name)}</div>
      </div>`).join("") || `<div class="empty">Belum ada foto.</div>`}</div>`;
}

function renderDocs(p) {
  return `
    <form class="hero stack" id="doc-form">
      <strong>Unggah dokumen</strong>
      <label class="file">Berkas
        <input name="file" type="file" accept=".pdf,image/*" required>
        <span>Pilih PDF atau foto dokumen</span>
      </label>
      <label>Jenis<select name="jenis">${docKinds().map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
      <label>Keterangan<input name="keterangan"></label>
      <button class="btn" type="submit">Simpan dokumen</button>
    </form>
    <div class="list">${p.documents.map((doc) => `
      <a class="item" href="${esc(fileUrl(doc.filename))}" data-file="/uploads/${esc(doc.filename)}" target="_blank" rel="noopener">
        <strong>${esc(DOC[doc.jenis])}</strong>
        <div class="sub">${esc(doc.original_name)}</div>
      </a>`).join("") || `<div class="empty">Belum ada dokumen.</div>`}</div>`;
}

function renderMoney(p) {
  return `
    <div class="hero">
      <strong>Invoice</strong>
      ${p.invoices.map((inv) => `<div class="row"><span>${esc(inv.nomor)}</span><span class="money">${rupiah(inv.jumlah)}</span></div>`).join("") || `<div class="empty">Belum ada invoice.</div>`}
    </div>
    <div class="hero">
      <strong>Pembayaran</strong>
      ${p.payments.map((pay) => `<div class="row"><span>${esc(pay.tanggal)}</span><span class="money">${rupiah(pay.jumlah)}</span></div>`).join("") || `<div class="empty">Belum ada pembayaran.</div>`}
    </div>
    ${canKeu() ? `
      <form class="hero stack" id="invoice-form">
        <strong>Buat invoice</strong>
        <div class="hint">Nomor invoice dibuat otomatis, contoh INV-2026-019.</div>
        <label>Tanggal<input name="tanggal" type="date" required value="${todayInput()}"></label>
        <label>Jumlah<input name="jumlah" type="number" required></label>
        <button class="btn" type="submit">Simpan invoice</button>
      </form>
      <form class="hero stack" id="pay-form">
        <strong>Catat pembayaran</strong>
        <label>Tanggal<input name="tanggal" type="date" required></label>
        <label>Jumlah<input name="jumlah" type="number" required></label>
        <button class="btn accent" type="submit">Simpan pembayaran</button>
      </form>` : ""}`;
}

function bindFileLabels() {
  app.querySelectorAll(".file input").forEach((input) => {
    input.onchange = () => {
      const label = input.parentElement.querySelector("span");
      if (label) label.textContent = input.files[0]?.name || label.dataset.empty || "Pilih berkas";
    };
    const label = input.parentElement.querySelector("span");
    if (label && !label.dataset.empty) label.dataset.empty = label.textContent;
  });
}

function bindProjectActions(p) {
  const statusForm = document.getElementById("status-form");
  if (statusForm) statusForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/projects/${p.id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())) });
      toast("Status diperbarui");
      render();
    } catch (err) { toast(err.message); }
  };
  const addJasa = document.getElementById("add-jasa");
  if (addJasa) addJasa.onclick = () => { state.itemKind = "jasa"; render(); };
  const addBarang = document.getElementById("add-barang");
  if (addBarang) addBarang.onclick = () => { state.itemKind = "alat"; render(); };
  const itemForm = document.getElementById("item-form");
  if (itemForm) itemForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.target).entries());
    form.satuan = "unit";
    form.status = "rencana";
    form.progress = 0;
    try {
      await api(`/api/projects/${p.id}/items`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      toast("Item ditambahkan");
      state.itemKind = "";
      render();
    } catch (err) { toast(err.message); }
  };
  bindFileLabels();
  const photoForm = document.getElementById("photo-form");
  if (photoForm) photoForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/projects/${p.id}/photos`, { method: "POST", body: new FormData(event.target) });
      toast("Foto tersimpan");
      render();
    } catch (err) { toast(err.message); }
  };
  const docForm = document.getElementById("doc-form");
  if (docForm) docForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/projects/${p.id}/documents`, { method: "POST", body: new FormData(event.target) });
      toast("Dokumen tersimpan");
      render();
    } catch (err) { toast(err.message); }
  };
  const invoiceForm = document.getElementById("invoice-form");
  if (invoiceForm) invoiceForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.target).entries());
    form.jumlah = Number(form.jumlah);
    try {
      const data = await api(`/api/projects/${p.id}/invoices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      toast("Invoice " + data.nomor + " dibuat");
      render();
    } catch (err) { toast(err.message); }
  };
  const payForm = document.getElementById("pay-form");
  if (payForm) payForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.target).entries());
    form.jumlah = Number(form.jumlah);
    try {
      await api(`/api/projects/${p.id}/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      toast("Pembayaran dicatat");
      render();
    } catch (err) { toast(err.message); }
  };
}

async function renderInstansi() {
  const data = await api("/api/instansi");
  shell("Instansi", "Lihat yang belum selesai atau belum lunas", `
    <div class="list">
      ${data.instansi.map((i) => `
        <button class="item" data-instansi="${i.id}">
          <strong>${esc(i.nama)}</strong>
          <div class="sub">${esc(i.pic_nama || "-")} · ${esc(i.pic_telepon || "-")}</div>
          <div class="row">
            <div class="sub">${i.belum_selesai} belum selesai · ${i.belum_lunas} belum lunas</div>
            <div class="money">${rupiah(i.sisa_tagihan)}</div>
          </div>
        </button>`).join("")}
    </div>`);
  app.querySelectorAll("[data-instansi]").forEach((button) => {
    button.onclick = () => {
      state.page = "instansi-detail";
      state.instansiId = Number(button.dataset.instansi);
      render();
    };
  });
}

async function renderInstansiDetail() {
  const i = (await api("/api/instansi/" + state.instansiId)).instansi;
  shell(i.nama, i.pic_nama || "PIC belum diisi", `
    <div class="hero">
      <div class="row" style="margin-top:0"><span>Sisa tagihan</span><span class="money">${rupiah(i.sisa_tagihan)}</span></div>
      <div class="sub">${esc(i.alamat || "Alamat belum diisi")}</div>
      ${canKeu() ? `<div class="actions" style="margin-top:12px"><a class="btn" href="#" data-download="/api/reports/excel?instansi_id=${i.id}" style="text-align:center;text-decoration:none">Excel</a><a class="btn secondary" href="#" data-download="/api/reports/pdf?instansi_id=${i.id}" style="text-align:center;text-decoration:none">PDF</a></div>` : ""}
    </div>
    <div class="list">${i.projects.map(projectCard).join("") || `<div class="empty">Belum ada proyek.</div>`}</div>
  `, {
    back: true,
    onBack: () => { state.page = "instansi"; render(); },
  });
  bindProjects();
}

async function renderAlerts() {
  const data = await api("/api/alerts");
  shell("Peringatan", "Yang perlu dicek hari ini", `
    <div class="list">
      ${data.alerts.map((a) => `
        <button class="item" data-project="${a.project_id}">
          <div class="row" style="margin-top:0">
            <strong>${esc(a.instansi)}</strong>
            <span class="badge ${a.jenis === "jatuh_tempo" || a.jenis === "terlambat" ? "jatuh_tempo" : a.jenis === "foto" ? "belum" : "menunggu_bayar"}">${esc(ALERT[a.jenis] || a.jenis)}</span>
          </div>
          <div class="sub">${esc(a.nama)}</div>
          <div class="sub">${esc(a.pesan)}</div>
        </button>`).join("") || `<div class="empty">Tidak ada peringatan.</div>`}
    </div>`);
  bindProjects();
}

async function renderMore() {
  const reports = await api("/api/reports");
  const instansiData = await api("/api/instansi");
  state.company = reports.perusahaan || state.company;
  const company = state.company;
  const canEditCompany = state.user.role === "superadmin";
  shell("Lainnya", state.user.name, `
    <div class="hero stack">
      <div class="logo-preview">${companyLogo(company)}<div><strong>${esc(company.nama_pt)}</strong><div class="sub">${esc(directorLabel(company))}</div></div></div>
      <div class="row" style="margin-top:0"><span>Peran</span><strong>${esc(state.user.role_label || ROLE[state.user.role] || state.user.role)}</strong></div>
      <a class="btn secondary" href="${esc(Pantau.page("desktop"))}" style="text-align:center;text-decoration:none">Buka versi komputer</a>
      <button class="btn secondary" id="logout">Keluar</button>
    </div>
    <div class="hero stack">
      <strong>Laporan ${esc(company.nama_pt)}</strong>
      <div class="hint">Pilih semua instansi atau satu instansi, lalu unduh Excel atau PDF.</div>
      <label>Lingkup laporan
        <select id="report-instansi">
          <option value="">Semua instansi</option>
          ${instansiData.instansi.map((item) => `<option value="${item.id}" ${String(item.id) === String(state.reportInstansi) ? "selected" : ""}>${esc(item.nama)}</option>`).join("")}
        </select>
      </label>
      <div class="actions">
        <a class="btn" id="report-excel" href="#" data-download="/api/reports/excel${reportQuery()}" style="text-align:center;text-decoration:none">Excel</a>
        <a class="btn secondary" id="report-pdf" href="#" data-download="/api/reports/pdf${reportQuery()}" style="text-align:center;text-decoration:none">PDF</a>
      </div>
    </div>
    ${canEditCompany ? `
      <form class="hero stack" id="logo-form">
        <strong>Logo PT</strong>
        <div class="hint">Unggah logo yang tampil di aplikasi dan laporan.</div>
        <label class="file">Pilih logo
          <input name="file" type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" required>
          <span>PNG, JPG, atau WEBP</span>
        </label>
        <button class="btn" type="submit">Simpan logo PT</button>
      </form>
      <form class="hero stack" id="company-form">
        <strong>Identitas PT</strong>
        <label>Nama PT<input name="nama_pt" required value="${esc(company.nama_pt)}"></label>
        <label>Nama direktur<input name="nama_direktur" required value="${esc(company.nama_direktur || "")}"></label>
        <label>Alamat<textarea name="alamat">${esc(company.alamat || "")}</textarea></label>
        <label>Telepon<input name="telepon" value="${esc(company.telepon || "")}"></label>
        <label>Email<input name="email" type="email" value="${esc(company.email || "")}"></label>
        <button class="btn" type="submit">Simpan identitas PT</button>
      </form>` : ""}
    <div class="section-title">Piutang instansi</div>
    <div class="list">
      ${reports.per_instansi.map((row) => `
        <div class="item">
          <strong>${esc(row.instansi)}</strong>
          <div class="row"><span class="sub">${row.jumlah_proyek} proyek</span><span class="money">${rupiah(row.sisa_tagihan)}</span></div>
        </div>`).join("")}
    </div>
    <form class="hero stack" id="password-form">
      <strong>Ganti kata sandi</strong>
      <label>Kata sandi lama<input name="lama" type="password" required></label>
      <label>Kata sandi baru<input name="baru" type="password" required></label>
      <button class="btn" type="submit">Simpan</button>
    </form>`);
  document.getElementById("logout").onclick = async () => {
    await api("/api/logout", { method: "POST" });
    Pantau.setToken("");
    state.user = null;
    render();
  };
  const reportScope = document.getElementById("report-instansi");
  if (reportScope) reportScope.onchange = () => {
    state.reportInstansi = reportScope.value;
    const query = reportQuery();
    document.getElementById("report-excel").dataset.download = "/api/reports/excel" + query;
    document.getElementById("report-pdf").dataset.download = "/api/reports/pdf" + query;
  };
  document.getElementById("password-form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("/api/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())) });
      toast("Kata sandi diperbarui");
      event.target.reset();
    } catch (err) { toast(err.message); }
  };
  const companyForm = document.getElementById("company-form");
  if (companyForm) companyForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      state.company = await api("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())),
      });
      toast("Identitas PT disimpan");
      render();
    } catch (err) { toast(err.message); }
  };
  const logoForm = document.getElementById("logo-form");
  if (logoForm) logoForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      const response = await fetch(Pantau.url("/api/settings/logo"), { method: "POST", body: new FormData(event.target), credentials: Pantau.local ? "same-origin" : "omit", headers: Pantau.headers() });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Logo gagal disimpan");
      state.company = payload;
      toast("Logo PT disimpan");
      render();
    } catch (err) { toast(err.message); }
  };
  if (typeof bindFileLabels === "function") bindFileLabels();
}

async function render() {
  if (!state.user) {
    try { state.user = (await api("/api/me")).user; }
    catch {
      await loadBrand();
      renderLogin();
      return;
    }
  }
  try {
    state.company = await api("/api/settings");
    document.title = `${state.company.nama_pt} · Pantau HP`;
    if (state.page === "home") await renderHome();
    else if (state.page === "proyek") await renderProjects();
    else if (state.page === "project") await renderProject();
    else if (state.page === "instansi") await renderInstansi();
    else if (state.page === "instansi-detail") await renderInstansiDetail();
    else if (state.page === "alert") await renderAlerts();
    else if (state.page === "lain") await renderMore();
  } catch (err) {
    toast(err.message);
  }
}

document.addEventListener("click", async (event) => {
  const download = event.target.closest("[data-download]");
  if (download) {
    event.preventDefault();
    try { await Pantau.download(download.dataset.download); }
    catch (err) { toast(err.message); }
    return;
  }
  const file = event.target.closest("[data-file]");
  if (file && !Pantau.local) {
    event.preventDefault();
    try { await Pantau.openFile(file.dataset.file); }
    catch (err) { toast(err.message); }
  }
});

render();
