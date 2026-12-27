"""
Pantau Pengadaan — server lokal.

Jalankan:  python server.py
Buka    :  http://127.0.0.1:8787/
"""

from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import threading
import uuid
from datetime import date, datetime, timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from urllib.parse import parse_qs, quote, unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")
DB_PATH = os.path.join(DATA_DIR, "pantau.db")
STATIC_DIR = os.path.join(ROOT, "static")

HOST = "0.0.0.0"
PORT = 8787
MAX_JSON = 2 * 1024 * 1024
MAX_UPLOAD = 12 * 1024 * 1024
SESSION_DAYS = 14

WORK_STATUSES = ("draft", "kontrak", "berjalan", "serah_terima", "selesai", "dibatalkan")
PAY_STATUSES = ("belum_ditagih", "menunggu_bayar", "sebagian", "lunas", "jatuh_tempo")
PROJECT_TYPES = ("jasa", "alat", "campuran")
PHOTO_KINDS = ("pekerjaan", "barang", "serah_terima", "bukti_bayar")
DOC_KINDS = ("kontrak", "bast", "invoice", "bukti_bayar", "lainnya")
ROLES = ("superadmin", "bos", "pelaksana")
ROLE_LABEL = {"superadmin": "Superadmin", "bos": "Bos/Pemilik", "pelaksana": "Pelaksana"}

STATUS_WORK_LABEL = {
    "draft": "Draft",
    "kontrak": "Kontrak",
    "berjalan": "Berjalan",
    "serah_terima": "Serah terima",
    "selesai": "Selesai",
    "dibatalkan": "Dibatalkan",
}
STATUS_PAY_LABEL = {
    "belum_ditagih": "Belum ditagih",
    "menunggu_bayar": "Menunggu bayar",
    "sebagian": "Sebagian",
    "lunas": "Lunas",
    "jatuh_tempo": "Jatuh tempo",
}

LOCK = threading.Lock()
DEFAULT_SETTINGS = {
    "nama_pt": "PT Pantau Pengadaan",
    "nama_direktur": "",
    "alamat": "",
    "telepon": "",
    "email": "",
    "logo_file": "",
}
JENIS_LABEL = {"jasa": "Jasa", "alat": "Pembelian alat", "campuran": "Campuran"}


def is_mobile_agent(user_agent: str) -> bool:
    text = (user_agent or "").lower()
    return any(token in text for token in ("android", "iphone", "ipad", "ipod", "mobile"))


def now_iso() -> str:
    return datetime.now().replace(microsecond=0).isoformat(sep=" ")


def today() -> date:
    return date.today()


def parse_date(value):
    if not value:
        return None
    return date.fromisoformat(str(value)[:10])


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"{salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, _digest = stored.split("$", 1)
    except ValueError:
        return False
    return secrets.compare_digest(hash_password(password, salt), stored)


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    conn = connect()
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            name TEXT NOT NULL,
            role TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            expires_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS instansi (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nama TEXT NOT NULL,
            alamat TEXT NOT NULL DEFAULT '',
            pic_nama TEXT NOT NULL DEFAULT '',
            pic_telepon TEXT NOT NULL DEFAULT '',
            catatan TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kode TEXT NOT NULL UNIQUE,
            instansi_id INTEGER NOT NULL,
            nama TEXT NOT NULL,
            jenis TEXT NOT NULL,
            nilai_kontrak INTEGER NOT NULL DEFAULT 0,
            tgl_mulai TEXT,
            tgl_target TEXT,
            tgl_jatuh_tempo TEXT,
            status_kerja TEXT NOT NULL DEFAULT 'draft',
            status_bayar TEXT NOT NULL DEFAULT 'belum_ditagih',
            pic_internal TEXT NOT NULL DEFAULT '',
            catatan TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(instansi_id) REFERENCES instansi(id)
        );
        CREATE TABLE IF NOT EXISTS items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            jenis TEXT NOT NULL,
            nama TEXT NOT NULL,
            qty REAL NOT NULL DEFAULT 1,
            satuan TEXT NOT NULL DEFAULT 'unit',
            status TEXT NOT NULL DEFAULT 'rencana',
            progress INTEGER NOT NULL DEFAULT 0,
            catatan TEXT NOT NULL DEFAULT '',
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS photos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            item_id INTEGER,
            kategori TEXT NOT NULL,
            filename TEXT NOT NULL,
            original_name TEXT NOT NULL,
            caption TEXT NOT NULL DEFAULT '',
            uploaded_by INTEGER,
            created_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
            FOREIGN KEY(item_id) REFERENCES items(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS invoices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            nomor TEXT NOT NULL,
            tanggal TEXT NOT NULL,
            jatuh_tempo TEXT,
            jumlah INTEGER NOT NULL,
            keterangan TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            invoice_id INTEGER,
            tanggal TEXT NOT NULL,
            jumlah INTEGER NOT NULL,
            metode TEXT NOT NULL DEFAULT 'transfer',
            keterangan TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
            FOREIGN KEY(invoice_id) REFERENCES invoices(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS documents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            jenis TEXT NOT NULL,
            filename TEXT NOT NULL,
            original_name TEXT NOT NULL,
            keterangan TEXT NOT NULL DEFAULT '',
            uploaded_by INTEGER,
            created_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS status_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            user_id INTEGER,
            field TEXT NOT NULL,
            old_value TEXT,
            new_value TEXT,
            catatan TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )
    conn.commit()
    if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
        seed(conn)
    migrate_roles(conn)
    remove_sample_accounts(conn)
    ensure_settings(conn)
    conn.commit()
    conn.close()


def migrate_roles(conn: sqlite3.Connection) -> None:
    mapping = {
        "pemilik": ("bos", "Bos / Pemilik"),
        "operasional": ("pelaksana", "Pelaksana"),
        "keuangan": ("bos", "Bos / Pemilik"),
    }
    for old_role, (new_role, name) in mapping.items():
        conn.execute("UPDATE users SET role = ?, name = ? WHERE role = ?", (new_role, name, old_role))
    conn.execute("UPDATE users SET role = 'bos', name = 'Bos / Pemilik' WHERE username = 'pemilik'")
    conn.execute("UPDATE users SET role = 'pelaksana', name = 'Pelaksana' WHERE username = 'operasional'")
    conn.execute("UPDATE users SET role = 'bos', name = 'Bos / Pemilik' WHERE username = 'keuangan'")
    if conn.execute("SELECT COUNT(*) FROM users WHERE role = 'superadmin'").fetchone()[0] == 0:
        conn.execute(
            "INSERT INTO users (username, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)",
            ("superadmin", hash_password("superadmin123"), "Superadmin", "superadmin", now_iso()),
        )


def remove_sample_accounts(conn: sqlite3.Connection) -> None:
    sample_usernames = ("bos", "pelaksana", "pemilik", "operasional", "keuangan")
    rows = conn.execute(
        f"SELECT id FROM users WHERE username IN ({','.join('?' for _ in sample_usernames)})",
        sample_usernames,
    ).fetchall()
    for row in rows:
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (row["id"],))
        conn.execute("DELETE FROM users WHERE id = ?", (row["id"],))


