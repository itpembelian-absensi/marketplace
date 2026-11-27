let products = [];
let selectedIndices = new Set();
let shippingQuoteState = null;
let checkoutDestCoords = null;
let cachedCheckoutAddresses = [];
let shippingOptionsCache = [];
let taxSettingsCache = { mode: "none", percent: 0 };

const cartTableBody = document.getElementById("cartTableBody");
const cartSelectAll = document.getElementById("cartSelectAll");
const cartFooterCount = document.getElementById("cartFooterCount");
const cartFooterTotal = document.getElementById("cartFooterTotal");
const confirmOrderBtn = document.getElementById("confirmOrderBtn");
const checkoutSection = document.getElementById("checkoutSection");
const checkoutNameInput = document.getElementById("checkoutName");
const checkoutPhoneInput = document.getElementById("checkoutPhone");
const checkoutAddressInput = document.getElementById("checkoutAddress");
const checkoutPaymentMethodSelect = document.getElementById("checkoutPaymentMethod");
const checkoutShippingMethodSelect = document.getElementById("checkoutShippingMethod");
const checkoutQuoteShippingBtn = document.getElementById("checkoutQuoteShippingBtn");
const checkoutUseGpsBtn = document.getElementById("checkoutUseGpsBtn");
const checkoutShippingMessage = document.getElementById("checkoutShippingMessage");
const checkoutShippingSummary = document.getElementById("checkoutShippingSummary");
const checkoutAddressSelect = document.getElementById("checkoutAddressSelect");
const checkoutAddressHint = document.getElementById("checkoutAddressHint");
const checkoutAddressBlock = document.getElementById("checkoutAddressBlock");
const cartSubtotal = document.getElementById("cartSubtotal");
const cartTaxLine = document.getElementById("cartTaxLine");
const cartTaxFee = document.getElementById("cartTaxFee");
const cartShippingFee = document.getElementById("cartShippingFee");
const cartTotal = document.getElementById("cartTotal");
const checkoutButton = document.getElementById("checkoutButton");

function formatSku(line) {
  return `SJS-${String(line.id).padStart(5, "0")}`;
}

function formatCartRupiah(num) {
  const val = Math.max(0, Math.round(Number(num) || 0));
  return "Rp." + val.toLocaleString("id-ID");
}

function getCartLineSpec(line, product) {
  const size = line.selectedSize || "";
  const sub = line.subcategory || product?.subcategory || "";
  if (size && sub) return `${size} - ${sub}`;
  return size || sub || "Standar";
}

function getSelectedCart() {
  const cart = getCart();
  return cart.filter((_, index) => selectedIndices.has(index));
}

function syncSelectAllState() {
  const cart = getCart();
  if (!cartSelectAll) return;
  cartSelectAll.checked = cart.length > 0 && selectedIndices.size === cart.length;
  cartSelectAll.indeterminate =
    selectedIndices.size > 0 && selectedIndices.size < cart.length;
}

function updateFooterSummary() {
  const cart = getCart();
  const selected = getSelectedCart();
  const lineCount = selected.length;
  const total = getCartProductsSubtotal(cart, selectedIndices);

  if (cartFooterCount) cartFooterCount.textContent = String(lineCount);
  if (cartFooterTotal) cartFooterTotal.textContent = formatCartRupiah(total);
  if (confirmOrderBtn) confirmOrderBtn.disabled = lineCount === 0;

  const cartSummaryList = document.getElementById("cartSummaryList");
  if (cartSummaryList) {
    cartSummaryList.innerHTML = cart
      .map((line) => {
        const product = products.find((item) => item.id === Number(line.id));
        const unitPrice = getCartLineUnitPrice(line);
        const lineTotal = unitPrice * (line.qty || 1);
        const spec = getCartLineSpec(line, product);
        return `
          <div class="cart-summary-item-row">
            <div class="cart-summary-item-info">
              <span class="cart-summary-item-name">${line.name || "Produk"}</span>
              <span class="cart-summary-item-spec">${spec}</span>
            </div>
            <span class="cart-summary-item-price">${formatCartRupiah(lineTotal)}</span>
          </div>
        `;
      })
      .join("");
  }

  const cartSummaryTotal = document.getElementById("cartSummaryTotal");
  if (cartSummaryTotal) {
    cartSummaryTotal.textContent = formatCartRupiah(total);
  }

  if (checkoutSection && !checkoutSection.classList.contains("hidden")) {
    updateCheckoutTotalsDisplay();
  }
}

