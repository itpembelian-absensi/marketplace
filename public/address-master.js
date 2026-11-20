const addressList = document.getElementById("addressList");
const addressFormPanel = document.getElementById("addressFormPanel");
const addressForm = document.getElementById("addressForm");
const addressFormTitle = document.getElementById("addressFormTitle");
const addressMessage = document.getElementById("addressMessage");
const addressLabelInput = document.getElementById("addressLabel");
const addressRecipientInput = document.getElementById("addressRecipient");
const addressPhoneInput = document.getElementById("addressPhone");
const addressTextInput = document.getElementById("addressText");
const addressLatInput = document.getElementById("addressLat");
const addressLngInput = document.getElementById("addressLng");
const addressDefaultInput = document.getElementById("addressDefault");
const addressSubmitBtn = document.getElementById("addressSubmitBtn");
const addressCancelBtn = document.getElementById("addressCancelBtn");
const addressDeleteBtn = document.getElementById("addressDeleteBtn");
const addressGpsBtn = document.getElementById("addressGpsBtn");

let editingAddressId = null;
let allAddresses = [];

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setAddressMessage(text, isSuccess = false) {
  if (!addressMessage) return;
  addressMessage.textContent = text || "";
  addressMessage.className = "message " + (isSuccess ? "success" : "");
  if (text) addressMessage.classList.remove("hidden");
  else addressMessage.classList.add("hidden");
}

function showAddressForm(show = true) {
  if (addressFormPanel) addressFormPanel.classList.toggle("hidden", !show);
  if (show) addressFormPanel?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function resetAddressForm() {
  editingAddressId = null;
  if (addressForm) addressForm.reset();
  if (addressFormTitle) addressFormTitle.textContent = "Tambah Alamat";
  if (addressSubmitBtn) addressSubmitBtn.textContent = "SIMPAN ALAMAT";
  if (addressDeleteBtn) addressDeleteBtn.classList.add("hidden");
}

function fillAddressForm(addr) {
  editingAddressId = addr.id;
  if (addressFormTitle) addressFormTitle.textContent = "Edit Alamat";
  if (addressLabelInput) addressLabelInput.value = addr.label || "";
  if (addressRecipientInput) addressRecipientInput.value = addr.recipientName || "";
  if (addressPhoneInput) addressPhoneInput.value = addr.phone || "";
  if (addressTextInput) addressTextInput.value = addr.address || "";
  if (addressLatInput) addressLatInput.value = addr.lat != null ? addr.lat : "";
  if (addressLngInput) addressLngInput.value = addr.lng != null ? addr.lng : "";
  if (addressDefaultInput) addressDefaultInput.checked = Boolean(addr.isDefault);
  if (addressSubmitBtn) addressSubmitBtn.textContent = "SIMPAN ALAMAT";
  if (addressDeleteBtn) addressDeleteBtn.classList.remove("hidden");
  showAddressForm(true);
}

function addressRow(kicker, text, action, id, buttonLabel) {
  const idAttr = id ? ` data-id="${id}"` : "";
  return `
    <div class="ship-address-row">
      <div>
        <p class="ship-address-kicker">${kicker}</p>
        <p class="ship-address-text">${text}</p>
      </div>
      <button type="button" class="ship-address-edit" data-action="${action}"${idAttr}>${buttonLabel}</button>
    </div>`;
}

function renderAddressList() {
  if (!addressList) return;
  if (!allAddresses.length) {
    addressList.innerHTML = `
      <div class="ship-address-row">
        <div>
          <p class="ship-address-kicker">Alamat</p>
          <p class="ship-address-text">Belum ada alamat.</p>
        </div>
      </div>`;
    return;
  }
  addressList.innerHTML = allAddresses
    .map((addr) => {
      const kicker = `${escapeHtml(addr.label || "Alamat")}${addr.isDefault ? " · Utama" : ""}`;
      const who = [addr.recipientName, addr.phone].filter(Boolean).join(" · ");
      const text = `${escapeHtml(addr.address)}${
        who ? `<span class="ship-address-meta">${escapeHtml(who)}</span>` : ""
      }`;
      return addressRow(kicker, text, "edit", addr.id, "EDIT ALAMAT");
    })
    .join("");
}

async function loadUserAddresses() {
  if (!getToken()) {
    window.location.href = "/login.html?next=/addresses.html";
    return [];
  }
  try {
    allAddresses = await apiFetch("/addresses");
    if (!Array.isArray(allAddresses)) allAddresses = [];
    renderAddressList();
    return allAddresses;
  } catch (error) {
    if (addressList) {
      addressList.innerHTML = `<p class="ship-address-text">${escapeHtml(error.message)}</p>`;
    }
    return [];
  }
}

function guardAddressMasterPage() {
  if (!getToken()) {
    window.location.href = "/login.html?next=/addresses.html";
    return false;
  }
  return true;
}

if (addressCancelBtn) {
  addressCancelBtn.addEventListener("click", () => {
    resetAddressForm();
    showAddressForm(false);
    setAddressMessage("");
  });
}

if (addressGpsBtn) {
  addressGpsBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      alert("Browser tidak mendukung GPS.");
      return;
    }
    addressGpsBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (addressLatInput) addressLatInput.value = pos.coords.latitude.toFixed(6);
        if (addressLngInput) addressLngInput.value = pos.coords.longitude.toFixed(6);
        addressGpsBtn.disabled = false;
        setAddressMessage("Koordinat GPS diisi.", true);
      },
      () => {
        alert("Gagal mengambil GPS.");
        addressGpsBtn.disabled = false;
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  });
}

