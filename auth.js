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