function computeCheckoutTax(subtotal) {
  const mode = taxSettingsCache?.mode || "none";
  const percent = Number(taxSettingsCache?.percent) || 0;
  const amountBase = Math.max(0, Math.round(Number(subtotal) || 0));
  if (mode === "exclude" && percent > 0) {
    const amount = Math.round(amountBase * (percent / 100));
    return {
      mode,
      percent,
      amount,
      addedToTotal: amount,
      label: `PPN ${percent}% (exclude)`,
    };
  }
  if (mode === "include" && percent > 0) {
    const dpp = Math.round(amountBase / (1 + percent / 100));
    const amount = Math.max(0, amountBase - dpp);
    return {
      mode,
      percent,
      amount,
      addedToTotal: 0,
      label: `PPN ${percent}% (include)`,
    };
  }
  return { mode: "none", percent: 0, amount: 0, addedToTotal: 0, label: "Pajak (No Tax)" };
}

function updateCheckoutTotalsDisplay() {
  const cart = getCart();
  const subtotal = getCartProductsSubtotal(cart, selectedIndices);
  const shippingFee = shippingQuoteState?.fee ?? 0;
  const tax = computeCheckoutTax(subtotal);
  if (cartSubtotal) cartSubtotal.textContent = formatRupiah(subtotal);
  if (cartTaxLine) {
    cartTaxLine.classList.remove("hidden");
    const labelEl = cartTaxLine.querySelector("[data-tax-label]");
    if (labelEl) labelEl.textContent = tax.label;
    if (cartTaxFee) {
      if (tax.mode === "none") cartTaxFee.textContent = "—";
      else if (tax.mode === "include") cartTaxFee.textContent = `termasuk ${formatRupiah(tax.amount)}`;
      else cartTaxFee.textContent = formatRupiah(tax.amount);
    }
  }
  if (cartShippingFee) {
    cartShippingFee.textContent = shippingQuoteState ? formatRupiah(shippingFee) : "—";
  }
  if (cartTotal) {
    cartTotal.textContent = formatRupiah(
      subtotal + (shippingQuoteState ? shippingFee : 0) + tax.addedToTotal
    );
  }
}

function setCartEmptyLayout(isEmpty) {
  document.body.classList.toggle("cart-is-empty", isEmpty);
  const cartPageTitle = document.getElementById("cartPageTitle");
  if (cartPageTitle) {
    cartPageTitle.textContent = isEmpty ? "Keranjang" : "Keranjang belanja Anda";
  }
  const cartItemsHeader = document.getElementById("cartItemsHeader");
  if (cartItemsHeader) {
    cartItemsHeader.style.display = isEmpty ? "none" : "";
  }
  const cartSummaryColumn = document.getElementById("cartSummaryColumn");
  if (cartSummaryColumn) {
    cartSummaryColumn.style.display = isEmpty ? "none" : "";
  }
  document.getElementById("cartCheckoutFooter")?.classList.add("hidden");
  document.getElementById("cartEmptyFooter")?.classList.remove("hidden");
}