def seed(conn: sqlite3.Connection) -> None:
    created = now_iso()
    users = [
        ("superadmin", "superadmin123", "Superadmin", "superadmin"),
    ]
    for username, password, name, role in users:
        conn.execute(
            "INSERT INTO users (username, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)",
            (username, hash_password(password), name, role, created),
        )

    instansi = [
        ("Dinas Pendidikan Kota", "Jl. Pendidikan No. 12", "Ibu Rina", "0812-1111-2001", "Pengadaan perangkat sekolah"),
        ("RSUD Sejahtera", "Jl. Kesehatan No. 8", "Bpk. Andi", "0812-1111-2002", "Perawatan fasilitas rumah sakit"),
        ("Kantor Kecamatan Melati", "Jl. Melati No. 3", "Ibu Sari", "0812-1111-2003", "Pengadaan meubel kantor"),
        ("Dinas Kesehatan", "Jl. Sehat No. 21", "Bpk. Dimas", "0812-1111-2004", "Instalasi dan perangkat jaringan"),
        ("Bappeda Kabupaten", "Jl. Perencanaan No. 5", "Ibu Lestari", "0812-1111-2005", "Pengadaan dan instalasi printer"),
        ("Puskesmas Harapan", "Jl. Harapan No. 17", "Bpk. Yoga", "0812-1111-2006", "Alat kesehatan dasar"),
    ]
    instansi_ids = []
    for row in instansi:
        cur = conn.execute(
            "INSERT INTO instansi (nama, alamat, pic_nama, pic_telepon, catatan, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (*row, created),
        )
        instansi_ids.append(cur.lastrowid)

    projects = [
        ("PRJ-2026-001", instansi_ids[0], "Pengadaan laptop sekolah", "alat", 185_000_000, "2026-10-02", "2026-12-10", "2026-12-20", "serah_terima", "Budi", "40 unit laptop untuk laboratorium"),
        ("PRJ-2026-002", instansi_ids[1], "Perawatan AC gedung rawat inap", "jasa", 48_000_000, "2026-11-01", "2026-12-15", "2026-12-30", "selesai", "Sinta", "Servis 24 unit AC"),
        ("PRJ-2026-003", instansi_ids[2], "Pengadaan meja dan kursi rapat", "alat", 40_000_000, "2026-12-01", "2027-01-10", "2027-01-20", "berjalan", "Budi", "Meja rapat 2 set dan 20 kursi"),
        ("PRJ-2026-004", instansi_ids[3], "Instalasi jaringan kantor dinas", "jasa", 72_000_000, "2026-11-18", "2026-12-28", "2027-01-05", "berjalan", "Sinta", "Pemasangan kabel dan access point"),
        ("PRJ-2026-005", instansi_ids[4], "Pengadaan printer dan instalasi", "campuran", 36_500_000, "2026-09-10", "2026-11-20", "2026-12-05", "selesai", "Budi", "Printer dan pemasangan jaringan cetak"),
        ("PRJ-2026-006", instansi_ids[5], "Pengadaan alat kesehatan dasar", "alat", 27_800_000, "2026-12-08", "2027-01-15", "2027-01-25", "kontrak", "Sinta", "Tensimeter, nebulizer, dan stetoskop"),
        ("PRJ-2026-007", instansi_ids[0], "Perbaikan laboratorium komputer", "jasa", 22_000_000, "2026-12-05", "2026-12-22", "2026-12-26", "berjalan", "Sinta", "Perbaikan instalasi listrik dan meja lab"),
    ]
    project_ids = []
    for row in projects:
        cur = conn.execute(
            """INSERT INTO projects
               (kode, instansi_id, nama, jenis, nilai_kontrak, tgl_mulai, tgl_target, tgl_jatuh_tempo,
                status_kerja, status_bayar, pic_internal, catatan, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'belum_ditagih', ?, ?, ?, ?)""",
            (*row, created, created),
        )
        project_ids.append(cur.lastrowid)

    items = [
        (project_ids[0], "alat", "Laptop 14 inci", 40, "unit", "diterima", 100, "Spesifikasi sesuai kontrak"),
        (project_ids[1], "jasa", "Servis dan isi freon AC", 24, "unit", "selesai", 100, "Semua unit sudah dicek"),
        (project_ids[2], "alat", "Meja rapat", 2, "set", "dikirim", 70, "Sudah dikirim, menunggu penerimaan"),
        (project_ids[2], "alat", "Kursi rapat", 20, "unit", "dipesan", 40, "Menunggu pengiriman vendor"),
        (project_ids[3], "jasa", "Penarikan kabel UTP", 1, "paket", "berjalan", 65, "Lantai 1 dan 2 selesai"),
        (project_ids[3], "jasa", "Pemasangan access point", 8, "unit", "berjalan", 40, "4 unit sudah terpasang"),
        (project_ids[4], "alat", "Printer laser", 6, "unit", "diterima", 100, "Sudah diterima Bappeda"),
        (project_ids[4], "jasa", "Instalasi jaringan printer", 1, "paket", "selesai", 100, "Uji cetak berhasil"),
        (project_ids[5], "alat", "Tensimeter digital", 12, "unit", "rencana", 0, "Menunggu PO final"),
        (project_ids[5], "alat", "Nebulizer", 6, "unit", "rencana", 0, ""),
        (project_ids[6], "jasa", "Perbaikan instalasi listrik lab", 1, "paket", "berjalan", 55, "Panel sudah diganti"),
    ]
    item_ids = []
    for row in items:
        cur = conn.execute(
            "INSERT INTO items (project_id, jenis, nama, qty, satuan, status, progress, catatan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            row,
        )
        item_ids.append(cur.lastrowid)

    invoices = [
        (project_ids[0], "INV-2026-014", "2026-12-12", "2026-12-20", 185_000_000, "Tagihan penuh setelah serah terima"),
        (project_ids[1], "INV-2026-011", "2026-12-16", "2026-12-30", 48_000_000, "Tagihan perawatan AC"),
        (project_ids[3], "INV-2026-016", "2026-12-02", "2026-12-18", 30_000_000, "DP 40 persen"),
        (project_ids[4], "INV-2026-009", "2026-11-22", "2026-12-05", 36_500_000, "Tagihan penuh"),
        (project_ids[6], "INV-2026-018", "2026-12-18", "2026-12-26", 22_000_000, "Tagihan perbaikan lab"),
    ]
    invoice_ids = []
    for row in invoices:
        cur = conn.execute(
            "INSERT INTO invoices (project_id, nomor, tanggal, jatuh_tempo, jumlah, keterangan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (*row, created),
        )
        invoice_ids.append(cur.lastrowid)

    payments = [
        (project_ids[1], invoice_ids[1], "2026-12-18", 35_500_000, "transfer", "Pembayaran termin pertama"),
        (project_ids[3], invoice_ids[2], "2026-12-04", 30_000_000, "transfer", "DP masuk"),
        (project_ids[4], invoice_ids[3], "2026-12-03", 36_500_000, "transfer", "Pelunasan"),
    ]
    for row in payments:
        conn.execute(
            "INSERT INTO payments (project_id, invoice_id, tanggal, jumlah, metode, keterangan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (*row, created),
        )

    photos = [
        (project_ids[0], item_ids[0], "barang", "Laptop sekolah siap diserahkan"),
        (project_ids[0], item_ids[0], "serah_terima", "Proses serah terima di Dinas Pendidikan"),
        (project_ids[1], item_ids[1], "pekerjaan", "Pemeriksaan unit AC rawat inap"),
        (project_ids[1], item_ids[1], "serah_terima", "BAST perawatan AC"),
        (project_ids[2], item_ids[2], "barang", "Meja rapat yang dikirim"),
        (project_ids[3], item_ids[4], "pekerjaan", "Penarikan kabel lantai 2"),
        (project_ids[4], item_ids[6], "barang", "Printer laser yang diserahkan"),
        (project_ids[4], item_ids[7], "pekerjaan", "Uji cetak setelah instalasi"),
        (project_ids[6], item_ids[10], "pekerjaan", "Penggantian panel listrik laboratorium"),
    ]
    palette = [
        (28, 78, 92),
        (46, 110, 84),
        (140, 86, 42),
        (52, 72, 120),
        (112, 58, 72),
        (36, 96, 108),
        (90, 78, 48),
        (64, 88, 70),
        (84, 64, 96),
    ]
    for index, (project_id, item_id, kategori, caption) in enumerate(photos):
        filename = f"seed-{index + 1:02d}.png"
        write_placeholder_png(os.path.join(UPLOAD_DIR, filename), palette[index], caption)
        conn.execute(
            """INSERT INTO photos
               (project_id, item_id, kategori, filename, original_name, caption, uploaded_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 1, ?)""",
            (project_id, item_id, kategori, filename, filename, caption, created),
        )

    for project_id in project_ids:
        refresh_payment_status(conn, project_id)
        conn.execute(
            "INSERT INTO status_logs (project_id, user_id, field, old_value, new_value, catatan, created_at) VALUES (?, 1, 'status_kerja', NULL, ?, 'Data awal', ?)",
            (project_id, conn.execute("SELECT status_kerja FROM projects WHERE id = ?", (project_id,)).fetchone()[0], created),
        )
    conn.commit()


def write_placeholder_png(path: str, color: tuple[int, int, int], label: str) -> None:
    import struct
    import zlib

    width, height = 960, 640
    r, g, b = color
    rows = []
    for y in range(height):
        row = bytearray()
        row.append(0)
        for x in range(width):
            shade = 18 if (x // 48 + y // 48) % 2 == 0 else 0
            band = 28 if 250 < y < 390 else 0
            row.extend((min(255, r + shade + band), min(255, g + shade + band), min(255, b + shade)))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"tEXt", b"Title\x00" + label.encode("latin-1", "replace"))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as handle:
        handle.write(png)


def paid_total(conn: sqlite3.Connection, project_id: int) -> int:
    row = conn.execute("SELECT COALESCE(SUM(jumlah), 0) FROM payments WHERE project_id = ?", (project_id,)).fetchone()
    return int(row[0])


def invoice_count(conn: sqlite3.Connection, project_id: int) -> int:
    return int(conn.execute("SELECT COUNT(*) FROM invoices WHERE project_id = ?", (project_id,)).fetchone()[0])


def document_count(conn: sqlite3.Connection, project_id: int, jenis: str | None = None) -> int:
    if jenis:
        row = conn.execute("SELECT COUNT(*) FROM documents WHERE project_id = ? AND jenis = ?", (project_id, jenis)).fetchone()
    else:
        row = conn.execute("SELECT COUNT(*) FROM documents WHERE project_id = ?", (project_id,)).fetchone()
    return int(row[0])


def sync_project_jenis(conn: sqlite3.Connection, project_id: int) -> str | None:
    kinds = {row["jenis"] for row in conn.execute("SELECT DISTINCT jenis FROM items WHERE project_id = ?", (project_id,))}
    if not kinds:
        return None
    if kinds == {"jasa"}:
        jenis = "jasa"
    elif kinds == {"alat"}:
        jenis = "alat"
    else:
        jenis = "campuran"
    current = conn.execute("SELECT jenis FROM projects WHERE id = ?", (project_id,)).fetchone()
    if current and current["jenis"] != jenis:
        conn.execute("UPDATE projects SET jenis = ?, updated_at = ? WHERE id = ?", (jenis, now_iso(), project_id))
    return jenis


def kelengkapan_proyek(conn: sqlite3.Connection, project: dict) -> dict:
    project_id = project["id"]
    checks = {
        "item": conn.execute("SELECT COUNT(*) FROM items WHERE project_id = ?", (project_id,)).fetchone()[0] > 0,
        "foto": photo_count(conn, project_id) > 0,
        "kontrak": document_count(conn, project_id, "kontrak") > 0,
        "bast": document_count(conn, project_id, "bast") > 0 or photo_count(conn, project_id, ("serah_terima",)) > 0,
        "invoice": invoice_count(conn, project_id) > 0,
        "selesai": project["status_kerja"] == "selesai",
        "lunas": project["status_bayar"] == "lunas",
    }
    total = len(checks)
    siap = sum(1 for value in checks.values() if value)
    return {"cek": checks, "siap": siap, "total": total, "persen": int(round(siap * 100 / total))}


def photo_count(conn: sqlite3.Connection, project_id: int, kinds: tuple[str, ...] | None = None) -> int:
    if kinds:
        marks = ",".join("?" for _ in kinds)
        row = conn.execute(
            f"SELECT COUNT(*) FROM photos WHERE project_id = ? AND kategori IN ({marks})",
            (project_id, *kinds),
        ).fetchone()
    else:
        row = conn.execute("SELECT COUNT(*) FROM photos WHERE project_id = ?", (project_id,)).fetchone()
    return int(row[0])


def refresh_payment_status(conn: sqlite3.Connection, project_id: int) -> str:
    project = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if not project:
        return "belum_ditagih"
    paid = paid_total(conn, project_id)
    nilai = int(project["nilai_kontrak"] or 0)
    invoices = invoice_count(conn, project_id)
    due = parse_date(project["tgl_jatuh_tempo"])
    invoice_due = conn.execute(
        "SELECT MIN(jatuh_tempo) FROM invoices WHERE project_id = ? AND jatuh_tempo IS NOT NULL AND jatuh_tempo != ''",
        (project_id,),
    ).fetchone()[0]
    if invoice_due:
        invoice_due_date = parse_date(invoice_due)
        if due is None or (invoice_due_date and invoice_due_date < due):
            due = invoice_due_date

    if nilai > 0 and paid >= nilai:
        status = "lunas"
    elif paid > 0:
        status = "sebagian"
    elif invoices > 0:
        status = "menunggu_bayar"
    else:
        status = "belum_ditagih"

    if status != "lunas" and due and due < today() and (invoices > 0 or paid > 0 or project["status_kerja"] == "selesai"):
        status = "jatuh_tempo"

    conn.execute(
        "UPDATE projects SET status_bayar = ?, updated_at = ? WHERE id = ?",
        (status, now_iso(), project_id),
    )
    return status