if (addressForm) {
  addressForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      label: addressLabelInput?.value?.trim() || "",
      recipientName: addressRecipientInput?.value?.trim() || "",
      phone: addressPhoneInput?.value?.trim() || "",
      address: addressTextInput?.value?.trim() || "",
      lat: addressLatInput?.value?.trim() || null,
      lng: addressLngInput?.value?.trim() || null,
      isDefault: addressDefaultInput?.checked || false,
    };
    try {
      if (editingAddressId) {
        await apiFetch(`/addresses/${editingAddressId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setAddressMessage("Alamat berhasil diperbarui.", true);
      } else {
        await apiFetch("/addresses", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setAddressMessage("Alamat berhasil ditambahkan.", true);
      }
      resetAddressForm();
      showAddressForm(false);
      await loadUserAddresses();
    } catch (error) {
      setAddressMessage(error.message);
    }
  });
}

async function deleteEditingAddress() {
  if (!editingAddressId) return;
  if (!window.confirm("Hapus alamat ini?")) return;
  try {
    await apiFetch(`/addresses/${editingAddressId}`, { method: "DELETE" });
    setAddressMessage("Alamat dihapus.", true);
    resetAddressForm();
    showAddressForm(false);
    await loadUserAddresses();
  } catch (error) {
    setAddressMessage(error.message);
  }
}

if (addressDeleteBtn) {
  addressDeleteBtn.addEventListener("click", deleteEditingAddress);
}

document.getElementById("addressAddBtn")?.addEventListener("click", () => {
  resetAddressForm();
  showAddressForm(true);
  addressRecipientInput?.focus();
});

if (addressList) {
  addressList.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "create") {
      resetAddressForm();
      showAddressForm(true);
      addressRecipientInput?.focus();
      return;
    }
    if (action === "edit") {
      const id = Number(btn.dataset.id);
      const addr = allAddresses.find((item) => item.id === id);
      if (addr) fillAddressForm(addr);
    }
  });
}

window.loadUserAddresses = loadUserAddresses;

if (guardAddressMasterPage()) {
  const params = new URLSearchParams(window.location.search);
  if (params.get("action") === "new") {
    resetAddressForm();
    showAddressForm(true);
  }
  loadUserAddresses();
}