function renderCartTable() {
  const cart = getCart();
  refreshHeaderCartBadge();
  setCartEmptyLayout(!cart.length);

  if (!cart.length) {
    selectedIndices = new Set();
    if (cartTableBody) {
      cartTableBody.innerHTML = `
        <div class="cart-empty-wrap">
          <div class="cart-empty-art" aria-hidden="true">
            <img src="/cart-empty-art.png" alt="Keranjang Anda masih kosong" class="cart-empty-img" />
          </div>
          <h2>Keranjang Anda masih kosong</h2>
          <p>Temukan material yang Anda butuhkan dan tambahkan ke keranjang untuk melanjutkan belanja</p>
          <a href="/shop.html" class="cart-empty-cta">JELAJAHI PRODUK</a>
        </div>
      `;
    }
    updateFooterSummary();
    syncSelectAllState();
    return;
  }

  // Ensure all items are selected for checkout
  selectedIndices = new Set(cart.map((_, index) => index));

  if (cartTableBody) {
    cartTableBody.innerHTML = cart
      .map((line, index) => {
        const product = products.find((item) => item.id === Number(line.id));
        const unitPrice = getCartLineUnitPrice(line);
        const lineTotal = unitPrice * (line.qty || 1);
        let imageSrc = line.image || product?.image;
        if (!imageSrc || imageSrc.includes("logo-sjs")) {
          const nm = (line.name || "").toLowerCase();
          if (nm.includes("hmr")) imageSrc = "/cart-item-hmr.jpeg";
          else imageSrc = "/cart-item-plywood.jpeg";
        }
        const spec = getCartLineSpec(line, product);

        return `
          <article class="cart-item-card" data-line-index="${index}">
            <div class="cart-item-thumb">
              <img src="${imageSrc}" alt="${line.name || "Produk"}" />
            </div>
            <div class="cart-item-info">
              <h3 class="cart-item-name"><a href="/product.html?id=${line.id}">${line.name || "Produk"}</a></h3>
              <span class="cart-item-spec">${spec}</span>
              <span class="cart-item-price">${formatCartRupiah(unitPrice)}</span>
            </div>
            <div class="cart-item-qty-col">
              <div class="cart-qty-pill">
                <button type="button" class="cart-qty-btn cart-qty-minus" data-line-index="${index}" aria-label="Kurang">−</button>
                <span class="cart-qty-val">${line.qty || 1}</span>
                <button type="button" class="cart-qty-btn cart-qty-plus" data-line-index="${index}" aria-label="Tambah">+</button>
              </div>
            </div>
            <div class="cart-item-subtotal-col">
              <span class="cart-item-subtotal">${formatCartRupiah(lineTotal)}</span>
            </div>
            <button type="button" class="cart-item-remove-btn cart-row-remove" data-line-index="${index}" aria-label="Hapus produk">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          </article>
        `;
      })
      .join("");
  }

  updateFooterSummary();
  syncSelectAllState();
}

async function loadProductsForCart() {
  try {
    const isDemo = new URLSearchParams(window.location.search).has("demo") || new URLSearchParams(window.location.search).has("preview");
    if (isDemo && !getCart().length) {
      setCart([
        { id: 83, name: "Plywood - Albasia", selectedSize: "20 mm", subcategory: "HOKI", price: 200000, qty: 1, image: "/cart-item-plywood.jpeg" },
        { id: 84, name: "Plywood - Albasia", selectedSize: "16 mm", subcategory: "HOKI", price: 200000, qty: 3, image: "/cart-item-plywood.jpeg" },
        { id: 48, name: "HMR Board", selectedSize: "9 mm", subcategory: "SPF", price: 500000, qty: 5, image: "/cart-item-hmr.jpeg" },
      ]);
    }
  } catch {}

  try {
    const productData = await apiFetch("/products");
    products = Array.isArray(productData) ? productData : [];
  } catch {
    products = [];
  }
  renderCartTable();
}