def next_sequence(conn: sqlite3.Connection, table: str, column: str, prefix: str) -> str:
    highest = 0
    for row in conn.execute(f"SELECT {column} FROM {table} WHERE {column} LIKE ?", (prefix + "%",)):
        try:
            highest = max(highest, int(str(row[column]).split("-")[-1]))
        except ValueError:
            continue
    return f"{prefix}{highest + 1:03d}"


def next_project_code(conn: sqlite3.Connection) -> str:
    return next_sequence(conn, "projects", "kode", f"PRJ-{today().year}-")


def next_invoice_number(conn: sqlite3.Connection) -> str:
    return next_sequence(conn, "invoices", "nomor", f"INV-{today().year}-")


def row_to_dict(row: sqlite3.Row | None):
    return dict(row) if row is not None else None


def project_payload(conn: sqlite3.Connection, project_id: int, detail: bool = False):
    project = conn.execute(
        """SELECT p.*, i.nama AS instansi_nama, i.pic_nama AS instansi_pic, i.pic_telepon AS instansi_telepon
           FROM projects p JOIN instansi i ON i.id = p.instansi_id WHERE p.id = ?""",
        (project_id,),
    ).fetchone()
    if not project:
        return None
    data = dict(project)
    paid = paid_total(conn, project_id)
    data["total_dibayar"] = paid
    data["sisa_tagihan"] = max(0, int(data["nilai_kontrak"]) - paid)
    data["jumlah_foto"] = photo_count(conn, project_id)
    data["jumlah_invoice"] = invoice_count(conn, project_id)
    data["status_kerja_label"] = STATUS_WORK_LABEL.get(data["status_kerja"], data["status_kerja"])
    data["status_bayar_label"] = STATUS_PAY_LABEL.get(data["status_bayar"], data["status_bayar"])
    data["perlu_tagih"] = data["status_kerja"] == "selesai" and data["status_bayar"] in ("belum_ditagih", "menunggu_bayar", "sebagian", "jatuh_tempo")
    data["terlambat"] = bool(data["tgl_target"] and parse_date(data["tgl_target"]) < today() and data["status_kerja"] not in ("selesai", "dibatalkan"))
    data["pekerjaan_selesai"] = data["status_kerja"] == "selesai"
    data["sudah_lunas"] = data["status_bayar"] == "lunas"
    data["jumlah_dokumen"] = document_count(conn, project_id)
    data["kelengkapan"] = kelengkapan_proyek(conn, data)
    if detail:
        photos = [dict(row) for row in conn.execute("SELECT * FROM photos WHERE project_id = ? ORDER BY id DESC", (project_id,))]
        items = [dict(row) for row in conn.execute("SELECT * FROM items WHERE project_id = ? ORDER BY id", (project_id,))]
        for item in items:
            item["photos"] = [photo for photo in photos if photo["item_id"] == item["id"]]
        data["items"] = items
        data["photos"] = photos
        data["documents"] = [dict(row) for row in conn.execute("SELECT * FROM documents WHERE project_id = ? ORDER BY id DESC", (project_id,))]
        data["invoices"] = [dict(row) for row in conn.execute("SELECT * FROM invoices WHERE project_id = ? ORDER BY tanggal DESC, id DESC", (project_id,))]
        data["payments"] = [dict(row) for row in conn.execute("SELECT * FROM payments WHERE project_id = ? ORDER BY tanggal DESC, id DESC", (project_id,))]
        data["logs"] = [
            dict(row)
            for row in conn.execute(
                """SELECT l.*, u.name AS user_name
                   FROM status_logs l LEFT JOIN users u ON u.id = l.user_id
                   WHERE l.project_id = ? ORDER BY l.id DESC""",
                (project_id,),
            )
        ]
    return data


def list_projects(conn: sqlite3.Connection, query: dict):
    sql = """SELECT p.id FROM projects p JOIN instansi i ON i.id = p.instansi_id WHERE 1=1"""
    params: list = []
    q = (query.get("q") or [""])[0].strip()
    if q:
        sql += " AND (p.nama LIKE ? OR p.kode LIKE ? OR i.nama LIKE ? OR p.pic_internal LIKE ?)"
        like = f"%{q}%"
        params.extend([like, like, like, like])
    for field in ("status_kerja", "status_bayar", "jenis"):
        value = (query.get(field) or [""])[0].strip()
        if value:
            sql += f" AND p.{field} = ?"
            params.append(value)
    instansi_id = (query.get("instansi_id") or [""])[0].strip()
    if instansi_id:
        sql += " AND p.instansi_id = ?"
        params.append(int(instansi_id))
    sql += " ORDER BY p.updated_at DESC, p.id DESC"
    ids = [row["id"] for row in conn.execute(sql, params)]
    projects = [project_payload(conn, project_id) for project_id in ids]
    alert = (query.get("alert") or [""])[0].strip()
    if alert == "selesai_belum_lunas":
        projects = [p for p in projects if p["status_kerja"] == "selesai" and p["status_bayar"] != "lunas"]
    elif alert == "jatuh_tempo":
        projects = [p for p in projects if p["status_bayar"] == "jatuh_tempo"]
    elif alert == "terlambat":
        projects = [p for p in projects if p["terlambat"]]
    elif alert == "hampir_deadline":
        limit = today() + timedelta(days=7)
        projects = [
            p
            for p in projects
            if p["tgl_target"]
            and p["status_kerja"] not in ("selesai", "dibatalkan")
            and today() <= parse_date(p["tgl_target"]) <= limit
        ]
    elif alert == "perlu_foto":
        projects = [p for p in projects if p["jumlah_foto"] == 0 and p["status_kerja"] not in ("draft", "dibatalkan")]
    return projects


def dashboard_payload(conn: sqlite3.Connection):
    projects = list_projects(conn, {})
    active = [p for p in projects if p["status_kerja"] not in ("selesai", "dibatalkan")]
    done_unpaid = [p for p in projects if p["status_kerja"] == "selesai" and p["status_bayar"] != "lunas"]
    overdue = [p for p in projects if p["status_bayar"] == "jatuh_tempo"]
    late = [p for p in projects if p["terlambat"]]
    near = list_projects(conn, {"alert": ["hampir_deadline"]})
    no_photo = list_projects(conn, {"alert": ["perlu_foto"]})
    piutang = sum(p["sisa_tagihan"] for p in projects if p["status_bayar"] != "lunas" and p["status_kerja"] != "dibatalkan")
    alerts = build_alerts(conn, projects)
    return {
        "ringkasan": {
            "proyek_aktif": len(active),
            "selesai_belum_lunas": len(done_unpaid),
            "jatuh_tempo": len(overdue),
            "terlambat": len(late),
            "hampir_deadline": len(near),
            "perlu_foto": len(no_photo),
            "total_piutang": piutang,
            "total_proyek": len(projects),
        },
        "prioritas": sorted(
            [p for p in projects if p["perlu_tagih"] or p["status_bayar"] == "jatuh_tempo" or p["terlambat"] or p["jumlah_foto"] == 0],
            key=lambda p: (0 if p["status_bayar"] == "jatuh_tempo" else 1, 0 if p["perlu_tagih"] else 1, -p["sisa_tagihan"]),
        )[:8],
        "alerts": alerts[:12],
        "terbaru": projects[:8],
        "pantauan": pantauan_instansi(conn, projects),
        "agenda": agenda_proyek(projects),
    }


def pantauan_instansi(conn: sqlite3.Connection, projects: list[dict]):
    rows = []
    for instansi in conn.execute("SELECT * FROM instansi ORDER BY nama"):
        milik = [p for p in projects if p["instansi_id"] == instansi["id"] and p["status_kerja"] != "dibatalkan"]
        belum_selesai = [p for p in milik if p["status_kerja"] != "selesai"]
        belum_lunas = [p for p in milik if p["status_bayar"] != "lunas"]
        rows.append({
            "id": instansi["id"],
            "nama": instansi["nama"],
            "pic_nama": instansi["pic_nama"],
            "jumlah_proyek": len(milik),
            "belum_selesai": len(belum_selesai),
            "belum_lunas": len(belum_lunas),
            "sisa_tagihan": sum(p["sisa_tagihan"] for p in milik),
            "pekerjaan_beres": len(milik) > 0 and len(belum_selesai) == 0,
            "pembayaran_beres": len(milik) > 0 and len(belum_lunas) == 0,
        })
    return rows


def agenda_proyek(projects: list[dict]):
    items = []
    horizon = today() + timedelta(days=14)
    for project in projects:
        if project["status_kerja"] == "dibatalkan":
            continue
        target = parse_date(project["tgl_target"])
        due = parse_date(project["tgl_jatuh_tempo"])
        if target and project["status_kerja"] != "selesai" and target <= horizon:
            items.append({
                "project_id": project["id"],
                "tanggal": project["tgl_target"],
                "jenis": "target_selesai",
                "judul": "Target selesai",
                "nama": project["nama"],
                "instansi": project["instansi_nama"],
                "terlambat": target < today(),
            })
        if due and project["status_bayar"] != "lunas" and due <= horizon:
            items.append({
                "project_id": project["id"],
                "tanggal": project["tgl_jatuh_tempo"],
                "jenis": "jatuh_tempo",
                "judul": "Jatuh tempo pembayaran",
                "nama": project["nama"],
                "instansi": project["instansi_nama"],
                "terlambat": due < today(),
            })
    items.sort(key=lambda row: (row["tanggal"] or "9999", row["nama"]))
    return items


