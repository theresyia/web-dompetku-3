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
        try {
            await insertRow("categories", { user_id: null, name, type });
            await reloadAll();
            renderAdminCategories();
        } catch (err) {
            alert("Gagal menambah kategori: " + friendlyError(err));
        }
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

