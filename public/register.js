const registerForm = document.getElementById("registerForm");
const message = document.getElementById("message");

if (getAuth()?.user) {
  window.location.href = "/";
}

document.querySelectorAll(".auth-consent a").forEach((link) => {
  link.addEventListener("click", (event) => event.stopPropagation());
});

registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  message.textContent = "";

  const name = document.getElementById("name").value.trim();
  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;
  const phone = document.getElementById("phone").value.trim();
  const agreed = document.getElementById("agreeTerms").checked;

  if (!agreed) {
    message.classList.remove("success");
    message.textContent = "Setujui Syarat & Ketentuan serta Kebijakan Privasi untuk melanjutkan.";
    return;
  }
  if (phone.replace(/\D/g, "").length < 8) {
    message.classList.remove("success");
    message.textContent = "Nomor handphone tidak valid.";
    return;
  }

  try {
    const result = await apiFetch("/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password, phone }),
    });
    setAuth(result);
    message.classList.add("success");
    message.textContent = "Registrasi berhasil, mengarahkan ke beranda...";
    setTimeout(() => {
      window.location.href = "/";
    }, 800);
  } catch (error) {
    message.classList.remove("success");
    message.textContent = error.message;
  }
});

async function initGoogleAuth() {
  try {
    const res = await apiFetch("/settings/google-client-id");
    if (!res.clientId) return;

    window.handleGoogleCallback = async (response) => {
      message.textContent = "Memproses login Google...";
      try {
        const result = await apiFetch("/auth/google", {
          method: "POST",
          body: JSON.stringify({ credential: response.credential }),
        });
        setAuth(result);
        message.classList.add("success");
        message.textContent = "Login berhasil, mengarahkan ke beranda...";
        setTimeout(() => {
          window.location.href = "/";
        }, 800);
      } catch (error) {
        message.classList.remove("success");
        message.textContent = error.message;
      }
    };

    if (window.google?.accounts?.id) {
      google.accounts.id.initialize({
        client_id: res.clientId,
        callback: window.handleGoogleCallback
      });
      google.accounts.id.renderButton(
        document.getElementById("googleSignInBtn"),
        { theme: "outline", size: "large", text: "signup_with" }
      );
    } else {
      // If Google script hasn't loaded yet, wait for it
      window.onload = () => {
        google.accounts.id.initialize({
          client_id: res.clientId,
          callback: window.handleGoogleCallback
        });
        google.accounts.id.renderButton(
          document.getElementById("googleSignInBtn"),
          { theme: "outline", size: "large", text: "signup_with" }
        );
      };
    }
  } catch (err) {
    console.error("Gagal memuat konfigurasi Google", err);
  }
}

initGoogleAuth();