def build_alerts(conn: sqlite3.Connection, projects: list[dict] | None = None):
    projects = projects if projects is not None else list_projects(conn, {})
    alerts = []
    limit = today() + timedelta(days=7)
    pay_limit = today() + timedelta(days=3)
    for project in projects:
        if project["status_kerja"] == "dibatalkan":
            continue
        if project["status_kerja"] == "selesai" and project["status_bayar"] == "belum_ditagih":
            alerts.append(alert_item(project, "tagih", "Pekerjaan selesai, invoice belum dibuat"))
        if project["status_kerja"] == "selesai" and project["status_bayar"] in ("menunggu_bayar", "sebagian"):
            alerts.append(alert_item(project, "bayar", "Pekerjaan selesai, pembayaran belum lunas"))
        if project["status_bayar"] == "jatuh_tempo":
            alerts.append(alert_item(project, "jatuh_tempo", "Tagihan sudah melewati jatuh tempo"))
        if project["terlambat"]:
            alerts.append(alert_item(project, "terlambat", "Target selesai sudah lewat dan pekerjaan belum selesai"))
        target = parse_date(project["tgl_target"])
        if target and project["status_kerja"] not in ("selesai", "dibatalkan") and today() <= target <= limit:
            alerts.append(alert_item(project, "deadline", "Target selesai dalam 7 hari"))
        due = parse_date(project["tgl_jatuh_tempo"])
        if due and project["status_bayar"] not in ("lunas",) and today() <= due <= pay_limit:
            alerts.append(alert_item(project, "jatuh_tempo_dekat", "Jatuh tempo pembayaran dalam 3 hari"))
        if project["jumlah_foto"] == 0 and project["status_kerja"] not in ("draft", "dibatalkan"):
            alerts.append(alert_item(project, "foto", "Belum ada dokumentasi foto pekerjaan atau barang"))
        if project["status_kerja"] in ("serah_terima", "selesai") and photo_count(conn, project["id"], ("serah_terima", "pekerjaan", "barang")) == 0:
            alerts.append(alert_item(project, "foto", "Serah terima belum dilengkapi foto dokumentasi"))
    order = {"jatuh_tempo": 0, "tagih": 1, "terlambat": 2, "bayar": 3, "foto": 4, "deadline": 5, "jatuh_tempo_dekat": 6}
    alerts.sort(key=lambda item: order.get(item["jenis"], 9))
    return alerts


def alert_item(project: dict, jenis: str, pesan: str) -> dict:
    return {
        "jenis": jenis,
        "pesan": pesan,
        "project_id": project["id"],
        "kode": project["kode"],
        "nama": project["nama"],
        "instansi": project["instansi_nama"],
        "status_kerja": project["status_kerja"],
        "status_bayar": project["status_bayar"],
        "sisa_tagihan": project["sisa_tagihan"],
    }


def ensure_settings(conn: sqlite3.Connection) -> None:
    conn.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    for key, value in DEFAULT_SETTINGS.items():
        conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (key, value))


def get_settings(conn: sqlite3.Connection) -> dict:
    ensure_settings(conn)
    data = dict(DEFAULT_SETTINGS)
    for row in conn.execute("SELECT key, value FROM settings"):
        if row["key"] in DEFAULT_SETTINGS:
            data[row["key"]] = row["value"]
    data["logo_url"] = f"/branding/logo?v={quote(data['logo_file'])}" if data.get("logo_file") else ""
    return data


def company_logo_path(settings: dict) -> str:
    name = os.path.basename(settings.get("logo_file") or "")
    if not name:
        return ""
    path = os.path.join(UPLOAD_DIR, name)
    return path if os.path.isfile(path) else ""


def save_settings(conn: sqlite3.Connection, data: dict) -> dict:
    nama_pt = str(data.get("nama_pt", "")).strip()
    nama_direktur = str(data.get("nama_direktur", "")).strip()
    if len(nama_pt) < 2:
        raise ValueError("Nama PT wajib diisi")
    if len(nama_pt) > 120:
        raise ValueError("Nama PT maksimal 120 karakter")
    if len(nama_direktur) < 2:
        raise ValueError("Nama direktur wajib diisi")
    if len(nama_direktur) > 80:
        raise ValueError("Nama direktur maksimal 80 karakter")
    values = {
        "nama_pt": nama_pt,
        "nama_direktur": nama_direktur,
        "alamat": str(data.get("alamat", "")).strip(),
        "telepon": str(data.get("telepon", "")).strip(),
        "email": str(data.get("email", "")).strip(),
    }
    for key, value in values.items():
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
    return get_settings(conn)


def refresh_all_payments(conn: sqlite3.Connection) -> None:
    for project_id in [row["id"] for row in conn.execute("SELECT id FROM projects")]:
        refresh_payment_status(conn, project_id)


def reports_payload(conn: sqlite3.Connection, instansi_id=None):
    query = {}
    instansi = None
    if instansi_id:
        row = conn.execute("SELECT * FROM instansi WHERE id = ?", (int(instansi_id),)).fetchone()
        if not row:
            raise ValueError("Instansi tidak ditemukan")
        instansi = row_to_dict(row)
        query = {"instansi_id": [str(instansi_id)]}
    projects = list_projects(conn, query)
    by_instansi = {}
    for project in projects:
        bucket = by_instansi.setdefault(
            project["instansi_id"],
            {
                "instansi_id": project["instansi_id"],
                "instansi": project["instansi_nama"],
                "jumlah_proyek": 0,
                "proyek_aktif": 0,
                "nilai_kontrak": 0,
                "total_dibayar": 0,
                "sisa_tagihan": 0,
            },
        )
        bucket["jumlah_proyek"] += 1
        if project["status_kerja"] not in ("selesai", "dibatalkan"):
            bucket["proyek_aktif"] += 1
        if project["status_kerja"] != "dibatalkan":
            bucket["nilai_kontrak"] += project["nilai_kontrak"]
            bucket["total_dibayar"] += project["total_dibayar"]
            bucket["sisa_tagihan"] += project["sisa_tagihan"]
    selesai_belum_lunas = [p for p in projects if p["status_kerja"] == "selesai" and p["status_bayar"] != "lunas"]
    piutang = [p for p in projects if p["sisa_tagihan"] > 0 and p["status_kerja"] != "dibatalkan"]
    terlambat = [p for p in projects if p["terlambat"]]
    aktif = [p for p in projects if p["status_kerja"] not in ("selesai", "dibatalkan")]
    return {
        "perusahaan": get_settings(conn),
        "instansi": instansi,
        "lingkup": instansi["nama"] if instansi else "Semua instansi",
        "ringkasan": {
            "jumlah_proyek": len(projects),
            "proyek_aktif": len(aktif),
            "selesai_belum_lunas": len(selesai_belum_lunas),
            "terlambat": len(terlambat),
            "nilai_kontrak": sum(p["nilai_kontrak"] for p in projects if p["status_kerja"] != "dibatalkan"),
            "total_dibayar": sum(p["total_dibayar"] for p in projects if p["status_kerja"] != "dibatalkan"),
            "total_piutang": sum(p["sisa_tagihan"] for p in piutang),
        },
        "per_instansi": sorted(by_instansi.values(), key=lambda row: -row["sisa_tagihan"]),
        "proyek": projects,
        "selesai_belum_lunas": selesai_belum_lunas,
        "piutang": piutang,
        "terlambat": terlambat,
        "dibuat_pada": now_iso(),
    }


def rupiah_text(value) -> str:
    return "Rp " + f"{int(value or 0):,}".replace(",", ".")


def report_filename(settings: dict, extension: str, instansi_name: str | None = None) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "-", settings.get("nama_pt") or "PT").strip("-") or "PT"
    if instansi_name:
        instansi_slug = re.sub(r"[^A-Za-z0-9]+", "-", instansi_name).strip("-") or "Instansi"
        return f"Laporan-{slug}-{instansi_slug}-{today().isoformat()}.{extension}"
    return f"Laporan-{slug}-{today().isoformat()}.{extension}"


def project_report_rows(projects: list) -> list:
    rows = []
    for project in projects:
        rows.append([
            project["kode"],
            project["instansi_nama"],
            project["nama"],
            JENIS_LABEL.get(project["jenis"], project["jenis"]),
            project["status_kerja_label"],
            project["status_bayar_label"],
            project["nilai_kontrak"],
            project["total_dibayar"],
            project["sisa_tagihan"],
            project.get("tgl_target") or "-",
            project.get("tgl_jatuh_tempo") or "-",
        ])
    return rows


def build_excel_report(payload: dict) -> bytes:
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
        from openpyxl.utils import get_column_letter
    except ImportError as exc:
        raise ValueError("Pustaka Excel belum tersedia di server") from exc

    settings = payload["perusahaan"]
    workbook = Workbook()
    header_fill = PatternFill("solid", fgColor="12343C")
    header_font = Font(color="FFFFFF", bold=True)
    title_font = Font(bold=True, size=16, color="12343C")
    thin = Border(
        left=Side(style="thin", color="D7E1DE"),
        right=Side(style="thin", color="D7E1DE"),
        top=Side(style="thin", color="D7E1DE"),
        bottom=Side(style="thin", color="D7E1DE"),
    )
    money_format = '"Rp" #,##0'

    def write_table(sheet, headers, rows, money_cols=()):
        sheet.append(headers)
        for cell in sheet[sheet.max_row]:
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(vertical="center")
        for row in rows:
            sheet.append(row)
            for index, cell in enumerate(sheet[sheet.max_row], start=1):
                cell.border = thin
                cell.alignment = Alignment(vertical="center", wrap_text=True)
                if index in money_cols and isinstance(cell.value, (int, float)):
                    cell.number_format = money_format
        for index, header in enumerate(headers, start=1):
            width = max(len(str(header)), *(len(str(row[index - 1])) for row in rows), 12) if rows else max(len(str(header)), 12)
            sheet.column_dimensions[get_column_letter(index)].width = min(width + 2, 42)
        sheet.auto_filter.ref = sheet.dimensions
        sheet.freeze_panes = "A2"
        sheet.page_setup.orientation = "landscape"
        sheet.page_setup.fitToPage = True
        sheet.page_setup.fitToWidth = 1
        sheet.page_setup.fitToHeight = 0
        sheet.oddHeader.left.text = settings["nama_pt"]
        sheet.oddFooter.right.text = "Halaman &P dari &N"
        sheet.print_title_rows = "1:1"

    identity = workbook.active
    identity.title = "Identitas"
    identity["A1"] = settings["nama_pt"]
    identity["A1"].font = title_font
    identity["A2"] = f"Laporan {payload.get('lingkup') or 'Semua instansi'}"
    identity["A3"] = f"Direktur: {settings.get('nama_direktur') or '-'}"
    identity["A4"] = f"Dicetak {payload['dibuat_pada']}"
    identity["A6"] = "Alamat"
    identity["B6"] = settings.get("alamat") or "-"
    identity["A7"] = "Telepon"
    identity["B7"] = settings.get("telepon") or "-"
    identity["A8"] = "Email"
    identity["B8"] = settings.get("email") or "-"
    logo_path = company_logo_path(settings)
    if logo_path:
        try:
            from openpyxl.drawing.image import Image as ExcelImage

            logo = ExcelImage(logo_path)
            logo.width = 78
            logo.height = 78
            identity.add_image(logo, "D1")
        except Exception:
            pass
    summary = payload["ringkasan"]
    identity["A10"] = "Ringkasan"
    identity["A10"].font = Font(bold=True, size=13, color="12343C")
    identity_rows = [
        ("Jumlah proyek", summary["jumlah_proyek"]),
        ("Proyek aktif", summary["proyek_aktif"]),
        ("Selesai belum lunas", summary["selesai_belum_lunas"]),
        ("Pekerjaan terlambat", summary["terlambat"]),
        ("Nilai kontrak", summary["nilai_kontrak"]),
        ("Total dibayar", summary["total_dibayar"]),
        ("Total piutang", summary["total_piutang"]),
    ]
    for offset, (label, value) in enumerate(identity_rows):
        identity.cell(11 + offset, 1, label)
        cell = identity.cell(11 + offset, 2, value)
        if offset >= 4:
            cell.number_format = money_format
    identity.column_dimensions["A"].width = 28
    identity.column_dimensions["B"].width = 42
    identity.oddHeader.left.text = settings["nama_pt"]

    instansi_sheet = workbook.create_sheet("Piutang instansi")
    write_table(
        instansi_sheet,
        ["Instansi", "Jumlah proyek", "Proyek aktif", "Nilai kontrak", "Dibayar", "Sisa tagihan"],
        [
            [row["instansi"], row["jumlah_proyek"], row["proyek_aktif"], row["nilai_kontrak"], row["total_dibayar"], row["sisa_tagihan"]]
            for row in payload["per_instansi"]
        ],
        money_cols=(4, 5, 6),
    )

    project_headers = ["Kode", "Instansi", "Proyek", "Jenis", "Status kerja", "Status bayar", "Nilai kontrak", "Dibayar", "Sisa", "Target", "Jatuh tempo"]
    write_table(workbook.create_sheet("Semua proyek"), project_headers, project_report_rows(payload["proyek"]), money_cols=(7, 8, 9))
    write_table(workbook.create_sheet("Selesai belum lunas"), project_headers, project_report_rows(payload["selesai_belum_lunas"]), money_cols=(7, 8, 9))
    write_table(workbook.create_sheet("Terlambat"), project_headers, project_report_rows(payload["terlambat"]), money_cols=(7, 8, 9))
    write_table(workbook.create_sheet("Piutang"), project_headers, project_report_rows(payload["piutang"]), money_cols=(7, 8, 9))

    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def pdf_font_names():
    regular = r"C:\Windows\Fonts\arial.ttf"
    bold = r"C:\Windows\Fonts\arialbd.ttf"
    if os.path.isfile(regular) and os.path.isfile(bold):
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.ttfonts import TTFont

        if "PantauRegular" not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont("PantauRegular", regular))
            pdfmetrics.registerFont(TTFont("PantauBold", bold))
        return "PantauRegular", "PantauBold"
    return "Helvetica", "Helvetica-Bold"


