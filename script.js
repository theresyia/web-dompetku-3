/* =====================================
   DOMPETKU - APLIKASI PENGELOLAAN KEUANGAN BERBASIS WEB
   Data disimpan di database Supabase (login, kategori, transaksi).

   PENGGUNA : Registrasi, Login, Dashboard, Kelola Pemasukan,
              Kelola Pengeluaran, Laporan (Cetak/Unduh),
              Atur Kategori, Ubah Profil, Logout
   ADMIN    : Aktivitas Transaksi, Kelola Data Pengguna,
              Kelola Kategori, Hapus Data
===================================== */

// =====================================
// KONFIGURASI SUPABASE
// Isi dari: Supabase Dashboard > Project Settings > API
// (pakai "Project URL" dan kunci "anon public" / "publishable")
// =====================================

const SUPABASE_URL = "https://rqjkcktduytjgadekyhk.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_z5ULjfQIGa_hrEI4fZ8hJQ_u2KPEmyL";

// Dibaca sebelum Supabase memproses URL (link reset password membawa token di #hash)
const IS_RECOVERY_LINK = /type=recovery/.test(window.location.hash);
const URL_AUTH_ERROR = /error_description=([^&]+)/.exec(window.location.hash);
const REDIRECT_URL = window.location.href.split("#")[0].split("?")[0];

const SB_READY = !SUPABASE_URL.includes("GANTI") && !SUPABASE_ANON_KEY.includes("GANTI") && !!window.supabase;

// Sesi login disimpan per tab (sessionStorage): menutup tab = kembali ke halaman login
const sb = SB_READY
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
            storage: window.sessionStorage,
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            flowType: "implicit"
        }
    })
    : null;

function friendlyError(err) {
    const m = (err && err.message) || String(err);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Tidak dapat terhubung ke server. Periksa koneksi internet.";
    if (/rate limit/i.test(m)) return "Terlalu banyak email yang dikirim dalam waktu singkat. Tunggu sekitar satu jam, atau minta admin mematikan konfirmasi email di Supabase.";
    if (/row-level security|permission denied/i.test(m)) return "Kamu tidak memiliki izin untuk tindakan ini.";
    return m;
}

function must(res) {
    if (res.error) throw new Error(friendlyError(res.error));
    return res.data;
}

// Ambil semua baris (Supabase membatasi 1000 baris per permintaan)
async function fetchAll(table, orderCol, ascending) {
    const size = 1000;
    const out = [];
    for (let from = 0; ; from += size) {
        const rows = must(await sb.from(table).select("*")
            .order(orderCol, { ascending }).order("id")
            .range(from, from + size - 1));
        out.push(...rows);
        if (rows.length < size) break;
    }
    return out;
}

async function insertRow(table, row) {
    return must(await sb.from(table).insert(row).select().single());
}

async function updateRows(table, field, value, changes) {
    must(await sb.from(table).update(changes).eq(field, value));
}

async function deleteRows(table, field, value) {
    must(await sb.from(table).delete().eq(field, value));
}

window.addEventListener("unhandledrejection", e => {
    e.preventDefault();
    console.error(e.reason);
    alert("Terjadi kesalahan: " + friendlyError(e.reason));
});

const $ = id => document.getElementById(id);

// =====================================
// DATA (salinan di memori)
// =====================================

const cache = { users: [], categories: [], transactions: [] };

const db = {
    users: () => cache.users,
    categories: () => cache.categories,
    transactions: () => cache.transactions
};

async function refreshCache() {
    const [categories, transactions, users] = await Promise.all([
        fetchAll("categories", "created_at", true),
        fetchAll("transactions", "created_at", false),
        fetchAll("profiles", "created_at", true)
    ]);
    cache.categories = categories;
    cache.transactions = transactions;   // terbaru di atas
    cache.users = users;
}

// =====================================
// STATE & UTILITAS
// =====================================

let currentUser = null;
let currentPage = "dashboard";
let data = { transactions: [], categories: [], name: "" };
let authMode = "login";
let editingId = null;
let adminTxFilter = "all";

function todayStr() {
    return new Date().toLocaleDateString("en-CA");
}

let reportMonth = todayStr().slice(0, 7);

function money(value) {
    return new Intl.NumberFormat("id-ID", {
        style: "currency", currency: "IDR", maximumFractionDigits: 0
    }).format(Number(value) || 0);
}

function displayNameFromEmail(email) {
    const prefix = (email || "Pengguna").split("@")[0];
    return prefix.replace(/[._-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]);
}

function monthLabel(ym) {
    if (!ym) return "Semua periode";
    const [y, m] = ym.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" });
}

function findUser(id) {
    return db.users().find(u => u.id === id);
}

function setMessage(el, text, ok = false) {
    el.textContent = text;
    el.style.color = ok ? "#18884a" : "";
}

// =====================================
// DIALOG (POPUP) UMUM - memakai style modal yang sudah ada
// =====================================

function closeDialog() {
    const old = $("appDialog");
    if (old) old.remove();
}