function applyCheckoutAddress(addr) {
  if (!addr) return;
  if (checkoutNameInput) checkoutNameInput.value = addr.recipientName || "";
  if (checkoutPhoneInput) checkoutPhoneInput.value = addr.phone || "";
  if (checkoutAddressInput) checkoutAddressInput.value = addr.address || "";
  if (addr.lat != null && addr.lng != null && Number.isFinite(Number(addr.lat)) && Number.isFinite(Number(addr.lng))) {
    checkoutDestCoords = { lat: Number(addr.lat), lng: Number(addr.lng) };
  } else {
    checkoutDestCoords = null;
  }
  clearShippingQuote();
}

function fillCheckoutAddressSelect(addresses) {
  if (!checkoutAddressSelect) return;
  cachedCheckoutAddresses = Array.isArray(addresses) ? addresses : [];
  if (!getToken()) {
    checkoutAddressSelect.innerHTML = '<option value="manual">Isi alamat manual</option>';
    checkoutAddressSelect.value = "manual";
    if (checkoutAddressBlock) checkoutAddressBlock.classList.add("hidden");
    return;
  }
  if (checkoutAddressBlock) checkoutAddressBlock.classList.remove("hidden");
  if (!cachedCheckoutAddresses.length) {
    checkoutAddressSelect.innerHTML = '<option value="manual">+ Alamat lain (ketik manual)</option>';
    checkoutAddressSelect.value = "manual";
    if (checkoutAddressHint) {
      checkoutAddressHint.classList.remove("hidden");
      checkoutAddressHint.innerHTML =
        'Belum ada alamat. <a href="/addresses.html?action=new">Tambah di Master Alamat</a>.';
    }
    return;
  }
  if (checkoutAddressHint) checkoutAddressHint.classList.add("hidden");
  const options = cachedCheckoutAddresses
    .map((addr) => {
      const label = addr.label ? `${addr.label} — ` : "";
      const def = addr.isDefault ? " (Default)" : "";
      return `<option value="${addr.id}">${label}${addr.recipientName}${def}</option>`;
    })
    .join("");
  checkoutAddressSelect.innerHTML =
    options + '<option value="manual">+ Alamat lain (ketik manual)</option>';
  const defaultAddr = cachedCheckoutAddresses.find((a) => a.isDefault) || cachedCheckoutAddresses[0];
  checkoutAddressSelect.value = String(defaultAddr.id);
  applyCheckoutAddress(defaultAddr);
}

async function loadCheckoutAddresses() {
  if (!checkoutAddressSelect || !getToken()) {
    fillCheckoutAddressSelect([]);
    return;
  }
  try {
    const addresses = await apiFetch("/addresses");
    fillCheckoutAddressSelect(addresses);
  } catch {
    fillCheckoutAddressSelect([]);
  }
}

function handleCheckoutAddressSelectChange() {
  const val = checkoutAddressSelect?.value;
  if (!val || val === "manual") {
    checkoutDestCoords = null;
    clearShippingQuote();
    return;
  }
  const addr = cachedCheckoutAddresses.find((a) => String(a.id) === String(val));
  if (addr) applyCheckoutAddress(addr);
}

function clearShippingQuote() {
  shippingQuoteState = null;
  if (checkoutShippingMessage) {
    checkoutShippingMessage.textContent = "";
    checkoutShippingMessage.classList.remove("success");
  }
  if (checkoutShippingSummary) {
    checkoutShippingSummary.textContent = "";
    checkoutShippingSummary.classList.add("empty-state");
  }
  updateCheckoutTotalsDisplay();
  updateShippingActionButtons();
  if (isNoChargeShipping()) applyNoChargeShippingQuote();
}

function isGpsQuoteRequired(method = checkoutShippingMethodSelect?.value) {
  const key = String(method || "");
  if (!key || key === "pickup") return false;
  const opt = shippingOptionsCache.find((o) => o.id === key);
  if (!opt) return false;
  return opt.requireGpsQuote === true;
}

function isNoChargeShipping(method = checkoutShippingMethodSelect?.value) {
  const key = String(method || "");
  if (!key) return false;
  return !isGpsQuoteRequired(key);
}

