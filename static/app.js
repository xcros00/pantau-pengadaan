const state = {
  user: null,
  page: "dashboard",
  projectId: null,
  instansiId: null,
  tab: "ringkasan",
  editItemId: null,
  newItemKind: "",
  filters: { q: "", status_kerja: "", status_bayar: "", jenis: "", alert: "" },
  instansiQuery: "",
  reportInstansi: "",
  company: { nama_pt: "PT Pantau Pengadaan", nama_direktur: "", alamat: "", telepon: "", email: "", logo_url: "" },
};

const WORK = {
  draft: "Draft", kontrak: "Kontrak", berjalan: "Berjalan",
  serah_terima: "Serah terima", selesai: "Selesai", dibatalkan: "Dibatalkan",
};
const PAY = {
  belum_ditagih: "Belum ditagih", menunggu_bayar: "Menunggu bayar",
  sebagian: "Sebagian", lunas: "Lunas", jatuh_tempo: "Jatuh tempo",
};
const JENIS = { jasa: "Jasa", alat: "Pembelian alat", campuran: "Campuran" };
const PHOTO = { pekerjaan: "Pekerjaan", barang: "Barang", serah_terima: "Serah terima", bukti_bayar: "Bukti bayar" };
const DOC = { kontrak: "Kontrak", bast: "BAST", invoice: "Invoice", bukti_bayar: "Bukti bayar", lainnya: "Lainnya" };
const ROLE = { superadmin: "Superadmin", bos: "Bos/Pemilik", pelaksana: "Pelaksana" };
const CHECK_LABEL = {
  item: "Daftar pekerjaan atau barang",
  foto: "Foto dokumentasi",
  kontrak: "Dokumen kontrak",
  bast: "BAST atau foto serah terima",
  invoice: "Invoice",
  selesai: "Pekerjaan selesai",
  lunas: "Pembayaran lunas",
};

const app = document.getElementById("app");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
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
  toast.timer = setTimeout(() => { el.hidden = true; }, 2800);
}
function canOps() { return Boolean(state.user); }
function canKeu() { return state.user && (state.user.role === "superadmin" || state.user.role === "bos"); }
function canDelete() { return canKeu(); }
function canUsers() { return state.user && state.user.role === "superadmin"; }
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
    renderLogin("Sesi berakhir. Silakan masuk kembali.");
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
    <div class="login-wrap">
      <section class="login-app">
        ${appMark()}
        <p class="eyebrow">Aplikasi</p>
        <h1>Pantau Pengadaan</h1>
        <p>Pantau pekerjaan dan pembayaran setiap proyek instansi.</p>
      </section>
      <div class="login-panel">
        <div class="login-stack">
          <div class="login-company">
            ${companyLogo()}
            <div>
              <strong>${esc(state.company.nama_pt || "PT Pantau Pengadaan")}</strong>
              <span>${esc(directorLabel())}</span>
            </div>
          </div>
          <form class="login-card" id="login-form">
            <h2>Masuk</h2>
            <p>Gunakan akun sesuai peran Anda.</p>
            <label>Nama pengguna<input name="username" autocomplete="username" required></label>
            <label>Kata sandi<input name="password" type="password" autocomplete="current-password" required></label>
            ${error ? `<div class="login-error">${esc(error)}</div>` : ""}
            <button class="btn" type="submit">Masuk ke sistem</button>
          </form>
        </div>
      </div>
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
      state.page = "dashboard";
      await render();
    } catch (err) {
      renderLogin(err.message);
    }
  };
}

function shell(content) {
  const groups = [
    { label: "Pantauan", items: [["dashboard", "Dashboard"], ["peringatan", "Peringatan"]] },
    { label: "Data", items: [["proyek", "Proyek"], ["instansi", "Instansi"]] },
    { label: "Laporan", items: [["laporan", "Laporan"]] },
    { label: "Pengaturan", items: canUsers() ? [["perusahaan", "Perusahaan"], ["pengguna", "Pengguna"], ["akun", "Akun"]] : [["akun", "Akun"]] },
  ];
  app.innerHTML = `
    <div class="shell">
      <aside class="side" id="side">
        <div class="app-brand">${appMark()}<div><strong>Pantau Pengadaan</strong><span>Monitoring proyek</span></div></div>
        <nav class="nav">
          ${groups.map((group) => `
            <div class="nav-group">
              <div class="nav-label">${group.label}</div>
              ${group.items.map(([id, label]) => `<button data-page="${id}" class="${pageActive(id) ? "active" : ""}">${label}</button>`).join("")}
            </div>`).join("")}
        </nav>
        <div class="user">
          <strong>${esc(state.user.name)}</strong>
          <span>${ROLE[state.user.role]}</span>
          <button id="logout">Keluar</button>
        </div>
      </aside>
      <main class="main">
        <button class="btn secondary menu-btn no-print" id="menu-btn">Menu</button>
        <div class="company-bar">
          ${companyLogo()}
          <div>
            <strong>${esc(state.company.nama_pt || "PT Pantau Pengadaan")}</strong>
            <span>${esc(directorLabel())}</span>
          </div>
        </div>
        ${content}
      </main>
    </div>`;
  app.querySelectorAll("[data-page]").forEach((button) => {
    button.onclick = () => {
      state.page = button.dataset.page;
      state.projectId = null;
      state.instansiId = null;
      state.editItemId = null;
      render();
    };
  });
  document.getElementById("logout").onclick = async () => {
    await api("/api/logout", { method: "POST" });
    Pantau.setToken("");
    state.user = null;
    render();
  };
  const menu = document.getElementById("menu-btn");
  if (menu) menu.onclick = () => document.getElementById("side").classList.toggle("open");
}

function pageActive(id) {
  if (state.page === id) return true;
  if (id === "proyek" && state.page === "proyek-detail") return true;
  if (id === "instansi" && state.page === "instansi-detail") return true;
  return false;
}