function openDialog({ icon, title, description, fields, submitLabel, onSubmit }) {
    closeDialog();

    const fieldsHTML = fields.map(f => {
        const attrs = `id="dlg_${f.name}" name="${f.name}"`;
        if (f.type === "select") {
            return `
                <label for="dlg_${f.name}">${escapeHTML(f.label)}</label>
                <select ${attrs}>
                    ${f.options.map(o => `<option value="${escapeHTML(o.value)}" ${o.value === f.value ? "selected" : ""}>${escapeHTML(o.label)}</option>`).join("")}
                </select>`;
        }
        return `
            <label for="dlg_${f.name}">${escapeHTML(f.label)}</label>
            <input ${attrs} type="${f.type || "text"}" value="${escapeHTML(f.value ?? "")}"
                placeholder="${escapeHTML(f.placeholder ?? "")}" ${f.minlength ? `minlength="${f.minlength}"` : ""} required>`;
    }).join("");

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay active";
    overlay.id = "appDialog";
    overlay.innerHTML = `
        <div class="forgot-modal">
            <button type="button" class="modal-close" data-dialog-close>&times;</button>
            <div class="forgot-icon"><span>${icon}</span></div>
            <h2>${escapeHTML(title)}</h2>
            <p class="forgot-description">${escapeHTML(description)}</p>
            <form id="dialogForm">
                ${fieldsHTML}
                <p class="message" id="dialogMessage"></p>
                <button type="submit" class="btn-reset">${escapeHTML(submitLabel)}</button>
            </form>
            <button type="button" class="back-login" data-dialog-close>Batal</button>
        </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener("click", e => {
        if (e.target === overlay || e.target.closest("[data-dialog-close]")) closeDialog();
    });

    $("dialogForm").addEventListener("submit", async e => {
        e.preventDefault();
        const form = e.target;
        const values = Object.fromEntries(new FormData(form).entries());
        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;

        let error;
        try {
            error = await onSubmit(values);
        } catch (err) {
            console.error(err);
            error = err.message || "Terjadi kesalahan.";
        }

        btn.disabled = false;
        closeDialog();
    });

    const first = overlay.querySelector("input, select");
    if (first) first.focus();
}

document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
        closeDialog();
        closeForgotModal();
        closeSuggestMenu();
    }
});

// =====================================
// DATA PENGGUNA AKTIF
// =====================================

// Menyusun data tampilan dari cache (cache harus sudah terisi lewat reloadAll)
function loadUserData(user) {
    currentUser = user;
    const allCats = db.categories();
    // Kategori yang tampil = kategori global (admin) + kategori milik sendiri
    const myCats = allCats.filter(c => c.user_id === null || c.user_id === user.id);

    const txData = db.transactions()
        .filter(t => t.user_id === user.id)
        .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));

    data = {
        transactions: txData.map(t => ({
            id: t.id,
            description: t.description || "",
            amount: Number(t.amount),
            type: t.type,
            category: allCats.find(c => c.id === t.category_id)?.name || "Lainnya",
            category_id: t.category_id,
            date: t.transaction_date,
            note: t.note || "",
            created_at: t.created_at || ""
        })),
        categories: myCats,
        name: user.name || displayNameFromEmail(user.email)
    };
}

// Ambil ulang data dari penyimpanan, lalu susun ulang tampilan
async function reloadAll() {
    await refreshCache();
    loadUserData(currentUser);
}

// Susun ulang dari cache saja (tanpa membaca penyimpanan)
function reloadCurrentUser() {
    loadUserData(currentUser);
}

function updateTopbarUser() {
    const name = data.name || displayNameFromEmail(currentUser.email);
    $("userName").textContent = (currentUser.role === "admin" ? "[Admin] " : "") + name;
    const avatar = document.querySelector(".avatar-small");
    if (avatar) avatar.textContent = name.charAt(0).toUpperCase();
}

// =====================================
// AUTENTIKASI: REGISTRASI, LOGIN, LOGOUT
// =====================================

// Dipakai setelah login berhasil atau saat sesi lama dipulihkan
async function startSession(userId) {
    const prof = must(await sb.from("profiles").select("*").eq("id", userId).maybeSingle());
    if (!prof) {
        await sb.auth.signOut();
        return false;
    }
    currentUser = { id: prof.id, email: prof.email, name: prof.name, role: prof.role };
    await reloadAll();
    openApp();
    return true;
}

async function handleLogin(email, password) {
    const { data: auth, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
        showAuthMessage(/confirm/i.test(error.message)
            ? "Email belum dikonfirmasi. Buka link konfirmasi di emailmu."
            : "Email atau password salah.");
        return;
    }
    const ok = await startSession(auth.user.id);
    if (!ok) showAuthMessage("Profil akun tidak ditemukan. Hubungi admin.");
}

function setAuthMode(mode) {
    authMode = mode;
    const login = mode === "login";
    $("authTitle").textContent = login ? "Selamat datang kembali 👋" : "Buat akun DompetKu";
    $("authDescription").textContent = login
        ? "Masuk untuk melanjutkan catatan keuanganmu."
        : "Gratis, cepat, dan langsung bisa dipakai.";
    $("authButtonText").textContent = login ? "Masuk ke DompetKu" : "Buat Akun";
    $("authSwitch").innerHTML = login
        ? 'Belum punya akun? <a href="#" id="switchAuth">Daftar sekarang</a>'
        : 'Sudah punya akun? <a href="#" id="switchAuth">Masuk di sini</a>';
    $("forgotPassword").hidden = !login;
    $("authNameField").hidden = login;
    $("authName").required = !login;
    $("authPassword").autocomplete = login ? "current-password" : "new-password";
    $("authPassword").placeholder = login ? "Masukkan password" : "Minimal 6 karakter";
    document.querySelectorAll("[data-auth-tab]").forEach(b => b.classList.toggle("active", b.dataset.authTab === mode));
    $("authCard").dataset.mode = mode;
    $("authPassword").type = "password";
    $("togglePassword").classList.remove("showing");
    showAuthMessage("");
}

$("authForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!sb) return;
    const email = $("authEmail").value.trim().toLowerCase();
    const password = $("authPassword").value;

    if (!email || password.length < 6) {
        showAuthMessage("Masukkan email dan password minimal 6 karakter.");
        return;
    }

    const btn = $("authButton");
    btn.disabled = true;
    try {
        if (authMode === "register") {
            const name = $("authName").value.trim();
            if (!name) {
                showAuthMessage("Nama wajib diisi.");
                return;
            }

            const { data: res, error } = await sb.auth.signUp({
                email, password,
                options: { data: { name }, emailRedirectTo: REDIRECT_URL }
            });
            if (error) {
                showAuthMessage(/registered|already/i.test(error.message) ? "Email sudah terdaftar." : friendlyError(error));
                return;
            }
            // Email yang sudah terdaftar: Supabase mengembalikan user tanpa identitas
            if (res.user && res.user.identities && res.user.identities.length === 0) {
                showAuthMessage("Email sudah terdaftar.");
                return;
            }

            let msg = "Registrasi berhasil! Silakan masuk dengan akun barumu.";
            if (res.session) await sb.auth.signOut();
            else msg = "Registrasi berhasil! Kami mengirim email konfirmasi. Buka link di email itu, lalu masuk.";

            $("authForm").reset();
            setAuthMode("login");
            $("authEmail").value = email;
            showAuthMessage(msg, true);
            $("authPassword").focus();
            return;
        }

        await handleLogin(email, password);
    } catch (err) {
        showAuthMessage(friendlyError(err));
    } finally {
        btn.disabled = false;
    }
});

function showAuthMessage(message, ok = false) {
    const el = $("authMessage");
    el.textContent = message;
    el.classList.toggle("success", ok);
}

// Tampilkan / sembunyikan password
$("togglePassword").addEventListener("click", () => {
    const input = $("authPassword");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    $("togglePassword").classList.toggle("showing", show);
    $("togglePassword").setAttribute("aria-label", show ? "Sembunyikan password" : "Tampilkan password");
});

async function handleLogout() {
    currentUser = null;
    editingId = null;
    currentPage = "dashboard";
    cache.users = [];
    cache.categories = [];
    cache.transactions = [];
    data = { transactions: [], categories: [], name: "" };
    document.body.classList.remove("theme-admin");
    $("appPage").hidden = true;
    $("authPage").hidden = false;
    $("authForm").reset();
    setAuthMode("login");
    try { await sb.auth.signOut(); } catch (err) { console.error(err); }
}

$("logoutButton").addEventListener("click", handleLogout);

// ----- Lupa sandi (popup di halaman login) -----
// Tahap 1 "request": isi email -> KODE verifikasi dikirim lewat email
// Tahap 2 "code"   : masukkan kode dari email
// Tahap 3 "update" : kode benar -> isi password baru

let recoveryMode = IS_RECOVERY_LINK;
let resetEmail = "";            // email yang diisi pada tahap 1
let codeNeedsEmail = false;     // true bila masuk lewat tombol "Sudah punya kode?"
let resendTimer = null;

function setForgotStage(stage) {
    $("resetPasswordForm").hidden = stage !== "request";
    $("codeForm").hidden = stage !== "code";
    $("newPasswordForm").hidden = stage !== "update";

    const text = {
        request: [
            "Atur Ulang Password",
            "Lupa password? Masukkan email akunmu. Kami akan mengirim kode verifikasi ke email tersebut."
        ],
        code: [
            "Masukkan Kode",
            codeNeedsEmail
                ? "Masukkan email akunmu dan kode verifikasi yang dikirim ke email tersebut."
                : `Jika ${resetEmail} terdaftar, kode verifikasi sudah dikirim. Cek kotak masuk dan folder spam.`
        ],
        update: [
            "Buat Password Baru",
            "Verifikasi berhasil. Masukkan password baru untuk akunmu."
        ]
    }[stage];
    $("forgotTitle").textContent = text[0];
    $("forgotDescription").textContent = text[1];
}

function openForgotModal(stage = "request") {
    setForgotStage(stage);
    $("forgotModal").classList.add("active");
}

// Tombol "Kirim ulang kode" dikunci 60 detik (Supabase membatasi permintaan berulang)
function resetResendButton() {
    clearInterval(resendTimer);
    const btn = $("resendCode");
    btn.disabled = false;
    btn.textContent = "Kirim ulang kode";
}

function startResendCooldown(seconds = 60) {
    const btn = $("resendCode");
    clearInterval(resendTimer);
    let left = seconds;
    btn.disabled = true;
    const tick = () => {
        if (left <= 0) return resetResendButton();
        btn.textContent = `Kirim ulang kode (${left} dtk)`;
        left--;
    };
    tick();
    resendTimer = setInterval(tick, 1000);
}

function showCodeStage(needEmail) {
    codeNeedsEmail = needEmail;
    $("codeEmailField").hidden = !needEmail;
    $("codeEmail").required = needEmail;
    $("codeEmail").value = needEmail ? $("resetEmail").value.trim() : "";
    $("resetCode").value = "";
    setForgotStage("code");
}

async function closeForgotModal() {
    $("forgotModal").classList.remove("active");
    $("resetPasswordForm").reset();
    $("codeForm").reset();
    $("newPasswordForm").reset();
    resetEmail = "";
    codeNeedsEmail = false;
    resetResendButton();
    if (recoveryMode) {          // batal di tengah jalan: akhiri sesi sementara
        recoveryMode = false;
        try { await sb.auth.signOut(); } catch (err) { console.error(err); }
    }
}

$("forgotPasswordLink").addEventListener("click", function (e) {
    e.preventDefault();
    openForgotModal("request");
});
$("closeForgotModal").addEventListener("click", closeForgotModal);
$("backToLogin").addEventListener("click", closeForgotModal);
$("forgotModal").addEventListener("click", function (e) {
    if (e.target === $("forgotModal")) closeForgotModal();
});

// Tahap 1: kirim kode ke email
$("resetPasswordForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!sb) return;
    const email = $("resetEmail").value.trim().toLowerCase();
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
        const { error } = await sb.auth.resetPasswordForEmail(email);
        if (error) return alert(friendlyError(error));
        resetEmail = email;
        showCodeStage(false);
        startResendCooldown();
    } finally {
        btn.disabled = false;
    }
});

// Sudah punya kode (mis. dikirim admin): langsung ke tahap 2
$("haveCode").addEventListener("click", function () {
    resetResendButton();
    showCodeStage(true);
});

// Tahap 2: periksa kode
$("codeForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!sb) return;
    const email = (codeNeedsEmail ? $("codeEmail").value : resetEmail).trim().toLowerCase();
    const token = $("resetCode").value.replace(/\s/g, "");
    if (!email) return alert("Isi email akunmu terlebih dahulu.");
    if (!/^\d{6,10}$/.test(token)) return alert("Kode berupa angka (biasanya 6 digit).");

    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    recoveryMode = true;         // sesi sementara dari kode: wajib lanjut buat password baru
    try {
        const { error } = await sb.auth.verifyOtp({ email, token, type: "recovery" });
        if (error) {
            recoveryMode = false;
            return alert(/expired|invalid/i.test(error.message)
                ? "Kode salah atau sudah kedaluwarsa. Periksa kembali, atau kirim ulang kode."
                : friendlyError(error));
        }
        resetResendButton();
        setForgotStage("update");
    } finally {
        btn.disabled = false;
    }
});

// Kirim ulang kode
$("resendCode").addEventListener("click", async function () {
    if (!sb) return;
    const email = (codeNeedsEmail ? $("codeEmail").value : resetEmail).trim().toLowerCase();
    if (!email) return alert("Isi email akunmu terlebih dahulu.");
    this.disabled = true;
    const { error } = await sb.auth.resetPasswordForEmail(email);
    if (error) {
        this.disabled = false;
        return alert(friendlyError(error));
    }
    resetEmail = email;
    $("resetCode").value = "";
    startResendCooldown();
    alert("Kode baru sudah dikirim. Gunakan kode yang terbaru.");
});

$("newPasswordForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const pass = $("newPassword").value;
    if (pass.length < 6) return alert("Password minimal 6 karakter.");
    if (pass !== $("confirmPassword").value) return alert("Konfirmasi password tidak sama.");

    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
        const { error } = await sb.auth.updateUser({ password: pass });
        if (error) return alert(friendlyError(error));
        recoveryMode = false;
        await sb.auth.signOut();
        $("forgotModal").classList.remove("active");
        $("newPasswordForm").reset();
        $("authPage").hidden = false;
        showAuthMessage("Password berhasil diubah. Silakan masuk dengan password baru.", true);
    } finally {
        btn.disabled = false;
    }
});

// =====================================
// NAVIGASI BERDASARKAN ROLE
// =====================================

const PAGES = {
    user: [
        { key: "dashboard",   icon: "🏠", label: "Dashboard",         title: "Dashboard",         render: renderUserDashboard },
        { key: "transaksi",   icon: "💳", label: "Transaksi",         title: "Transaksi",         render: renderTransactionsPage },
        { key: "kategori",    icon: "▤",  label: "Kategori",          title: "Atur Kategori",     render: renderUserCategories },
        { key: "laporan",     icon: "📈", label: "Laporan Keuangan",  title: "Laporan Keuangan",  render: renderReport },
        { key: "profil",      icon: "⚙️", label: "Profil",            title: "Profil",            render: renderProfile }
    ],
    admin: [
        { key: "dashboard", icon: "📊", label: "Dashboard Admin", title: "Dashboard Admin",   render: renderAdminDashboard },
        { key: "aktivitas", icon: "🕒", label: "Aktivitas Transaksi", title: "Aktivitas Transaksi Pengguna", render: renderAdminActivity },
        { key: "pengguna",  icon: "👥", label: "Kelola Pengguna", title: "Kelola Data Pengguna", render: renderAdminUsers },
        { key: "kategori",  icon: "▤",  label: "Kelola Kategori", title: "Kelola Kategori",   render: renderAdminCategories },
        { key: "hapus",     icon: "🗑️", label: "Hapus Data",      title: "Hapus Data",        render: renderAdminDeleteData }
    ]
};

function rolePages() {
    return PAGES[currentUser && currentUser.role === "admin" ? "admin" : "user"];
}

function openApp() {
    // Tema warna: admin = biru tua, pengguna = hijau (bawaan)
    document.body.classList.toggle("theme-admin", currentUser.role === "admin");
    $("authPage").hidden = true;
    $("appPage").hidden = false;
    updateTopbarUser();
    renderSidebarMenu();
    showPage("dashboard");
}

function renderSidebarMenu() {
    $("sidebarMenu").innerHTML = rolePages().map(p => `
        <button class="nav-link" data-page="${p.key}">${p.label}</button>
    `).join("");
}

function showPage(page) {
    const pages = rolePages();
    // Penjaga akses: halaman yang bukan milik role-nya dialihkan ke dashboard
    const target = pages.find(p => p.key === page) || pages[0];

    currentPage = target.key;
    $("pageTitle").textContent = target.title;
    document.querySelectorAll(".nav-link").forEach(b => b.classList.toggle("active", b.dataset.page === target.key));
    target.render();
    window.scrollTo(0, 0);
}

// =====================================
// KOMPONEN TAMPILAN BERSAMA
// =====================================

function getTotals(items = data.transactions) {
    const income = items.filter(t => t.type === "pemasukan").reduce((sum, t) => sum + Number(t.amount), 0);
    const expense = items.filter(t => t.type === "pengeluaran").reduce((sum, t) => sum + Number(t.amount), 0);
    return { income, expense, balance: income - expense };
}

function summaryCards(items = data.transactions) {
    const totals = getTotals(items);
    return `
        <div class="summary-grid">
            <div class="card summary-card"><span class="icon">◈</span><p>Total Saldo</p><h2>${money(totals.balance)}</h2></div>
            <div class="card summary-card"><span class="icon">↗</span><p>Total Pemasukan</p><h2 class="green-text">${money(totals.income)}</h2></div>
            <div class="card summary-card"><span class="icon">↘</span><p>Total Pengeluaran</p><h2 class="red-text">${money(totals.expense)}</h2></div>
        </div>
    `;
}

function transactionRows(items, withActions) {
    if (!items.length) return `<tr><td colspan="${withActions ? 6 : 5}" style="text-align:center">Belum ada transaksi.</td></tr>`;
    return items.map(t => `
        <tr>
            <td>${escapeHTML(t.date)}</td>
            <td>${escapeHTML(t.description)}</td>
            <td>${escapeHTML(t.category)}</td>
            <td><span class="badge ${t.type === "pemasukan" ? "badge-income" : "badge-expense"}">${t.type}</span></td>
            <td class="${t.type === "pemasukan" ? "green-text" : "red-text"}">${t.type === "pemasukan" ? "+" : "-"} ${money(t.amount)}</td>
            ${withActions ? `
            <td class="no-print">
                <button class="btn btn-light btn-small" data-action="edit-tx" data-id="${t.id}">Edit</button>
                <button class="btn btn-danger btn-small" data-action="delete-tx" data-id="${t.id}">Hapus</button>
            </td>` : ""}
        </tr>
    `).join("");
}

function transactionTable(items, withActions = false, withTotals = false) {
    const t = getTotals(items);
    const span = withActions ? 5 : 4;
    const totals = withTotals && items.length ? `
        <tfoot>
            <tr><td colspan="${span}">Total Pemasukan</td><td class="green-text">+ ${money(t.income)}</td></tr>
            <tr><td colspan="${span}">Total Pengeluaran</td><td class="red-text">- ${money(t.expense)}</td></tr>
            <tr class="total-balance"><td colspan="${span}">Saldo Akhir</td><td class="${t.balance < 0 ? "red-text" : "green-text"}">${money(t.balance)}</td></tr>
        </tfoot>` : "";
    return `
        <div class="panel table-wrap">
            <table>
                <thead><tr>
                    <th>Tanggal</th><th>Catatan</th><th>Kategori</th><th>Jenis</th><th>Jumlah</th>
                    ${withActions ? '<th class="no-print">Aksi</th>' : ""}
                </tr></thead>
                <tbody>${transactionRows(items, withActions)}</tbody>
                ${totals}
            </table>
        </div>
    `;
}

// =====================================
// GRAFIK GARIS (LINE CHART) - SVG
// Pemasukan = hijau, Pengeluaran = merah
// =====================================

const COLOR_INCOME = "#18884a";
const COLOR_EXPENSE = "#e45b5b";
let chartSeq = 0;

function shortMoney(v) {
    const fmt = (n, unit) => n.toFixed(1).replace(/\.0$/, "").replace(".", ",") + unit;
    if (v >= 1e9) return fmt(v / 1e9, " M");
    if (v >= 1e6) return fmt(v / 1e6, " jt");
    if (v >= 1e3) return fmt(v / 1e3, " rb");
    return String(Math.round(v));
}

function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

function monthKeyOf(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthlySeries(items, keys, withYear = false) {
    return keys.map(key => {
        const [y, m] = key.split("-").map(Number);
        const d = new Date(y, m - 1, 1);
        const inMonth = items.filter(t => t.date.startsWith(key));
        return {
            label: d.toLocaleDateString("id-ID", withYear ? { month: "short", year: "2-digit" } : { month: "short" }),
            title: monthLabel(key),
            items: inMonth,
            ...getTotals(inMonth)
        };
    });
}

function lastMonthKeys(n) {
    const now = new Date();
    return Array.from({ length: n }, (_, i) => monthKeyOf(new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1)));
}

// Data titik grafik disimpan per id agar tooltip bisa membaca daftar transaksinya
const chartStore = {};

function txOfType(items, type) {
    return (items || []).filter(t => t.type === type).sort((a, b) => b.amount - a.amount);
}

// Label singkat di atas titik: transaksi terbesar (+ jumlah transaksi lain)
function pointLabel(items, type) {
    const list = txOfType(items, type);
    if (!list.length) return "";
    let name = list[0].description;
    if (name.length > 16) name = name.slice(0, 15) + "…";
    return list.length > 1 ? `${name} +${list.length - 1}` : name;
}

function chartTipHTML(p) {
    const section = (type, label, cls) => {
        const list = txOfType(p.items, type);
        if (!list.length) return "";
        const total = list.reduce((s, t) => s + Number(t.amount), 0);
        const rows = list.slice(0, 8).map(t => `
            <li><span>${escapeHTML(t.description)}</span><b>${escapeHTML(money(t.amount))}</b></li>`).join("");
        const more = list.length > 8 ? `<li class="lc-more">+${list.length - 8} transaksi lainnya</li>` : "";
        return `
            <div class="lc-tip-sec ${cls}">
                <div class="lc-tip-head"><span><span class="dot ${cls}-dot"></span>${label}</span><b>${escapeHTML(money(total))}</b></div>
                <ul>${rows}${more}</ul>
            </div>`;
    };
    const body = section("pemasukan", "Pemasukan", "income") + section("pengeluaran", "Pengeluaran", "expense");
    return `<div class="lc-tip-title">${escapeHTML(p.title || p.label)}</div>${body || '<div class="lc-tip-empty">Tidak ada transaksi</div>'}`;
}

function showChartTip(hit) {
    const wrap = hit.closest(".lc-wrap");
    const points = wrap && chartStore[wrap.dataset.chart];
    if (!points) return;
    const p = points[Number(hit.dataset.i)];
    const tip = wrap.querySelector(".lc-tip");
    tip.innerHTML = chartTipHTML(p);
    tip.hidden = false;

    const guide = wrap.querySelector(".lc-guide");
    guide.setAttribute("x1", hit.dataset.x);
    guide.setAttribute("x2", hit.dataset.x);
    guide.style.visibility = "visible";

    const wr = wrap.getBoundingClientRect();
    const hr = hit.getBoundingClientRect();
    const cx = hr.left + hr.width / 2 - wr.left;
    const tw = tip.offsetWidth;
    let left = cx + 16;
    if (left + tw > wr.width) left = cx - tw - 16;
    if (left < 0) left = Math.max(0, (wr.width - tw) / 2);
    tip.style.left = left + "px";
}

function hideChartTip(wrap) {
    const tip = wrap.querySelector(".lc-tip");
    if (tip) tip.hidden = true;
    const guide = wrap.querySelector(".lc-guide");
    if (guide) guide.style.visibility = "hidden";
}

document.addEventListener("mouseover", e => {
    const hit = e.target.closest && e.target.closest(".lc-hit");
    if (hit) showChartTip(hit);
});

document.addEventListener("mouseout", e => {
    const wrap = e.target.closest && e.target.closest(".lc-wrap");
    if (wrap && !wrap.contains(e.relatedTarget)) hideChartTip(wrap);
});

function lineChart(points) {
    const W = 640, H = 260, L = 58, R = 18, T = 40, B = 34;
    const cw = W - L - R, ch = H - T - B, n = points.length;
    const max = Math.max(0, ...points.flatMap(p => [p.income, p.expense]));
    const step = max > 0 ? niceStep(max / 4) : 25000;
    const yMax = step * 4;
    const x = i => L + (n === 1 ? cw / 2 : (i * cw) / (n - 1));
    const y = v => T + ch - (v / yMax) * ch;
    const id = "lc" + (++chartSeq);

    const line = key => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(" ");
    const area = key => `${line(key)} L${x(n - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;

    const grid = [0, 1, 2, 3, 4].map(k => {
        const yy = y(step * k).toFixed(1);
        return `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#e7eee9" stroke-dasharray="${k ? "4 4" : "0"}"/>
            <text x="${L - 8}" y="${yy}" text-anchor="end" dominant-baseline="middle" class="lc-label">${shortMoney(step * k)}</text>`;
    }).join("");

    const every = Math.ceil(n / 8);
    const xLabels = points.map((p, i) => i % every === 0
        ? `<text x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" class="lc-label">${escapeHTML(p.label)}</text>` : "").join("");

    const r = n <= 12 ? 4 : 2.5;
    const dots = (key, color) => points.map((p, i) => p[key] > 0 || n <= 12 ? `
        <circle cx="${x(i).toFixed(1)}" cy="${y(p[key]).toFixed(1)}" r="${p[key] > 0 ? r + 0.5 : r}" fill="#fff" stroke="${color}" stroke-width="2"/>` : "").join("");

    // Nama transaksi di setiap titik yang punya transaksi
    const labels = points.map((p, i) => {
        const inc = p.income > 0 ? pointLabel(p.items, "pemasukan") : "";
        const exp = p.expense > 0 ? pointLabel(p.items, "pengeluaran") : "";
        if (!inc && !exp) return "";
        const yi = y(p.income), ye = y(p.expense);
        const anchor = i === 0 && n > 1 ? "start" : i === n - 1 && n > 1 ? "end" : "middle";
        const xx = x(i).toFixed(1);
        const text = (t, yy, color) => `<text x="${xx}" y="${yy.toFixed(1)}" text-anchor="${anchor}" class="lc-point-label" fill="${color}">${escapeHTML(t)}</text>`;

        if (inc && exp && Math.abs(yi - ye) < 16) {
            // Titik berdekatan: label ditumpuk agar tidak bertabrakan
            const top = Math.min(yi, ye) - 10;
            const [first, second] = yi <= ye ? [[inc, COLOR_INCOME], [exp, COLOR_EXPENSE]] : [[exp, COLOR_EXPENSE], [inc, COLOR_INCOME]];
            return text(first[0], top - 13, first[1]) + text(second[0], top, second[1]);
        }
        return (inc ? text(inc, yi - 10, COLOR_INCOME) : "") + (exp ? text(exp, ye - 10, COLOR_EXPENSE) : "");
    }).join("");

    // Area sorot per titik (hover / ketuk) untuk menampilkan detail transaksi
    const half = n > 1 ? cw / (n - 1) / 2 : cw / 2;
    const hits = points.map((p, i) => `
        <rect class="lc-hit" data-i="${i}" data-x="${x(i).toFixed(1)}" x="${Math.max(L - 10, x(i) - half).toFixed(1)}" y="${T - 30}"
            width="${(Math.min(W - R + 10, x(i) + half) - Math.max(L - 10, x(i) - half)).toFixed(1)}" height="${ch + 30}" fill="#000" fill-opacity="0"/>`).join("");

    chartStore[id] = points;

    return `
        <div class="lc-wrap" data-chart="${id}">
        <svg class="line-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik garis pemasukan dan pengeluaran">
            <defs>
                <linearGradient id="${id}i" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stop-color="${COLOR_INCOME}" stop-opacity="0.18"/><stop offset="1" stop-color="${COLOR_INCOME}" stop-opacity="0"/>
                </linearGradient>
                <linearGradient id="${id}e" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stop-color="${COLOR_EXPENSE}" stop-opacity="0.15"/><stop offset="1" stop-color="${COLOR_EXPENSE}" stop-opacity="0"/>
                </linearGradient>
            </defs>
            ${grid}
            <line class="lc-guide" x1="0" x2="0" y1="${T - 30}" y2="${T + ch}" style="visibility:hidden"/>
            <path d="${area("income")}" fill="url(#${id}i)"/>
            <path d="${area("expense")}" fill="url(#${id}e)"/>
            <path d="${line("income")}" fill="none" stroke="${COLOR_INCOME}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
            <path d="${line("expense")}" fill="none" stroke="${COLOR_EXPENSE}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
            ${dots("income", COLOR_INCOME)}
            ${dots("expense", COLOR_EXPENSE)}
            ${labels}
            ${xLabels}
            ${hits}
        </svg>
        <div class="lc-tip" hidden></div>
        </div>
        <p class="lc-hint no-print">Arahkan kursor atau ketuk titik pada grafik untuk melihat rincian transaksi.</p>
    `;
}

function chartLegend(items) {
    const t = getTotals(items);
    return `
        <div class="legend">
            <span><span class="dot income-dot"></span>Pemasukan <b class="green-text">${money(t.income)}</b></span>
            <span><span class="dot expense-dot"></span>Pengeluaran <b class="red-text">${money(t.expense)}</b></span>
        </div>
    `;
}

function renderChart() {
    const keys = lastMonthKeys(6);
    const items = data.transactions.filter(t => keys.some(k => t.date.startsWith(k)));
    return lineChart(monthlySeries(data.transactions, keys)) + chartLegend(items);
}

// =====================================================================
//                         FITUR PENGGUNA
// =====================================================================

// ----- Melihat Dashboard -----

function renderUserDashboard() {
    const recent = [...data.transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
    $("pageContent").innerHTML = `
        <div class="page-heading">
            <div><h2>Selamat datang, ${escapeHTML(data.name)}!</h2><p>Berikut ringkasan kondisi keuangan Anda.</p></div>
            <div class="no-print">
                <button class="btn" data-action="quick-add" data-type="pemasukan">+ Pemasukan</button>
                <button class="btn btn-light" data-action="quick-add" data-type="pengeluaran">+ Pengeluaran</button>
            </div>
        </div>
        ${summaryCards()}
        <div class="panel" style="margin-bottom:22px">
            <h3>Grafik 6 Bulan Terakhir</h3>
            ${renderChart()}
        </div>
        <div class="panel"><h3>Transaksi Terbaru</h3>${transactionTable(recent)}</div>
    `;
}

// ----- Transaksi (pemasukan & pengeluaran dalam satu halaman) -----
// include: Mengelola Data Keuangan

const TX_PAGE_SIZE = 7;

const txState = {
    tab: "semua",          // semua | pemasukan | pengeluaran
    category: "",          // id kategori (string) atau "" = semua
    month: "",             // "YYYY-MM" atau "" = semua periode
    page: 1,
    formOpen: true,
    formType: "pengeluaran",
    formCat: null,         // id kategori yang dipilih di form
    flash: ""
};

const ICON_EDIT = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
const ICON_TRASH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>`;

function formatDateShort(s) {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function currentEditing() {
    if (editingId === null) return null;
    const item = data.transactions.find(t => t.id === editingId) || null;
    if (!item) editingId = null;
    return item;
}

// ----- Rekomendasi deskripsi (menu dropdown) -----
// cats = nama kategori yang otomatis dipilih saat rekomendasi diklik
//        (dipakai yang pertama ditemukan di kategori pengguna)

const DESC_SUGGESTIONS = {
    pengeluaran: [
        { group: "Makan & Minum", icon: "🍽️", cats: ["Makanan"], items: [
            "Sarapan", "Makan siang", "Makan malam", "Makan di warteg", "Nasi padang", "Nasi goreng",
            "Bakso", "Mie ayam", "Soto", "Ayam geprek", "Sate", "Martabak", "Gorengan", "Jajan / camilan",
            "Kopi", "Es teh", "Jus buah", "Boba / minuman kekinian", "Air mineral",
            "GoFood / GrabFood / ShopeeFood", "Makan bareng teman", "Traktir teman", "Bekal makan"
        ] },
        { group: "Belanja Dapur", icon: "🛒", cats: ["Belanja Dapur", "Makanan", "Belanja"], items: [
            "Beras", "Telur", "Minyak goreng", "Gula", "Garam", "Bumbu dapur", "Bawang merah & putih",
            "Cabai", "Kecap & saus", "Tepung", "Sayur", "Buah", "Ayam", "Ikan", "Daging sapi",
            "Udang / seafood", "Tahu & tempe", "Mie instan", "Susu", "Roti", "Kopi bubuk / sachet", "Teh",
            "Frozen food", "Air galon", "Gas LPG", "Belanja pasar", "Belanja sembako bulanan",
            "Belanja supermarket / minimarket"
        ] },
        { group: "Transportasi", icon: "🛵", cats: ["Transportasi"], items: [
            "Bensin motor", "Bensin mobil", "Ojek online", "Taksi online", "Parkir", "Tol / e-toll",
            "Angkot", "Bus / TransJakarta", "KRL / MRT / LRT", "Tiket kereta", "Tiket pesawat",
            "Tiket bus antarkota", "Servis motor", "Servis mobil", "Ganti oli", "Tambal / ganti ban",
            "Isi angin ban", "Cuci motor / mobil", "Pajak kendaraan (STNK)", "Sewa kendaraan"
        ] },
        { group: "Tagihan & Cicilan", icon: "🧾", cats: ["Tagihan"], items: [
            "Token listrik PLN", "Tagihan listrik pascabayar", "Air PDAM", "Internet / WiFi", "Pulsa",
            "Paket data", "TV kabel", "Sewa kos", "Sewa kontrakan", "Cicilan rumah (KPR)", "Cicilan motor",
            "Cicilan mobil", "Cicilan HP / elektronik", "Paylater", "Kartu kredit", "Bayar pinjaman",
            "BPJS Kesehatan", "BPJS Ketenagakerjaan", "Asuransi jiwa", "Asuransi kendaraan", "PBB",
            "Netflix", "Spotify", "YouTube Premium", "Langganan aplikasi", "Penyimpanan cloud",
            "Iuran RT / kebersihan", "Iuran keamanan", "Iuran sampah"
        ] },
        { group: "Kebutuhan Rumah", icon: "🏠", cats: ["Kebutuhan Rumah", "Belanja"], items: [
            "Sabun mandi", "Sampo", "Pasta gigi", "Sikat gigi", "Deterjen", "Pewangi pakaian",
            "Sabun cuci piring", "Pembersih lantai", "Tisu", "Kantong sampah", "Obat nyamuk", "Lampu",
            "Baterai", "Perabot rumah", "Peralatan dapur", "Laundry", "Perbaikan rumah",
            "Jasa bersih-bersih / ART"
        ] },
        { group: "Perawatan Diri & Fashion", icon: "🧴", cats: ["Belanja"], items: [
            "Skincare", "Kosmetik", "Parfum", "Deodoran", "Pembalut", "Potong rambut", "Salon",
            "Pakaian", "Sepatu", "Sandal", "Tas", "Aksesoris"
        ] },
        { group: "Kesehatan", icon: "💊", cats: ["Kesehatan", "Belanja"], items: [
            "Obat-obatan", "Vitamin", "Periksa dokter", "Dokter gigi", "Rumah sakit", "Apotek",
            "Kacamata", "Tes laboratorium", "Masker"
        ] },
        { group: "Pendidikan", icon: "📚", cats: ["Pendidikan", "Tagihan"], items: [
            "SPP sekolah", "Uang kuliah (UKT)", "Uang gedung", "Buku", "Alat tulis", "Seragam",
            "Les / bimbel", "Kursus online", "Fotokopi / print", "Study tour"
        ] },
        { group: "Anak & Keluarga", icon: "👨‍👩‍👧", cats: ["Keluarga", "Belanja"], items: [
            "Susu formula", "Popok bayi", "Kebutuhan bayi", "Uang jajan anak", "Mainan anak",
            "Daycare / penitipan anak", "Kirim uang ke orang tua", "Nafkah keluarga"
        ] },
        { group: "Hiburan & Gaya Hidup", icon: "🎬", cats: ["Hiburan"], items: [
            "Nonton bioskop", "Nongkrong di kafe", "Liburan", "Hotel / penginapan", "Tiket wisata",
            "Konser / event", "Game / top up", "Hobi", "Olahraga / gym", "Futsal / badminton",
            "Belanja online", "Hewan peliharaan", "Makanan hewan"
        ] },
        { group: "Sosial & Ibadah", icon: "🤲", cats: ["Sosial", "Donasi"], items: [
            "Zakat", "Infaq / sedekah", "Donasi", "Persembahan / perpuluhan", "Kondangan", "Kado / hadiah",
            "Arisan", "Jenguk orang sakit", "Melayat", "Qurban"
        ] },
        { group: "Tabungan & Investasi", icon: "🏦", cats: ["Tabungan", "Investasi"], items: [
            "Menabung", "Dana darurat", "Deposito", "Reksa dana", "Saham", "Emas", "Kripto"
        ] },
        { group: "Lainnya", icon: "📌", cats: ["Lainnya"], items: [
            "Biaya admin bank", "Biaya transfer", "Pajak", "Denda", "Pinjamkan uang ke teman",
            "Bayar hutang", "Lain-lain"
        ] }
    ],
    pemasukan: [
        { group: "Gaji & Pekerjaan", icon: "💼", cats: ["Gaji"], items: [
            "Gaji bulanan", "Gaji mingguan", "Gaji harian", "Upah harian", "Uang lembur", "Tunjangan",
            "Uang makan", "Uang transport kantor", "Honor", "Gaji ke-13", "Pesangon", "Uang pensiun"
        ] },
        { group: "Bonus & Hadiah", icon: "🎁", cats: ["Bonus"], items: [
            "Bonus kinerja", "THR", "Komisi", "Insentif", "Hadiah", "Angpao", "Cashback",
            "Reward / poin", "Menang lomba", "Doorprize"
        ] },
        { group: "Usaha & Freelance", icon: "🏪", cats: ["Usaha", "Bisnis"], items: [
            "Hasil jualan", "Jualan online", "Usaha sampingan", "Freelance / proyek", "Jasa desain",
            "Les privat", "Endorse / konten", "Driver ojol", "Titip jual", "Jual barang bekas"
        ] },
        { group: "Investasi", icon: "📈", cats: ["Investasi"], items: [
            "Bunga tabungan", "Bunga deposito", "Dividen saham", "Keuntungan reksa dana", "Jual emas",
            "Sewa properti / kos", "Bagi hasil"
        ] },
        { group: "Keluarga & Lainnya", icon: "👪", cats: ["Lainnya"], items: [
            "Uang saku", "Kiriman orang tua", "Transfer dari pasangan", "Transfer dari keluarga",
            "Pengembalian pinjaman", "Refund", "Beasiswa", "Bantuan sosial", "Klaim asuransi", "Lain-lain"
        ] }
    ]
};

function findCategoryByNames(names, type) {
    for (const name of names || []) {
        const cat = data.categories.find(c => c.type === type && c.name.toLowerCase() === name.toLowerCase());
        if (cat) return cat;
    }
    return null;
}

// Deskripsi yang sering dipakai pengguna sendiri (tampil paling atas)
function txHistorySuggestions(type) {
    const freq = new Map();
    data.transactions.filter(t => t.type === type).forEach(t => {
        const key = t.description.trim();
        if (!key) return;
        const cur = freq.get(key.toLowerCase()) || { text: key, catId: t.category_id, count: 0 };
        cur.count++;
        freq.set(key.toLowerCase(), cur);
    });
    return [...freq.values()].sort((a, b) => b.count - a.count).slice(0, 8);
}

function suggestItemHTML(text, icon, cats, catId) {
    return `
        <button type="button" class="sg-item" data-action="tx-suggest" data-text="${escapeHTML(text)}"
            data-cats="${escapeHTML((cats || []).join("|"))}" data-catid="${catId || ""}">
            <span class="sg-icon">${icon}</span><span>${escapeHTML(text)}</span>
        </button>`;
}

function txSuggestMenuHTML(type, query) {
    const q = (query || "").trim().toLowerCase();
    const match = text => !q || text.toLowerCase().includes(q);

    // Kelompok yang sesuai kategori terpilih ditaruh paling atas
    const selected = data.categories.find(c => c.id === txState.formCat);
    const selName = selected ? selected.name.toLowerCase() : "";
    const groups = [...DESC_SUGGESTIONS[type]].sort((a, b) =>
        (b.cats[0].toLowerCase() === selName) - (a.cats[0].toLowerCase() === selName));

    const history = txHistorySuggestions(type).filter(h => match(h.text));
    let html = history.length
        ? `<div class="sg-head">Sering kamu pakai</div>` + history.map(h => suggestItemHTML(h.text, "★", [], h.catId)).join("")
        : "";

    groups.forEach(g => {
        const items = g.items.filter(match);
        if (!items.length) return;
        html += `<div class="sg-head">${g.icon} ${escapeHTML(g.group)}</div>` +
            items.map(text => suggestItemHTML(text, g.icon, g.cats)).join("");
    });

    return html || `<div class="sg-empty">Tidak ada rekomendasi untuk “${escapeHTML(query)}”.<br>Lanjutkan mengetik deskripsimu sendiri.</div>`;
}

function openSuggestMenu(useQuery) {
    const menu = $("txSuggestMenu");
    if (!menu) return;
    menu.innerHTML = txSuggestMenuHTML(txState.formType, useQuery ? $("txDescription").value : "");
    menu.hidden = false;
    menu.scrollTop = 0;
    $("descField").classList.add("open");
}

function closeSuggestMenu() {
    const menu = $("txSuggestMenu");
    if (!menu) return;
    menu.hidden = true;
    $("descField").classList.remove("open");
}

function toggleSuggestMenu() {
    const menu = $("txSuggestMenu");
    if (!menu) return;
    if (menu.hidden) openSuggestMenu(false);
    else closeSuggestMenu();
}

function txCategoryChips(type, selectedId) {
    const cats = data.categories.filter(c => c.type === type);
    return cats.map(c => `
        <button type="button" class="chip cat-chip ${c.id === selectedId ? "active" : ""}" data-action="tx-cat" data-id="${c.id}">${escapeHTML(c.name)}</button>
    `).join("") + `<button type="button" class="chip chip-add" data-action="tx-new-cat">+ Kategori baru</button>`;
}

function refreshTxCategoryChips() {
    const el = $("txCategoryChips");
    if (el) el.innerHTML = txCategoryChips(txState.formType, txState.formCat);
}

function selectTxCategory(id) {
    txState.formCat = id;
    document.querySelectorAll("#txCategoryChips .cat-chip").forEach(b => b.classList.toggle("active", b.dataset.id === id));
}

function pickTxSuggestion(el) {
    $("txDescription").value = el.dataset.text;
    const cat = el.dataset.catid
        ? data.categories.find(c => c.id === el.dataset.catid && c.type === txState.formType)
        : findCategoryByNames(el.dataset.cats.split("|").filter(Boolean), txState.formType);
    if (cat) selectTxCategory(cat.id);
    closeSuggestMenu();
    $("txAmount").focus();
}

function openNewCategoryFromForm() {
    const type = txState.formType;
    openDialog({
        icon: type === "pemasukan" ? "💰" : "💸",
        title: "Kategori Baru",
        description: `Tambahkan kategori ${type} pribadi. Kategori langsung terpilih di form.`,
        fields: [{ name: "name", label: "Nama Kategori", placeholder: type === "pemasukan" ? "Contoh: Usaha" : "Contoh: Hiburan" }],
        submitLabel: "Tambah Kategori",
        onSubmit: async v => {
            const name = v.name.trim();
            if (!name) return "Nama kategori wajib diisi.";
            if (categoryNameExists(name, type, currentUser.id)) return "Kategori dengan nama ini sudah ada.";

            const cat = await insertRow("categories", { user_id: currentUser.id, name, type });

            await reloadAll();
            txState.formCat = cat.id;
            refreshTxCategoryChips();
        }
    });
}

function txReportNote(dateStr) {
    return `Transaksi akan dicatat pada laporan ${monthLabel((dateStr || todayStr()).slice(0, 7))} setelah disimpan.`;
}

function pageNumbers(total, current) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const set = new Set([1, total, current - 1, current, current + 1].filter(n => n >= 1 && n <= total));
    const sorted = [...set].sort((a, b) => a - b);
    const out = [];
    sorted.forEach((n, i) => {
        if (i > 0 && n - sorted[i - 1] > 1) out.push("…");
        out.push(n);
    });
    return out;
}

function txSummaryCards(items) {
    const totals = getTotals(items);
    const nIn = items.filter(t => t.type === "pemasukan").length;
    const nOut = items.length - nIn;
    const period = txState.month ? monthLabel(txState.month) : "keseluruhan";
    return `
        <div class="summary-grid">
            <div class="card summary-card"><span class="icon">◈</span><p>Total Saldo</p><h2>${money(totals.balance)}</h2>
                <small class="card-caption">Sisa pemasukan ${escapeHTML(period)}</small></div>
            <div class="card summary-card"><span class="icon">↙</span><p>Pemasukan</p><h2>${money(totals.income)}</h2>
                <small class="card-caption">${nIn} transaksi pemasukan</small></div>
            <div class="card summary-card"><span class="icon expense">↗</span><p>Pengeluaran</p><h2>${money(totals.expense)}</h2>
                <small class="card-caption">${nOut} transaksi pengeluaran</small></div>
        </div>
    `;
}

function renderTransactionsPage() {
    const editing = currentEditing();

    // Panel form tambah / ubah
    const formType = txState.formType;
    const dateValue = editing ? editing.date : todayStr();
    const descValue = editing ? editing.description : "";
    const typeLabel = formType === "pemasukan" ? "Pemasukan" : "Pengeluaran";

    const formPanel = `
        <aside class="panel tx-form-panel">
            <h3>${editing ? "Ubah Transaksi" : "Tambah Transaksi"}</h3>
            <p class="tx-form-sub">Pilih rekomendasi atau ketik sendiri, lalu isi nominal.</p>

            <form id="transactionForm" data-type="${formType}">
                <div class="type-toggle">
                    <button type="button" data-action="tx-type" data-type="pemasukan" class="${formType === "pemasukan" ? "active" : ""}">↙ Pemasukan</button>
                    <button type="button" data-action="tx-type" data-type="pengeluaran" class="${formType === "pengeluaran" ? "active" : ""}">↗ Pengeluaran</button>
                </div>

                <label for="txDescription">Untuk apa?</label>
                <div class="desc-field" id="descField">
                    <input id="txDescription" required autocomplete="off"
                        placeholder="${formType === "pemasukan" ? "Contoh: Gaji bulanan" : "Contoh: Makan siang"}"
                        value="${escapeHTML(descValue)}">
                    <button type="button" class="desc-toggle" data-action="tx-suggest-toggle" aria-label="Lihat rekomendasi" title="Lihat rekomendasi">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                    </button>
                    <div class="suggest-menu" id="txSuggestMenu" hidden></div>
                </div>

                <label>Kategori</label>
                <div class="chip-row" id="txCategoryChips">${txCategoryChips(formType, txState.formCat)}</div>

                <label for="txAmount">Nominal (Rp)</label>
                <input id="txAmount" type="number" min="1" inputmode="numeric" required placeholder="0" value="${editing ? editing.amount : ""}">

                <label for="txDate">Tanggal</label>
                <input type="date" id="txDate" required value="${dateValue}">

                <details class="tx-note" ${editing && editing.note ? "open" : ""}>
                    <summary>+ Tambah catatan (opsional)</summary>
                    <textarea id="txNote" placeholder="Misal: beli di pasar dekat rumah">${editing ? escapeHTML(editing.note || "") : ""}</textarea>
                </details>

                <div class="form-actions">
                    <button class="btn tx-save" type="submit" id="txSaveBtn">✓ Simpan ${typeLabel}</button>
                    ${editing ? '<button class="btn btn-light" type="button" data-action="tx-close-form">Batal</button>' : ""}
                </div>
                ${txState.flash ? `<p class="tx-flash">${escapeHTML(txState.flash)}</p>` : ""}
                <p class="tx-form-note" id="txReportNote">${escapeHTML(txReportNote(dateValue))}</p>
            </form>
        </aside>
    `;
    txState.flash = "";

    $("pageContent").innerHTML = `
        <div class="page-heading">
            <div><h2>Transaksi</h2><p>Catat pemasukan dan pengeluaranmu. Daftar transaksi dapat dilihat di menu Laporan Keuangan.</p></div>
        </div>

        ${txSummaryCards(data.transactions)}

        <div class="tx-layout form-closed">
            ${formPanel}
        </div>
    `;

    const form = $("transactionForm");
    if (form) {
        form.addEventListener("submit", saveTransaction);
        $("txDescription").addEventListener("input", () => openSuggestMenu(true));
        $("txDate").addEventListener("input", e => {
            $("txReportNote").textContent = txReportNote(e.target.value);
        });
    }
}

// Ganti jenis (Pemasukan/Pengeluaran) di form tanpa menghapus isian lain
function setTxFormType(type) {
    txState.formType = type;
    document.querySelectorAll("[data-action='tx-type']").forEach(b => b.classList.toggle("active", b.dataset.type === type));

    const editing = currentEditing();
    txState.formCat = editing && editing.type === type ? editing.category_id : null;

    $("transactionForm").dataset.type = type;
    $("txDescription").placeholder = type === "pemasukan" ? "Contoh: Gaji bulanan" : "Contoh: Makan siang";
    $("txSaveBtn").textContent = `✓ Simpan ${type === "pemasukan" ? "Pemasukan" : "Pengeluaran"}`;
    refreshTxCategoryChips();
    closeSuggestMenu();
}

async function saveTransaction(e) {
    e.preventDefault();
    const type = txState.formType;
    const description = $("txDescription").value.trim();
    const amount = Number($("txAmount").value);
    const category_id = txState.formCat;
    const date = $("txDate").value;
    const note = $("txNote").value.trim();

    if (!description) {
        alert("Isi deskripsi atau pilih salah satu rekomendasi.");
        return;
    }
    if (!data.categories.some(c => c.id === category_id && c.type === type)) {
        alert("Pilih kategori terlebih dahulu.");
        return;
    }
    if (!(amount > 0) || !date) {
        alert("Isi nominal dan tanggal dengan benar.");
        return;
    }

    const saveBtn = $("txSaveBtn");
    saveBtn.disabled = true;

    const payload = {
        category_id,
        description,
        amount,
        type,
        transaction_date: date,
        note: note || null
    };

    try {
        if (editingId !== null) {
            await updateRows("transactions", "id", editingId, payload);
            txState.flash = "Perubahan berhasil disimpan.";
        } else {
            await insertRow("transactions", { ...payload, user_id: currentUser.id });
            txState.flash = "Transaksi berhasil disimpan.";
        }
    } catch (err) {
        saveBtn.disabled = false;
        alert("Gagal menyimpan: " + friendlyError(err));
        return;
    }

    editingId = null;
    txState.formCat = null;

    // Pastikan transaksi yang baru disimpan terlihat di daftar
    txState.tab = "semua";
    txState.category = "";
    txState.page = 1;
    if (txState.month && !date.startsWith(txState.month)) txState.month = "";

    try {
        await reloadAll();
    } catch (err) {
        console.error(err);
        alert("Tersimpan, tetapi gagal memuat ulang data: " + err.message);
    }
    renderTransactionsPage();
}

function startEditTransaction(id) {
    const item = data.transactions.find(t => t.id === id);
    if (!item) return;
    editingId = id;
    txState.formOpen = true;
    txState.formType = item.type;
    txState.formCat = item.category_id;
    showPage("transaksi");
}

async function deleteTransaction(id) {
    if (!confirm("Hapus transaksi ini?")) return;
    await deleteRows("transactions", "id", id);
    if (editingId === id) editingId = null;
    await reloadAll();
    showPage(currentPage);
}

// ----- Mengatur Kategori -----

function categoryNameExists(name, type, scopeUserId, ignoreId = null) {
    return db.categories().some(c =>
        c.id !== ignoreId &&
        c.type === type &&
        c.name.toLowerCase() === name.toLowerCase() &&
        (c.user_id === null || c.user_id === scopeUserId)
    );
}

function categoryCard(c, withActions) {
    return `
        <div class="category-item">
            <span class="category-icon">${c.type === "pemasukan" ? "💰" : "💸"}</span>
            <h4>${escapeHTML(c.name)}</h4>
            <p>${c.type}${c.user_id === null ? " • bawaan" : ""}</p>
            ${withActions ? `
            <div style="margin-top:10px">
                <button class="btn btn-light btn-small" data-action="edit-cat" data-id="${c.id}">Edit</button>
                <button class="btn btn-danger btn-small" data-action="delete-cat" data-id="${c.id}">Hapus</button>
            </div>` : ""}
        </div>
    `;
}

function renderUserCategories() {
    const mine = data.categories.filter(c => c.user_id === currentUser.id);

    $("pageContent").innerHTML = `
        <div class="page-heading"><div><h2>Atur Kategori</h2><p>Tambah, ubah, atau hapus kategori pribadi Anda.</p></div></div>
        <div class="panel form-panel">
            <h3>Tambah Kategori</h3>
            <form id="categoryForm">
                <label for="categoryName">Nama Kategori</label>
                <input id="categoryName" required placeholder="Contoh: Hiburan">
                <label for="categoryType">Jenis</label>
                <select id="categoryType">
                    <option value="pengeluaran">Pengeluaran</option>
                    <option value="pemasukan">Pemasukan</option>
                </select>
                <button class="btn" type="submit" style="margin-top:15px">+ Tambah</button>
            </form>
        </div>
        <h3 style="margin-bottom:12px">Kategori Saya</h3>
        <div class="category-grid">
            ${mine.length ? mine.map(c => categoryCard(c, true)).join("") : "<p>Belum ada kategori pribadi.</p>"}
        </div>
    `;

    $("categoryForm").addEventListener("submit", async e => {
        e.preventDefault();
        const name = $("categoryName").value.trim();
        const type = $("categoryType").value;
        if (!name) return;
        if (categoryNameExists(name, type, currentUser.id)) {
            alert("Kategori dengan nama dan jenis yang sama sudah ada.");
            return;
        }
        await insertRow("categories", { user_id: currentUser.id, name, type });
        await reloadAll();
        renderUserCategories();
    });
}

// Dipakai pengguna (kategori milik sendiri) dan admin (kategori apa pun)
function openEditCategory(id) {
    const cat = db.categories().find(c => c.id === id);
    if (!cat) return;
    const isAdmin = currentUser.role === "admin";
    if (!isAdmin && cat.user_id !== currentUser.id) return;

    openDialog({
        icon: "▤",
        title: "Ubah Kategori",
        description: "Perbarui nama dan jenis kategori.",
        fields: [
            { name: "name", label: "Nama Kategori", value: cat.name },
            {
                name: "type", label: "Jenis", type: "select", value: cat.type,
                options: [{ value: "pengeluaran", label: "Pengeluaran" }, { value: "pemasukan", label: "Pemasukan" }]
            }
        ],
        submitLabel: "Simpan Perubahan",
        onSubmit: async v => {
            const name = v.name.trim();
            if (!name) return "Nama kategori wajib diisi.";
            if (categoryNameExists(name, v.type, cat.user_id, cat.id)) return "Kategori dengan nama dan jenis yang sama sudah ada.";
            const inUse = db.transactions().some(t => t.category_id === cat.id);
            if (v.type !== cat.type && inUse) return "Jenis tidak bisa diubah karena kategori sudah dipakai transaksi.";

            await updateRows("categories", "id", cat.id, { name, type: v.type });

            await reloadAll();
            showPage(currentPage);
        }
    });
}

async function deleteCategory(id) {
    const cat = db.categories().find(c => c.id === id);
    if (!cat) return;
    const isAdmin = currentUser.role === "admin";
    if (!isAdmin && cat.user_id !== currentUser.id) return;

    const used = db.transactions().filter(t => t.category_id === id).length;
    const note = used ? `\n\n${used} transaksi memakai kategori ini dan akan tampil sebagai "Lainnya".` : "";
    if (!confirm(`Hapus kategori "${cat.name}"?${note}`)) return;

    await deleteRows("categories", "id", id);
    await reloadAll();
    showPage(currentPage);
}

// ----- Melihat Laporan Keuangan (extend: Cetak/Unduh) -----

function reportItems() {
    return data.transactions
        .filter(t => !reportMonth || t.date.startsWith(reportMonth))
        .sort((a, b) => b.date.localeCompare(a.date));
}

// Bulan dipilih -> grafik harian; "Semua" -> grafik bulanan
function reportSeries(items) {
    if (reportMonth) {
        const [y, m] = reportMonth.split("-").map(Number);
        const days = new Date(y, m, 0).getDate();
        return Array.from({ length: days }, (_, i) => {
            const key = `${reportMonth}-${String(i + 1).padStart(2, "0")}`;
            const inDay = items.filter(t => t.date === key);
            return { label: String(i + 1), title: formatDateShort(key), items: inDay, ...getTotals(inDay) };
        });
    }
    if (!items.length) return monthlySeries(items, lastMonthKeys(6), true);

    const sorted = items.map(t => t.date.slice(0, 7)).sort();
    const [fy, fm] = sorted[0].split("-").map(Number);
    const last = sorted[sorted.length - 1];
    const keys = [];
    for (let d = new Date(fy, fm - 1, 1); monthKeyOf(d) <= last; d.setMonth(d.getMonth() + 1)) keys.push(monthKeyOf(d));
    if (keys.length === 1) keys.unshift(monthKeyOf(new Date(fy, fm - 2, 1)));
    return monthlySeries(items, keys.slice(-24), true);
}

// ----- Daftar Transaksi (ditampilkan di Laporan Keuangan) -----

const rpState = { tab: "semua", category: "", page: 1 };

function reportListHTML(periodItems) {
    const scoped = periodItems.filter(t => !rpState.category || String(t.category_id) === rpState.category);
    const counts = {
        semua: scoped.length,
        pemasukan: scoped.filter(t => t.type === "pemasukan").length,
        pengeluaran: scoped.filter(t => t.type === "pengeluaran").length
    };
    const list = scoped
        .filter(t => rpState.tab === "semua" || t.type === rpState.tab)
        .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || "").localeCompare(a.created_at || ""));

    const totalPages = Math.max(1, Math.ceil(list.length / TX_PAGE_SIZE));
    rpState.page = Math.min(Math.max(1, rpState.page), totalPages);
    const start = (rpState.page - 1) * TX_PAGE_SIZE;
    const pageItems = list.slice(start, start + TX_PAGE_SIZE);

    const rows = pageItems.length ? pageItems.map(t => `
        <tr>
            <td>${escapeHTML(formatDateShort(t.date))}</td>
            <td><b title="${escapeHTML(t.note || "")}">${escapeHTML(t.description)}</b></td>
            <td>${escapeHTML(t.category)}</td>
            <td><span class="badge ${t.type === "pemasukan" ? "badge-income" : "badge-expense"}">${t.type === "pemasukan" ? "Pemasukan" : "Pengeluaran"}</span></td>
            <td class="amount-cell ${t.type === "pemasukan" ? "green-text" : "red-text"}">${t.type === "pemasukan" ? "+" : "−"} ${money(t.amount)}</td>
            <td class="action-cell no-print">
                <button class="icon-btn" data-action="edit-tx" data-id="${t.id}" title="Ubah" aria-label="Ubah transaksi">${ICON_EDIT}</button>
                <button class="icon-btn danger" data-action="delete-tx" data-id="${t.id}" title="Hapus" aria-label="Hapus transaksi">${ICON_TRASH}</button>
            </td>
        </tr>
    `).join("") : `<tr><td colspan="6" style="text-align:center">Belum ada transaksi.</td></tr>`;

    const showing = list.length
        ? `Menampilkan ${start + 1}–${start + pageItems.length} dari ${list.length} transaksi`
        : "Menampilkan 0 transaksi";

    const pager = pageNumbers(totalPages, rpState.page).map(n =>
        n === "…"
            ? `<span class="page-gap">…</span>`
            : `<button class="page-btn ${n === rpState.page ? "active" : ""}" data-action="rp-page" data-pg="${n}">${n}</button>`
    ).join("");

    return `
        <div class="panel tx-list-panel no-print" style="margin-top:22px">
            <h3>Daftar Transaksi</h3>

            <div class="tx-tabs">
                <button class="tx-tab ${rpState.tab === "semua" ? "active" : ""}" data-action="rp-tab" data-tab="semua">Semua (${counts.semua})</button>
                <button class="tx-tab ${rpState.tab === "pemasukan" ? "active" : ""}" data-action="rp-tab" data-tab="pemasukan">Pemasukan (${counts.pemasukan})</button>
                <button class="tx-tab ${rpState.tab === "pengeluaran" ? "active" : ""}" data-action="rp-tab" data-tab="pengeluaran">Pengeluaran (${counts.pengeluaran})</button>
            </div>

            <div class="tx-filters">
                <div>
                    <label for="rpCategoryFilter">Kategori</label>
                    <select id="rpCategoryFilter">
                        <option value="">Semua kategori</option>
                        ${data.categories.map(c => `<option value="${c.id}" ${String(c.id) === rpState.category ? "selected" : ""}>${escapeHTML(c.name)}</option>`).join("")}
                    </select>
                </div>
            </div>

            <div class="table-wrap tx-table-wrap">
                <table>
                    <thead><tr>
                        <th>Tanggal</th><th>Deskripsi</th><th>Kategori</th><th>Jenis</th>
                        <th class="amount-cell">Nominal</th><th class="no-print">Aksi</th>
                    </tr></thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>

            <div class="pagination">
                <span>${showing}</span>
                <div class="page-buttons">
                    <button class="page-btn" data-action="rp-page" data-pg="${rpState.page - 1}" ${rpState.page <= 1 ? "disabled" : ""} aria-label="Sebelumnya">‹</button>
                    ${pager}
                    <button class="page-btn" data-action="rp-page" data-pg="${rpState.page + 1}" ${rpState.page >= totalPages ? "disabled" : ""} aria-label="Berikutnya">›</button>
                </div>
            </div>
        </div>

        <!-- Saat dicetak: seluruh transaksi periode ini -->
        <div class="print-only" style="margin-top:22px">
            <h3>Daftar Transaksi</h3>
            ${transactionTable(periodItems, false, true)}
        </div>
    `;
}

function renderReport() {
    const items = reportItems();
    $("pageContent").innerHTML = `
        <div class="page-heading">
            <div><h2>Laporan Keuangan</h2><p>Periode: ${escapeHTML(monthLabel(reportMonth))} • ${escapeHTML(data.name)}</p></div>
            <div class="no-print">
                <button class="btn" data-action="print">🖨 Cetak</button>
                <button class="btn btn-light" data-action="download-csv">⬇ Unduh (CSV)</button>
            </div>
        </div>
        <div class="report-filter no-print">
            <div><label for="reportMonthInput">Bulan</label><input type="month" id="reportMonthInput" value="${reportMonth}"></div>
            <button class="btn" id="applyReport">Tampilkan</button>
            <button class="btn btn-light" id="allReport">Semua</button>
        </div>
        ${summaryCards(items)}
        <div class="panel report-chart" style="margin-bottom:22px">
            <h3>Statistik Pemasukan & Pengeluaran ${reportMonth ? "(harian)" : "(bulanan)"}</h3>
            ${lineChart(reportSeries(items))}
            ${chartLegend(items)}
        </div>
        ${reportListHTML(items)}
    `;
    $("applyReport").addEventListener("click", () => {
        reportMonth = $("reportMonthInput").value;
        rpState.page = 1;
        renderReport();
    });
    const rpCat = $("rpCategoryFilter");
    if (rpCat) rpCat.addEventListener("change", e => {
        rpState.category = e.target.value;
        rpState.page = 1;
        renderReport();
    });
    $("allReport").addEventListener("click", () => {
        reportMonth = "";
        rpState.page = 1;
        renderReport();
    });
}

function csvCell(value) {
    let s = String(value ?? "");
    if (/^[=+\-@]/.test(s)) s = "'" + s; // cegah formula injection di Excel
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadReportCSV() {
    const items = reportItems();
    const rows = [
        ["Tanggal", "Catatan", "Kategori", "Jenis", "Jumlah"],
        ...items.map(t => [t.date, t.description, t.category, t.type, t.amount])
    ];
    const csv = "\uFEFF" + rows.map(r => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `laporan-keuangan-${reportMonth || "semua"}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

// ----- Mengubah Profil & Logout -----

function renderProfile() {
    $("pageContent").innerHTML = `
        <div class="page-heading"><div><h2>Profil</h2><p>Kelola informasi akun Anda.</p></div></div>

        <div class="panel form-panel">
            <div class="profile-avatar">${escapeHTML(data.name.charAt(0).toUpperCase())}</div>
            <h3>Data Akun</h3>
            <form id="profileForm">
                <label for="profileName">Nama</label>
                <input id="profileName" required value="${escapeHTML(currentUser.name || "")}">
                <label for="profileEmail">Email</label>
                <input id="profileEmail" type="email" readonly value="${escapeHTML(currentUser.email)}">
                <small style="display:block;margin-top:6px;opacity:.7">Email dipakai untuk login dan tidak dapat diubah di sini.</small>
                <button class="btn" type="submit" style="margin-top:18px">Simpan Perubahan</button>
                <p class="message" id="profileMessage"></p>
            </form>
        </div>

        <div class="profile-logout-section">
            <div class="profile-logout-text">
                <h3>Keluar dari Akun</h3>
                <p>Akhiri sesi Anda di perangkat ini. Data Anda tetap tersimpan.</p>
            </div>
            <button class="profile-logout-button" data-action="logout">↪ Logout</button>
        </div>
    `;

    $("profileForm").addEventListener("submit", async e => {
        e.preventDefault();
        const name = $("profileName").value.trim();
        const msg = $("profileMessage");

        if (!name) return setMessage(msg, "Nama wajib diisi.");

        await updateRows("profiles", "id", currentUser.id, { name });
        
        currentUser.name = name;
        loadUserData(currentUser);
        updateTopbarUser();
        setMessage(msg, "Profil berhasil diperbarui.", true);
    });
}

// =====================================================================
//                           FITUR ADMIN
// =====================================================================

// ----- Dashboard Admin -----

function renderAdminDashboard() {
    const users = db.users().filter(u => u.role !== "admin");
    const txs = db.transactions();
    const cats = db.categories();
    const latest = [...users].reverse().slice(0, 5);

    $("pageContent").innerHTML = `
        <div class="page-heading"><div><h2>Dashboard Admin</h2><p>Ringkasan seluruh data aplikasi DompetKu.</p></div></div>
        <div class="summary-grid">
            <div class="card summary-card"><span class="icon">👥</span><p>Total Pengguna</p><h2>${users.length}</h2></div>
            <div class="card summary-card"><span class="icon">💳</span><p>Total Transaksi</p><h2>${txs.length}</h2></div>
            <div class="card summary-card"><span class="icon">▤</span><p>Total Kategori</p><h2>${cats.length}</h2></div>
        </div>
        <div class="panel table-wrap">
            <h3>Pengguna Terbaru</h3>
            <table>
                <thead><tr><th>Nama</th><th>Email</th><th>Transaksi</th></tr></thead>
                <tbody>
                    ${latest.length ? latest.map(u => `
                        <tr>
                            <td>${escapeHTML(u.name)}</td>
                            <td>${escapeHTML(u.email)}</td>
                            <td>${txs.filter(t => t.user_id === u.id).length}</td>
                        </tr>`).join("") : '<tr><td colspan="3" style="text-align:center">Belum ada pengguna terdaftar.</td></tr>'}
                </tbody>
            </table>
        </div>
        <div style="margin-top:22px">
            <div class="page-heading"><div><h3>Transaksi Terbaru Pengguna</h3></div><button class="btn btn-light" data-go="aktivitas">Lihat semua</button></div>
            ${adminActivityTable(adminActivityRows().slice(0, 5), "Belum ada transaksi dari pengguna.")}
        </div>
    `;
}

// ----- Aktivitas Transaksi Pengguna (transaksi baru yang dicatat pengguna) -----

// Transaksi diurutkan dari yang paling baru dicatat
function adminActivityRows() {
    const users = db.users();
    const cats = db.categories();
    const countByUser = {};
    db.transactions().forEach(t => { countByUser[t.user_id] = (countByUser[t.user_id] || 0) + 1; });

    return db.transactions()
        .map((t, i) => {
            const u = users.find(x => x.id === t.user_id);
            return {
                id: t.id,
                user_id: t.user_id,
                user_name: u ? u.name : "Pengguna dihapus",
                user_email: u ? u.email : "",
                created_at: t.created_at || "",
                date: t.transaction_date,
                category: cats.find(c => c.id === t.category_id)?.name || "Lainnya",
                description: t.description || "",
                type: t.type,
                amount: Number(t.amount),
                user_count: countByUser[t.user_id] || 0,
                order: i
            };
        })
        .filter(r => users.find(x => x.id === r.user_id)?.role !== "admin")
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.order - b.order);
}

function formatDateTime(iso) {
    if (!iso) return "-";
    const d = new Date(iso);
    if (isNaN(d)) return "-";
    return d.toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function isNewTx(iso) {
    const d = new Date(iso);
    return !isNaN(d) && Date.now() - d.getTime() < 24 * 60 * 60 * 1000;
}

function adminActivityTable(rows, emptyText) {
    return `
        <div class="panel table-wrap">
            <table>
                <thead><tr>
                    <th>Dicatat Pada</th><th>Pengguna</th><th>Tanggal Transaksi</th><th>Kategori</th>
                    <th>Rekomendasi / Deskripsi</th><th>Jenis</th><th>Jumlah</th><th>Total Transaksi Pengguna</th>
                </tr></thead>
                <tbody>
                    ${rows.length ? rows.map(r => `
                        <tr>
                            <td>${escapeHTML(formatDateTime(r.created_at))}${isNewTx(r.created_at) ? ' <span class="badge badge-new">BARU</span>' : ""}</td>
                            <td><b>${escapeHTML(r.user_name)}</b><br><small>${escapeHTML(r.user_email)}</small></td>
                            <td>${escapeHTML(r.date)}</td>
                            <td>${escapeHTML(r.category)}</td>
                            <td>${escapeHTML(r.description)}</td>
                            <td><span class="badge ${r.type === "pemasukan" ? "badge-income" : "badge-expense"}">${r.type}</span></td>
                            <td class="${r.type === "pemasukan" ? "green-text" : "red-text"}">${r.type === "pemasukan" ? "+" : "-"} ${money(r.amount)}</td>
                            <td>${r.user_count} transaksi</td>
                        </tr>`).join("") : `<tr><td colspan="8" style="text-align:center">${emptyText}</td></tr>`}
                </tbody>
            </table>
        </div>`;
}

function renderAdminActivity() {
    // Hanya tabel; transaksi terbaru selalu di baris paling atas
    $("pageContent").innerHTML = `
        <div class="page-heading"><div><h2>Aktivitas Pengguna</h2><p>Transaksi terbaru yang dicatat pengguna muncul paling atas.</p></div></div>
        ${adminActivityTable(adminActivityRows(), "Belum ada transaksi dari pengguna.")}
    `;
}

// Cek transaksi baru dari server tiap 5 detik saat admin membuka Aktivitas / Dashboard
const txSignature = () => {
    const t = db.transactions();
    return t.length + "|" + (t[0] ? t[0].id + t[0].created_at : "");
};

setInterval(async () => {
    if (!sb || !currentUser || currentUser.role !== "admin" || document.hidden) return;
    if (currentPage !== "aktivitas" && currentPage !== "dashboard") return;
    try {
        const before = txSignature();
        await refreshCache();
        if (txSignature() === before) return;
        if (currentPage === "aktivitas") renderAdminActivity();
        else renderAdminDashboard();
    } catch (err) {
        console.error(err);
    }
}, 5000);

// ----- Kelola Data Pengguna (include: Reset Password) -----

function renderAdminUsers() {
    const users = db.users().filter(u => u.role !== "admin");
    const txs = db.transactions();

    $("pageContent").innerHTML = `
        <div class="page-heading"><div><h2>Kelola Data Pengguna</h2><p>Ubah data, reset password, atau hapus akun pengguna.</p></div></div>
        <div class="panel table-wrap">
            <table>
                <thead><tr><th>Nama</th><th>Email</th><th>Role</th><th>Transaksi</th><th>Aksi</th></tr></thead>
                <tbody>
                    ${users.length ? users.map(u => `
                        <tr>
                            <td>${escapeHTML(u.name)}</td>
                            <td>${escapeHTML(u.email)}</td>
                            <td><span class="badge ${u.role === "admin" ? "badge-expense" : "badge-income"}">${escapeHTML(u.role)}</span></td>
                            <td>${txs.filter(t => t.user_id === u.id).length}</td>
                            <td>
                                <button class="btn btn-light btn-small" data-action="edit-user" data-id="${u.id}">Edit</button>
                                <button class="btn btn-small" data-action="reset-user" data-id="${u.id}">Reset Password</button>
                                ${u.role === "admin" ? "" : `<button class="btn btn-danger btn-small" data-action="delete-user" data-id="${u.id}">Hapus</button>`}
                            </td>
                        </tr>`).join("") : '<tr><td colspan="5" style="text-align:center">Belum ada pengguna terdaftar.</td></tr>'}
                </tbody>
            </table>
        </div>
    `;
}

function openEditUser(id) {
    const user = findUser(id);
    if (!user) return;

    openDialog({
        icon: "👤",
        title: "Edit Pengguna",
        description: `Perbarui nama pengguna ${user.email}.`,
        fields: [
            { name: "name", label: "Nama", value: user.name }
        ],
        submitLabel: "Simpan Perubahan",
        onSubmit: async v => {
            const name = v.name.trim();
            if (!name) return "Nama wajib diisi.";

            await updateRows("profiles", "id", id, { name });

            if (id === currentUser.id) {
                currentUser.name = name;
                updateTopbarUser();
            }
            await reloadAll();
            showPage(currentPage);
        }
    });
}

async function openResetPassword(id) {
    const user = findUser(id);
    if (!user) return;
    if (!confirm(`Kirim kode reset password ke ${user.email}?\n\nPengguna akan menerima email berisi kode. Pengguna memasukkannya lewat "Lupa sandi" → "Sudah punya kode?" di halaman login.`)) return;

    const { error } = await sb.auth.resetPasswordForEmail(user.email);
    alert(error
        ? "Gagal mengirim email: " + friendlyError(error)
        : `Kode reset password sudah dikirim ke ${user.email}.`);
}

async function adminDeleteUser(id) {
    const user = findUser(id);
    if (!user || user.role === "admin") return;
    if (!confirm(`Hapus akun ${user.email}?\n\nLogin, kategori pribadi, dan semua transaksinya ikut terhapus. Tindakan ini tidak bisa dibatalkan.`)) return;

    must(await sb.rpc("admin_delete_user", { target: id }));
    await reloadAll();
    showPage(currentPage);
}

// ----- Kelola Kategori (admin: semua kategori) -----

function renderAdminCategories() {
    const cats = db.categories();
    const users = db.users();
    const owner = c => c.user_id === null ? "Global (semua pengguna)" : (users.find(u => u.id === c.user_id)?.email || "Pengguna dihapus");

    $("pageContent").innerHTML = `
        <div class="page-heading"><div><h2>Kelola Kategori</h2><p>Kategori global tampil untuk semua pengguna.</p></div></div>
        <div class="panel form-panel">
            <h3>Tambah Kategori Global</h3>
            <form id="adminCategoryForm">
                <label for="adminCatName">Nama Kategori</label>
                <input id="adminCatName" required placeholder="Contoh: Pendidikan">
                <label for="adminCatType">Jenis</label>
                <select id="adminCatType">
                    <option value="pengeluaran">Pengeluaran</option>
                    <option value="pemasukan">Pemasukan</option>
                </select>
                <button class="btn" type="submit" style="margin-top:15px">+ Tambah</button>
            </form>
        </div>
        <div class="panel table-wrap">
            <h3>Semua Kategori</h3>
            <table>
                <thead><tr><th>Nama</th><th>Jenis</th><th>Pemilik</th><th>Aksi</th></tr></thead>
                <tbody>
                    ${cats.length ? cats.map(c => `
                        <tr>
                            <td>${escapeHTML(c.name)}</td>
                            <td><span class="badge ${c.type === "pemasukan" ? "badge-income" : "badge-expense"}">${c.type}</span></td>
                            <td>${escapeHTML(owner(c))}</td>
                            <td>
                                <button class="btn btn-light btn-small" data-action="edit-cat" data-id="${c.id}">Edit</button>
                                <button class="btn btn-danger btn-small" data-action="delete-cat" data-id="${c.id}">Hapus</button>
                            </td>
                        </tr>`).join("") : '<tr><td colspan="4" style="text-align:center">Belum ada kategori.</td></tr>'}
                </tbody>
            </table>
        </div>
    `;

    $("adminCategoryForm").addEventListener("submit", async e => {
        e.preventDefault();
        const name = $("adminCatName").value.trim();
        const type = $("adminCatType").value;
        if (!name) return;
        if (categoryNameExists(name, type, null)) {
            alert("Kategori global dengan nama dan jenis yang sama sudah ada.");
            return;
        }
        await insertRow("categories", { user_id: null, name, type });
        await reloadAll();
        renderAdminCategories();
    });
}

// ----- Hapus Data (transaksi pengguna) -----

function renderAdminDeleteData() {
    const users = db.users().filter(u => u.role !== "admin");
    const cats = db.categories();

    let txs = [...db.transactions()].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));
    if (adminTxFilter !== "all") txs = txs.filter(t => String(t.user_id) === adminTxFilter);

    const emailOf = id => db.users().find(u => u.id === id)?.email || "Pengguna dihapus";
    const catOf = id => cats.find(c => c.id === id)?.name || "Lainnya";

    $("pageContent").innerHTML = `
        <div class="page-heading">
            <div><h2>Hapus Data</h2><p>Hapus data transaksi milik pengguna.</p></div>
            ${adminTxFilter !== "all" && txs.length ? '<button class="btn btn-danger" data-action="admin-clear-user">Hapus Semua Data Pengguna Ini</button>' : ""}
        </div>
        <div class="report-filter">
            <div>
                <label for="adminUserFilter">Pengguna</label>
                <select id="adminUserFilter">
                    <option value="all">Semua pengguna</option>
                    ${users.map(u => `<option value="${u.id}" ${String(u.id) === adminTxFilter ? "selected" : ""}>${escapeHTML(u.email)}</option>`).join("")}
                </select>
            </div>
        </div>
        <div class="panel table-wrap">
            <table>
                <thead><tr><th>Tanggal</th><th>Pengguna</th><th>Catatan</th><th>Kategori</th><th>Jenis</th><th>Jumlah</th><th>Aksi</th></tr></thead>
                <tbody>
                    ${txs.length ? txs.map(t => `
                        <tr>
                            <td>${escapeHTML(t.transaction_date)}</td>
                            <td>${escapeHTML(emailOf(t.user_id))}</td>
                            <td>${escapeHTML(t.description)}</td>
                            <td>${escapeHTML(catOf(t.category_id))}</td>
                            <td><span class="badge ${t.type === "pemasukan" ? "badge-income" : "badge-expense"}">${t.type}</span></td>
                            <td class="${t.type === "pemasukan" ? "green-text" : "red-text"}">${money(t.amount)}</td>
                            <td><button class="btn btn-danger btn-small" data-action="admin-delete-tx" data-id="${t.id}">Hapus</button></td>
                        </tr>`).join("") : '<tr><td colspan="7" style="text-align:center">Tidak ada data transaksi.</td></tr>'}
                </tbody>
            </table>
        </div>
    `;

    $("adminUserFilter").addEventListener("change", e => {
        adminTxFilter = e.target.value;
        renderAdminDeleteData();
    });
}

async function adminDeleteTransaction(id) {
    if (!confirm("Hapus data transaksi ini?")) return;
    await deleteRows("transactions", "id", id);
    await reloadAll();
    renderAdminDeleteData();
}

async function adminClearUserData() {
    const uid = adminTxFilter;
    const user = findUser(uid);
    if (!user) return;
    if (!confirm(`Hapus SEMUA transaksi milik ${user.email}? Tindakan ini tidak bisa dibatalkan.`)) return;
    await deleteRows("transactions", "user_id", uid);
    await reloadAll();
    renderAdminDeleteData();
}

// =====================================
// EVENT KLIK (DELEGASI)
// =====================================
// Catatan: id sekarang berupa teks (UUID), jadi tidak lagi diubah dengan Number().

const ACTIONS = {
    "edit-tx": id => startEditTransaction(id),
    "delete-tx": id => deleteTransaction(id),
    "edit-cat": id => openEditCategory(id),
    "delete-cat": id => deleteCategory(id),
    "edit-user": id => openEditUser(id),
    "reset-user": id => openResetPassword(id),
    "delete-user": id => adminDeleteUser(id),
    "admin-delete-tx": id => adminDeleteTransaction(id),
    "admin-clear-user": () => adminClearUserData(),
    "quick-add": (id, el) => {
        editingId = null;
        txState.formOpen = true;
        txState.formType = el.dataset.type;
        txState.formCat = null;
        showPage("transaksi");
    },
    "tx-open-form": () => {
        editingId = null;
        txState.formOpen = true;
        txState.formCat = null;
        renderTransactionsPage();
    },
    "tx-close-form": () => {
        editingId = null;
        txState.formOpen = true;
        txState.formCat = null;
        renderTransactionsPage();
    },
    "tx-type": (id, el) => setTxFormType(el.dataset.type),
    "tx-cat": id => selectTxCategory(id),
    "tx-new-cat": () => openNewCategoryFromForm(),
    "tx-suggest": (id, el) => pickTxSuggestion(el),
    "tx-suggest-toggle": () => toggleSuggestMenu(),
    "tx-tab": (id, el) => {
        txState.tab = el.dataset.tab;
        txState.page = 1;
        renderTransactionsPage();
    },
    "tx-page": (id, el) => {
        txState.page = Number(el.dataset.pg);
        renderTransactionsPage();
    },
    "rp-tab": (id, el) => {
        rpState.tab = el.dataset.tab;
        rpState.page = 1;
        renderReport();
    },
    "rp-page": (id, el) => {
        rpState.page = Number(el.dataset.pg);
        renderReport();
    },
    "print": () => window.print(),
    "download-csv": () => downloadReportCSV(),
    "logout": () => handleLogout()
};

document.addEventListener("click", async function (e) {
    // Tutup menu rekomendasi jika klik di luar kolom deskripsi
    if (!e.target.closest("#descField")) closeSuggestMenu();

    // Ketuk titik grafik (untuk layar sentuh)
    const hit = e.target.closest(".lc-hit");
    if (hit) {
        showChartTip(hit);
        return;
    }

    const authTab = e.target.closest("[data-auth-tab]");
    if (authTab) {
        setAuthMode(authTab.dataset.authTab);
        return;
    }

    if (e.target.closest("#switchAuth")) {
        e.preventDefault();
        setAuthMode(authMode === "login" ? "register" : "login");
        return;
    }

    const nav = e.target.closest(".nav-link[data-page]");
    if (nav) {
        editingId = null;
        txState.formCat = null;
        // Admin: ambil data terbaru supaya melihat perubahan dari pengguna lain
        if (currentUser && currentUser.role === "admin") {
            try { await reloadAll(); } catch (err) { console.error(err); }
        }
        showPage(nav.dataset.page);
        return;
    }

    const go = e.target.closest("[data-go]");
    if (go) {
        e.preventDefault();
        editingId = null;
        showPage(go.dataset.go);
        return;
    }

    const actionEl = e.target.closest("[data-action]");
    if (!actionEl || !currentUser) return;
    const handler = ACTIONS[actionEl.dataset.action];
    if (handler) handler(actionEl.dataset.id, actionEl);
});

// =====================================
// INISIALISASI
// =====================================

// Tampilkan halaman login dulu, lalu pulihkan sesi jika masih ada (per tab)
$("authPage").hidden = false;
$("appPage").hidden = true;
setAuthMode("login");

if (!sb) {
    showAuthMessage(window.supabase
        ? "Isi SUPABASE_URL dan SUPABASE_ANON_KEY di bagian atas script.js terlebih dahulu."
        : "Library Supabase gagal dimuat. Periksa koneksi internet lalu muat ulang halaman.");
    $("authButton").disabled = true;
} else {
    sb.auth.onAuthStateChange((event) => {
        if (event === "PASSWORD_RECOVERY") {
            recoveryMode = true;
            currentUser = null;
            document.body.classList.remove("theme-admin");
            $("appPage").hidden = true;
            $("authPage").hidden = false;
            openForgotModal("update");
        } else if (event === "SIGNED_OUT" && currentUser) {
            // Sesi berakhir (mis. kedaluwarsa): kembali ke halaman login
            setTimeout(handleLogout, 0);
        }
    });

    (async () => {
        try {
            const { data: { session } } = await sb.auth.getSession();
            if (session && !recoveryMode) await startSession(session.user.id);
            if (URL_AUTH_ERROR) showAuthMessage("Link tidak valid atau sudah kedaluwarsa. Silakan minta link baru lewat \"Lupa sandi\".");
            if (window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
        } catch (err) {
            console.error("Gagal memulihkan sesi:", err);
        }
    })();
}