function applyNoChargeShippingQuote() {
  const method = checkoutShippingMethodSelect?.value || "pickup";
  const opt = shippingOptionsCache.find((o) => o.id === method);
  const label = opt?.label || "Ambil sendiri";
  const fee = Number(opt?.autoFee) || 0;
  const included = fee === 0;
  shippingQuoteState = {
    method,
    fee,
    label,
    estimated: false,
    note: included ? "Harga sudah termasuk ongkir" : "Tarif flat (GPS & hitung ongkir dimatikan)",
    distanceKm: null,
  };
  if (checkoutShippingMessage) {
    checkoutShippingMessage.classList.add("success");
    checkoutShippingMessage.textContent = included
      ? "Tidak dikenakan ongkir — harga produk sudah termasuk."
      : `Ongkir ${formatRupiah(fee)} (tarif flat, tanpa GPS).`;
  }
  if (checkoutShippingSummary) {
    checkoutShippingSummary.classList.remove("empty-state");
    checkoutShippingSummary.textContent = included
      ? `${label}: ${formatRupiah(0)} — harga sudah termasuk ongkir`
      : `${label}: ${formatRupiah(fee)} — tarif flat`;
  }
  updateCheckoutTotalsDisplay();
  updateShippingActionButtons();
}

function updateShippingActionButtons() {
  const show = isGpsQuoteRequired();
  const actions = document.getElementById("checkoutShippingActions");
  if (actions) {
    actions.classList.toggle("hidden", !show);
    if (show) actions.removeAttribute("hidden");
    else actions.setAttribute("hidden", "");
  }
  if (checkoutQuoteShippingBtn) {
    checkoutQuoteShippingBtn.disabled = !show;
    checkoutQuoteShippingBtn.hidden = !show;
  }
  if (checkoutUseGpsBtn) {
    checkoutUseGpsBtn.disabled = !show;
    checkoutUseGpsBtn.hidden = !show;
  }
}

async function loadShippingOptions() {
  if (!checkoutShippingMethodSelect) return;
  const pickupOption = {
    id: "pickup",
    label: "Ambil sendiri",
    description: "Ambil di gudang / toko, tanpa ongkir",
    requiresQuote: false,
    requireGpsQuote: false,
    autoFee: 0,
  };
  try {
    const data = await apiFetch("/shipping/options");
    const options = Array.isArray(data?.options) ? data.options : [];
    shippingOptionsCache = options.some((opt) => opt.id === "pickup")
      ? options
      : [pickupOption, ...options];
    checkoutShippingMethodSelect.innerHTML =
      '<option value="">— Pilih jasa kirim —</option>' +
      shippingOptionsCache.map((opt) => `<option value="${opt.id}">${opt.label}</option>`).join("");
    updateShippingActionButtons();
  } catch {
    shippingOptionsCache = [pickupOption];
    checkoutShippingMethodSelect.innerHTML = `
      <option value="">— Pilih jasa kirim —</option>
      <option value="pickup">Ambil sendiri</option>
      <option value="store">Kirim mobil toko</option>
    `;
    updateShippingActionButtons();
  }
}