function projectTable(projects, emptyText = "Belum ada proyek.") {
  if (!projects.length) return `<div class="empty">${emptyText}</div>`;
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Proyek</th>
            <th>Instansi</th>
            <th>Pekerjaan</th>
            <th>Pembayaran</th>
            <th>Kelengkapan</th>
            <th>Sisa tagihan</th>
          </tr>
        </thead>
        <tbody>
          ${projects.map((p) => `
            <tr class="click-row" data-open-project="${p.id}">
              <td><strong>${esc(p.nama)}</strong><div class="row-sub">${esc(p.kode)} · ${esc(JENIS[p.jenis])}</div></td>
              <td>${esc(p.instansi_nama)}</td>
              <td>${badge(p.status_kerja, WORK)}</td>
              <td>${badge(p.status_bayar, PAY)}</td>
              <td>${p.kelengkapan ? p.kelengkapan.persen + "%" : "-"} · ${p.jumlah_foto || 0} foto</td>
              <td class="money">${rupiah(p.sisa_tagihan)}</td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
}

function bindProjectRows() {
  app.querySelectorAll("[data-open-project]").forEach((row) => {
    row.onclick = () => {
      state.page = "proyek-detail";
      state.projectId = Number(row.dataset.openProject);
      state.tab = "ringkasan";
      render();
    };
  });
}

function bindLightbox() {
  app.querySelectorAll("[data-lightbox]").forEach((img) => {
    img.onclick = (event) => {
      event.stopPropagation();
      const box = document.createElement("div");
      box.className = "lightbox";
      box.innerHTML = `<div><img src="${esc(fileUrl(img.dataset.lightbox))}" alt=""><p>${esc(img.dataset.caption || "")}</p></div>`;
      box.onclick = () => box.remove();
      document.body.appendChild(box);
    };
  });
}

async function renderDashboard() {
  const data = await api("/api/dashboard");
  const r = data.ringkasan;
  shell(`
    <div class="page-head">
      <div>
        <h2>Dashboard</h2>
        <p>Pantau instansi yang pekerjaannya belum selesai atau pembayarannya belum lunas.</p>
      </div>
    </div>
    <div class="metrics">
      <button class="metric" data-jump="aktif"><span>Proyek aktif</span><strong>${r.proyek_aktif}</strong></button>
      <button class="metric warn" data-jump="selesai_belum_lunas"><span>Selesai, belum lunas</span><strong>${r.selesai_belum_lunas}</strong></button>
      <button class="metric alert" data-jump="jatuh_tempo"><span>Tagihan jatuh tempo</span><strong>${r.jatuh_tempo}</strong></button>
      <div class="metric"><span>Total piutang</span><strong>${rupiah(r.total_piutang)}</strong></div>
    </div>
    <section class="panel">
      <h3>Pantauan per instansi</h3>
      <div class="watch-list">
        ${data.pantauan.map((row) => `
          <button class="watch-row" data-open-instansi="${row.id}">
            <div>
              <div class="row-title">${esc(row.nama)}</div>
              <div class="row-sub">${row.belum_selesai} belum selesai · ${row.belum_lunas} belum lunas</div>
            </div>
            <div class="watch-status">
              ${badge(row.pekerjaan_beres ? "selesai" : "belum", { selesai: "Pekerjaan beres", belum: "Pekerjaan belum" })}
              ${badge(row.pembayaran_beres ? "lunas" : "belum", { lunas: "Pembayaran lunas", belum: "Belum lunas" })}
              <div class="money">${rupiah(row.sisa_tagihan)}</div>
            </div>
          </button>`).join("")}
      </div>
    </section>
    <section class="panel">
      <h3>Perlu ditindaklanjuti</h3>
      ${projectTable(data.prioritas, "Tidak ada prioritas terbuka.")}
    </section>
    <section class="panel">
      <h3>Agenda 14 hari</h3>
        ${data.agenda.length ? `<div class="agenda-list">${data.agenda.map((item) => `
          <button class="agenda-row" data-open-project="${item.project_id}">
            <div class="money">${esc(item.tanggal)}</div>
            <div>
              <div class="row-title">${esc(item.judul)}</div>
              <div class="row-sub">${esc(item.instansi)} · ${esc(item.nama)}</div>
            </div>
            <div>${item.terlambat ? badge("jatuh_tempo", { jatuh_tempo: "Lewat" }) : badge("berjalan", { berjalan: "Dekat" })}</div>
          </button>`).join("")}</div>` : `<div class="empty">Tidak ada agenda dekat.</div>`}
    </section>`);
  bindProjectRows();
  app.querySelectorAll("[data-open-instansi]").forEach((card) => {
    card.onclick = () => {
      state.page = "instansi-detail";
      state.instansiId = Number(card.dataset.openInstansi);
      render();
    };
  });
  app.querySelectorAll("[data-jump]").forEach((button) => {
    button.onclick = () => {
      const jump = button.dataset.jump;
      state.filters = { q: "", status_kerja: "", status_bayar: "", jenis: "", alert: "" };
      if (jump === "selesai_belum_lunas" || jump === "jatuh_tempo") state.filters.alert = jump;
      state.page = "proyek";
      render();
    };
  });
}

async function renderProjects() {
  const params = new URLSearchParams();
  Object.entries(state.filters).forEach(([key, value]) => { if (value) params.set(key, value); });
  const data = await api("/api/projects?" + params.toString());
  shell(`
    <div class="topbar">
      <div><h2>Proyek</h2><p>Pekerjaan, pembayaran, dan kelengkapan dokumen setiap proyek.</p></div>
      ${canOps() ? `<button class="btn" id="new-project">Proyek baru</button>` : ""}
    </div>
    <div class="chips">
      ${[
        ["", "Semua"],
        ["selesai_belum_lunas", "Selesai belum lunas"],
        ["jatuh_tempo", "Jatuh tempo"],
        ["terlambat", "Terlambat"],
        ["perlu_foto", "Belum ada foto"],
      ].map(([value, label]) => `<button class="chip ${state.filters.alert === value ? "active" : ""}" data-chip="${value}">${label}</button>`).join("")}
    </div>
    <div class="panel">
      <div class="filters">
        <input id="q" placeholder="Cari proyek atau instansi" value="${esc(state.filters.q)}">
        <select id="status_kerja"><option value="">Semua pekerjaan</option>${Object.entries(WORK).map(([k, v]) => `<option value="${k}" ${state.filters.status_kerja === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        <select id="status_bayar"><option value="">Semua pembayaran</option>${Object.entries(PAY).map(([k, v]) => `<option value="${k}" ${state.filters.status_bayar === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        <select id="jenis"><option value="">Semua jenis</option>${Object.entries(JENIS).map(([k, v]) => `<option value="${k}" ${state.filters.jenis === k ? "selected" : ""}>${v}</option>`).join("")}</select>
      </div>
      ${projectTable(data.projects)}
    </div>
    <div id="modal"></div>`);
  bindProjectRows();
  const applyFilters = () => {
    state.filters = {
      q: document.getElementById("q").value,
      status_kerja: document.getElementById("status_kerja").value,
      status_bayar: document.getElementById("status_bayar").value,
      jenis: document.getElementById("jenis").value,
      alert: state.filters.alert,
    };
    render();
  };
  document.getElementById("q").onchange = applyFilters;
  document.getElementById("status_kerja").onchange = applyFilters;
  document.getElementById("status_bayar").onchange = applyFilters;
  document.getElementById("jenis").onchange = applyFilters;
  app.querySelectorAll("[data-chip]").forEach((button) => {
    button.onclick = () => {
      state.filters.alert = button.dataset.chip;
      render();
    };
  });
  const create = document.getElementById("new-project");
  if (create) create.onclick = () => openProjectForm();
}

async function openProjectForm(project = null) {
  const instansi = (await api("/api/instansi")).instansi;
  const holder = document.createElement("div");
  holder.innerHTML = `
    <section class="panel">
      <h3>${project ? "Ubah proyek" : "Proyek baru"}</h3>
      <form id="project-form" class="form-grid">
        <label>Instansi<select name="instansi_id" required>${instansi.map((i) => `<option value="${i.id}" ${project && project.instansi_id === i.id ? "selected" : ""}>${esc(i.nama)}</option>`).join("")}</select></label>
        ${project ? `<label>Kode proyek<input value="${esc(project.kode)}" disabled></label>` : `<p class="full hint">Kode proyek dibuat otomatis saat disimpan, contoh PRJ-2026-008.</p>`}
        <label>Nama proyek<input name="nama" required value="${esc(project?.nama || "")}"></label>
        <label>Jenis<select name="jenis">${Object.entries(JENIS).map(([k, v]) => `<option value="${k}" ${project && project.jenis === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Nilai kontrak<input name="nilai_kontrak" type="number" min="0" required value="${project ? project.nilai_kontrak : ""}"></label>
        <label>Tanggal mulai<input name="tgl_mulai" type="date" value="${project?.tgl_mulai || ""}"></label>
        <label>Target selesai<input name="tgl_target" type="date" value="${project?.tgl_target || ""}"></label>
        <label>Jatuh tempo bayar<input name="tgl_jatuh_tempo" type="date" value="${project?.tgl_jatuh_tempo || ""}"></label>
        <label>PIC internal<input name="pic_internal" value="${esc(project?.pic_internal || "")}"></label>
        <label class="full">Catatan<textarea name="catatan">${esc(project?.catatan || "")}</textarea></label>
        <div class="full toolbar">
          <button class="btn" type="submit">Simpan</button>
          <button class="btn secondary" type="button" id="cancel-form">Batal</button>
        </div>
      </form>
    </section>`;
  const modal = document.getElementById("modal");
  if (modal) modal.replaceChildren(holder);
  else app.querySelector(".main").prepend(holder);
  document.getElementById("cancel-form").onclick = () => holder.remove();
  document.getElementById("project-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.target).entries());
    form.nilai_kontrak = Number(form.nilai_kontrak);
    form.instansi_id = Number(form.instansi_id);
    try {
      if (project) {
        await api("/api/projects/" + project.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
        toast("Proyek diperbarui");
        render();
      } else {
        const data = await api("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
        toast("Proyek " + data.project.kode + " dibuat");
        state.page = "proyek-detail";
        state.projectId = data.project.id;
        render();
      }
    } catch (err) { toast(err.message); }
  };
}

async function renderProjectDetail() {
  const p = (await api("/api/projects/" + state.projectId)).project;
  const tabs = [
    ["ringkasan", "Ringkasan"],
    ["item", "Pekerjaan dan barang"],
    ["foto", "Dokumentasi foto"],
    ["dokumen", "Dokumen"],
    ["keuangan", "Keuangan"],
    ["riwayat", "Riwayat"],
  ];
  shell(`
    <div class="page-head">
      <div>
        <div class="crumb">Proyek / ${esc(p.kode)}</div>
        <h2>${esc(p.nama)}</h2>
        <p>${esc(p.instansi_nama)} · ${JENIS[p.jenis]} · ${badge(p.status_kerja, WORK)} ${badge(p.status_bayar, PAY)}</p>
      </div>
      <div class="toolbar no-print">
        <button class="btn secondary" id="back-projects">Kembali</button>
        <button class="btn secondary" id="print-project">Cetak</button>
        ${canOps() ? `<button class="btn secondary" id="edit-project">Ubah</button>` : ""}
        ${canDelete() ? `<button class="btn danger" id="delete-project">Hapus</button>` : ""}
      </div>
    </div>
    <div class="metrics">
      <div class="metric ${p.pekerjaan_selesai ? "" : "warn"}"><span>Pekerjaan sudah selesai?</span><strong>${p.pekerjaan_selesai ? "Ya" : "Belum"}</strong></div>
      <div class="metric ${p.sudah_lunas ? "" : "alert"}"><span>Pembayaran sudah lunas?</span><strong>${p.sudah_lunas ? "Ya" : "Belum"}</strong></div>
      <div class="metric"><span>Sudah dibayar</span><strong>${rupiah(p.total_dibayar)}</strong></div>
      <div class="metric"><span>Sisa tagihan</span><strong>${rupiah(p.sisa_tagihan)}</strong></div>
    </div>
    <div class="tabs no-print">${tabs.map(([id, label]) => `<button data-tab="${id}" class="${state.tab === id ? "active" : ""}">${label}</button>`).join("")}</div>
    <div id="tab-body"></div>`);
  document.getElementById("back-projects").onclick = () => { state.page = "proyek"; render(); };
  document.getElementById("print-project").onclick = () => window.print();
  const edit = document.getElementById("edit-project");
  if (edit) edit.onclick = () => openProjectForm(p);
  const del = document.getElementById("delete-project");
  if (del) del.onclick = async () => {
    if (!confirm("Hapus proyek ini beserta foto dan dokumennya?")) return;
    try {
      await api("/api/projects/" + p.id, { method: "DELETE" });
      toast("Proyek dihapus");
      state.page = "proyek";
      render();
    } catch (err) { toast(err.message); }
  };
  app.querySelectorAll("[data-tab]").forEach((button) => {
    button.onclick = () => { state.tab = button.dataset.tab; state.editItemId = null; render(); };
  });
  const body = document.getElementById("tab-body");
  if (state.tab === "ringkasan") body.innerHTML = renderSummary(p);
  if (state.tab === "item") body.innerHTML = renderItems(p);
  if (state.tab === "foto") body.innerHTML = renderPhotos(p);
  if (state.tab === "dokumen") body.innerHTML = renderDocuments(p);
  if (state.tab === "keuangan") body.innerHTML = renderFinance(p);
  if (state.tab === "riwayat") body.innerHTML = renderLogs(p);
  bindDetailActions(p);
  bindLightbox();
}

function renderSummary(p) {
  const checks = p.kelengkapan.cek;
  return `
    <section class="panel">
      <h3>Kelengkapan proyek ${p.kelengkapan.persen}%</h3>
      <div class="progress"><span style="width:${p.kelengkapan.persen}%"></span></div>
      <div class="check-list">
        ${Object.entries(CHECK_LABEL).map(([key, label]) => `<div class="check-item ${checks[key] ? "done" : "todo"}">${checks[key] ? "Lengkap" : "Belum"} · ${label}</div>`).join("")}
      </div>
    </section>
    <section class="panel">
      <div class="grid-2">
        <dl class="meta-grid">
          <dt>PIC instansi</dt><dd>${esc(p.instansi_pic || "-")} · ${esc(p.instansi_telepon || "-")}</dd>
          <dt>PIC internal</dt><dd>${esc(p.pic_internal || "-")}</dd>
          <dt>Mulai</dt><dd>${esc(p.tgl_mulai || "-")}</dd>
          <dt>Target selesai</dt><dd>${esc(p.tgl_target || "-")}</dd>
          <dt>Jatuh tempo</dt><dd>${esc(p.tgl_jatuh_tempo || "-")}</dd>
          <dt>Nilai kontrak</dt><dd>${rupiah(p.nilai_kontrak)}</dd>
          <dt>Catatan</dt><dd>${esc(p.catatan || "Tidak ada catatan.")}</dd>
        </dl>
        <div>
          ${canOps() ? `
            <form id="status-form" class="stack">
              <label>Ubah status pekerjaan
                <select name="status_kerja">${Object.entries(WORK).map(([k, v]) => `<option value="${k}" ${p.status_kerja === k ? "selected" : ""}>${v}</option>`).join("")}</select>
              </label>
              <label>Catatan perubahan<textarea name="catatan"></textarea></label>
              <button class="btn" type="submit">Simpan status</button>
              <div class="hint">Serah terima atau selesai memerlukan minimal satu foto dokumentasi.</div>
            </form>` : `<div class="empty">Status pekerjaan diubah oleh akun yang sedang masuk.</div>`}
        </div>
      </div>
    </section>`;
}

function itemFormFields(p, item = null) {
  return `
    <label>Nama<input name="nama" required value="${esc(item?.nama || "")}"></label>
    <label>Jenis<select name="jenis"><option value="jasa" ${((item && item.jenis === "jasa") || (!item && (state.newItemKind || p.jenis) === "jasa")) ? "selected" : ""}>Jasa</option><option value="alat" ${((item && item.jenis === "alat") || (!item && (state.newItemKind || (p.jenis === "jasa" ? "jasa" : "alat")) === "alat")) ? "selected" : ""}>Barang</option></select></label>
    <label>Jumlah<input name="qty" type="number" step="0.1" value="${item?.qty ?? 1}"></label>
    <label>Satuan<input name="satuan" value="${esc(item?.satuan || "unit")}"></label>
    <label>Status<input name="status" value="${esc(item?.status || "rencana")}"></label>
    <label>Progress<input name="progress" type="number" min="0" max="100" value="${item?.progress ?? 0}"></label>
    <label class="full">Catatan<textarea name="catatan">${esc(item?.catatan || "")}</textarea></label>`;
}

function renderItems(p) {
  const editing = p.items.find((item) => item.id === state.editItemId);
  return `
    <section class="panel">
      <div class="panel-head" style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap">
        <div>
          <h3>Daftar pekerjaan dan barang</h3>
          <p class="hint" style="margin-top:0">Tambahan jasa atau pembelian barang dicatat di proyek yang sama. Jika keduanya ada, jenis proyek menjadi Campuran.</p>
        </div>
        ${canOps() ? `<div class="toolbar">
          <button class="btn secondary" type="button" id="add-jasa">Tambah jasa</button>
          <button class="btn secondary" type="button" id="add-barang">Tambah barang</button>
        </div>` : ""}
      </div>
      ${p.items.length ? p.items.map((item) => `
        <article class="item-card">
          <strong>${esc(item.nama)}</strong> · ${JENIS[item.jenis]} · ${item.qty} ${esc(item.satuan)}
          <div>Status ${esc(item.status)} · Progress ${item.progress}%</div>
          <small>${esc(item.catatan || "")}</small>
          <div class="thumb-row">
            ${(item.photos || []).map((photo) => `<img src="${esc(fileUrl(photo.filename))}" alt="${esc(photo.caption || item.nama)}" data-lightbox="${esc(photo.filename)}" data-caption="${esc(photo.caption || item.nama)}">`).join("") || "<small>Belum ada foto untuk item ini.</small>"}
          </div>
          ${canOps() ? `<div class="toolbar" style="margin-top:8px">
            <button class="btn secondary" data-edit-item="${item.id}">Ubah</button>
            <button class="btn secondary" data-photo-item="${item.id}">Unggah foto item</button>
            <button class="btn danger" data-del-item="${item.id}">Hapus</button>
          </div>` : ""}
        </article>`).join("") : `<div class="empty">Belum ada item.</div>`}
    </section>
    ${canOps() ? `
      <section class="panel">
        <h3>${editing ? "Ubah item" : "Tambah jasa atau barang"}</h3>
        <p class="hint">Jika tambahan ini mengubah nilai pekerjaan, perbarui juga nilai kontrak lewat tombol Ubah di atas.</p>
        <form id="item-form" class="form-grid">
          ${itemFormFields(p, editing)}
          <div class="full toolbar">
            <button class="btn" type="submit">${editing ? "Simpan item" : "Tambah item"}</button>
            ${editing ? `<button class="btn secondary" type="button" id="cancel-item">Batal</button>` : ""}
          </div>
        </form>
      </section>
      <section class="panel" id="item-photo-box" hidden>
        <h3>Foto untuk item</h3>
        <form id="item-photo-form" class="form-grid">
          <input type="hidden" name="item_id" id="item-photo-id">
          <input type="hidden" name="kategori" id="item-photo-kind">
          <label>Berkas foto<input name="file" type="file" accept="image/*" required></label>
          <label>Keterangan<input name="caption" placeholder="Jenis barang atau tahap pekerjaan"></label>
          <div class="full"><button class="btn accent" type="submit">Unggah foto item</button></div>
        </form>
      </section>` : ""}`;
}

function renderPhotos(p) {
  const kinds = Object.entries(PHOTO);
  const defaultKind = p.jenis === "alat" ? "barang" : "pekerjaan";
  const groups = {};
  p.photos.forEach((photo) => {
    const key = photo.kategori;
    groups[key] = groups[key] || [];
    groups[key].push(photo);
  });
  return `
    <section class="panel">
      <h3>Unggah dokumentasi</h3>
      <form id="photo-form" class="form-grid">
        <label>Berkas foto<input name="file" type="file" accept="image/*" required></label>
        <label>Kategori<select name="kategori">${kinds.map(([k, v]) => `<option value="${k}" ${k === defaultKind ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Terkait item<select name="item_id"><option value="">Tidak dikaitkan</option>${p.items.map((item) => `<option value="${item.id}">${esc(item.nama)}</option>`).join("")}</select></label>
        <label>Keterangan<input name="caption" placeholder="Contoh: laptop sudah diterima gudang"></label>
        <div class="full"><button class="btn accent" type="submit">Unggah foto</button></div>
      </form>
    </section>
    ${Object.keys(PHOTO).map((kind) => `
      <section class="panel">
        <h3>${PHOTO[kind]}</h3>
        ${(groups[kind] || []).length ? `<div class="gallery">${groups[kind].map((photo) => `
          <article class="photo">
            <img src="${esc(fileUrl(photo.filename))}" alt="${esc(photo.caption || photo.original_name)}" data-lightbox="${esc(photo.filename)}" data-caption="${esc(photo.caption || "")}">
            <div class="meta">
              <strong>${esc(photo.caption || photo.original_name)}</strong>
              <small>${esc(photo.created_at)}</small>
              ${canOps() ? `<button class="btn secondary" data-del-photo="${photo.id}">Hapus</button>` : ""}
            </div>
          </article>`).join("")}</div>` : `<div class="empty">Belum ada foto ${PHOTO[kind].toLowerCase()}.</div>`}
      </section>`).join("")}`;
}

function renderDocuments(p) {
  const kinds = state.user.role === "pelaksana"
    ? [["kontrak", "Kontrak"], ["bast", "BAST"], ["lainnya", "Lainnya"]]
    : Object.entries(DOC);
  return `
    <section class="panel">
      <h3>Unggah dokumen</h3>
      <form id="doc-form" class="form-grid">
        <label>Berkas<input name="file" type="file" accept=".pdf,image/*" required></label>
        <label>Jenis<select name="jenis">${kinds.map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
        <label class="full">Keterangan<input name="keterangan" placeholder="Contoh: kontrak nomor 12/2026"></label>
        <div class="full"><button class="btn" type="submit">Unggah dokumen</button></div>
      </form>
    </section>
    <section class="panel">
      <h3>Arsip dokumen</h3>
      ${p.documents.length ? p.documents.map((doc) => `
        <div class="doc-row">
          <div>
            <strong>${DOC[doc.jenis]}</strong> · <a href="${esc(fileUrl(doc.filename))}" data-file="/uploads/${esc(doc.filename)}" target="_blank" rel="noopener">${esc(doc.original_name)}</a>
            <div><small>${esc(doc.keterangan || "")} · ${esc(doc.created_at)}</small></div>
          </div>
          ${state.user.role === "pelaksana" && (doc.jenis === "invoice" || doc.jenis === "bukti_bayar") ? "" : `<button class="btn secondary" data-del-doc="${doc.id}">Hapus</button>`}
        </div>`).join("") : `<div class="empty">Belum ada dokumen kontrak, BAST, invoice, atau bukti bayar.</div>`}
    </section>`;
}

function renderFinance(p) {
  return `
    <div class="grid-2">
      <section class="panel">
        <h3>Invoice</h3>
        ${p.invoices.length ? `<table><thead><tr><th>Nomor</th><th>Tanggal</th><th>Jumlah</th><th></th></tr></thead><tbody>
          ${p.invoices.map((inv) => `<tr><td>${esc(inv.nomor)}<br><small>${esc(inv.keterangan || "")}</small></td><td>${esc(inv.tanggal)}<br><small>JT ${esc(inv.jatuh_tempo || "-")}</small></td><td>${rupiah(inv.jumlah)}</td><td>${canKeu() ? `<button class="btn secondary" data-del-inv="${inv.id}">Hapus</button>` : ""}</td></tr>`).join("")}
        </tbody></table>` : `<div class="empty">Belum ada invoice.</div>`}
        ${canKeu() ? `
          <form id="invoice-form" class="form-grid" style="margin-top:12px">
            <p class="full hint">Nomor invoice dibuat otomatis, contoh INV-2026-019. Cukup isi tanggal dan jumlah tagihan.</p>
            <label>Tanggal<input name="tanggal" type="date" required value="${todayInput()}"></label>
            <label>Jatuh tempo<input name="jatuh_tempo" type="date"></label>
            <label>Jumlah<input name="jumlah" type="number" required></label>
            <label class="full">Keterangan<input name="keterangan"></label>
            <div class="full"><button class="btn" type="submit">Buat invoice</button></div>
          </form>` : ""}
      </section>
      <section class="panel">
        <h3>Pembayaran</h3>
        ${p.payments.length ? `<table><thead><tr><th>Tanggal</th><th>Jumlah</th><th></th></tr></thead><tbody>
          ${p.payments.map((pay) => `<tr><td>${esc(pay.tanggal)}<br><small>${esc(pay.metode)} · ${esc(pay.keterangan || "")}</small></td><td>${rupiah(pay.jumlah)}</td><td>${canKeu() ? `<button class="btn secondary" data-del-pay="${pay.id}">Hapus</button>` : ""}</td></tr>`).join("")}
        </tbody></table>` : `<div class="empty">Belum ada pembayaran.</div>`}
        ${canKeu() ? `
          <form id="pay-form" class="form-grid" style="margin-top:12px">
            <label>Tanggal<input name="tanggal" type="date" required></label>
            <label>Jumlah<input name="jumlah" type="number" required></label>
            <label>Metode<select name="metode"><option>transfer</option><option>tunai</option><option>giro</option></select></label>
            <label>Invoice<select name="invoice_id"><option value="">Tanpa invoice</option>${p.invoices.map((inv) => `<option value="${inv.id}">${esc(inv.nomor)}</option>`).join("")}</select></label>
            <label class="full">Keterangan<input name="keterangan"></label>
            <div class="full"><button class="btn accent" type="submit">Catat pembayaran</button></div>
          </form>` : ""}
      </section>
    </div>`;
}

function renderLogs(p) {
  return `<section class="panel">${p.logs.length ? `<table><thead><tr><th>Waktu</th><th>Pengguna</th><th>Perubahan</th></tr></thead><tbody>
    ${p.logs.map((log) => `<tr><td>${esc(log.created_at)}</td><td>${esc(log.user_name || "-")}</td><td>${esc(log.field)}: ${esc(log.old_value || "-")} → ${esc(log.new_value || "-")}<br><small>${esc(log.catatan || "")}</small></td></tr>`).join("")}
  </tbody></table>` : `<div class="empty">Belum ada riwayat.</div>`}</section>`;
}

function bindDetailActions(p) {
  const statusForm = document.getElementById("status-form");
  if (statusForm) statusForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/projects/${p.id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())) });
      toast("Status pekerjaan diperbarui");
      render();
    } catch (err) { toast(err.message); }
  };
  const itemForm = document.getElementById("item-form");
  if (itemForm) itemForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.target).entries());
    try {
      if (state.editItemId) {
        await api("/api/items/" + state.editItemId, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
        toast("Item diperbarui");
      } else {
        await api(`/api/projects/${p.id}/items`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
        toast("Item ditambahkan");
      }
      state.editItemId = null;
      state.newItemKind = "";
      render();
    } catch (err) { toast(err.message); }
  };
  const cancelItem = document.getElementById("cancel-item");
  if (cancelItem) cancelItem.onclick = () => { state.editItemId = null; state.newItemKind = ""; render(); };
  const addJasa = document.getElementById("add-jasa");
  if (addJasa) addJasa.onclick = () => { state.editItemId = null; state.newItemKind = "jasa"; render(); };
  const addBarang = document.getElementById("add-barang");
  if (addBarang) addBarang.onclick = () => { state.editItemId = null; state.newItemKind = "alat"; render(); };
  app.querySelectorAll("[data-edit-item]").forEach((button) => {
    button.onclick = () => { state.editItemId = Number(button.dataset.editItem); render(); };
  });
  app.querySelectorAll("[data-del-item]").forEach((button) => {
    button.onclick = async () => {
      if (!confirm("Hapus item ini?")) return;
      try {
        await api("/api/items/" + button.dataset.delItem, { method: "DELETE" });
        toast("Item dihapus");
        render();
      } catch (err) { toast(err.message); }
    };
  });
  app.querySelectorAll("[data-photo-item]").forEach((button) => {
    button.onclick = () => {
      const item = p.items.find((row) => row.id === Number(button.dataset.photoItem));
      document.getElementById("item-photo-box").hidden = false;
      document.getElementById("item-photo-id").value = item.id;
      document.getElementById("item-photo-kind").value = item.jenis === "alat" ? "barang" : "pekerjaan";
    };
  });
  const itemPhotoForm = document.getElementById("item-photo-form");
  if (itemPhotoForm) itemPhotoForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/projects/${p.id}/photos`, { method: "POST", body: new FormData(event.target) });
      toast("Foto item tersimpan");
      render();
    } catch (err) { toast(err.message); }
  };
  const photoForm = document.getElementById("photo-form");
  if (photoForm) photoForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/projects/${p.id}/photos`, { method: "POST", body: new FormData(event.target) });
      toast("Foto dokumentasi tersimpan");
      render();
    } catch (err) { toast(err.message); }
  };
  app.querySelectorAll("[data-del-photo]").forEach((button) => {
    button.onclick = async () => {
      if (!confirm("Hapus foto ini?")) return;
      try {
        await api("/api/photos/" + button.dataset.delPhoto, { method: "DELETE" });
        toast("Foto dihapus");
        render();
      } catch (err) { toast(err.message); }
    };
  });
  const docForm = document.getElementById("doc-form");
  if (docForm) docForm.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api(`/api/projects/${p.id}/documents`, { method: "POST", body: new FormData(event.target) });
      toast("Dokumen tersimpan");
      render();
    } catch (err) { toast(err.message); }
  };
  app.querySelectorAll("[data-del-doc]").forEach((button) => {
    button.onclick = async () => {
      if (!confirm("Hapus dokumen ini?")) return;
      try {
        await api("/api/documents/" + button.dataset.delDoc, { method: "DELETE" });
        toast("Dokumen dihapus");
        render();
      } catch (err) { toast(err.message); }
    };
  });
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
  app.querySelectorAll("[data-del-inv]").forEach((button) => {
    button.onclick = async () => {
      if (!confirm("Hapus invoice ini?")) return;
      try {
        await api("/api/invoices/" + button.dataset.delInv, { method: "DELETE" });
        toast("Invoice dihapus");
        render();
      } catch (err) { toast(err.message); }
    };
  });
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
  app.querySelectorAll("[data-del-pay]").forEach((button) => {
    button.onclick = async () => {
      if (!confirm("Hapus pembayaran ini?")) return;
      try {
        await api("/api/payments/" + button.dataset.delPay, { method: "DELETE" });
        toast("Pembayaran dihapus");
        render();
      } catch (err) { toast(err.message); }
    };
  });
}

async function renderInstansi() {
  const data = await api("/api/instansi");
  const rows = data.instansi.filter((i) => !state.instansiQuery || i.nama.toLowerCase().includes(state.instansiQuery.toLowerCase()));
  shell(`
    <div class="topbar"><div><h2>Instansi</h2><p>Lihat instansi yang pekerjaannya belum selesai atau pembayarannya belum lunas.</p></div></div>
    <div class="grid-2">
      <section class="panel">
        <div class="filters"><input id="instansi-q" placeholder="Cari instansi" value="${esc(state.instansiQuery)}"></div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Instansi</th><th>PIC</th><th>Pekerjaan</th><th>Pembayaran</th><th>Sisa tagihan</th></tr></thead>
            <tbody>
              ${rows.map((i) => `
                <tr class="click-row" data-open-instansi="${i.id}">
                  <td><strong>${esc(i.nama)}</strong></td>
                  <td>${esc(i.pic_nama || "-")}<div class="row-sub">${esc(i.pic_telepon || "-")}</div></td>
                  <td>${badge(i.belum_selesai ? "belum" : "selesai", { belum: i.belum_selesai + " belum selesai", selesai: "Pekerjaan beres" })}</td>
                  <td>${badge(i.belum_lunas ? "belum" : "lunas", { belum: i.belum_lunas + " belum lunas", lunas: "Pembayaran lunas" })}</td>
                  <td class="money">${rupiah(i.sisa_tagihan)}</td>
                </tr>`).join("") || `<tr><td colspan="5"><div class="empty">Instansi tidak ditemukan.</div></td></tr>`}
            </tbody>
          </table>
        </div>
      </section>
      ${canOps() ? `
        <section class="panel">
          <h3>Instansi baru</h3>
          <form id="instansi-form" class="stack">
            <label>Nama<input name="nama" required></label>
            <label>Alamat<input name="alamat"></label>
            <label>PIC<input name="pic_nama"></label>
            <label>Telepon<input name="pic_telepon"></label>
            <label>Catatan<textarea name="catatan"></textarea></label>
            <button class="btn" type="submit">Simpan instansi</button>
          </form>
        </section>` : `<section class="panel"><div class="empty">Penambahan instansi dilakukan oleh superadmin, bos/pemilik, atau pelaksana.</div></section>`}
    </div>`);
  app.querySelectorAll("[data-open-instansi]").forEach((row) => {
    row.onclick = () => { state.page = "instansi-detail"; state.instansiId = Number(row.dataset.openInstansi); render(); };
  });
  document.getElementById("instansi-q").oninput = () => {
    state.instansiQuery = document.getElementById("instansi-q").value;
    render();
    const input = document.getElementById("instansi-q");
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  };
  const form = document.getElementById("instansi-form");
  if (form) form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("/api/instansi", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())) });
      toast("Instansi disimpan");
      render();
    } catch (err) { toast(err.message); }
  };
}

async function renderInstansiDetail() {
  const i = (await api("/api/instansi/" + state.instansiId)).instansi;
  const belumSelesai = i.projects.filter((p) => p.status_kerja !== "selesai" && p.status_kerja !== "dibatalkan").length;
  const belumLunas = i.projects.filter((p) => p.status_kerja !== "dibatalkan" && p.status_bayar !== "lunas").length;
  shell(`
    <div class="topbar">
      <div>
        <h2>${esc(i.nama)}</h2>
        <p>${esc(i.alamat || "Alamat belum diisi")} · PIC ${esc(i.pic_nama || "-")} · ${esc(i.pic_telepon || "-")}</p>
      </div>
      <div class="toolbar no-print">
        ${canKeu() ? `<a class="btn" href="#" data-download="/api/reports/excel?instansi_id=${i.id}">Excel instansi</a><a class="btn secondary" href="#" data-download="/api/reports/pdf?instansi_id=${i.id}">PDF instansi</a>` : ""}
        <button class="btn secondary" id="back-instansi">Kembali</button>
      </div>
    </div>
    <div class="cards">
      <div class="card"><span>Pekerjaan belum selesai</span><strong>${belumSelesai}</strong></div>
      <div class="card"><span>Pembayaran belum lunas</span><strong>${belumLunas}</strong></div>
      <div class="card"><span>Sisa tagihan</span><strong>${rupiah(i.sisa_tagihan)}</strong></div>
    </div>
    ${canOps() ? `
      <section class="panel">
        <h3>Ubah data instansi</h3>
        <form id="edit-instansi" class="form-grid">
          <label>Nama<input name="nama" required value="${esc(i.nama)}"></label>
          <label>Alamat<input name="alamat" value="${esc(i.alamat || "")}"></label>
          <label>PIC<input name="pic_nama" value="${esc(i.pic_nama || "")}"></label>
          <label>Telepon<input name="pic_telepon" value="${esc(i.pic_telepon || "")}"></label>
          <label class="full">Catatan<textarea name="catatan">${esc(i.catatan || "")}</textarea></label>
          <div class="full"><button class="btn" type="submit">Simpan perubahan</button></div>
        </form>
      </section>` : ""}
    <section class="panel"><h3>Proyek instansi ini</h3>${projectTable(i.projects)}</section>`);
  document.getElementById("back-instansi").onclick = () => { state.page = "instansi"; render(); };
  bindProjectRows();
  const form = document.getElementById("edit-instansi");
  if (form) form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("/api/instansi/" + i.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())) });
      toast("Data instansi diperbarui");
      render();
    } catch (err) { toast(err.message); }
  };
}

async function renderAlerts() {
  const data = await api("/api/alerts");
  const groups = {};
  const labels = {
    jatuh_tempo: "Jatuh tempo",
    tagih: "Perlu ditagih",
    terlambat: "Pekerjaan terlambat",
    bayar: "Belum lunas",
    foto: "Dokumentasi foto",
    deadline: "Mendekati target",
    jatuh_tempo_dekat: "Jatuh tempo dekat",
  };
  data.alerts.forEach((alert) => {
    groups[alert.jenis] = groups[alert.jenis] || [];
    groups[alert.jenis].push(alert);
  });
  shell(`
    <div class="page-head"><div><h2>Peringatan</h2><p>Dikelompokkan agar tindak lanjut tidak tercampur.</p></div></div>
    <section class="panel">
      ${data.alerts.length ? Object.entries(groups).map(([jenis, items]) => `
        <div class="alert-group">
          <h4>${labels[jenis] || jenis}</h4>
          <div class="alert-list">
            ${items.map((a) => `
              <button class="alert-item" data-open-project="${a.project_id}">
                <div><strong>${esc(a.instansi)}</strong> · ${esc(a.kode)}<br>${esc(a.nama)}<br><small>${esc(a.pesan)}</small></div>
                <span class="btn secondary">Buka</span>
              </button>`).join("")}
          </div>
        </div>`).join("") : `<div class="empty">Tidak ada peringatan.</div>`}
    </section>`);
  bindProjectRows();
}

async function renderReports() {
  const instansiData = await api("/api/instansi");
  const data = await api("/api/reports" + reportQuery());
  state.company = data.perusahaan || state.company;
  const company = state.company;
  const scope = data.instansi ? data.instansi.nama : "Semua instansi";
  shell(`
    <div class="letterhead">
      ${companyLogo(company)}
      <div>
        <strong>${esc(company.nama_pt)}</strong>
        <span>${esc(directorLabel(company))}${company.alamat || company.telepon || company.email ? " · " + esc([company.alamat, company.telepon, company.email].filter(Boolean).join(" · ")) : ""}</span>
      </div>
    </div>
    <div class="topbar">
      <div><h2>Laporan</h2><p>Rekap piutang ${esc(scope)}. Unduh Excel atau PDF untuk seluruh instansi atau satu instansi.</p></div>
      <div class="toolbar no-print">
        <a class="btn" href="#" data-download="/api/reports/excel${reportQuery()}">Unduh Excel</a>
        <a class="btn secondary" href="#" data-download="/api/reports/pdf${reportQuery()}">Unduh PDF</a>
        <button class="btn secondary" id="print-report">Cetak</button>
      </div>
    </div>
    <div class="filters no-print">
      <select id="report-instansi" class="report-scope">
        <option value="">Semua instansi</option>
        ${instansiData.instansi.map((item) => `<option value="${item.id}" ${String(item.id) === String(state.reportInstansi) ? "selected" : ""}>${esc(item.nama)}</option>`).join("")}
      </select>
    </div>
    <section class="panel">
      <h3>Piutang per instansi</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Instansi</th><th>Proyek</th><th>Nilai kontrak</th><th>Dibayar</th><th>Sisa</th><th></th></tr></thead>
          <tbody>${data.per_instansi.map((row) => `<tr>
            <td>${esc(row.instansi)}</td>
            <td>${row.jumlah_proyek}</td>
            <td>${rupiah(row.nilai_kontrak)}</td>
            <td>${rupiah(row.total_dibayar)}</td>
            <td>${rupiah(row.sisa_tagihan)}</td>
            <td class="no-print"><a href="#" data-download="/api/reports/excel?instansi_id=${row.instansi_id}">Excel</a> · <a href="#" data-download="/api/reports/pdf?instansi_id=${row.instansi_id}">PDF</a></td>
          </tr>`).join("")}</tbody>
        </table>
      </div>
    </section>
    <section class="panel"><h3>Proyek ${esc(scope)}</h3>${projectTable(data.proyek, "Belum ada proyek pada lingkup ini.")}</section>
    <section class="panel"><h3>Selesai, belum lunas</h3>${projectTable(data.selesai_belum_lunas, "Tidak ada proyek selesai yang belum lunas.")}</section>
    <section class="panel"><h3>Pekerjaan terlambat</h3>${projectTable(data.terlambat, "Tidak ada pekerjaan terlambat.")}</section>`);
  bindProjectRows();
  document.getElementById("print-report").onclick = () => window.print();
  document.getElementById("report-instansi").onchange = (event) => {
    state.reportInstansi = event.target.value;
    render();
  };
}

async function renderCompany() {
  if (!canUsers()) {
    state.page = "akun";
    return renderAccount();
  }
  const data = await api("/api/settings");
  state.company = data;
  shell(`
    <div class="topbar"><div><h2>Perusahaan</h2><p>Logo PT, nama perusahaan, dan nama direktur dipakai di tampilan kerja serta laporan.</p></div></div>
    <div class="company-form-grid">
      <section class="panel">
        <h3>Logo PT</h3>
        <div class="logo-preview">${companyLogo(data)}<div class="hint">Unggah PNG, JPG, atau WEBP.</div></div>
        <form id="logo-form" class="stack">
          <label class="file-pick">Berkas logo<input name="file" type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" required></label>
          <button class="btn" type="submit">Simpan logo PT</button>
        </form>
      </section>
      <section class="panel">
        <h3>Identitas</h3>
        <form id="company-form" class="stack">
          <label>Nama PT<input name="nama_pt" required value="${esc(data.nama_pt)}"></label>
          <label>Nama direktur<input name="nama_direktur" required value="${esc(data.nama_direktur || "")}"></label>
          <label>Alamat<textarea name="alamat">${esc(data.alamat || "")}</textarea></label>
          <label>Telepon<input name="telepon" value="${esc(data.telepon || "")}"></label>
          <label>Email<input name="email" type="email" value="${esc(data.email || "")}"></label>
          <button class="btn" type="submit">Simpan identitas PT</button>
        </form>
      </section>
    </div>`);
  document.getElementById("company-form").onsubmit = async (event) => {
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
  document.getElementById("logo-form").onsubmit = async (event) => {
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
}

async function renderUsers() {
  const data = await api("/api/users");
  shell(`
    <div class="topbar"><div><h2>Pengguna</h2><p>Kelola akun superadmin, bos/pemilik, dan pelaksana.</p></div></div>
    <div class="grid-2">
      <section class="panel">
        <table><thead><tr><th>Nama</th><th>Pengguna</th><th>Peran</th></tr></thead>
        <tbody>${data.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.username)}</td><td>${ROLE[u.role]}</td></tr>`).join("")}</tbody></table>
      </section>
      <section class="panel">
        <h3>Pengguna baru</h3>
        <form id="user-form" class="stack">
          <label>Nama<input name="name" required></label>
          <label>Nama pengguna<input name="username" required></label>
          <label>Kata sandi<input name="password" type="password" required></label>
          <label>Peran<select name="role"><option value="pelaksana">Pelaksana</option><option value="bos">Bos/Pemilik</option><option value="superadmin">Superadmin</option></select></label>
          <button class="btn" type="submit">Tambah pengguna</button>
        </form>
      </section>
    </div>`);
  document.getElementById("user-form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())) });
      toast("Pengguna ditambahkan");
      render();
    } catch (err) { toast(err.message); }
  };
}

async function renderAccount() {
  shell(`
    <div class="topbar"><div><h2>Akun</h2><p>${esc(state.user.name)} · ${ROLE[state.user.role]}</p></div></div>
    <section class="panel">
      <h3>Ganti kata sandi</h3>
      <form id="password-form" class="stack" style="max-width:420px">
        <label>Kata sandi lama<input name="lama" type="password" required></label>
        <label>Kata sandi baru<input name="baru" type="password" required></label>
        <button class="btn" type="submit">Simpan kata sandi</button>
      </form>
    </section>`);
  document.getElementById("password-form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("/api/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.target).entries())) });
      toast("Kata sandi diperbarui");
      event.target.reset();
    } catch (err) { toast(err.message); }
  };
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
    document.title = `${state.company.nama_pt} · Pantau Pengadaan`;
    if (state.page === "dashboard") await renderDashboard();
    else if (state.page === "proyek") await renderProjects();
    else if (state.page === "proyek-detail") await renderProjectDetail();
    else if (state.page === "instansi") await renderInstansi();
    else if (state.page === "instansi-detail") await renderInstansiDetail();
    else if (state.page === "peringatan") await renderAlerts();
    else if (state.page === "laporan") await renderReports();
    else if (state.page === "perusahaan") await renderCompany();
    else if (state.page === "pengguna") await renderUsers();
    else if (state.page === "akun") await renderAccount();
  } catch (err) { toast(err.message); }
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