def build_pdf_report(payload: dict) -> bytes:
    try:
        from reportlab.lib import colors
        from reportlab.lib.enums import TA_LEFT
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.lib.units import mm
        from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    except ImportError as exc:
        raise ValueError("Pustaka PDF belum tersedia di server") from exc

    settings = payload["perusahaan"]
    font_name, font_bold = pdf_font_names()
    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=landscape(A4),
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=16 * mm,
        bottomMargin=14 * mm,
        title=f"Laporan {settings['nama_pt']}",
        author=settings["nama_pt"],
    )
    styles = {
        "title": ParagraphStyle("title", fontName=font_bold, fontSize=16, leading=20, textColor=colors.HexColor("#12343C")),
        "sub": ParagraphStyle("sub", fontName=font_name, fontSize=9, leading=12, textColor=colors.HexColor("#5D6E73")),
        "heading": ParagraphStyle("heading", fontName=font_bold, fontSize=11, leading=14, textColor=colors.HexColor("#12343C"), spaceBefore=8, spaceAfter=4),
        "cell": ParagraphStyle("cell", fontName=font_name, fontSize=8, leading=10, alignment=TA_LEFT),
        "head": ParagraphStyle("head", fontName=font_bold, fontSize=8, leading=10, textColor=colors.white),
    }

    def paragraph(text, style="cell"):
        return Paragraph(str(text if text not in (None, "") else "-"), styles[style])

    def make_table(headers, rows, col_widths):
        data = [[paragraph(header, "head") for header in headers]]
        if rows:
            data.extend([[paragraph(cell) for cell in row] for row in rows])
        else:
            data.append([paragraph("Tidak ada data")] + [paragraph("") for _ in headers[1:]])
        table = Table(data, colWidths=col_widths, repeatRows=1)
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#12343C")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("BACKGROUND", (0, 1), (-1, -1), colors.white),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F4F7F6")]),
            ("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#D7E1DE")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        return table

    contact = " · ".join(part for part in [settings.get("alamat"), settings.get("telepon"), settings.get("email")] if part) or "Identitas perusahaan"
    summary = payload["ringkasan"]
    story = []
    logo_path = company_logo_path(settings)
    if logo_path:
        try:
            story.append(Image(logo_path, width=22 * mm, height=22 * mm))
            story.append(Spacer(1, 6))
        except Exception:
            pass
    story.extend([
        Paragraph(settings["nama_pt"], styles["title"]),
        Paragraph(f"Direktur: {settings.get('nama_direktur') or '-'}", styles["sub"]),
        Paragraph(f"Laporan {payload.get('lingkup') or 'Semua instansi'}", styles["sub"]),
        Paragraph(contact, styles["sub"]),
        Paragraph(f"Dicetak {payload['dibuat_pada']}", styles["sub"]),
        Spacer(1, 8),
        make_table(
            ["Jumlah proyek", "Proyek aktif", "Selesai belum lunas", "Terlambat", "Nilai kontrak", "Dibayar", "Piutang"],
            [[
                summary["jumlah_proyek"],
                summary["proyek_aktif"],
                summary["selesai_belum_lunas"],
                summary["terlambat"],
                rupiah_text(summary["nilai_kontrak"]),
                rupiah_text(summary["total_dibayar"]),
                rupiah_text(summary["total_piutang"]),
            ]],
            [32 * mm, 30 * mm, 38 * mm, 28 * mm, 40 * mm, 38 * mm, 38 * mm],
        ),
        Paragraph("Piutang per instansi", styles["heading"]),
        make_table(
            ["Instansi", "Proyek", "Aktif", "Nilai kontrak", "Dibayar", "Sisa"],
            [
                [row["instansi"], row["jumlah_proyek"], row["proyek_aktif"], rupiah_text(row["nilai_kontrak"]), rupiah_text(row["total_dibayar"]), rupiah_text(row["sisa_tagihan"])]
                for row in payload["per_instansi"]
            ],
            [70 * mm, 25 * mm, 25 * mm, 45 * mm, 45 * mm, 45 * mm],
        ),
    ])

    project_headers = ["Kode", "Instansi", "Proyek", "Kerja", "Bayar", "Nilai", "Sisa", "Jatuh tempo"]
    project_widths = [28 * mm, 42 * mm, 62 * mm, 28 * mm, 32 * mm, 32 * mm, 32 * mm, 28 * mm]

    def project_rows(projects):
        return [
            [
                project["kode"],
                project["instansi_nama"],
                project["nama"],
                project["status_kerja_label"],
                project["status_bayar_label"],
                rupiah_text(project["nilai_kontrak"]),
                rupiah_text(project["sisa_tagihan"]),
                project.get("tgl_jatuh_tempo") or "-",
            ]
            for project in projects
        ]

    for title, rows in (
        ("Semua proyek", payload["proyek"]),
        ("Selesai, belum lunas", payload["selesai_belum_lunas"]),
        ("Pekerjaan terlambat", payload["terlambat"]),
        ("Piutang berjalan", payload["piutang"]),
    ):
        story.append(Paragraph(title, styles["heading"]))
        story.append(make_table(project_headers, project_rows(rows), project_widths))

    def draw_page(canvas, doc):
        canvas.saveState()
        canvas.setFont(font_bold, 8)
        canvas.setFillColor(colors.HexColor("#12343C"))
        canvas.drawString(12 * mm, landscape(A4)[1] - 10 * mm, settings["nama_pt"])
        canvas.setFont(font_name, 8)
        canvas.setFillColor(colors.HexColor("#5D6E73"))
        canvas.drawRightString(landscape(A4)[0] - 12 * mm, 8 * mm, f"Halaman {doc.page}")
        canvas.restoreState()

    document.build(story, onFirstPage=draw_page, onLaterPages=draw_page)
    return buffer.getvalue()


def read_json(handler: BaseHTTPRequestHandler):
    length = int(handler.headers.get("Content-Length") or 0)
    if length > MAX_JSON:
        raise ValueError("Data terlalu besar")
    raw = handler.rfile.read(length) if length else b"{}"
    if not raw:
        return {}
    return json.loads(raw.decode("utf-8"))


def parse_multipart(content_type: str, body: bytes):
    match = re.search(r"boundary=(.+)", content_type)
    if not match:
        raise ValueError("Boundary unggahan tidak ditemukan")
    boundary = match.group(1).strip().strip('"').encode("utf-8")
    fields = {}
    files = {}
    for part in body.split(b"--" + boundary):
        if not part or part in (b"--", b"--\r\n", b"\r\n"):
            continue
        if part.startswith(b"\r\n"):
            part = part[2:]
        if part.endswith(b"\r\n"):
            part = part[:-2]
        if part.endswith(b"--"):
            part = part[:-2]
        header_blob, sep, data = part.partition(b"\r\n\r\n")
        if not sep:
            continue
        headers = header_blob.decode("utf-8", "replace")
        disposition = ""
        for line in headers.split("\r\n"):
            if line.lower().startswith("content-disposition:"):
                disposition = line
        name_match = re.search(r'name="([^"]+)"', disposition)
        if not name_match:
            continue
        name = name_match.group(1)
        filename_match = re.search(r'filename="([^"]*)"', disposition)
        if filename_match is not None:
            files[name] = {"filename": os.path.basename(filename_match.group(1)), "data": data}
        else:
            fields[name] = data.decode("utf-8", "replace")
    return fields, files


def require_fields(data: dict, fields: list[str]):
    missing = [field for field in fields if str(data.get(field, "")).strip() == ""]
    if missing:
        raise ValueError("Lengkapi data: " + ", ".join(missing))