async function handleQuoteShipping() {
  if (!checkoutShippingMethodSelect) return;
  const method = checkoutShippingMethodSelect.value;
  const address = checkoutAddressInput?.value.trim() || "";
  if (!method) {
    alert("Pilih jasa kirim terlebih dahulu.");
    return;
  }
  const selectedOption = shippingOptionsCache.find((opt) => opt.id === method);
  if (isNoChargeShipping(method)) {
    applyNoChargeShippingQuote();
    return;
  }
  const needsDestination = selectedOption
    ? Boolean(selectedOption.quoteNeedsDestination || selectedOption.distanceBased)
    : method !== "store" && method !== "pickup";
  if (needsDestination && !address && !checkoutDestCoords) {
    alert("Isi alamat pengiriman atau gunakan GPS.");
    return;
  }

  if (checkoutShippingMessage) checkoutShippingMessage.textContent = "Menghitung ongkir...";
  if (checkoutQuoteShippingBtn) checkoutQuoteShippingBtn.disabled = true;

  try {
    const cart = getCart();
    const quote = await apiFetch("/shipping/quote", {
      method: "POST",
      body: JSON.stringify({
        method,
        address,
        destLat: checkoutDestCoords?.lat,
        destLng: checkoutDestCoords?.lng,
        productsSubtotal: getCartProductsSubtotal(cart, selectedIndices),
      }),
    });
    shippingQuoteState = {
      method,
      fee: Number(quote.fee) || 0,
      label: quote.label || method,
      estimated: Boolean(quote.estimated),
      note: quote.note || "",
      distanceKm: quote.distanceKm ?? null,
    };
    if (checkoutShippingMessage) {
      checkoutShippingMessage.classList.add("success");
      checkoutShippingMessage.textContent = quote.estimated
        ? "Estimasi ongkir (bukan tarif final mitra)."
        : "Ongkir berhasil dihitung.";
    }
    if (checkoutShippingSummary) {
      checkoutShippingSummary.classList.remove("empty-state");
      const estTag = quote.estimated ? " (estimasi)" : "";
      const distanceTag =
        quote.distanceKm != null ? ` · ${Number(quote.distanceKm).toFixed(1)} km` : "";
      checkoutShippingSummary.textContent = `${quote.label}${estTag}: ${formatRupiah(quote.fee)}${distanceTag}${quote.note ? ` — ${quote.note}` : ""}`;
    }
    updateCheckoutTotalsDisplay();
  } catch (error) {
    clearShippingQuote();
    if (checkoutShippingMessage) {
      checkoutShippingMessage.classList.remove("success");
      checkoutShippingMessage.textContent = error.message;
    }
  } finally {
    if (checkoutQuoteShippingBtn) checkoutQuoteShippingBtn.disabled = false;
  }
}

function handleUseGps() {
  if (isNoChargeShipping()) return;
  if (!navigator.geolocation) {
    alert("Browser tidak mendukung GPS.");
    return;
  }
  checkoutUseGpsBtn.disabled = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      checkoutDestCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      clearShippingQuote();
      if (checkoutShippingMessage) {
        checkoutShippingMessage.classList.add("success");
        checkoutShippingMessage.textContent = `Koordinat GPS: ${checkoutDestCoords.lat.toFixed(5)}, ${checkoutDestCoords.lng.toFixed(5)}`;
      }
      checkoutUseGpsBtn.disabled = false;
    },
    () => {
      alert("Gagal mengambil lokasi GPS. Izinkan akses lokasi di browser.");
      checkoutUseGpsBtn.disabled = false;
    },
    { enableHighAccuracy: true, timeout: 15000 }
  );
}

function getCheckoutItemsFromSelection() {
  const cart = getCart();
  return cart
    .map((line, index) => ({ line, index }))
    .filter(({ index }) => selectedIndices.has(index))
    .map(({ line }) => ({
      id: Number(line.id),
      size: String(line.selectedSize || "").trim(),
      qty: resolveCartQty(line),
    }));
}