class Handler(BaseHTTPRequestHandler):
    server_version = "PantauPengadaan/1.0"

    def log_message(self, format, *args):
        print("[%s] %s" % (self.log_date_time_string(), format % args))

    def do_GET(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def do_PUT(self):
        self.dispatch()

    def do_PATCH(self):
        self.dispatch()

    def do_DELETE(self):
        self.dispatch()

    def dispatch(self):
        try:
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            query = parse_qs(parsed.query)
            if path == "/hp":
                self.send_response(302)
                self.send_header("Location", "/hp/")
                self.end_headers()
                return
            if path == "/hp/":
                return self.send_file(os.path.join(STATIC_DIR, "hp", "index.html"), "text/html; charset=utf-8")
            if path in ("/", "/index.html"):
                if "desktop" not in query and is_mobile_agent(self.headers.get("User-Agent", "")):
                    self.send_response(302)
                    self.send_header("Location", "/hp/")
                    self.end_headers()
                    return
                return self.send_file(os.path.join(STATIC_DIR, "index.html"), "text/html; charset=utf-8")
            if path.startswith("/hp/"):
                return self.serve_static("hp/" + path[len("/hp/") :])
            if path in ("/config.js", "/app.js", "/styles.css", "/app-logo.svg"):
                return self.serve_static(path.lstrip("/"))
            if path.startswith("/static/"):
                return self.serve_static(path[len("/static/") :])
            if path.startswith("/branding/logo"):
                conn = connect()
                try:
                    settings = get_settings(conn)
                finally:
                    conn.close()
                logo_path = company_logo_path(settings)
                if not logo_path:
                    return self.send_json({"error": "Logo PT belum diunggah"}, 404)
                mime = mimetypes.guess_type(logo_path)[0] or "application/octet-stream"
                return self.send_file(logo_path, mime)
            if path.startswith("/uploads/"):
                user = self.current_user()
                if not user:
                    return self.send_json({"error": "Silakan masuk terlebih dahulu"}, 401)
                return self.serve_upload(path[len("/uploads/") :])
            if path.startswith("/api/"):
                return self.handle_api(path, parse_qs(parsed.query))
            self.send_json({"error": "Halaman tidak ditemukan"}, 404)
        except ValueError as exc:
            self.send_json({"error": str(exc)}, 400)
        except Exception as exc:
            self.send_json({"error": "Terjadi kesalahan server", "detail": str(exc)}, 500)

    def serve_static(self, relative: str):
        relative = relative.replace("\\", "/").lstrip("/")
        if ".." in relative.split("/"):
            return self.send_json({"error": "Path tidak valid"}, 400)
        full = os.path.join(STATIC_DIR, relative)
        if not os.path.isfile(full):
            return self.send_json({"error": "Berkas tidak ditemukan"}, 404)
        mime = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if full.endswith(".js"):
            mime = "application/javascript; charset=utf-8"
        elif full.endswith(".css"):
            mime = "text/css; charset=utf-8"
        elif full.endswith(".webmanifest"):
            mime = "application/manifest+json"
        self.send_file(full, mime)

    def serve_upload(self, name: str):
        name = os.path.basename(name)
        full = os.path.join(UPLOAD_DIR, name)
        if not os.path.isfile(full):
            return self.send_json({"error": "Foto tidak ditemukan"}, 404)
        mime = mimetypes.guess_type(full)[0] or "application/octet-stream"
        self.send_file(full, mime)

    def send_file(self, path: str, mime: str):
        with open(path, "rb") as handle:
            data = handle.read()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, payload, status=200, cookie: str | None = None):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(data)

    def send_download(self, data: bytes, mime: str, filename: str):
        ascii_name = re.sub(r"[^A-Za-z0-9._-]+", "-", filename).strip("-") or "laporan"
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Disposition", f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def current_user(self):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        morsel = cookie.get("pantau_session")
        if not morsel:
            return None
        conn = connect()
        row = conn.execute(
            """SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
               WHERE s.token = ? AND s.expires_at > ?""",
            (morsel.value, now_iso()),
        ).fetchone()
        conn.close()
        return row_to_dict(row)

    def handle_api(self, path: str, query: dict):
        if path == "/api/login" and self.command == "POST":
            return self.login()
        if path == "/api/brand" and self.command == "GET":
            conn = connect()
            try:
                settings = get_settings(conn)
            finally:
                conn.close()
            return self.send_json({
                "nama_pt": settings["nama_pt"],
                "nama_direktur": settings.get("nama_direktur") or "",
                "logo_url": settings.get("logo_url") or "",
            })
        user = self.current_user()
        if not user:
            return self.send_json({"error": "Silakan masuk terlebih dahulu"}, 401)
        if path == "/api/logout" and self.command == "POST":
            return self.logout()
        if path == "/api/me" and self.command == "GET":
            return self.send_json({"user": public_user(user)})
        if path in ("/api/reports/excel", "/api/reports/pdf") and self.command == "GET":
            instansi_id = (query.get("instansi_id") or [""])[0].strip()
            with LOCK:
                conn = connect()
                try:
                    refresh_all_payments(conn)
                    payload = reports_payload(conn, int(instansi_id) if instansi_id else None)
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
                finally:
                    conn.close()
            instansi_name = payload["instansi"]["nama"] if payload.get("instansi") else None
            if path.endswith("/excel"):
                data = build_excel_report(payload)
                return self.send_download(
                    data,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    report_filename(payload["perusahaan"], "xlsx", instansi_name),
                )
            data = build_pdf_report(payload)
            return self.send_download(data, "application/pdf", report_filename(payload["perusahaan"], "pdf", instansi_name))

        with LOCK:
            conn = connect()
            try:
                result = self.route_api(conn, user, path, query)
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()
        if result is not None:
            status, payload = result
            self.send_json(payload, status)

    def login(self):
        data = read_json(self)
        username = str(data.get("username", "")).strip()
        password = str(data.get("password", ""))
        conn = connect()
        user = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if not user or not verify_password(password, user["password_hash"]):
            conn.close()
            return self.send_json({"error": "Nama pengguna atau kata sandi salah"}, 401)
        token = secrets.token_hex(24)
        expires = (datetime.now() + timedelta(days=SESSION_DAYS)).replace(microsecond=0).isoformat(sep=" ")
        conn.execute("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", (token, user["id"], expires))
        conn.commit()
        conn.close()
        cookie = f"pantau_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_DAYS * 86400}"
        self.send_json({"user": public_user(dict(user))}, 200, cookie)

    def logout(self):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        morsel = cookie.get("pantau_session")
        if morsel:
            conn = connect()
            conn.execute("DELETE FROM sessions WHERE token = ?", (morsel.value,))
            conn.commit()
            conn.close()
        self.send_json({"ok": True}, 200, "pantau_session=; Path=/; HttpOnly; Max-Age=0")

    def route_api(self, conn, user, path: str, query: dict):
        if path == "/api/dashboard" and self.command == "GET":
            for project_id in [row["id"] for row in conn.execute("SELECT id FROM projects")]:
                refresh_payment_status(conn, project_id)
            return 200, dashboard_payload(conn)
        if path == "/api/alerts" and self.command == "GET":
            return 200, {"alerts": build_alerts(conn)}
        if path == "/api/reports" and self.command == "GET":
            refresh_all_payments(conn)
            instansi_id = (query.get("instansi_id") or [""])[0].strip()
            return 200, reports_payload(conn, int(instansi_id) if instansi_id else None)
        if path == "/api/settings" and self.command == "GET":
            return 200, get_settings(conn)
        if path == "/api/settings" and self.command == "PUT":
            self.allow(user, "superadmin")
            return 200, save_settings(conn, read_json(self))
        if path == "/api/settings/logo" and self.command == "POST":
            self.allow(user, "superadmin")
            return self.save_company_logo(conn)
        if path == "/api/users" and self.command == "GET":
            self.allow(user, "superadmin")
            rows = [public_user(dict(row)) for row in conn.execute("SELECT * FROM users ORDER BY id")]
            return 200, {"users": rows}
        if path == "/api/users" and self.command == "POST":
            self.allow(user, "superadmin")
            data = read_json(self)
            require_fields(data, ["username", "password", "name", "role"])
            if data["role"] not in ROLES:
                raise ValueError("Peran tidak valid")
            if len(str(data["password"])) < 6:
                raise ValueError("Kata sandi minimal 6 karakter")
            try:
                conn.execute(
                    "INSERT INTO users (username, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)",
                    (data["username"].strip(), hash_password(str(data["password"])), data["name"].strip(), data["role"], now_iso()),
                )
            except sqlite3.IntegrityError:
                raise ValueError("Nama pengguna sudah dipakai")
            return 201, {"users": [public_user(dict(row)) for row in conn.execute("SELECT * FROM users ORDER BY id")]}
        if path == "/api/password" and self.command == "POST":
            data = read_json(self)
            require_fields(data, ["lama", "baru"])
            current = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
            if not verify_password(str(data["lama"]), current["password_hash"]):
                raise ValueError("Kata sandi lama tidak sesuai")
            if len(str(data["baru"])) < 6:
                raise ValueError("Kata sandi baru minimal 6 karakter")
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(str(data["baru"])), user["id"]))
            return 200, {"ok": True}

        if path == "/api/instansi" and self.command == "GET":
            rows = []
            for row in conn.execute("SELECT * FROM instansi ORDER BY nama"):
                item = dict(row)
                stats = conn.execute(
                    """SELECT COUNT(*) AS jumlah,
                              SUM(CASE WHEN status_kerja NOT IN ('selesai', 'dibatalkan') THEN 1 ELSE 0 END) AS aktif
                       FROM projects WHERE instansi_id = ?""",
                    (item["id"],),
                ).fetchone()
                projects = [project_payload(conn, p["id"]) for p in conn.execute("SELECT id FROM projects WHERE instansi_id = ?", (item["id"],))]
                item["jumlah_proyek"] = stats["jumlah"]
                item["proyek_aktif"] = stats["aktif"] or 0
                item["sisa_tagihan"] = sum(p["sisa_tagihan"] for p in projects if p["status_kerja"] != "dibatalkan")
                item["belum_selesai"] = sum(1 for p in projects if p["status_kerja"] not in ("selesai", "dibatalkan"))
                item["belum_lunas"] = sum(1 for p in projects if p["status_kerja"] != "dibatalkan" and p["status_bayar"] != "lunas")
                rows.append(item)
            return 200, {"instansi": rows}
        if path == "/api/instansi" and self.command == "POST":
            self.allow(user, "superadmin", "bos", "pelaksana")
            data = read_json(self)
            require_fields(data, ["nama"])
            cur = conn.execute(
                "INSERT INTO instansi (nama, alamat, pic_nama, pic_telepon, catatan, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    data["nama"].strip(),
                    str(data.get("alamat", "")).strip(),
                    str(data.get("pic_nama", "")).strip(),
                    str(data.get("pic_telepon", "")).strip(),
                    str(data.get("catatan", "")).strip(),
                    now_iso(),
                ),
            )
            return 201, {"instansi": row_to_dict(conn.execute("SELECT * FROM instansi WHERE id = ?", (cur.lastrowid,)).fetchone())}

        match = re.fullmatch(r"/api/instansi/(\d+)", path)
        if match and self.command == "GET":
            instansi_id = int(match.group(1))
            row = conn.execute("SELECT * FROM instansi WHERE id = ?", (instansi_id,)).fetchone()
            if not row:
                return 404, {"error": "Instansi tidak ditemukan"}
            projects = [project_payload(conn, p["id"]) for p in conn.execute("SELECT id FROM projects WHERE instansi_id = ? ORDER BY id DESC", (instansi_id,))]
            data = dict(row)
            data["projects"] = projects
            data["sisa_tagihan"] = sum(p["sisa_tagihan"] for p in projects if p["status_kerja"] != "dibatalkan")
            return 200, {"instansi": data}
        if match and self.command == "PUT":
            self.allow(user, "superadmin", "bos", "pelaksana")
            instansi_id = int(match.group(1))
            data = read_json(self)
            require_fields(data, ["nama"])
            conn.execute(
                "UPDATE instansi SET nama = ?, alamat = ?, pic_nama = ?, pic_telepon = ?, catatan = ? WHERE id = ?",
                (
                    data["nama"].strip(),
                    str(data.get("alamat", "")).strip(),
                    str(data.get("pic_nama", "")).strip(),
                    str(data.get("pic_telepon", "")).strip(),
                    str(data.get("catatan", "")).strip(),
                    instansi_id,
                ),
            )
            return 200, {"instansi": row_to_dict(conn.execute("SELECT * FROM instansi WHERE id = ?", (instansi_id,)).fetchone())}
        if match and self.command == "DELETE":
            self.allow(user, "superadmin", "bos")
            instansi_id = int(match.group(1))
            used = conn.execute("SELECT COUNT(*) FROM projects WHERE instansi_id = ?", (instansi_id,)).fetchone()[0]
            if used:
                raise ValueError("Instansi masih memiliki proyek")
            conn.execute("DELETE FROM instansi WHERE id = ?", (instansi_id,))
            return 200, {"ok": True}

        if path == "/api/projects" and self.command == "GET":
            for project_id in [row["id"] for row in conn.execute("SELECT id FROM projects")]:
                refresh_payment_status(conn, project_id)
            return 200, {"projects": list_projects(conn, query)}
        if path == "/api/projects" and self.command == "POST":
            self.allow(user, "superadmin", "bos", "pelaksana")
            data = read_json(self)
            require_fields(data, ["instansi_id", "nama", "jenis", "nilai_kontrak"])
            if data["jenis"] not in PROJECT_TYPES:
                raise ValueError("Jenis proyek tidak valid")
            kode = str(data.get("kode") or "").strip() or next_project_code(conn)
            status = data.get("status_kerja") or "draft"
            if status not in WORK_STATUSES:
                raise ValueError("Status pekerjaan tidak valid")
            cur = conn.execute(
                """INSERT INTO projects
                   (kode, instansi_id, nama, jenis, nilai_kontrak, tgl_mulai, tgl_target, tgl_jatuh_tempo,
                    status_kerja, status_bayar, pic_internal, catatan, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'belum_ditagih', ?, ?, ?, ?)""",
                (
                    kode,
                    int(data["instansi_id"]),
                    data["nama"].strip(),
                    data["jenis"],
                    int(data["nilai_kontrak"]),
                    empty_to_none(data.get("tgl_mulai")),
                    empty_to_none(data.get("tgl_target")),
                    empty_to_none(data.get("tgl_jatuh_tempo")),
                    status,
                    str(data.get("pic_internal", "")).strip(),
                    str(data.get("catatan", "")).strip(),
                    now_iso(),
                    now_iso(),
                ),
            )
            log_change(conn, cur.lastrowid, user["id"], "status_kerja", None, status, "Proyek dibuat")
            return 201, {"project": project_payload(conn, cur.lastrowid, True)}

        match = re.fullmatch(r"/api/projects/(\d+)", path)
        if match and self.command == "GET":
            project_id = int(match.group(1))
            refresh_payment_status(conn, project_id)
            payload = project_payload(conn, project_id, True)
            if not payload:
                return 404, {"error": "Proyek tidak ditemukan"}
            return 200, {"project": payload}
        if match and self.command == "PUT":
            self.allow(user, "superadmin", "bos", "pelaksana")
            project_id = int(match.group(1))
            current = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            if not current:
                return 404, {"error": "Proyek tidak ditemukan"}
            data = read_json(self)
            require_fields(data, ["nama", "jenis", "nilai_kontrak", "instansi_id"])
            conn.execute(
                """UPDATE projects SET instansi_id = ?, nama = ?, jenis = ?, nilai_kontrak = ?, tgl_mulai = ?,
                   tgl_target = ?, tgl_jatuh_tempo = ?, pic_internal = ?, catatan = ?, updated_at = ? WHERE id = ?""",
                (
                    int(data["instansi_id"]),
                    data["nama"].strip(),
                    data["jenis"],
                    int(data["nilai_kontrak"]),
                    empty_to_none(data.get("tgl_mulai")),
                    empty_to_none(data.get("tgl_target")),
                    empty_to_none(data.get("tgl_jatuh_tempo")),
                    str(data.get("pic_internal", "")).strip(),
                    str(data.get("catatan", "")).strip(),
                    now_iso(),
                    project_id,
                ),
            )
            refresh_payment_status(conn, project_id)
            return 200, {"project": project_payload(conn, project_id, True)}
        if match and self.command == "DELETE":
            self.allow(user, "superadmin", "bos")
            project_id = int(match.group(1))
            photos = conn.execute("SELECT filename FROM photos WHERE project_id = ?", (project_id,)).fetchall()
            docs = conn.execute("SELECT filename FROM documents WHERE project_id = ?", (project_id,)).fetchall()
            conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
            for photo in photos:
                remove_upload(photo["filename"])
            for doc in docs:
                remove_upload(doc["filename"])
            return 200, {"ok": True}

        match = re.fullmatch(r"/api/projects/(\d+)/status", path)
        if match and self.command == "POST":
            self.allow(user, "superadmin", "bos", "pelaksana")
            project_id = int(match.group(1))
            data = read_json(self)
            status = data.get("status_kerja")
            if status not in WORK_STATUSES:
                raise ValueError("Status pekerjaan tidak valid")
            current = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            if not current:
                return 404, {"error": "Proyek tidak ditemukan"}
            if status in ("serah_terima", "selesai") and photo_count(conn, project_id, ("pekerjaan", "barang", "serah_terima")) == 0:
                raise ValueError("Unggah minimal satu foto dokumentasi pekerjaan atau barang sebelum serah terima atau selesai")
            conn.execute("UPDATE projects SET status_kerja = ?, updated_at = ? WHERE id = ?", (status, now_iso(), project_id))
            log_change(conn, project_id, user["id"], "status_kerja", current["status_kerja"], status, str(data.get("catatan", "")).strip())
            refresh_payment_status(conn, project_id)
            return 200, {"project": project_payload(conn, project_id, True)}

        match = re.fullmatch(r"/api/projects/(\d+)/items", path)
        if match and self.command == "POST":
            self.allow(user, "superadmin", "bos", "pelaksana")
            project_id = int(match.group(1))
            data = read_json(self)
            require_fields(data, ["nama", "jenis"])
            if data["jenis"] not in ("jasa", "alat"):
                raise ValueError("Jenis item tidak valid")
            progress = max(0, min(100, int(data.get("progress") or 0)))
            cur = conn.execute(
                "INSERT INTO items (project_id, jenis, nama, qty, satuan, status, progress, catatan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    project_id,
                    data["jenis"],
                    data["nama"].strip(),
                    float(data.get("qty") or 1),
                    str(data.get("satuan") or "unit").strip(),
                    str(data.get("status") or "rencana").strip(),
                    progress,
                    str(data.get("catatan", "")).strip(),
                ),
            )
            sync_project_jenis(conn, project_id)
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now_iso(), project_id))
            item = row_to_dict(conn.execute("SELECT * FROM items WHERE id = ?", (cur.lastrowid,)).fetchone())
            log_change(conn, project_id, user["id"], "item", None, item["nama"], "Item ditambahkan")
            return 201, {"item": item, "project": project_payload(conn, project_id, True)}

        match = re.fullmatch(r"/api/items/(\d+)", path)
        if match and self.command == "PUT":
            self.allow(user, "superadmin", "bos", "pelaksana")
            item_id = int(match.group(1))
            current_item = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
            if not current_item:
                return 404, {"error": "Item tidak ditemukan"}
            data = read_json(self)
            require_fields(data, ["nama", "jenis"])
            if data["jenis"] not in ("jasa", "alat"):
                raise ValueError("Jenis item tidak valid")
            progress = max(0, min(100, int(data.get("progress") or 0)))
            conn.execute(
                "UPDATE items SET jenis = ?, nama = ?, qty = ?, satuan = ?, status = ?, progress = ?, catatan = ? WHERE id = ?",
                (
                    data["jenis"],
                    data["nama"].strip(),
                    float(data.get("qty") or 1),
                    str(data.get("satuan") or "unit").strip(),
                    str(data.get("status") or "rencana").strip(),
                    progress,
                    str(data.get("catatan", "")).strip(),
                    item_id,
                ),
            )
            sync_project_jenis(conn, current_item["project_id"])
            item = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
            return 200, {"item": row_to_dict(item), "project": project_payload(conn, current_item["project_id"], True)}
        if match and self.command == "DELETE":
            self.allow(user, "superadmin", "bos", "pelaksana")
            item = conn.execute("SELECT * FROM items WHERE id = ?", (int(match.group(1)),)).fetchone()
            if not item:
                return 404, {"error": "Item tidak ditemukan"}
            conn.execute("DELETE FROM items WHERE id = ?", (item["id"],))
            sync_project_jenis(conn, item["project_id"])
            return 200, {"ok": True, "project": project_payload(conn, item["project_id"], True)}

        match = re.fullmatch(r"/api/projects/(\d+)/photos", path)
        if match and self.command == "POST":
            self.allow(user, "superadmin", "bos", "pelaksana")
            return self.save_photo(conn, user, int(match.group(1)))

        match = re.fullmatch(r"/api/photos/(\d+)", path)
        if match and self.command == "DELETE":
            self.allow(user, "superadmin", "bos", "pelaksana")
            photo_id = int(match.group(1))
            photo = conn.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone()
            if not photo:
                return 404, {"error": "Foto tidak ditemukan"}
            conn.execute("DELETE FROM photos WHERE id = ?", (photo_id,))
            remove_upload(photo["filename"])
            return 200, {"ok": True}

        match = re.fullmatch(r"/api/projects/(\d+)/documents", path)
        if match and self.command == "POST":
            self.allow(user, "superadmin", "bos", "pelaksana")
            return self.save_document(conn, user, int(match.group(1)))

        match = re.fullmatch(r"/api/documents/(\d+)", path)
        if match and self.command == "DELETE":
            self.allow(user, "superadmin", "bos", "pelaksana")
            doc = conn.execute("SELECT * FROM documents WHERE id = ?", (int(match.group(1)),)).fetchone()
            if not doc:
                return 404, {"error": "Dokumen tidak ditemukan"}
            if user["role"] == "pelaksana" and doc["jenis"] in ("invoice", "bukti_bayar"):
                raise ValueError("Pelaksana tidak dapat menghapus dokumen invoice atau bukti bayar")
            conn.execute("DELETE FROM documents WHERE id = ?", (doc["id"],))
            remove_upload(doc["filename"])
            return 200, {"ok": True}

        match = re.fullmatch(r"/api/invoices/(\d+)", path)
        if match and self.command == "DELETE":
            self.allow(user, "superadmin", "bos")
            invoice = conn.execute("SELECT * FROM invoices WHERE id = ?", (int(match.group(1)),)).fetchone()
            if not invoice:
                return 404, {"error": "Invoice tidak ditemukan"}
            conn.execute("DELETE FROM invoices WHERE id = ?", (invoice["id"],))
            refresh_payment_status(conn, invoice["project_id"])
            return 200, {"project": project_payload(conn, invoice["project_id"], True)}

        match = re.fullmatch(r"/api/projects/(\d+)/invoices", path)
        if match and self.command == "POST":
            self.allow(user, "superadmin", "bos")
            project_id = int(match.group(1))
            data = read_json(self)
            require_fields(data, ["jumlah"])
            nomor = str(data.get("nomor") or "").strip() or next_invoice_number(conn)
            tanggal = empty_to_none(data.get("tanggal")) or today().isoformat()
            conn.execute(
                "INSERT INTO invoices (project_id, nomor, tanggal, jatuh_tempo, jumlah, keterangan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    project_id,
                    nomor,
                    tanggal,
                    empty_to_none(data.get("jatuh_tempo")),
                    int(data["jumlah"]),
                    str(data.get("keterangan", "")).strip(),
                    now_iso(),
                ),
            )
            if data.get("jatuh_tempo"):
                conn.execute("UPDATE projects SET tgl_jatuh_tempo = ?, updated_at = ? WHERE id = ?", (data["jatuh_tempo"], now_iso(), project_id))
            refresh_payment_status(conn, project_id)
            log_change(conn, project_id, user["id"], "invoice", None, nomor, "Invoice dibuat")
            return 201, {"nomor": nomor, "project": project_payload(conn, project_id, True)}

        match = re.fullmatch(r"/api/projects/(\d+)/payments", path)
        if match and self.command == "POST":
            self.allow(user, "superadmin", "bos")
            project_id = int(match.group(1))
            data = read_json(self)
            require_fields(data, ["tanggal", "jumlah"])
            jumlah = int(data["jumlah"])
            if jumlah <= 0:
                raise ValueError("Jumlah pembayaran harus lebih dari nol")
            conn.execute(
                "INSERT INTO payments (project_id, invoice_id, tanggal, jumlah, metode, keterangan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    project_id,
                    int(data["invoice_id"]) if data.get("invoice_id") else None,
                    data["tanggal"],
                    jumlah,
                    str(data.get("metode") or "transfer").strip(),
                    str(data.get("keterangan", "")).strip(),
                    now_iso(),
                ),
            )
            status = refresh_payment_status(conn, project_id)
            log_change(conn, project_id, user["id"], "status_bayar", None, status, f"Pembayaran {jumlah}")
            return 201, {"project": project_payload(conn, project_id, True)}

        match = re.fullmatch(r"/api/payments/(\d+)", path)
        if match and self.command == "DELETE":
            self.allow(user, "superadmin", "bos")
            payment = conn.execute("SELECT * FROM payments WHERE id = ?", (int(match.group(1)),)).fetchone()
            if not payment:
                return 404, {"error": "Pembayaran tidak ditemukan"}
            conn.execute("DELETE FROM payments WHERE id = ?", (payment["id"],))
            refresh_payment_status(conn, payment["project_id"])
            return 200, {"project": project_payload(conn, payment["project_id"], True)}

        return 404, {"error": "Endpoint tidak ditemukan"}

    def save_photo(self, conn, user, project_id: int):
        project = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if not project:
            return 404, {"error": "Proyek tidak ditemukan"}
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_UPLOAD:
            raise ValueError("Ukuran unggahan tidak valid atau melebihi 12 MB")
        body = self.rfile.read(length)
        fields, files = parse_multipart(self.headers.get("Content-Type", ""), body)
        upload = files.get("file")
        if not upload or not upload["data"]:
            raise ValueError("Pilih berkas foto terlebih dahulu")
        original = upload["filename"] or "foto.jpg"
        ext = os.path.splitext(original)[1].lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
            raise ValueError("Format foto harus JPG, PNG, WEBP, atau GIF")
        kategori = fields.get("kategori") or "pekerjaan"
        if kategori not in PHOTO_KINDS:
            raise ValueError("Kategori foto tidak valid")
        item_id = fields.get("item_id") or ""
        filename = f"{uuid.uuid4().hex}{ext}"
        with open(os.path.join(UPLOAD_DIR, filename), "wb") as handle:
            handle.write(upload["data"])
        cur = conn.execute(
            """INSERT INTO photos (project_id, item_id, kategori, filename, original_name, caption, uploaded_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                project_id,
                int(item_id) if str(item_id).strip() else None,
                kategori,
                filename,
                original,
                str(fields.get("caption") or "").strip(),
                user["id"],
                now_iso(),
            ),
        )
        conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now_iso(), project_id))
        photo = row_to_dict(conn.execute("SELECT * FROM photos WHERE id = ?", (cur.lastrowid,)).fetchone())
        return 201, {"photo": photo, "project": project_payload(conn, project_id, True)}

    def save_company_logo(self, conn):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_UPLOAD:
            raise ValueError("Ukuran logo tidak valid atau melebihi 12 MB")
        body = self.rfile.read(length)
        _fields, files = parse_multipart(self.headers.get("Content-Type", ""), body)
        upload = files.get("file")
        if not upload or not upload["data"]:
            raise ValueError("Pilih berkas logo PT terlebih dahulu")
        original = upload["filename"] or "logo.png"
        ext = os.path.splitext(original)[1].lower()
        if ext not in (".png", ".jpg", ".jpeg", ".webp"):
            raise ValueError("Logo PT harus PNG, JPG, atau WEBP")
        settings = get_settings(conn)
        old_name = os.path.basename(settings.get("logo_file") or "")
        filename = f"company-logo{ext}"
        with open(os.path.join(UPLOAD_DIR, filename), "wb") as handle:
            handle.write(upload["data"])
        if old_name and old_name != filename:
            remove_upload(old_name)
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            ("logo_file", filename),
        )
        return 200, get_settings(conn)

    def save_document(self, conn, user, project_id: int):
        project = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
        if not project:
            return 404, {"error": "Proyek tidak ditemukan"}
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_UPLOAD:
            raise ValueError("Ukuran unggahan tidak valid atau melebihi 12 MB")
        body = self.rfile.read(length)
        fields, files = parse_multipart(self.headers.get("Content-Type", ""), body)
        upload = files.get("file")
        if not upload or not upload["data"]:
            raise ValueError("Pilih berkas dokumen terlebih dahulu")
        original = upload["filename"] or "dokumen.pdf"
        ext = os.path.splitext(original)[1].lower()
        if ext not in (".pdf", ".jpg", ".jpeg", ".png", ".webp"):
            raise ValueError("Dokumen harus PDF atau gambar")
        jenis = fields.get("jenis") or "lainnya"
        if jenis not in DOC_KINDS:
            raise ValueError("Jenis dokumen tidak valid")
        if user["role"] == "pelaksana" and jenis in ("invoice", "bukti_bayar"):
            raise ValueError("Pelaksana tidak dapat mengunggah dokumen invoice atau bukti bayar")
        filename = f"doc-{uuid.uuid4().hex}{ext}"
        with open(os.path.join(UPLOAD_DIR, filename), "wb") as handle:
            handle.write(upload["data"])
        cur = conn.execute(
            """INSERT INTO documents (project_id, jenis, filename, original_name, keterangan, uploaded_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (project_id, jenis, filename, original, str(fields.get("keterangan") or "").strip(), user["id"], now_iso()),
        )
        conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now_iso(), project_id))
        document = row_to_dict(conn.execute("SELECT * FROM documents WHERE id = ?", (cur.lastrowid,)).fetchone())
        return 201, {"document": document, "project": project_payload(conn, project_id, True)}

    def allow(self, user, *roles):
        if user["role"] not in roles:
            raise ValueError("Akun ini tidak memiliki izin untuk tindakan tersebut")


def public_user(user: dict) -> dict:
    return {
        "id": user["id"],
        "username": user["username"],
        "name": user["name"],
        "role": user["role"],
        "role_label": ROLE_LABEL.get(user["role"], user["role"]),
    }


def empty_to_none(value):
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def log_change(conn, project_id, user_id, field, old, new, catatan=""):
    conn.execute(
        "INSERT INTO status_logs (project_id, user_id, field, old_value, new_value, catatan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (project_id, user_id, field, old, new, catatan, now_iso()),
    )


def remove_upload(filename: str) -> None:
    path = os.path.join(UPLOAD_DIR, os.path.basename(filename))
    if os.path.isfile(path):
        os.remove(path)


def main():
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Pantau Pengadaan berjalan di http://127.0.0.1:{PORT}/")
    print(f"Versi HP: http://127.0.0.1:{PORT}/hp")
    print("Masuk dengan akun yang dibuat superadmin.")
    server.serve_forever()


if __name__ == "__main__":
    main()