async function handleCheckout() {
  const cart = getCart();
  const selected = getSelectedCart();
  if (!selected.length) {
    alert("Pilih minimal satu produk untuk checkout.");
    return;
  }

  if (!getToken()) {
    alert("Silakan login dulu untuk checkout.");
    window.location.href = "/login.html?redirect=/cart.html";
    return;
  }

  try {
    const customerName = checkoutNameInput?.value.trim() || "";
    const customerPhone = checkoutPhoneInput?.value.trim() || "";
    const customerAddress = checkoutAddressInput?.value.trim() || "";
    const paymentMethod = checkoutPaymentMethodSelect?.value || "";
    const shippingMethod = checkoutShippingMethodSelect?.value || "";
    if (!customerName || !customerPhone || !customerAddress || !paymentMethod) {
      alert("Lengkapi nama, telepon, alamat, dan metode pembayaran.");
      return;
    }
    if (!shippingMethod || !shippingQuoteState || shippingQuoteState.method !== shippingMethod) {
      alert("Pilih jasa kirim dan klik Hitung ongkir terlebih dahulu.");
      return;
    }

    const checkoutItems = getCheckoutItemsFromSelection();
    const totalQty = checkoutItems.reduce((sum, item) => sum + item.qty, 0);
    const confirmLines = checkoutItems
      .map((item) => {
        const line = cart.find(
          (c, idx) =>
            selectedIndices.has(idx) &&
            Number(c.id) === item.id &&
            String(c.selectedSize || "").trim() === item.size
        );
        const label = line?.name || `Produk #${item.id}`;
        const sizeLabel = item.size ? ` (${item.size})` : "";
        return `• ${label}${sizeLabel}: ${item.qty} item`;
      })
      .join("\n");
    const subtotal = getCartProductsSubtotal(cart, selectedIndices);
    const tax = computeCheckoutTax(subtotal);
    const taxLine =
      tax.mode === "none"
        ? `\nPajak (No Tax): —`
        : `\n${tax.label}: ${tax.mode === "include" ? "termasuk " : ""}${formatRupiah(tax.amount)}`;
    const confirmed = window.confirm(
      `Konfirmasi pesanan (${totalQty} item):\n\n${confirmLines}\n\nSubtotal: ${formatRupiah(subtotal)}${taxLine}\nOngkir (${shippingQuoteState.label}): ${formatRupiah(shippingQuoteState.fee)}\nTotal: ${formatRupiah(subtotal + shippingQuoteState.fee + tax.addedToTotal)}\n\nLanjutkan pembayaran?`
    );
    if (!confirmed) return;

    const result = await apiFetch("/checkout", {
      method: "POST",
      body: JSON.stringify({
        items: checkoutItems,
        customerName,
        customerPhone,
        customerAddress,
        paymentMethod,
        shippingMethod,
        shippingFee: shippingQuoteState.fee,
        destLat: checkoutDestCoords?.lat,
        destLng: checkoutDestCoords?.lng,
      }),
    });

    const remaining = cart.filter((_, index) => !selectedIndices.has(index));
    setCart(remaining);
    clearShippingQuote();
    checkoutDestCoords = null;
    if (checkoutShippingMethodSelect) checkoutShippingMethodSelect.value = "";
    if (checkoutNameInput) checkoutNameInput.value = "";
    if (checkoutSection) checkoutSection.classList.add("hidden");

    if (result.pointsEarned && result.pointsEarned > 0) {
      alert(`Pesanan berhasil dibuat. Anda mendapatkan ${result.pointsEarned} poin loyalitas. Selesaikan pembayaran agar invoice menjadi lunas.`);
    }
    window.location.href = `/invoice.html?id=${result.orderId}`;
  } catch (error) {
    alert(error.message);
  }
}

function handleConfirmOrder() {
  if (!getSelectedCart().length) {
    alert("Pilih minimal satu produk.");
    return;
  }
  if (!getToken()) {
    alert("Silakan login dulu untuk melanjutkan pesanan.");
    window.location.href = "/login.html?redirect=/cart.html";
    return;
  }
  if (checkoutSection) {
    checkoutSection.classList.remove("hidden");
    updateCheckoutTotalsDisplay();
    checkoutSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  loadCheckoutAddresses();
}

function handleCartTableClick(event) {
  const target = event.target;

  const removeBtn = target.closest(".cart-row-remove");
  if (removeBtn) {
    const index = Number(removeBtn.dataset.lineIndex);
    removeFromCart(index);
    renderCartTable();
    return;
  }

  const minusBtn = target.closest(".cart-qty-minus");
  if (minusBtn) {
    const index = Number(minusBtn.dataset.lineIndex);
    const cart = getCart();
    const line = cart[index];
    if (line) {
      if ((line.qty || 1) > 1) {
        updateCartLineQty(index, (line.qty || 1) - 1);
      } else {
        removeFromCart(index);
      }
    }
    renderCartTable();
    return;
  }

  const plusBtn = target.closest(".cart-qty-plus");
  if (plusBtn) {
    const index = Number(plusBtn.dataset.lineIndex);
    const cart = getCart();
    const line = cart[index];
    if (!line) return;
    const product = products.find((item) => item.id === Number(line.id));
    const availableStock = getCartLineAvailableStock(line, product);
    if ((line.qty || 1) >= availableStock) {
      alert(`Stok maksimum untuk item ini: ${availableStock}`);
      return;
    }
    updateCartLineQty(index, (line.qty || 1) + 1);
    renderCartTable();
    return;
  }

  const check = target.closest(".cart-item-check");
  if (check) {
    const index = Number(check.dataset.lineIndex);
    if (check.checked) selectedIndices.add(index);
    else selectedIndices.delete(index);
    updateFooterSummary();
    syncSelectAllState();
  }
}

function handleCartQtyChange(event) {
  const target = event.target;
  if (!target.classList.contains("cart-qty-input")) return;
  const index = Number(target.dataset.lineIndex);
  const cart = getCart();
  const line = cart[index];
  if (!line) return;

  let newQty = parseInt(target.value, 10) || 1;
  const product = products.find((item) => item.id === Number(line.id));
  const availableStock = getCartLineAvailableStock(line, product);
  if (newQty > availableStock) {
    alert(`Stok maksimum untuk item ini: ${availableStock}`);
    newQty = availableStock;
  }
  if (newQty < 1) newQty = 1;
  updateCartLineQty(index, newQty);
  renderCartTable();
}

if (cartSelectAll) {
  cartSelectAll.addEventListener("change", () => {
    const cart = getCart();
    if (cartSelectAll.checked) {
      cart.forEach((_, index) => selectedIndices.add(index));
    } else {
      selectedIndices.clear();
    }
    renderCartTable();
  });
}

if (cartTableBody) {
  cartTableBody.addEventListener("click", handleCartTableClick);
  cartTableBody.addEventListener("change", handleCartQtyChange);
}

if (confirmOrderBtn) confirmOrderBtn.addEventListener("click", handleConfirmOrder);
if (checkoutButton) checkoutButton.addEventListener("click", handleCheckout);
if (checkoutQuoteShippingBtn) checkoutQuoteShippingBtn.addEventListener("click", handleQuoteShipping);
if (checkoutUseGpsBtn) checkoutUseGpsBtn.addEventListener("click", handleUseGps);
if (checkoutShippingMethodSelect) {
  checkoutShippingMethodSelect.addEventListener("change", clearShippingQuote);
}
if (checkoutAddressInput) {
  checkoutAddressInput.addEventListener("input", () => {
    checkoutDestCoords = null;
    clearShippingQuote();
    if (checkoutAddressSelect && checkoutAddressSelect.value !== "manual") {
      checkoutAddressSelect.value = "manual";
    }
  });
}
if (checkoutAddressSelect) {
  checkoutAddressSelect.addEventListener("change", handleCheckoutAddressSelectChange);
}

window.addEventListener("pageshow", () => {
  loadProductsForCart();
});

renderUserArea();
loadShippingOptions();
loadProductsForCart();
(async () => {
  try {
    const settings = await loadSettings({ fresh: true });
    taxSettingsCache = {
      mode: settings?.tax?.mode || "none",
      percent: Number(settings?.tax?.percent) || 0,
    };
    updateCheckoutTotalsDisplay();
  } catch {
    taxSettingsCache = { mode: "none", percent: 0 };
    updateCheckoutTotalsDisplay();
  }
})();
