require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const sqlite3 = require("sqlite3").verbose();
const multer = require("multer");
const { OAuth2Client } = require("google-auth-library");
const {
  mergeMailSettings,
  isMailConfigured,
  publicMailSettings,
  sendMail,
} = require("./lib/mail");

const googleClient = new OAuth2Client();
const {
  DEFAULT_SHIPPING_SETTINGS,
  mergeShippingSettings,
  getShippingOptions,
  calculateShippingQuote,
  getShippingProviderStatus,
  testShippingProvider,
  resolveLocationFromText,
} = require("./lib/shipping");
const { ensurePictureDirs, isValidFolder, processUpload } = require("./lib/media");
const { handleWebhook, sendFonnteMessage } = require("./lib/whatsapp-bot");
const { answerCustomerQuestion } = require("./lib/cs-ai");
const { applyIncomingDatabase, streamBackup, restoreFromZip } = require("./lib/backup");
const { normalizeTaxSettings, computeTax } = require("./lib/tax");
const { normalizeLayananPage } = require("./lib/layanan-page");

function normalizeCatalogThumbItem(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const mode = source.mode === "manual" ? "manual" : "auto";
  return {
    mode,
    imageUrl: mode === "manual" ? String(source.imageUrl || "").trim().slice(0, 300) : "",
  };
}

function normalizeCatalogThumbs(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const categories = {};
  Object.entries(source.categories || {}).forEach(([id, item]) => {
    if (!/^\d+$/.test(String(id))) return;
    categories[String(id)] = normalizeCatalogThumbItem(item);
  });
  return { all: normalizeCatalogThumbItem(source.all), categories };
}
const {
  normalizePaymentTimeout,
  formatDurationId,
  computePaymentDueAt,
  shouldAutoCancelPayment,
} = require("./lib/payment-timeout");
const {
  normalizeShipmentStatus,
  mapShipmentFields,
  phonesMatch,
} = require("./lib/shipment");

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-marketplace";
const SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || "";
const SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || "";
const SEED_ADMIN_NAME = process.env.SEED_ADMIN_NAME || "Admin";
const dbPath = path.join(__dirname, "data", "marketplace.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
applyIncomingDatabase(__dirname, dbPath);
let db = new sqlite3.Database(dbPath);
const uploadDir = path.join(__dirname, "public", "picture");
const productUploadDir = path.join(__dirname, "public", "product");
const bannerUploadDir = path.join(__dirname, "public", "banner");
const profileUploadDir = path.join(__dirname, "public", "profile_pictures");
const qrisUploadDir = path.join(__dirname, "public", "qris");
const layananUploadDir = path.join(__dirname, "data", "layanan_uploads");
const paymentProofUploadDir = path.join(__dirname, "data", "payment_proofs");
const DEFAULT_LOGO_URL = "/logo-sjs.png";
const DEFAULT_COMPANY_PROFILE = {
  name: "PT SAHABAT JAYA SUKSES",
  tagline: "Your Board Solusions",
  about:
    "PT SAHABAT JAYA SUKSES berfokus pada penyediaan produk berkualitas untuk kebutuhan harian. Kami berkomitmen pada layanan yang cepat, aman, dan transparan.",
  vision: "Menjadi mitra terpercaya dalam penyediaan produk yang bernilai dan mudah diakses.",
  mission: "Memberikan pengalaman yang sederhana, cepat, dan aman melalui platform digital.",
  email: "info@company.com",
  phone: "08xx-xxxx-xxxx",
  address: "(isi alamat perusahaan)",
};

const DEFAULT_BRANDS_PAGE = {
  kicker: "Mitra Kami",
  title: "Mitra & Merek Terpercaya untuk Kualitas Terbaik",
  description:
    "Pilihan merek plywood, papan, dan material bangunan yang kami pasok. Mitra terpercaya untuk kebutuhan proyek, interior, dan furniture Anda.",
  titleColor: "#c41e3a",
  cardColor: "#ffffff",
  layout: "cover",
};

function normalizeBrandColor(value, fallback = DEFAULT_BRANDS_PAGE.titleColor) {
  const hex = String(value || "").trim();
  if (/^#([0-9a-fA-F]{6})$/.test(hex)) return hex.toLowerCase();
  if (/^#([0-9a-fA-F]{3})$/.test(hex)) {
    const [r, g, b] = hex.slice(1).split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function normalizeBrandsPage(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const kicker = String(source.kicker ?? DEFAULT_BRANDS_PAGE.kicker).trim();
  const title = String(source.title ?? DEFAULT_BRANDS_PAGE.title).trim();
  const description = String(source.description ?? DEFAULT_BRANDS_PAGE.description).trim();
  const layoutRaw = String(source.layout ?? DEFAULT_BRANDS_PAGE.layout).trim().toLowerCase();
  return {
    kicker: (kicker || DEFAULT_BRANDS_PAGE.kicker).slice(0, 80),
    title: (title || DEFAULT_BRANDS_PAGE.title).slice(0, 160),
    description: (description || DEFAULT_BRANDS_PAGE.description).slice(0, 600),
    titleColor: normalizeBrandColor(source.titleColor, DEFAULT_BRANDS_PAGE.titleColor),
    cardColor: normalizeBrandColor(source.cardColor, DEFAULT_BRANDS_PAGE.cardColor),
    layout: layoutRaw === "logo" ? "logo" : "cover",
  };
}

const HOME_LAYOUT_VERSION = 2;

const DEFAULT_HOME_PAGE = {
  layoutVersion: HOME_LAYOUT_VERSION,
  tagline: "Your Board Solusions",
  sectionTitle: "Jelajahi Produk",
  slides: [
    {
      imageUrl: "/home/hero.jpg",
      title: "Beragam Material,\nBanyak Kemungkinan",
      subtitle: "Temukan material untuk berbagai kebutuhan,\ndari konstruksi furnitur hingga detail interior",
      ctaText: "Jelajahi Produk",
      ctaLink: "/shop.html",
      footnote: "",
    },
  ],
  exploreSection: {
    title: "Jelajahi Produk",
    ctaText: "Lihat Semua Produk",
    ctaLink: "/shop.html",
    items: [
      { imageUrl: "/home/cat-plywood.jpg", title: "Plywood", link: "/shop.html?q=plywood" },
      { imageUrl: "/home/cat-particle.jpg", title: "Particle Board", link: "/shop.html?q=particle" },
      { imageUrl: "/home/cat-mdf.jpg", title: "MDF", link: "/shop.html?q=mdf" },
      { imageUrl: "/home/cat-hmr.jpg", title: "HMR Board", link: "/shop.html?q=hmr" },
    ],
  },
  shippingSection: {
    title: "Pengiriman\nke Berbagai\nWilayah",
    subtitle: "Menjangkau kebutuhan material untuk proyek di berbagai daerah Indonesia.",
    ctaText: "Pelajari Layanan",
    ctaLink: "/layanan.html",
    mapImageUrl: "/home/map-indonesia.png",
    cards: [
      {
        imageUrl: "/home/ship-stock.jpg",
        title: "Stok Terjaga, Siap Dikirim",
        description: "Ketersediaan material untuk membantu kebutuhan proyekmu tetap berjalan.",
      },
      {
        imageUrl: "/home/ship-fleet.jpg",
        title: "Dukungan Armada Pengiriman",
        description: "Didukung armada pengiriman untuk menjangkau berbagai wilayah sesuai cakupan layanan.",
      },
      {
        imageUrl: "/home/ship-coord.jpg",
        title: "Pengiriman yang Terkoordinasi",
        description: "Setiap pesanan dipersiapkan untuk mendukung proses pengiriman yang lebih teratur.",
      },
      {
        imageUrl: "/home/ship-team.jpg",
        title: "Tim Siap Membantu",
        description: "Tim kami siap membantu menemukan material dan informasi yang sesuai kebutuhanmu.",
      },
    ],
  },
  showcaseSection: {
    tiles: [
      { imageUrl: "/home/show-plywood.jpg", title: "PLYWOOD", link: "/shop.html?q=plywood" },
      { imageUrl: "/home/show-hpl.jpg", title: "HPL", link: "/shop.html?q=hpl" },
    ],
    banner: {
      imageUrl: "/home/banner-blockboard.jpg",
      title: "Kenapa Blockboard Sering\nDigunakan untuk Pintu?",
      link: "/artikel.html",
    },
  },
  features: Array.from({ length: 7 }, () => ({
    imageUrl: "",
    title: "",
    description: "",
    link: "",
  })),
  aboutSection: {
    stats: [
      { value: "1.000+", label: "Produk Terjual", icon: "box", style: "light" },
      { value: "500+", label: "Total Proyek", icon: "tools", style: "dark" },
      { value: "70+", label: "Rekan & Mitra", icon: "people", style: "light" },
    ],
    title: "Pengiriman Multi-Wilayah",
    subtitle: "Menjangkau pengiriman ke berbagai daerah di Indonesia",
    gallery: Array.from({ length: 4 }, () => ({ imageUrl: "" })),
  },
  footerSection: {
    newsletterTitle: "Ada yang Baru dari SJS",
    newsletterText: "Dapatkan inspirasi material, informasi produk, dan penawaran terbaru langsung ke emailmu.",
    emailLabel: "Alamat email",
    emailPlaceholder: "Masukan email Anda",
    buttonText: "Berlangganan",
    addressTitle: "Alamat",
    address:
      "Komplek Blok M2 No. 24 RT.13/RW.15\nPejagalan Penjaringan, Jl. Taman Permata\nIndah 2, RT.9/RW.15, Pejagalan DKI,\nJkt Utara, Daerah Khusus Ibukota\nJakarta 14450",
    socialLinks: [
      { platform: "instagram", url: "https://www.instagram.com/sahabatjayasukses/" },
      { platform: "facebook", url: "https://www.facebook.com/sahabatjayasukses" },
      { platform: "tiktok", url: "https://www.tiktok.com/@sahabatjayasukses" },
      { platform: "tokopedia", url: "" },
    ],
    columns: [
      {
        title: "Bantuan",
        links: [
          { label: "Cara Berbelanja", url: "#" },
          { label: "Pertanyaan Umum", url: "#" },
          { label: "Hubungi Kami", url: "/layanan-form.html?jenis=konsultasi" },
        ],
      },
      {
        title: "Kemitraan",
        links: [
          { label: "Pembelian Retail", url: "/layanan-form.html?jenis=custom" },
          { label: "Kerja Sama Bisnis", url: "/layanan-form.html?jenis=kerjasama" },
          { label: "Menjadi Mitra", url: "/layanan-form.html?jenis=kerjasama" },
        ],
      },
      {
        title: "Informasi",
        links: [
          { label: "Syarat & Ketentuan", url: "#" },
          { label: "Kebijakan Privasi", url: "#" },
          { label: "Pengembalian Produk", url: "/layanan-form.html?jenis=komplain" },
          { label: "Pengiriman", url: "/layanan.html" },
        ],
      },
    ],
    copyright: "© 2026 Sahabat Jaya Sukses. Semua hak dilindungi.",
  },
};

function normalizeAboutSection(raw) {
  const defaults = DEFAULT_HOME_PAGE.aboutSection;
  const base = { ...defaults, ...(raw || {}) };
  const stats = Array.isArray(base.stats) && base.stats.length
    ? base.stats
    : defaults.stats;
  base.stats = stats.slice(0, 3).map((item, index) => ({
    ...(defaults.stats[index] || { value: "", label: "", icon: "box", style: "light" }),
    value: String(item?.value || "").trim(),
    label: String(item?.label || "").trim(),
    icon: String(item?.icon || "box").trim(),
    style: item?.style === "dark" ? "dark" : "light",
  }));
  while (base.stats.length < 3) {
    base.stats.push({ ...(defaults.stats[base.stats.length] || defaults.stats[0]) });
  }
  base.title = String(base.title || defaults.title).trim();
  base.subtitle = String(base.subtitle || defaults.subtitle).trim();
  const gallery = Array.isArray(base.gallery) && base.gallery.length ? base.gallery : defaults.gallery;
  base.gallery = gallery.slice(0, 4).map((item, index) => ({
    ...(defaults.gallery[index] || { imageUrl: "" }),
    imageUrl: String(item?.imageUrl || "").trim(),
  }));
  while (base.gallery.length < 4) {
    base.gallery.push({ imageUrl: "" });
  }
  return base;
}

const FOOTER_COLUMN_LINK_COUNTS = [3, 3, 4];
const FOOTER_LINK_FALLBACKS = {
  "Pembelian Retail": "/layanan-form.html?jenis=custom",
  "Kerja Sama Bisnis": "/layanan-form.html?jenis=kerjasama",
  "Menjadi Mitra": "/layanan-form.html?jenis=kerjasama",
  "Pengembalian Produk": "/layanan-form.html?jenis=komplain",
  "Hubungi Kami": "/layanan-form.html?jenis=konsultasi",
  Pengiriman: "/layanan.html",
};

function resolveFooterLinkUrl(label, url) {
  const trimmed = String(url || "#").trim() || "#";
  if (trimmed !== "#") return trimmed;
  return FOOTER_LINK_FALLBACKS[String(label || "").trim()] || trimmed;
}

function normalizeFooterSection(raw) {
  const defaults = DEFAULT_HOME_PAGE.footerSection;
  const base = { ...defaults, ...(raw || {}) };
  base.newsletterTitle = String(base.newsletterTitle ?? defaults.newsletterTitle).trim();
  base.newsletterText = String(base.newsletterText ?? defaults.newsletterText).trim();
  base.emailLabel = String(base.emailLabel ?? defaults.emailLabel).trim();
  base.emailPlaceholder = String(base.emailPlaceholder ?? defaults.emailPlaceholder).trim();
  base.buttonText = String(base.buttonText ?? defaults.buttonText).trim();
  base.addressTitle = String(base.addressTitle ?? defaults.addressTitle).trim();
  base.address = String(base.address ?? defaults.address).trim();
  base.copyright = String(base.copyright ?? defaults.copyright).trim();

  const socialDefaults = defaults.socialLinks || [];
  const socialRaw = Array.isArray(base.socialLinks) && base.socialLinks.length ? base.socialLinks : socialDefaults;
  base.socialLinks = socialRaw.slice(0, 4).map((item, index) => ({
    ...(socialDefaults[index] || { platform: "instagram", url: "#" }),
    platform: String(item?.platform || socialDefaults[index]?.platform || "instagram").trim(),
    url: (() => {
      const raw = String(item?.url || "").trim();
      const fallback = (socialDefaults[index] || {}).url || "";
      return !raw || raw === "#" ? fallback : raw;
    })(),
  }));
  while (base.socialLinks.length < 4) {
    base.socialLinks.push({ ...(socialDefaults[base.socialLinks.length] || { platform: "tokopedia", url: "" }) });
  }

  const colDefaults = defaults.columns || [];
  const colRaw = Array.isArray(base.columns) && base.columns.length ? base.columns : colDefaults;
  base.columns = colRaw.slice(0, 3).map((col, colIndex) => {
    const defCol = colDefaults[colIndex] || { title: "", links: [] };
    const linkCount = FOOTER_COLUMN_LINK_COUNTS[colIndex] || 2;
    const linksRaw = Array.isArray(col?.links) && col.links.length ? col.links : defCol.links;
    const links = linksRaw.slice(0, linkCount).map((link, linkIndex) => {
      const label = String(link?.label || "").trim();
      return {
        ...(defCol.links[linkIndex] || { label: "", url: "#" }),
        label,
        url: resolveFooterLinkUrl(label, link?.url),
      };
    });
    while (links.length < linkCount) {
      links.push({ ...(defCol.links[links.length] || { label: "", url: "#" }) });
    }
    return {
      title: String(col?.title || defCol.title || "").trim(),
      links,
    };
  });
  while (base.columns.length < 3) {
    const idx = base.columns.length;
    const defCol = colDefaults[idx] || { title: "", links: [] };
    const linkCount = FOOTER_COLUMN_LINK_COUNTS[idx] || 2;
    const links = (defCol.links || []).slice(0, linkCount).map((link) => ({
      label: String(link?.label || "").trim(),
      url: String(link?.url || "#").trim() || "#",
    }));
    while (links.length < linkCount) {
      links.push({ label: "", url: "#" });
    }
    base.columns.push({ title: String(defCol.title || "").trim(), links });
  }
  return base;
}

function normalizeExploreSection(raw) {
  const defaults = DEFAULT_HOME_PAGE.exploreSection;
  const base = { ...defaults, ...(raw || {}) };
  base.title = String(base.title ?? defaults.title).trim();
  base.ctaText = String(base.ctaText ?? defaults.ctaText).trim();
  base.ctaLink = String(base.ctaLink ?? defaults.ctaLink).trim();
  const source = Array.isArray(raw?.items) ? raw.items : defaults.items;
  base.items = source.slice(0, 12).map((item) => ({
    imageUrl: String(item?.imageUrl || "").trim(),
    title: String(item?.title || "").trim(),
    link: String(item?.link || "").trim(),
  }));
  if (!base.items.length) base.items = defaults.items.map((item) => ({ ...item }));
  return base;
}

function normalizeShippingSection(raw) {
  const defaults = DEFAULT_HOME_PAGE.shippingSection;
  const base = { ...defaults, ...(raw || {}) };
  base.title = String(base.title ?? defaults.title).trim();
  base.subtitle = String(base.subtitle ?? defaults.subtitle).trim();
  base.ctaText = String(base.ctaText ?? defaults.ctaText).trim();
  base.ctaLink = String(base.ctaLink ?? defaults.ctaLink).trim();
  base.mapImageUrl = String(base.mapImageUrl ?? defaults.mapImageUrl).trim();
  const cards = Array.isArray(raw?.cards) ? raw.cards : defaults.cards;
  base.cards = defaults.cards.map((fallback, index) => ({
    imageUrl: String(cards[index]?.imageUrl ?? fallback.imageUrl).trim(),
    title: String(cards[index]?.title ?? fallback.title).trim(),
    description: String(cards[index]?.description ?? fallback.description).trim(),
  }));
  return base;
}

function normalizeShowcaseSection(raw) {
  const defaults = DEFAULT_HOME_PAGE.showcaseSection;
  const tiles = Array.isArray(raw?.tiles) ? raw.tiles : defaults.tiles;
  const banner = raw?.banner || {};
  return {
    tiles: defaults.tiles.map((fallback, index) => ({
      imageUrl: String(tiles[index]?.imageUrl ?? fallback.imageUrl).trim(),
      title: String(tiles[index]?.title ?? fallback.title).trim(),
      link: String(tiles[index]?.link ?? fallback.link).trim(),
    })),
    banner: {
      imageUrl: String(banner.imageUrl ?? defaults.banner.imageUrl).trim(),
      title: String(banner.title ?? defaults.banner.title).trim(),
      link: String(banner.link ?? defaults.banner.link).trim(),
    },
  };
}

function normalizeHomePage(raw, heroBanners) {
  const incoming = raw && typeof raw === "object" ? raw : {};
  const upgraded = Number(incoming.layoutVersion) === HOME_LAYOUT_VERSION;
  const source = upgraded ? incoming : {};
  const preservedSocial = !upgraded && Array.isArray(incoming.footerSection?.socialLinks)
    ? incoming.footerSection.socialLinks
    : null;
  const base = { ...DEFAULT_HOME_PAGE, ...source, layoutVersion: HOME_LAYOUT_VERSION };

  if (!upgraded || !Array.isArray(source.slides) || !source.slides.length) {
    const migrated = [];
    if (heroBanners?.main?.imageUrl && !DEFAULT_HOME_PAGE.slides[0].imageUrl) {
      migrated.push({ ...DEFAULT_HOME_PAGE.slides[0], ...heroBanners.main });
    }
    base.slides = migrated.length ? migrated : DEFAULT_HOME_PAGE.slides.map((slide) => ({ ...slide }));
  }
  base.slides = base.slides.map((slide) => ({
    imageUrl: String(slide?.imageUrl || "").trim(),
    title: String(slide?.title || "").trim(),
    subtitle: String(slide?.subtitle || "").trim(),
    ctaText: String(slide?.ctaText || "").trim(),
    ctaLink: String(slide?.ctaLink || "").trim(),
    footnote: String(slide?.footnote || "").trim(),
  }));

  if (!Array.isArray(base.features) || !base.features.length) {
    base.features = DEFAULT_HOME_PAGE.features;
  }
  base.features = base.features.map((item, index) => ({
    ...(DEFAULT_HOME_PAGE.features[index] || { imageUrl: "", title: "", description: "", link: "" }),
    imageUrl: String(item?.imageUrl || "").trim(),
    title: String(item?.title || "").trim(),
    description: String(item?.description || "").trim(),
    link: String(item?.link || "").trim(),
  }));

  base.exploreSection = normalizeExploreSection(upgraded ? incoming.exploreSection : null);
  base.shippingSection = normalizeShippingSection(upgraded ? incoming.shippingSection : null);
  base.showcaseSection = normalizeShowcaseSection(upgraded ? incoming.showcaseSection : null);
  base.aboutSection = normalizeAboutSection(upgraded ? incoming.aboutSection : null);
  base.footerSection = normalizeFooterSection(upgraded ? incoming.footerSection : null);
  if (preservedSocial) {
    base.footerSection.socialLinks = base.footerSection.socialLinks.map((item, index) => {
      const old = preservedSocial.find((row) => row?.platform === item.platform) || preservedSocial[index];
      const url = String(old?.url || "").trim();
      return { ...item, url: url && url !== "#" ? url : item.url };
    });
  }
  return base;
}

app.use(cors());
app.use(express.json());
app.use(
  express.static(path.join(__dirname, "public"), {
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html") || filePath.endsWith(".js") || filePath.endsWith(".css")) {
        res.setHeader("Cache-Control", "no-store");
      }
    },
  })
);
fs.mkdirSync(uploadDir, { recursive: true });
ensurePictureDirs();
fs.mkdirSync(productUploadDir, { recursive: true });
fs.mkdirSync(bannerUploadDir, { recursive: true });
fs.mkdirSync(profileUploadDir, { recursive: true });
fs.mkdirSync(qrisUploadDir, { recursive: true });
fs.mkdirSync(layananUploadDir, { recursive: true });
fs.mkdirSync(paymentProofUploadDir, { recursive: true });

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/shop", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "shop.html"));
});

app.get("/orders", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "orders.html"));
});

app.get("/lacak", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "lacak.html"));
});

app.get("/layanan", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "layanan.html"));
});

app.get("/artikel", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "artikel.html"));
});

const pictureMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
    ];
    if (!allowed.includes(file.mimetype)) {
      cb(new Error("File harus berupa gambar (png/jpg/webp/gif) atau video slideshow (mp4/webm)."));
      return;
    }
    cb(null, true);
  },
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, `logo-${Date.now()}${ext || ".png"}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
    if (!allowed.includes(file.mimetype)) {
      cb(new Error("File harus berupa gambar (png/jpg/webp/svg)."));
      return;
    }
    cb(null, true);
  },
});

const productImageUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, productUploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, `product-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext || ".webp"}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.mimetype)) {
      cb(new Error("File produk harus berupa gambar png/jpg/webp."));
      return;
    }
    cb(null, true);
  },
});

const bannerImageUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, bannerUploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, `banner-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext || ".webp"}`);
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB limit for videos
  fileFilter: (req, file, cb) => {
    const allowed = ["image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4", "video/webm"];
    if (!allowed.includes(file.mimetype)) {
      cb(new Error("File banner harus berupa gambar (png/jpg/webp/gif) atau video (mp4/webm)."));
      return;
    }
    cb(null, true);
  },
});

const profileImageUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, profileUploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, `profile-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext || ".webp"}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.mimetype)) {
      cb(new Error("File gambar profil harus berupa png/jpg/webp."));
      return;
    }
    cb(null, true);
  },
});

const qrisImageUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, qrisUploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, `qris-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext || ".webp"}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.mimetype)) {
      cb(new Error("File gambar QRIS harus berupa png/jpg/webp."));
      return;
    }
    cb(null, true);
  },
});

const LAYANAN_FILE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const LAYANAN_FILE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".pdf", ".doc", ".docx", ".xls", ".xlsx"]);

const layananUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, layananUploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, `ly-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext || ""}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (LAYANAN_FILE_TYPES.has(file.mimetype) || LAYANAN_FILE_EXTS.has(ext)) {
      cb(null, true);
      return;
    }
    cb(new Error("Berkas harus berupa gambar, PDF, Word, atau Excel."));
  },
});

function layananUploadMiddleware(req, res, next) {
  layananUpload.single("file")(req, res, (err) => {
    if (!err) {
      next();
      return;
    }
    const tooLarge = err.code === "LIMIT_FILE_SIZE";
    res.status(400).json({
      message: tooLarge ? "Ukuran berkas maksimal 10 MB." : err.message || "Gagal mengunggah berkas.",
    });
  });
}

const PAYMENT_PROOF_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);
const PAYMENT_PROOF_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".pdf"]);

const paymentProofUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, paymentProofUploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, `pay-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext || ".jpg"}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (PAYMENT_PROOF_TYPES.has(file.mimetype) || PAYMENT_PROOF_EXTS.has(ext)) {
      cb(null, true);
      return;
    }
    cb(new Error("Bukti bayar harus berupa gambar (JPG/PNG/WEBP) atau PDF."));
  },
});

function paymentProofUploadMiddleware(req, res, next) {
  paymentProofUpload.single("proof")(req, res, (err) => {
    if (!err) {
      next();
      return;
    }
    const tooLarge = err.code === "LIMIT_FILE_SIZE";
    res.status(400).json({
      message: tooLarge ? "Ukuran bukti bayar maksimal 8 MB." : err.message || "Gagal mengunggah bukti bayar.",
    });
  });
}

const backupZipUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(__dirname, "data", "tmp");
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      cb(null, `restore-${Date.now()}.zip`);
    },
  }),
  limits: { fileSize: 512 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const name = String(file.originalname || "").toLowerCase();
    const type = String(file.mimetype || "");
    if (name.endsWith(".zip") || type.includes("zip")) {
      cb(null, true);
      return;
    }
    cb(new Error("File restore harus berupa ZIP hasil backup SJS."));
  },
});

function runQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) {
        reject(err);
        return;
      }
      resolve(this);
    });
  });
}

function allQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows);
    });
  });
}

function getQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(row);
    });
  });
}

function closeLiveDatabase() {
  return new Promise((resolve, reject) => {
    db.close((err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

function openLiveDatabase() {
  return new Promise((resolve, reject) => {
    const next = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        reject(err);
        return;
      }
      db = next;
      resolve();
    });
  });
}

function normalizeDiscount(value) {
  const num = Number(value);
  if (Number.isNaN(num)) return 0;
  return Math.min(95, Math.max(0, Math.round(num)));
}

function normalizeSizesPayload(sizes) {
  let list = sizes;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list)) return null;
  const cleaned = list
    .map((item) => ({
      size: String(item?.size || "").trim(),
      price: Math.round(Number(item?.price)),
      stock_sjs: Math.max(0, Number(item?.stock_sjs) || 0),
      stock_sjl: Math.max(0, Number(item?.stock_sjl) || 0),
    }))
    .filter((item) => item.size && item.price > 0);
  return cleaned.length ? JSON.stringify(cleaned) : null;
}

function readStockFromPayload(payload) {
  const stockSjs = Number(payload.stockSjs ?? payload.stock_sjs) || 0;
  const stockSjl = Number(payload.stockSjl ?? payload.stock_sjl) || 0;
  return { stockSjs, stockSjl, stock: stockSjs + stockSjl };
}

function readPointsFromPayload(payload) {
  return Number(payload.pointsPerPurchase ?? payload.loyalty_points ?? payload.points_per_purchase) || 0;
}

function parseProductImagesField(product) {
  const images = [];
  if (product?.images) {
    try {
      const parsed = typeof product.images === "string" ? JSON.parse(product.images) : product.images;
      if (Array.isArray(parsed)) {
        parsed.forEach((url) => {
          const trimmed = String(url || "").trim();
          if (trimmed && !images.includes(trimmed)) images.push(trimmed);
        });
      }
    } catch {
      // ignore invalid JSON
    }
  }
  const primary = String(product?.image || "").trim();
  if (primary && !images.includes(primary)) images.unshift(primary);
  return images;
}

function serializeProductImages(payload) {
  let images = [];
  if (Array.isArray(payload.images)) {
    images = payload.images.map((url) => String(url || "").trim()).filter(Boolean);
  } else if (typeof payload.images === "string" && payload.images.trim()) {
    try {
      const parsed = JSON.parse(payload.images);
      if (Array.isArray(parsed)) {
        images = parsed.map((url) => String(url || "").trim()).filter(Boolean);
      }
    } catch {
      // ignore invalid JSON
    }
  }
  const image = String(payload.image || "").trim();
  if (!images.length && image) images = [image];
  if (image && !images.includes(image)) images.unshift(image);
  if (!images.length) return { image: "", imagesJson: "[]" };
  return { image: images[0], imagesJson: JSON.stringify(images) };
}

function enrichProduct(product) {
  if (!product) return product;
  const images = parseProductImagesField(product);
  return {
    ...product,
    image: images[0] || product.image || "",
    images,
  };
}

function formatRupiahServer(amount) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(amount) || 0);
}

function parseProductSizes(productRow) {
  if (!productRow?.sizes) return [];
  try {
    const parsed = typeof productRow.sizes === "string" ? JSON.parse(productRow.sizes) : productRow.sizes;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getSizeTotalStock(sizeItem) {
  return Math.max(0, Number(sizeItem?.stock_sjs) || 0) + Math.max(0, Number(sizeItem?.stock_sjl) || 0);
}

function sumSizesStock(parsedSizes) {
  let stockSjs = 0;
  let stockSjl = 0;
  for (const sizeItem of parsedSizes) {
    stockSjs += Math.max(0, Number(sizeItem.stock_sjs) || 0);
    stockSjl += Math.max(0, Number(sizeItem.stock_sjl) || 0);
  }
  return { stock: stockSjs + stockSjl, stockSjs, stockSjl };
}

function deductFromStockPools(stockSjs, stockSjl, qty) {
  let remaining = Math.max(0, Number(qty) || 0);
  const availableSjs = Math.max(0, Number(stockSjs) || 0);
  const availableSjl = Math.max(0, Number(stockSjl) || 0);
  let deductSjs = 0;
  let deductSjl = 0;

  if (availableSjs >= remaining) {
    deductSjs = remaining;
    remaining = 0;
  } else {
    deductSjs = availableSjs;
    remaining -= availableSjs;
    deductSjl = Math.min(availableSjl, remaining);
  }

  return {
    stockSjs: Math.max(0, availableSjs - deductSjs),
    stockSjl: Math.max(0, availableSjl - deductSjl),
    deductSjs,
    deductSjl,
  };
}

async function applyStockDeduction(productId, productRow, qty, sizeName = "") {
  const parsedSizes = parseProductSizes(productRow);
  const trimmedSize = String(sizeName || "").trim();

  if (parsedSizes.length > 0) {
    if (!trimmedSize) {
      throw new Error(`Ukuran wajib dipilih untuk produk "${productRow.name}".`);
    }
    const matchedSize = parsedSizes.find((item) => item.size === trimmedSize);
    if (!matchedSize) {
      throw new Error(`Ukuran "${trimmedSize}" tidak tersedia untuk produk "${productRow.name}".`);
    }
    const deducted = deductFromStockPools(matchedSize.stock_sjs, matchedSize.stock_sjl, qty);
    matchedSize.stock_sjs = deducted.stockSjs;
    matchedSize.stock_sjl = deducted.stockSjl;
    const totals = sumSizesStock(parsedSizes);
    await runQuery(
      `UPDATE products SET sizes = ?, stock = ?, stock_sjs = ?, stock_sjl = ? WHERE id = ?`,
      [JSON.stringify(parsedSizes), totals.stock, totals.stockSjs, totals.stockSjl, productId]
    );
    return { deductSjs: deducted.deductSjs, deductSjl: deducted.deductSjl, totalStock: totals.stock };
  }

  const deducted = deductFromStockPools(productRow.stock_sjs, productRow.stock_sjl, qty);
  const totals = {
    stock: deducted.stockSjs + deducted.stockSjl,
    stockSjs: deducted.stockSjs,
    stockSjl: deducted.stockSjl,
  };
  await runQuery(
    `UPDATE products SET stock = ?, stock_sjs = ?, stock_sjl = ? WHERE id = ?`,
    [totals.stock, totals.stockSjs, totals.stockSjl, productId]
  );
  return { deductSjs: deducted.deductSjs, deductSjl: deducted.deductSjl, totalStock: totals.stock };
}

async function applyStockRestore(productId, productRow, qty, sizeName = "") {
  const addQty = Math.max(0, Number(qty) || 0);
  if (!addQty) return;
  const parsedSizes = parseProductSizes(productRow);
  const trimmedSize = String(sizeName || "").trim();

  if (parsedSizes.length > 0) {
    const matchedSize = parsedSizes.find((item) => item.size === trimmedSize);
    if (!matchedSize) return;
    matchedSize.stock_sjs = (Number(matchedSize.stock_sjs) || 0) + addQty;
    const totals = sumSizesStock(parsedSizes);
    await runQuery(
      `UPDATE products SET sizes = ?, stock = ?, stock_sjs = ?, stock_sjl = ? WHERE id = ?`,
      [JSON.stringify(parsedSizes), totals.stock, totals.stockSjs, totals.stockSjl, productId]
    );
    return;
  }

  const stockSjs = (Number(productRow.stock_sjs) || 0) + addQty;
  const stockSjl = Number(productRow.stock_sjl) || 0;
  await runQuery(
    `UPDATE products SET stock = ?, stock_sjs = ?, stock_sjl = ? WHERE id = ?`,
    [stockSjs + stockSjl, stockSjs, stockSjl, productId]
  );
}

async function reverseOrderEffects(order, options = {}) {
  if (!order || String(order.status).toLowerCase() === "void") return;
  const orderId = order.id;
  const items = await allQuery(
    "SELECT product_id, product_name, qty, size FROM order_items WHERE order_id = ?",
    [orderId]
  );
  for (const item of items) {
    const productRow = await getQuery(
      "SELECT id, name, stock, stock_sjs, stock_sjl, sizes FROM products WHERE id = ?",
      [item.product_id]
    );
    if (productRow) {
      await applyStockRestore(productRow.id, productRow, item.qty, item.size || "");
      const sizeLabel = item.size ? ` (${item.size})` : "";
      const reasonText =
        options.reason === "timeout"
          ? `Auto batal batas waktu bayar${sizeLabel} - Order #${orderId}`
          : `Void/hapus invoice${sizeLabel} - Order #${orderId}`;
      await runQuery(
        `INSERT INTO inventory_ledger (product_id, type, quantity, description) VALUES (?, ?, ?, ?)`,
        [item.product_id, "IN", item.qty, reasonText]
      );
    }
  }
  if (order.user_id) {
    const earn = await getQuery(
      "SELECT COALESCE(SUM(points), 0) AS pts FROM user_point_history WHERE order_id = ? AND type = 'earn'",
      [orderId]
    );
    const pts = Number(earn?.pts) || 0;
    if (pts > 0) {
      await runQuery(
        "UPDATE user_points SET total_points = MAX(0, total_points - ?) WHERE user_id = ?",
        [pts, order.user_id]
      );
      await runQuery(
        "INSERT INTO user_point_history (user_id, type, points, description, order_id) VALUES (?, 'adjust', ?, ?, ?)",
        [order.user_id, -pts, options.reason === "timeout" ? `Auto batal batas waktu bayar Order #${orderId}` : `Void/hapus invoice Order #${orderId}`, orderId]
      );
    }
  }
}

async function withTransaction(callback) {
  await runQuery("BEGIN IMMEDIATE");
  try {
    const result = await callback();
    await runQuery("COMMIT");
    return result;
  } catch (error) {
    try {
      await runQuery("ROLLBACK");
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}

function calculateFinalPrice(price, discount) {
  const safePrice = Number(price) || 0;
  const safeDiscount = normalizeDiscount(discount);
  return Math.round((safePrice * (100 - safeDiscount)) / 100);
}

async function setupDatabase() {
  await runQuery(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const userColumns = await allQuery("PRAGMA table_info(users)");
  const hasRoleColumn = userColumns.some((col) => col.name === "role");
  if (!hasRoleColumn) {
    await runQuery("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
    await runQuery("UPDATE users SET role = 'user' WHERE role IS NULL OR role = ''");
  }

  const hasProfilePicColumn = userColumns.some((col) => col.name === "profile_picture");
  if (!hasProfilePicColumn) {
    await runQuery("ALTER TABLE users ADD COLUMN profile_picture TEXT NOT NULL DEFAULT ''");
  }

  const hasPhoneColumn = userColumns.some((col) => col.name === "phone");
  if (!hasPhoneColumn) {
    await runQuery("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
  }

  await runQuery(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      subcategory TEXT NOT NULL DEFAULT 'Umum',
      price INTEGER NOT NULL,
      rating REAL NOT NULL,
      description TEXT NOT NULL,
      image TEXT NOT NULL
    )
  `);

  const productColumns = await allQuery("PRAGMA table_info(products)");
  const hasSubcategoryColumn = productColumns.some((col) => col.name === "subcategory");
  if (!hasSubcategoryColumn) {
    await runQuery(
      "ALTER TABLE products ADD COLUMN subcategory TEXT NOT NULL DEFAULT 'Umum'"
    );
    await runQuery(
      "UPDATE products SET subcategory = 'Umum' WHERE subcategory IS NULL OR subcategory = ''"
    );
  }

  const hasDiscountColumn = productColumns.some((col) => col.name === "discount");
  if (!hasDiscountColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN discount INTEGER NOT NULL DEFAULT 0");
  }

  const hasWaPhoneColumn = productColumns.some((col) => col.name === "wa_phone");
  if (!hasWaPhoneColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN wa_phone TEXT NOT NULL DEFAULT ''");
  }

  const hasStockColumn = productColumns.some((col) => col.name === "stock");
  if (!hasStockColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN stock INTEGER NOT NULL DEFAULT 0");
  }

  const hasStockSjsColumn = productColumns.some((col) => col.name === "stock_sjs");
  if (!hasStockSjsColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN stock_sjs INTEGER NOT NULL DEFAULT 0");
  }

  const hasStockSjlColumn = productColumns.some((col) => col.name === "stock_sjl");
  if (!hasStockSjlColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN stock_sjl INTEGER NOT NULL DEFAULT 0");
  }

  const hasSizesColumn = productColumns.some((col) => col.name === "sizes");
  if (!hasSizesColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN sizes TEXT");
  }

  const hasPointsColumn = productColumns.some((col) => col.name === "points_per_purchase");
  if (!hasPointsColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN points_per_purchase INTEGER NOT NULL DEFAULT 0");
  }

  const hasImagesColumn = productColumns.some((col) => col.name === "images");
  if (!hasImagesColumn) {
    await runQuery("ALTER TABLE products ADD COLUMN images TEXT");
    const existingProducts = await allQuery("SELECT id, image FROM products WHERE image IS NOT NULL AND image != ''");
    for (const product of existingProducts) {
      await runQuery("UPDATE products SET images = ? WHERE id = ?", [JSON.stringify([product.image]), product.id]);
    }
  }

  await runQuery(`
    CREATE TABLE IF NOT EXISTS brands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cover_url TEXT NOT NULL DEFAULT '',
      logo_url TEXT NOT NULL DEFAULT '',
      logo_position TEXT NOT NULL DEFAULT 'bottom-right',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const brandColumns = await allQuery("PRAGMA table_info(brands)");
  if (!brandColumns.some((col) => col.name === "logo_position")) {
    await runQuery(
      "ALTER TABLE brands ADD COLUMN logo_position TEXT NOT NULL DEFAULT 'bottom-right'"
    );
  }
  const brandColumnsAfterPos = await allQuery("PRAGMA table_info(brands)");
  if (!brandColumnsAfterPos.some((col) => col.name === "logo_x")) {
    await runQuery("ALTER TABLE brands ADD COLUMN logo_x REAL NOT NULL DEFAULT 84");
  }
  if (!brandColumnsAfterPos.some((col) => col.name === "logo_y")) {
    await runQuery("ALTER TABLE brands ADD COLUMN logo_y REAL NOT NULL DEFAULT 84");
  }
  const brandColumnsAfterXY = await allQuery("PRAGMA table_info(brands)");
  if (!brandColumnsAfterXY.some((col) => col.name === "logo_scale")) {
    await runQuery("ALTER TABLE brands ADD COLUMN logo_scale REAL NOT NULL DEFAULT 30");
  }
  const brandColumnsAfterScale = await allQuery("PRAGMA table_info(brands)");
  if (!brandColumnsAfterScale.some((col) => col.name === "category")) {
    await runQuery("ALTER TABLE brands ADD COLUMN category TEXT NOT NULL DEFAULT ''");
  }
  await runQuery(`
    UPDATE brands SET
      logo_x = CASE logo_position
        WHEN 'center' THEN 50
        WHEN 'top-left' THEN 16
        WHEN 'top-right' THEN 84
        WHEN 'bottom-left' THEN 16
        ELSE logo_x END,
      logo_y = CASE logo_position
        WHEN 'center' THEN 50
        WHEN 'top-left' THEN 16
        WHEN 'top-right' THEN 16
        WHEN 'bottom-left' THEN 84
        ELSE logo_y END
    WHERE logo_position IN ('center', 'top-left', 'top-right', 'bottom-left')
      AND logo_x = 84 AND logo_y = 84
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      excerpt TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      cover_url TEXT NOT NULL DEFAULT '',
      published INTEGER NOT NULL DEFAULT 1,
      published_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS point_rewards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      reward_type TEXT NOT NULL,
      reward_value INTEGER DEFAULT 0,
      points_required INTEGER NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS user_points (
      user_id INTEGER PRIMARY KEY,
      total_points INTEGER DEFAULT 0,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS user_point_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      points INTEGER NOT NULL,
      description TEXT,
      order_id INTEGER,
      reward_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS inventory_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      description TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id)
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS user_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      label TEXT DEFAULT '',
      recipient_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL,
      lng REAL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS bank_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_name TEXT NOT NULL,
      account_number TEXT NOT NULL,
      account_name TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS whatsapp_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      message_in TEXT NOT NULL,
      message_out TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS layanan_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_code TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      user_id INTEGER,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT NOT NULL,
      company TEXT,
      payload TEXT NOT NULL,
      attachment_path TEXT,
      attachment_name TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS subcategories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(category_id, name),
      FOREIGN KEY(category_id) REFERENCES categories(id)
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_address TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      total INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'unpaid',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )
  `);

  const orderColumns = await allQuery("PRAGMA table_info(orders)");
  const hasFulfillmentColumn = orderColumns.some((col) => col.name === "fulfillment_entity");
  if (!hasFulfillmentColumn) {
    await runQuery("ALTER TABLE orders ADD COLUMN fulfillment_entity TEXT DEFAULT ''");
  }
  const orderColNames = orderColumns.map((c) => c.name);
  if (!orderColNames.includes("shipping_method")) {
    await runQuery("ALTER TABLE orders ADD COLUMN shipping_method TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("shipping_fee")) {
    await runQuery("ALTER TABLE orders ADD COLUMN shipping_fee INTEGER NOT NULL DEFAULT 0");
  }
  if (!orderColNames.includes("products_subtotal")) {
    await runQuery("ALTER TABLE orders ADD COLUMN products_subtotal INTEGER NOT NULL DEFAULT 0");
  }
  if (!orderColNames.includes("shipping_meta")) {
    await runQuery("ALTER TABLE orders ADD COLUMN shipping_meta TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("tax_mode")) {
    await runQuery("ALTER TABLE orders ADD COLUMN tax_mode TEXT DEFAULT 'none'");
  }
  if (!orderColNames.includes("tax_percent")) {
    await runQuery("ALTER TABLE orders ADD COLUMN tax_percent REAL NOT NULL DEFAULT 0");
  }
  if (!orderColNames.includes("tax_amount")) {
    await runQuery("ALTER TABLE orders ADD COLUMN tax_amount INTEGER NOT NULL DEFAULT 0");
  }
  if (!orderColNames.includes("payment_proof_path")) {
    await runQuery("ALTER TABLE orders ADD COLUMN payment_proof_path TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("payment_proof_name")) {
    await runQuery("ALTER TABLE orders ADD COLUMN payment_proof_name TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("payment_proof_at")) {
    await runQuery("ALTER TABLE orders ADD COLUMN payment_proof_at TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("payment_due_at")) {
    await runQuery("ALTER TABLE orders ADD COLUMN payment_due_at TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("void_reason")) {
    await runQuery("ALTER TABLE orders ADD COLUMN void_reason TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("shipment_status")) {
    await runQuery("ALTER TABLE orders ADD COLUMN shipment_status TEXT DEFAULT 'pending'");
  }
  if (!orderColNames.includes("tracking_number")) {
    await runQuery("ALTER TABLE orders ADD COLUMN tracking_number TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("tracking_url")) {
    await runQuery("ALTER TABLE orders ADD COLUMN tracking_url TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("shipment_note")) {
    await runQuery("ALTER TABLE orders ADD COLUMN shipment_note TEXT DEFAULT ''");
  }
  if (!orderColNames.includes("shipment_updated_at")) {
    await runQuery("ALTER TABLE orders ADD COLUMN shipment_updated_at TEXT DEFAULT ''");
  }

  await runQuery(`
    CREATE TABLE IF NOT EXISTS admin_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'payment_proof',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      order_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS site_visitor_days (
      visitor_id TEXT NOT NULL,
      day TEXT NOT NULL,
      page_views INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (visitor_id, day)
    )
  `);
  await runQuery(
    "CREATE INDEX IF NOT EXISTS idx_site_visitor_days_day ON site_visitor_days(day)"
  );
  await runQuery(`
    CREATE TABLE IF NOT EXISTS product_interest_days (
      product_id INTEGER NOT NULL,
      visitor_id TEXT NOT NULL,
      day TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (product_id, visitor_id, day)
    )
  `);
  await runQuery(
    "CREATE INDEX IF NOT EXISTS idx_product_interest_days_day ON product_interest_days(day)"
  );

  await runQuery(`
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      price INTEGER NOT NULL,
      discount INTEGER NOT NULL DEFAULT 0,
      final_price INTEGER NOT NULL,
      qty INTEGER NOT NULL,
      subtotal INTEGER NOT NULL,
      FOREIGN KEY(order_id) REFERENCES orders(id),
      FOREIGN KEY(product_id) REFERENCES products(id)
    )
  `);

  const orderItemColumns = await allQuery("PRAGMA table_info(order_items)");
  const hasSizeColumn = orderItemColumns.some((col) => col.name === "size");
  if (!hasSizeColumn) {
    await runQuery("ALTER TABLE order_items ADD COLUMN size TEXT DEFAULT ''");
  }

  if (SEED_ADMIN_EMAIL && SEED_ADMIN_PASSWORD) {
    const existingAdmin = await getQuery("SELECT id FROM users WHERE email = ?", [
      SEED_ADMIN_EMAIL,
    ]);
    if (!existingAdmin) {
      const passwordHash = await bcrypt.hash(SEED_ADMIN_PASSWORD, 10);
      await runQuery(
        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
        [SEED_ADMIN_NAME, SEED_ADMIN_EMAIL, passwordHash, "admin"]
      );
    }
  }

  const existing = await getQuery("SELECT COUNT(*) AS count FROM products");
  if (existing.count > 0) {
    // Sync menu tables from existing products (one-time or incremental safe)
    const distinct = await allQuery(
      "SELECT DISTINCT category, subcategory FROM products ORDER BY category, subcategory"
    );
    for (const row of distinct) {
      const categoryName = row.category || "Lainnya";
      const subName = row.subcategory || "Umum";
      const catRow = await getQuery("SELECT id FROM categories WHERE name = ?", [
        categoryName,
      ]);
      let catId = catRow?.id;
      if (!catId) {
        const inserted = await runQuery("INSERT INTO categories (name) VALUES (?)", [
          categoryName,
        ]);
        catId = inserted.lastID;
      }

      const subRow = await getQuery(
        "SELECT id FROM subcategories WHERE category_id = ? AND name = ?",
        [catId, subName]
      );
      if (!subRow) {
        await runQuery(
          "INSERT INTO subcategories (category_id, name) VALUES (?, ?)",
          [catId, subName]
        );
      }
    }
    return;
  }

    const seedProducts = [
    ["Sepatu Lari Pro", "Fashion", "Sepatu", 450000, 4.8, "Sepatu ringan untuk olahraga harian dan marathon.", "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=800&q=80", 50],
    ["Headset Bluetooth X1", "Elektronik", "Audio", 299000, 4.6, "Suara jernih dengan baterai tahan hingga 24 jam.", "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=800&q=80", 20],
    ["Kaos Basic Premium", "Fashion", "Pakaian", 120000, 4.5, "Bahan cotton combed yang nyaman dipakai seharian.", "https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=800&q=80", 10],
    ["Smartwatch Fit 2", "Elektronik", "Wearable", 799000, 4.7, "Pantau detak jantung, tidur, dan aktivitas olahraga.", "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=800&q=80", 80],
    ["Kopi Arabica 500gr", "Makanan", "Minuman", 85000, 4.9, "Biji kopi pilihan dengan rasa fruity dan aroma kuat.", "https://images.unsplash.com/photo-1511920170033-f8396924c348?auto=format&fit=crop&w=800&q=80", 5],
    ["Ransel Harian Urban", "Aksesoris", "Tas", 230000, 4.4, "Ransel multifungsi untuk kerja, kuliah, dan traveling.", "https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=800&q=80", 25]
  ];

  for (const product of seedProducts) {
    const payload = [...product];
    await runQuery(
      `INSERT INTO products (name, category, subcategory, price, rating, description, image, points_per_purchase, discount, wa_phone)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '')`,
      payload
    );
  }

  // Seed menu tables from seed products
  const seededDistinct = await allQuery(
    "SELECT DISTINCT category, subcategory FROM products ORDER BY category, subcategory"
  );
  for (const row of seededDistinct) {
    const catRow = await getQuery("SELECT id FROM categories WHERE name = ?", [
      row.category,
    ]);
    let catId = catRow?.id;
    if (!catId) {
      const inserted = await runQuery("INSERT INTO categories (name) VALUES (?)", [
        row.category,
      ]);
      catId = inserted.lastID;
    }
    const subRow = await getQuery(
      "SELECT id FROM subcategories WHERE category_id = ? AND name = ?",
      [catId, row.subcategory]
    );
    if (!subRow) {
      await runQuery(
        "INSERT INTO subcategories (category_id, name) VALUES (?, ?)",
        [catId, row.subcategory]
      );
    }
  }
}

function createToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role },
    JWT_SECRET,
    {
      expiresIn: "7d",
    }
  );
}

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

  if (!token) {
    res.status(401).json({ message: "Token tidak ditemukan." });
    return;
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    res.status(401).json({ message: "Token tidak valid atau kadaluarsa." });
  }
}

function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) {
    next();
    return;
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET);
  } catch {
    /* guest */
  }
  next();
}

function requireRole(allowedRoles) {
  return (req, res, next) => {
    const role = req.user?.role;
    if (!role || !allowedRoles.includes(role)) {
      res.status(403).json({ message: "Akses ditolak." });
      return;
    }
    next();
  };
}

function jakartaDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function analyticsRangeStart(range) {
  const today = jakartaDay();
  if (range === "all") return null;
  const days = range === "today" ? 0 : range === "7d" ? 6 : 29;
  const [year, month, day] = today.split("-").map(Number);
  const utc = Date.UTC(year, month - 1, day) - days * 86400000;
  const shifted = new Date(utc);
  const yyyy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function isAnalyticsDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseAnalyticsWindow(query) {
  const fromRaw = String(query.from || "").trim();
  const toRaw = String(query.to || "").trim();
  if (fromRaw || toRaw) {
    if (!isAnalyticsDay(fromRaw) || !isAnalyticsDay(toRaw)) {
      return { error: "Isi tanggal dari dan sampai dengan format yang benar." };
    }
    if (fromRaw > toRaw) {
      return { error: "Tanggal dari tidak boleh lebih besar dari tanggal sampai." };
    }
    return { range: "custom", startDay: fromRaw, endDay: toRaw };
  }
  const range = ["today", "7d", "30d", "all"].includes(String(query.range))
    ? String(query.range)
    : "30d";
  return {
    range,
    startDay: analyticsRangeStart(range),
    endDay: range === "all" ? null : jakartaDay(),
  };
}

const analyticsHits = new Map();
function allowAnalyticsWrite(ip) {
  const now = Date.now();
  const recent = (analyticsHits.get(ip) || []).filter((time) => now - time < 60000);
  if (recent.length >= 40) {
    analyticsHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  analyticsHits.set(ip, recent);
  if (analyticsHits.size > 5000) {
    for (const [key, times] of analyticsHits) {
      if (!times.some((time) => now - time < 60000)) analyticsHits.delete(key);
    }
  }
  return true;
}

const VISITOR_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

app.post("/api/analytics/visit", async (req, res) => {
  const visitorId = String(req.body?.visitorId || "").trim();
  const rawPath = String(req.body?.path || "/").split("?")[0].slice(0, 200);
  const productId = Number(req.body?.productId);
  if (!VISITOR_ID_PATTERN.test(visitorId) || !rawPath.startsWith("/")) {
    res.status(400).json({ message: "Data kunjungan tidak valid." });
    return;
  }
  if (rawPath === "/admin.html") {
    res.json({ ok: true });
    return;
  }
  const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
  if (!allowAnalyticsWrite(ip)) {
    res.status(429).json({ message: "Terlalu banyak permintaan." });
    return;
  }

  try {
    const day = jakartaDay();
    await runQuery(
      `INSERT INTO site_visitor_days (visitor_id, day, page_views)
       VALUES (?, ?, 1)
       ON CONFLICT(visitor_id, day) DO UPDATE SET page_views = page_views + 1`,
      [visitorId, day]
    );
    if (Number.isInteger(productId) && productId > 0) {
      const product = await getQuery("SELECT id FROM products WHERE id = ?", [productId]);
      if (product) {
        await runQuery(
          `INSERT INTO product_interest_days (product_id, visitor_id, day, views)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(product_id, visitor_id, day) DO UPDATE SET views = views + 1`,
          [productId, visitorId, day]
        );
      }
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ message: "Gagal mencatat kunjungan." });
  }
});

app.get("/api/admin/analytics", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const window = parseAnalyticsWindow(req.query);
  if (window.error) {
    res.status(400).json({ message: window.error });
    return;
  }
  const { range, startDay, endDay } = window;
  try {
    const summary = await getQuery(
      `SELECT COUNT(DISTINCT visitor_id) AS people, COALESCE(SUM(page_views), 0) AS views
       FROM site_visitor_days
       WHERE (? IS NULL OR day >= ?) AND (? IS NULL OR day <= ?)`,
      [startDay, startDay, endDay, endDay]
    );
    const products = await allQuery(
      `SELECT
         p.id,
         p.name,
         p.category,
         COUNT(DISTINCT i.visitor_id) AS people,
         COALESCE(SUM(i.views), 0) AS views
       FROM products p
       LEFT JOIN product_interest_days i
         ON i.product_id = p.id
        AND (? IS NULL OR i.day >= ?)
        AND (? IS NULL OR i.day <= ?)
       GROUP BY p.id
       ORDER BY people DESC, views DESC, p.name COLLATE NOCASE ASC`,
      [startDay, startDay, endDay, endDay]
    );
    res.json({
      range,
      from: startDay,
      to: endDay,
      uniqueVisitors: Number(summary?.people) || 0,
      pageViews: Number(summary?.views) || 0,
      products: products.map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category || "",
        people: Number(row.people) || 0,
        views: Number(row.views) || 0,
      })),
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat statistik pengunjung." });
  }
});

app.post("/api/auth/register", async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const email = String(req.body?.email || "").trim();
  const password = String(req.body?.password || "");
  const phone = String(req.body?.phone || "").trim();
  const phoneDigits = phone.replace(/\D/g, "");
  if (!name || !email || !password || !phone) {
    res.status(400).json({ message: "Nama, email, kata sandi, dan nomor handphone wajib diisi." });
    return;
  }
  if (phoneDigits.length < 8) {
    res.status(400).json({ message: "Nomor handphone tidak valid." });
    return;
  }

  try {
    const existing = await getQuery("SELECT id FROM users WHERE email = ?", [email]);
    if (existing) {
      res.status(409).json({ message: "Email sudah terdaftar." });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = await runQuery(
      "INSERT INTO users (name, email, password_hash, role, phone) VALUES (?, ?, ?, ?, ?)",
      [name, email, passwordHash, "user", phone]
    );

    const user = { id: result.lastID, name, email, role: "user", phone };
    const token = createToken(user);
    res.status(201).json({ user, token });
  } catch (error) {
    res.status(500).json({ message: "Gagal mendaftarkan pengguna." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ message: "Email dan password wajib diisi." });
    return;
  }

  try {
    const userRow = await getQuery(
      "SELECT id, name, email, role, password_hash, profile_picture FROM users WHERE email = ?",
      [email]
    );
    if (!userRow) {
      res.status(401).json({ message: "Email atau password salah." });
      return;
    }

    const validPassword = await bcrypt.compare(password, userRow.password_hash);
    if (!validPassword) {
      res.status(401).json({ message: "Email atau password salah." });
      return;
    }

    const user = { id: userRow.id, name: userRow.name, email: userRow.email, role: userRow.role || "user", profile_picture: userRow.profile_picture || "" };
    const token = createToken(user);
    res.json({ user, token });
  } catch (error) {
    res.status(500).json({ message: "Gagal login." });
  }
});

app.post("/api/auth/google", async (req, res) => {
  const { credential } = req.body;
  if (!credential) {
    return res.status(400).json({ message: "Credential required." });
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    const email = payload.email;
    const name = payload.name;
    const profile_picture = payload.picture || "";

    let userRow = await getQuery("SELECT id, name, email, role, profile_picture FROM users WHERE email = ?", [email]);
    
    if (!userRow) {
      const randomPassword = Math.random().toString(36).slice(-10) + "Aa1!";
      const passwordHash = await bcrypt.hash(randomPassword, 10);
      const result = await runQuery(
        "INSERT INTO users (name, email, password_hash, role, profile_picture) VALUES (?, ?, ?, ?, ?)",
        [name, email, passwordHash, "user", profile_picture]
      );
      userRow = { id: result.lastID, name, email, role: "user", profile_picture };
    } else if (!userRow.profile_picture && profile_picture) {
      await runQuery("UPDATE users SET profile_picture = ? WHERE id = ?", [profile_picture, userRow.id]);
      userRow.profile_picture = profile_picture;
    }

    const token = createToken(userRow);
    res.json({ user: userRow, token });
  } catch (error) {
    console.error("Google Auth Error:", error);
    res.status(401).json({ message: "Autentikasi Google gagal." });
  }
});

app.get("/api/settings/google-client-id", (req, res) => {
  res.json({ clientId: process.env.GOOGLE_CLIENT_ID || "" });
});

const RESET_TTL_MS = 60 * 60 * 1000;
const forgotAttempts = new Map();

function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.ip || "unknown";
}

function tooManyForgotAttempts(ip) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const recent = (forgotAttempts.get(ip) || []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= 5) {
    forgotAttempts.set(ip, recent);
    return true;
  }
  recent.push(now);
  forgotAttempts.set(ip, recent);
  return false;
}

function appBaseUrl(req) {
  const configured = String(process.env.APP_PUBLIC_URL || "").trim().replace(/\/$/, "");
  if (configured) return configured;
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim();
  return `${proto}://${req.get("host")}`;
}

function maskEmail(email) {
  const [local, domain] = String(email || "").split("@");
  if (!local || !domain) return "";
  const visible = local.slice(0, 1);
  return `${visible}***@${domain}`;
}

async function getStoredMailSettings() {
  const row = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["mail_settings"]);
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function getMailSettings() {
  return mergeMailSettings(await getStoredMailSettings());
}

async function findValidReset(token) {
  const value = String(token || "").trim();
  if (value.length < 20) return null;
  const tokenHash = crypto.createHash("sha256").update(value).digest("hex");
  return getQuery(
    `SELECT pr.id, pr.user_id, u.email, u.name
     FROM password_resets pr
     JOIN users u ON u.id = pr.user_id
     WHERE pr.token_hash = ? AND pr.used_at IS NULL AND pr.expires_at > ?`,
    [tokenHash, Date.now()]
  );
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resetEmailBody({ name, link }) {
  const displayName = String(name || "Pelanggan").trim() || "Pelanggan";
  const safeName = escapeHtml(displayName);
  const safeLink = escapeHtml(link);
  const text = [
    `Halo ${displayName},`,
    "",
    "Kami menerima permintaan untuk mengatur ulang password akun SJS Anda.",
    "Buka tautan berikut dalam 1 jam:",
    link,
    "",
    "Jika Anda tidak meminta reset password, abaikan email ini.",
    "",
    "PT Sahabat Jaya Sukses",
  ].join("\n");
  const html = `
    <div style="font-family:Arial,sans-serif;color:#3f2e24;line-height:1.5">
      <p>Halo ${safeName},</p>
      <p>Kami menerima permintaan untuk mengatur ulang password akun SJS Anda.</p>
      <p><a href="${safeLink}" style="display:inline-block;background:#6b4b36;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:700">Atur ulang password</a></p>
      <p>Tautan ini berlaku selama 1 jam. Jika tombol tidak terbuka, salin alamat berikut:</p>
      <p><a href="${safeLink}">${safeLink}</a></p>
      <p>Jika Anda tidak meminta reset password, abaikan email ini.</p>
      <p>PT Sahabat Jaya Sukses</p>
    </div>
  `;
  return { text, html };
}

app.post("/api/auth/forgot-password", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ message: "Masukkan email yang valid." });
    return;
  }
  if (tooManyForgotAttempts(clientIp(req))) {
    res.status(429).json({ message: "Terlalu banyak percobaan. Coba lagi dalam beberapa menit." });
    return;
  }

  const generic = "Jika email terdaftar, tautan reset password sudah dikirim. Cek kotak masuk dan folder spam.";
  try {
    const settings = await getMailSettings();
    if (!isMailConfigured(settings)) {
      res.status(503).json({
        message: "Layanan reset password belum aktif. Hubungi admin toko.",
      });
      return;
    }

    const user = await getQuery("SELECT id, name, email FROM users WHERE LOWER(email) = ?", [email]);
    if (!user) {
      res.json({ message: generic });
      return;
    }

    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAt = Date.now() + RESET_TTL_MS;
    await runQuery("DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL", [user.id]);
    await runQuery(
      "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
      [user.id, tokenHash, expiresAt]
    );

    const link = `${appBaseUrl(req)}/reset-password.html?token=${encodeURIComponent(token)}`;
    const body = resetEmailBody({ name: user.name, link });
    await sendMail(settings, {
      to: user.email,
      subject: "Reset password akun SJS",
      text: body.text,
      html: body.html,
    });
    res.json({ message: generic });
  } catch (error) {
    console.error("Gagal kirim email reset password:", error);
    res.status(500).json({ message: "Gagal mengirim email reset. Coba lagi nanti." });
  }
});

app.get("/api/auth/reset-password", async (req, res) => {
  try {
    const row = await findValidReset(req.query?.token);
    if (!row) {
      res.status(400).json({ message: "Tautan reset tidak valid atau sudah kedaluwarsa." });
      return;
    }
    res.json({ valid: true, email: maskEmail(row.email) });
  } catch (error) {
    res.status(500).json({ message: "Gagal memeriksa tautan reset." });
  }
});

app.post("/api/auth/reset-password", async (req, res) => {
  const token = String(req.body?.token || "").trim();
  const password = String(req.body?.password || "");
  if (!token) {
    res.status(400).json({ message: "Tautan reset tidak valid." });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ message: "Password minimal 6 karakter." });
    return;
  }

  try {
    const row = await findValidReset(token);
    if (!row) {
      res.status(400).json({ message: "Tautan reset tidak valid atau sudah kedaluwarsa." });
      return;
    }
    const passwordHash = await bcrypt.hash(password, 10);
    await runQuery("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, row.user_id]);
    await runQuery("UPDATE password_resets SET used_at = ? WHERE id = ?", [Date.now(), row.id]);
    await runQuery("DELETE FROM password_resets WHERE user_id = ? AND id != ?", [row.user_id, row.id]);
    res.json({ message: "Password berhasil diubah. Silakan masuk dengan password baru." });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengubah password." });
  }
});

app.get("/api/auth/me", authMiddleware, async (req, res) => {
  try {
    const user = await getQuery("SELECT id, name, email, role, profile_picture FROM users WHERE id = ?", [
      req.user.id,
    ]);
    if (!user) {
      res.status(404).json({ message: "User tidak ditemukan." });
      return;
    }
    res.json(user);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data user." });
  }
});

app.post("/api/auth/profile/upload-picture", authMiddleware, profileImageUpload.single("image"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ message: "File gambar profil wajib diupload." });
    return;
  }
  res.json({ imageUrl: `/profile_pictures/${req.file.filename}` });
});

app.post("/api/auth/change-password", authMiddleware, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  if (!currentPassword || !newPassword) {
    res.status(400).json({ message: "Kata sandi saat ini dan kata sandi baru wajib diisi." });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ message: "Kata sandi baru minimal 6 karakter." });
    return;
  }

  try {
    const userRow = await getQuery("SELECT id, password_hash FROM users WHERE id = ?", [req.user.id]);
    if (!userRow) {
      res.status(404).json({ message: "User tidak ditemukan." });
      return;
    }
    const validPassword = await bcrypt.compare(currentPassword, userRow.password_hash || "");
    if (!validPassword) {
      res.status(400).json({ message: "Kata sandi saat ini tidak sesuai." });
      return;
    }
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await runQuery("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, req.user.id]);
    res.json({ message: "Kata sandi berhasil diubah." });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengubah kata sandi." });
  }
});

app.put("/api/auth/profile", authMiddleware, async (req, res) => {
  const { name, profile_picture } = req.body;
  const userId = req.user.id;
  
  if (!name) {
    res.status(400).json({ message: "Nama wajib diisi." });
    return;
  }

  try {
    await runQuery("UPDATE users SET name = ?, profile_picture = ? WHERE id = ?", [
      name,
      profile_picture || "",
      userId,
    ]);
    
    // Fetch updated user
    const userRow = await getQuery("SELECT id, name, email, role, profile_picture FROM users WHERE id = ?", [userId]);
    res.json({ message: "Profil berhasil diperbarui.", user: userRow });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui profil." });
  }
});

app.get("/api/users", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  try {
    const users = await allQuery(
      "SELECT id, name, email, role, created_at FROM users ORDER BY id DESC"
    );
    res.json(users);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil daftar user." });
  }
});

app.post("/api/users", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const { name, email, password, role } = req.body;
  if (!name || !email || !password) {
    res.status(400).json({ message: "Nama, email, dan password wajib diisi." });
    return;
  }

  const requestorRole = req.user.role;
  const requestedRole = (role || "user").toLowerCase();

  if (requestorRole === "manager" && requestedRole !== "user") {
    res.status(403).json({ message: "Manager hanya boleh membuat role user." });
    return;
  }

  if (!["admin", "manager", "user"].includes(requestedRole)) {
    res.status(400).json({ message: "Role tidak valid." });
    return;
  }

  try {
    const existing = await getQuery("SELECT id FROM users WHERE email = ?", [email]);
    if (existing) {
      res.status(409).json({ message: "Email sudah terdaftar." });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = await runQuery(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
      [name, email, passwordHash, requestedRole]
    );

    res.status(201).json({
      id: result.lastID,
      name,
      email,
      role: requestedRole,
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal membuat user." });
  }
});

app.patch(
  "/api/users/:id/role",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const { role } = req.body;
    const newRole = (role || "").toLowerCase();
    if (!["admin", "manager", "user"].includes(newRole)) {
      res.status(400).json({ message: "Role tidak valid." });
      return;
    }

    const userId = Number(req.params.id);
    if (!userId) {
      res.status(400).json({ message: "ID user tidak valid." });
      return;
    }

    if (req.user.id === userId && newRole !== "admin") {
      res.status(400).json({ message: "Admin tidak boleh menurunkan role dirinya sendiri." });
      return;
    }

    try {
      const existing = await getQuery("SELECT id FROM users WHERE id = ?", [userId]);
      if (!existing) {
        res.status(404).json({ message: "User tidak ditemukan." });
        return;
      }

      await runQuery("UPDATE users SET role = ? WHERE id = ?", [newRole, userId]);
      res.json({ message: "Role berhasil diubah.", role: newRole });
    } catch (error) {
      res.status(500).json({ message: "Gagal mengubah role." });
    }
  }
);

app.patch(
  "/api/users/:id/password",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const { password } = req.body;
    if (!password || password.length < 6) {
      res.status(400).json({ message: "Password minimal 6 karakter." });
      return;
    }

    const userId = Number(req.params.id);
    if (!userId) {
      res.status(400).json({ message: "ID user tidak valid." });
      return;
    }

    try {
      const existing = await getQuery("SELECT id FROM users WHERE id = ?", [userId]);
      if (!existing) {
        res.status(404).json({ message: "User tidak ditemukan." });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      await runQuery("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, userId]);
      res.json({ message: "Password berhasil diubah." });
    } catch (error) {
      res.status(500).json({ message: "Gagal mengubah password." });
    }
  }
);

app.patch(
  "/api/users/:id",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const { name, email, password, role } = req.body;
    const userId = Number(req.params.id);

    if (!userId) {
      res.status(400).json({ message: "ID user tidak valid." });
      return;
    }

    if (!name || !email) {
      res.status(400).json({ message: "Nama dan email wajib diisi." });
      return;
    }

    const newRole = (role || "user").toLowerCase();
    if (!["admin", "manager", "user"].includes(newRole)) {
      res.status(400).json({ message: "Role tidak valid." });
      return;
    }

    if (password && password.length < 6) {
      res.status(400).json({ message: "Password minimal 6 karakter." });
      return;
    }

    if (req.user.id === userId && newRole !== "admin") {
      res.status(400).json({ message: "Admin tidak boleh menurunkan role dirinya sendiri." });
      return;
    }

    try {
      const existing = await getQuery("SELECT id FROM users WHERE id = ?", [userId]);
      if (!existing) {
        res.status(404).json({ message: "User tidak ditemukan." });
        return;
      }

      const emailOwner = await getQuery("SELECT id FROM users WHERE email = ? AND id != ?", [
        email,
        userId,
      ]);
      if (emailOwner) {
        res.status(409).json({ message: "Email sudah terdaftar." });
        return;
      }

      if (password) {
        const passwordHash = await bcrypt.hash(password, 10);
        await runQuery(
          "UPDATE users SET name = ?, email = ?, role = ?, password_hash = ? WHERE id = ?",
          [name, email, newRole, passwordHash, userId]
        );
      } else {
        await runQuery("UPDATE users SET name = ?, email = ?, role = ? WHERE id = ?", [
          name,
          email,
          newRole,
          userId,
        ]);
      }

      const userRow = await getQuery(
        "SELECT id, name, email, role, created_at FROM users WHERE id = ?",
        [userId]
      );
      res.json({ message: "User berhasil diperbarui.", user: userRow });
    } catch (error) {
      res.status(500).json({ message: "Gagal memperbarui user." });
    }
  }
);

app.delete(
  "/api/users/:id",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const userId = Number(req.params.id);
    if (!userId) {
      res.status(400).json({ message: "ID user tidak valid." });
      return;
    }

    if (req.user.id === userId) {
      res.status(400).json({ message: "Admin tidak boleh menghapus dirinya sendiri." });
      return;
    }

    try {
      const existing = await getQuery("SELECT id, name FROM users WHERE id = ?", [userId]);
      if (!existing) {
        res.status(404).json({ message: "User tidak ditemukan." });
        return;
      }

      // Delete related orders and order items
      const userOrders = await allQuery("SELECT id FROM orders WHERE user_id = ?", [userId]);
      for (const order of userOrders) {
        await runQuery("DELETE FROM order_items WHERE order_id = ?", [order.id]);
      }
      await runQuery("DELETE FROM orders WHERE user_id = ?", [userId]);
      await runQuery("DELETE FROM user_point_history WHERE user_id = ?", [userId]);
      await runQuery("DELETE FROM user_points WHERE user_id = ?", [userId]);
      await runQuery("DELETE FROM user_addresses WHERE user_id = ?", [userId]);
      await runQuery("DELETE FROM users WHERE id = ?", [userId]);

      res.json({ message: `User "${existing.name}" berhasil dihapus.` });
    } catch (error) {
      res.status(500).json({ message: "Gagal menghapus user." });
    }
  }
);

app.get("/api/settings", async (req, res) => {
  try {
    const logoRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["logo_url"]);
    const profileRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", [
      "company_profile",
    ]);
    const bannersRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["hero_banners"]);
    const homePageRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["home_page"]);
    const brandsPageRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["brands_page"]);
    const layananPageRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["layanan_page"]);
    const catalogThumbsRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["catalog_thumbs"]);
    const qrisRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["qris_image_url"]);

    let companyProfile = { ...DEFAULT_COMPANY_PROFILE };
    if (profileRow?.value) {
      try {
        companyProfile = { ...companyProfile, ...JSON.parse(profileRow.value) };
      } catch (error) {
        // ignore invalid stored JSON and use defaults
      }
    }

    let heroBanners = { main: null, side1: null, side2: null };
    if (bannersRow?.value) {
      try {
        heroBanners = { ...heroBanners, ...JSON.parse(bannersRow.value) };
      } catch (error) {}
    }

    let homePageRaw = null;
    if (homePageRow?.value) {
      try {
        homePageRaw = JSON.parse(homePageRow.value);
      } catch (error) {}
    }
    const homePage = normalizeHomePage(homePageRaw, heroBanners);

    let brandsPageRaw = null;
    if (brandsPageRow?.value) {
      try {
        brandsPageRaw = JSON.parse(brandsPageRow.value);
      } catch (error) {}
    }
    const brandsPage = normalizeBrandsPage(brandsPageRaw);

    let layananPageRaw = null;
    if (layananPageRow?.value) {
      try {
        layananPageRaw = JSON.parse(layananPageRow.value);
      } catch (error) {}
    }
    const layananPage = normalizeLayananPage(layananPageRaw);
    let catalogThumbsRaw = null;
    if (catalogThumbsRow?.value) {
      try {
        catalogThumbsRaw = JSON.parse(catalogThumbsRow.value);
      } catch (error) {}
    }
    const catalogThumbs = normalizeCatalogThumbs(catalogThumbsRaw);

    let whatsappBotNumber = process.env.WHATSAPP_BOT_NUMBER || "";
    let sasaChatEnabled = true;
    let sasaChatIdleMinutes = 5;
    try {
      const waRow = await getQuery("SELECT value FROM app_settings WHERE key = 'whatsapp_settings'");
      if (waRow?.value) {
        const waSettings = JSON.parse(waRow.value);
        if (waSettings.botNumber) whatsappBotNumber = waSettings.botNumber;
        if (waSettings.webChatEnabled === false) sasaChatEnabled = false;
        const idle = Number(waSettings.webChatIdleMinutes);
        if (Number.isFinite(idle)) sasaChatIdleMinutes = Math.max(0, Math.min(180, Math.round(idle)));
      }
    } catch (_) {}

    let bankRows = [];
    try {
      bankRows = await allQuery(
        "SELECT id, bank_name, account_number, account_name, is_active, sort_order FROM bank_accounts WHERE is_active = 1 ORDER BY sort_order ASC, id ASC"
      );
    } catch (_error) {
      bankRows = [];
    }

    res.json({
      logoUrl: logoRow?.value || DEFAULT_LOGO_URL,
      companyProfile,
      heroBanners,
      homePage,
      brandsPage,
      layananPage,
      catalogThumbs,
      qrisImageUrl: qrisRow?.value || "",
      whatsappBotNumber,
      sasaChatEnabled,
      sasaChatIdleMinutes,
      tax: await getTaxSettingsFromDb(),
      paymentTimeout: await getPaymentTimeoutFromDb(),
      banks: bankRows.map(mapBankAccountRow),
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil settings." });
  }
});

app.put(
  "/api/admin/settings/profile",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const payload = req.body || {};
    const companyProfile = {
      name: String(payload.name || "").trim(),
      about: String(payload.about || "").trim(),
      vision: String(payload.vision || "").trim(),
      mission: String(payload.mission || "").trim(),
      email: String(payload.email || "").trim(),
      phone: String(payload.phone || "").trim(),
      address: String(payload.address || "").trim(),
    };

    try {
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["company_profile", JSON.stringify(companyProfile)]
      );
      res.json({ message: "Profil perusahaan berhasil disimpan.", companyProfile });
    } catch (error) {
      res.status(500).json({ message: "Gagal menyimpan profil perusahaan." });
    }
  }
);

app.post(
  "/api/admin/picture/upload",
  authMiddleware,
  requireRole(["admin"]),
  pictureMemoryUpload.single("image"),
  async (req, res) => {
    const folder = String(req.body?.folder || "slides").trim();
    if (!isValidFolder(folder)) {
      res.status(400).json({ message: "Folder upload tidak valid." });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "File gambar wajib diupload." });
      return;
    }
    try {
      const imageUrl = await processUpload(req.file, folder);
      res.json({ imageUrl, message: "File berhasil diupload dan dikompres." });
    } catch (error) {
      res.status(400).json({ message: error.message || "Gagal memproses upload gambar." });
    }
  }
);

app.post(
  "/api/admin/banners/upload-image",
  authMiddleware,
  requireRole(["admin"]),
  pictureMemoryUpload.single("image"),
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ message: "File gambar banner wajib diupload." });
      return;
    }
    try {
      const imageUrl = await processUpload(req.file, "slides");
      res.json({ imageUrl, message: "File berhasil diupload dan dikompres." });
    } catch (error) {
      res.status(400).json({ message: error.message || "Gagal memproses upload banner." });
    }
  }
);

app.put(
  "/api/admin/settings/hero_banners",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const payload = req.body || {};
    const heroBanners = {
      main: payload.main || null,
      side1: payload.side1 || null,
      side2: payload.side2 || null
    };

    try {
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["hero_banners", JSON.stringify(heroBanners)]
      );
      res.json({ message: "Pengaturan banner berhasil disimpan.", heroBanners });
    } catch (error) {
      res.status(500).json({ message: "Gagal menyimpan pengaturan banner." });
    }
  }
);

app.put(
  "/api/admin/settings/home_page",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const payload = req.body || {};
    const homePage = normalizeHomePage({
      layoutVersion: payload.layoutVersion || HOME_LAYOUT_VERSION,
      tagline: payload.tagline,
      sectionTitle: payload.sectionTitle,
      slides: payload.slides,
      features: payload.features,
      exploreSection: payload.exploreSection,
      shippingSection: payload.shippingSection,
      showcaseSection: payload.showcaseSection,
      aboutSection: payload.aboutSection,
      footerSection: payload.footerSection,
    });

    try {
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["home_page", JSON.stringify(homePage)]
      );
      res.json({ message: "Pengaturan halaman utama berhasil disimpan.", homePage });
    } catch (error) {
      res.status(500).json({ message: "Gagal menyimpan pengaturan halaman utama." });
    }
  }
);

app.put(
  "/api/admin/settings/brands_page",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const brandsPage = normalizeBrandsPage(req.body || {});
    try {
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["brands_page", JSON.stringify(brandsPage)]
      );
      res.json({ message: "Teks pengantar Daftar Merek berhasil disimpan.", brandsPage });
    } catch (error) {
      res.status(500).json({ message: "Gagal menyimpan teks pengantar Daftar Merek." });
    }
  }
);

app.put(
  "/api/admin/settings/layanan_page",
  authMiddleware,
  requireRole(["admin", "manager"]),
  async (req, res) => {
    const layananPage = normalizeLayananPage(req.body || {});
    try {
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["layanan_page", JSON.stringify(layananPage)]
      );
      res.json({ message: "Teks halaman Layanan berhasil disimpan.", layananPage });
    } catch (error) {
      res.status(500).json({ message: "Gagal menyimpan teks halaman Layanan." });
    }
  }
);

app.put(
  "/api/admin/settings/catalog_thumbs",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const catalogThumbs = normalizeCatalogThumbs(req.body || {});
    try {
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["catalog_thumbs", JSON.stringify(catalogThumbs)]
      );
      res.json({ message: "Gambar kategori berhasil disimpan.", catalogThumbs });
    } catch (error) {
      res.status(500).json({ message: "Gagal menyimpan gambar kategori." });
    }
  }
);

app.post("/api/newsletter/subscribe", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ message: "Alamat e-mail tidak valid." });
    return;
  }
  try {
    await runQuery("INSERT INTO newsletter_subscribers (email) VALUES (?)", [email]);
    res.json({ message: "Terima kasih! E-mail Anda berhasil didaftarkan." });
  } catch (error) {
    if (String(error?.message || "").includes("UNIQUE")) {
      res.json({ message: "E-mail ini sudah terdaftar. Terima kasih!" });
      return;
    }
    res.status(500).json({ message: "Gagal mendaftarkan e-mail. Coba lagi nanti." });
  }
});

const LAYANAN_TYPE_RULES = {
  kerjasama: { required: ["name", "phone", "email", "partnershipType", "city", "message"] },
  custom: {
    required: ["name", "phone", "email", "orderKind", "boardType", "thickness", "size", "qty", "city", "message"],
  },
  komplain: { required: ["name", "phone", "orderNumber", "claimType", "message", "expectation"], fileRequired: true },
  konsultasi: { required: ["name", "phone", "goal", "application", "message"] },
};
const LAYANAN_TYPE_PREFIX = {
  kerjasama: "KS",
  custom: "CT",
  komplain: "KP",
  konsultasi: "KN",
};
const layananRate = new Map();

function layananRateLimited(ip) {
  const now = Date.now();
  const bucket = layananRate.get(ip) || { count: 0, start: now };
  if (now - bucket.start > 60 * 60 * 1000) {
    bucket.count = 0;
    bucket.start = now;
  }
  bucket.count += 1;
  layananRate.set(ip, bucket);
  return bucket.count > 8;
}

function makeLayananTicket(type) {
  const prefix = LAYANAN_TYPE_PREFIX[type] || "LY";
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `SJS-${prefix}-${day}-${rand}`;
}

app.post("/api/layanan", optionalAuth, layananUploadMiddleware, async (req, res) => {
  const type = String(req.body?.type || "").trim();
  const rules = LAYANAN_TYPE_RULES[type];
  if (!rules) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    res.status(400).json({ message: "Jenis layanan tidak valid." });
    return;
  }

  const ip = String(req.ip || req.headers["x-forwarded-for"] || "local").split(",")[0].trim();
  if (layananRateLimited(ip)) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    res.status(429).json({ message: "Terlalu banyak pengiriman. Coba lagi nanti." });
    return;
  }

  const payload = {};
  for (const [key, value] of Object.entries(req.body || {})) {
    if (key === "type") continue;
    payload[key] = String(value || "").trim();
  }

  const missing = rules.required.find((field) => !payload[field]);
  if (missing) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    res.status(400).json({ message: "Lengkapi data yang wajib diisi." });
    return;
  }

  const phoneDigits = String(payload.phone || "").replace(/\D/g, "");
  if (phoneDigits.length < 8) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    res.status(400).json({ message: "Nomor WhatsApp tidak valid." });
    return;
  }

  if (payload.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    res.status(400).json({ message: "Alamat e-mail tidak valid." });
    return;
  }

  if (rules.fileRequired && !req.file) {
    res.status(400).json({ message: "Foto atau lampiran wajib diunggah." });
    return;
  }

  if (type === "komplain" && req.file) {
    const isImage = String(req.file.mimetype || "").startsWith("image/");
    const ext = path.extname(req.file.originalname || req.file.filename || "").toLowerCase();
    if (!isImage && ![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
      fs.unlink(req.file.path, () => {});
      res.status(400).json({ message: "Klaim wajib memakai foto JPG atau PNG." });
      return;
    }
  }

  try {
    let ticketCode = makeLayananTicket(type);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const exists = await getQuery("SELECT id FROM layanan_requests WHERE ticket_code = ?", [ticketCode]);
      if (!exists) break;
      ticketCode = makeLayananTicket(type);
    }

    await runQuery(
      `INSERT INTO layanan_requests
        (ticket_code, type, user_id, name, email, phone, company, payload, attachment_path, attachment_name, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`,
      [
        ticketCode,
        type,
        req.user?.id || null,
        payload.name,
        payload.email || null,
        payload.phone,
        payload.company || null,
        JSON.stringify(payload),
        req.file ? req.file.filename : null,
        req.file ? req.file.originalname : null,
      ]
    );
    res.json({
      message: "Permintaan terkirim. Tim SJS akan menghubungi via WhatsApp dalam 1 hari kerja.",
      ticketCode,
    });
  } catch (error) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    res.status(500).json({ message: "Gagal mengirim permintaan. Coba lagi nanti." });
  }
});

app.get("/api/admin/layanan", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  try {
    const rows = await allQuery(
      `SELECT id, ticket_code, type, user_id, name, email, phone, company, payload, attachment_name, status, created_at
       FROM layanan_requests ORDER BY id DESC LIMIT 200`
    );
    res.json(
      rows.map((row) => {
        let details = {};
        try {
          details = JSON.parse(row.payload || "{}");
        } catch {
          details = {};
        }
        return { ...row, payload: details, hasAttachment: Boolean(row.attachment_name) };
      })
    );
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat permintaan layanan." });
  }
});

app.patch("/api/admin/layanan/:id", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status || "").trim();
  if (!id || !["new", "in_progress", "done"].includes(status)) {
    res.status(400).json({ message: "Status tidak valid." });
    return;
  }
  try {
    const result = await runQuery("UPDATE layanan_requests SET status = ? WHERE id = ?", [status, id]);
    if (!result.changes) {
      res.status(404).json({ message: "Permintaan tidak ditemukan." });
      return;
    }
    res.json({ message: "Status diperbarui.", status });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui status." });
  }
});

app.get("/api/admin/layanan/:id/file", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID tidak valid." });
    return;
  }
  try {
    const row = await getQuery("SELECT attachment_path, attachment_name FROM layanan_requests WHERE id = ?", [id]);
    if (!row?.attachment_path) {
      res.status(404).json({ message: "Tidak ada lampiran." });
      return;
    }
    const abs = path.join(layananUploadDir, path.basename(row.attachment_path));
    if (!fs.existsSync(abs)) {
      res.status(404).json({ message: "Berkas tidak ditemukan." });
      return;
    }
    res.download(abs, row.attachment_name || "lampiran");
  } catch (error) {
    res.status(500).json({ message: "Gagal mengunduh lampiran." });
  }
});

app.post(
  "/api/admin/settings/qris-upload",
  authMiddleware,
  requireRole(["admin"]),
  qrisImageUpload.single("image"),
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ message: "File gambar QRIS wajib diupload." });
      return;
    }
    res.json({ imageUrl: `/qris/${req.file.filename}` });
  }
);

app.put(
  "/api/admin/settings/payment",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const payload = req.body || {};
    const qrisImageUrl = payload.qrisImageUrl || "";

    try {
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["qris_image_url", qrisImageUrl]
      );
      res.json({ message: "Pengaturan pembayaran berhasil disimpan.", qrisImageUrl });
    } catch (error) {
      res.status(500).json({ message: "Gagal menyimpan pengaturan pembayaran." });
    }
  }
);

function mapBankAccountRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    bankName: row.bank_name,
    accountNumber: row.account_number,
    accountName: row.account_name || "",
    isActive: Number(row.is_active) !== 0,
    sortOrder: Number(row.sort_order) || 0,
  };
}

const ORDER_SELECT_FIELDS =
  "orders.id, orders.user_id, orders.customer_name, orders.customer_phone, orders.customer_address, orders.payment_method, orders.total, orders.status, orders.fulfillment_entity, orders.shipping_method, orders.shipping_fee, orders.products_subtotal, orders.shipping_meta, orders.tax_mode, orders.tax_percent, orders.tax_amount, orders.payment_proof_name, orders.payment_proof_at, orders.payment_due_at, orders.void_reason, orders.shipment_status, orders.tracking_number, orders.tracking_url, orders.shipment_note, orders.shipment_updated_at, orders.created_at, users.email AS customer_email";

function mapOrderRow(row) {
  if (!row) return null;
  const { payment_proof_path, ...rest } = row;
  return {
    ...rest,
    hasPaymentProof: Boolean(row.payment_proof_name || payment_proof_path),
    paymentProofName: row.payment_proof_name || "",
    paymentProofAt: row.payment_proof_at || "",
    paymentDueAt: row.payment_due_at || "",
    voidReason: row.void_reason || "",
    ...mapShipmentFields(row),
  };
}

async function decorateOrderPaymentTimeout(mapped) {
  if (!mapped) return mapped;
  const settings = await getPaymentTimeoutFromDb();
  const method = String(mapped.payment_method || "").toLowerCase();
  const applies = Boolean(settings.enabled && method !== "cod");
  const due = applies
    ? computePaymentDueAt(mapped.created_at, mapped.paymentDueAt || mapped.payment_due_at, settings.totalMinutes)
    : null;
  return {
    ...mapped,
    paymentTimeoutEnabled: applies,
    paymentTimeoutLabel: formatDurationId(settings.totalMinutes),
    paymentDueAt: due ? due.toISOString() : "",
  };
}

function unlinkPaymentProofFile(storedPath) {
  const name = path.basename(String(storedPath || ""));
  if (!name) return;
  const abs = path.join(paymentProofUploadDir, name);
  fs.unlink(abs, () => {});
}

function formatIdr(amount) {
  return `Rp ${Number(amount || 0).toLocaleString("id-ID")}`;
}

async function notifyAdminsPaymentProof(order) {
  const title = `Bukti bayar order #${order.id}`;
  const message = `${order.customer_name} mengunggah bukti pembayaran ${formatIdr(order.total)}. Metode: ${order.payment_method || "-"}.`;
  await runQuery(
    "INSERT INTO admin_notifications (type, title, message, order_id) VALUES (?, ?, ?, ?)",
    ["payment_proof", title, message, order.id]
  );

  let notifyPhone = "";
  try {
    const waRow = await getQuery("SELECT value FROM app_settings WHERE key = 'whatsapp_settings'");
    if (waRow?.value) {
      const waSettings = JSON.parse(waRow.value);
      notifyPhone = String(waSettings.notifyPhone || "").trim();
    }
  } catch (_error) {}
  if (!notifyPhone) {
    try {
      const profileRow = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["company_profile"]);
      if (profileRow?.value) {
        const profile = JSON.parse(profileRow.value);
        notifyPhone = String(profile.phone || "").trim();
      }
    } catch (_error) {}
  }
  if (!notifyPhone) return;

  const waText = [
    "SJS — Bukti bayar baru",
    `Order #${order.id}`,
    `Nama: ${order.customer_name}`,
    `Telepon: ${order.customer_phone || "-"}`,
    `Total: ${formatIdr(order.total)}`,
    `Metode: ${order.payment_method || "-"}`,
    "Cek Panel Admin → Pesanan untuk melihat bukti.",
  ].join("\n");

  try {
    await sendFonnteMessage(notifyPhone, waText);
  } catch (error) {
    console.error("Gagal kirim notifikasi WA bukti bayar:", error);
  }
}

async function getTaxSettingsFromDb() {
  const row = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["tax_settings"]);
  if (!row?.value) return normalizeTaxSettings({ mode: "none", percent: 11 });
  try {
    return normalizeTaxSettings(JSON.parse(row.value));
  } catch {
    return normalizeTaxSettings({ mode: "none", percent: 11 });
  }
}

app.get("/api/admin/settings/mail", authMiddleware, requireRole(["admin"]), async (_req, res) => {
  try {
    const settings = await getMailSettings();
    res.json({ settings: publicMailSettings(settings) });
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat pengaturan email." });
  }
});

app.put("/api/admin/settings/mail", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const current = await getStoredMailSettings();
    const incoming = req.body?.settings || req.body || {};
    const nextPass = String(incoming.pass || "");
    const stored = {
      host: String(incoming.host || "").trim(),
      port: Number(incoming.port) || 587,
      secure: Boolean(incoming.secure),
      user: String(incoming.user || "").trim(),
      pass: nextPass || String(current.pass || ""),
      from: String(incoming.from || "").trim(),
    };
    await runQuery(
      "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ["mail_settings", JSON.stringify(stored)]
    );
    const settings = mergeMailSettings(stored);
    res.json({
      message: "Pengaturan email berhasil disimpan.",
      settings: publicMailSettings(settings),
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan pengaturan email." });
  }
});

app.post("/api/admin/settings/mail/test", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const to = String(req.body?.to || req.user?.email || "").trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    res.status(400).json({ message: "Masukkan email tujuan yang valid." });
    return;
  }
  try {
    const settings = await getMailSettings();
    if (!isMailConfigured(settings)) {
      res.status(400).json({ message: "SMTP belum lengkap. Isi host, pengirim, dan password." });
      return;
    }
    await sendMail(settings, {
      to,
      subject: "Tes email SJS",
      text: "Ini email percobaan dari panel admin PT Sahabat Jaya Sukses. Pengaturan SMTP sudah berjalan.",
      html: "<p>Ini email percobaan dari panel admin PT Sahabat Jaya Sukses. Pengaturan SMTP sudah berjalan.</p>",
    });
    res.json({ message: `Email percobaan terkirim ke ${to}.` });
  } catch (error) {
    console.error("Gagal tes email:", error);
    res.status(500).json({ message: "Gagal mengirim email percobaan. Periksa host, port, dan password SMTP." });
  }
});

app.get("/api/admin/settings/tax", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    res.json({ settings: await getTaxSettingsFromDb() });
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat pengaturan pajak." });
  }
});

app.put("/api/admin/settings/tax", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const settings = normalizeTaxSettings(req.body?.settings || req.body || {});
    await runQuery(
      "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ["tax_settings", JSON.stringify(settings)]
    );
    res.json({ message: "Pengaturan pajak berhasil disimpan.", settings });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan pengaturan pajak." });
  }
});

async function getPaymentTimeoutFromDb() {
  const row = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["payment_timeout"]);
  if (!row?.value) return normalizePaymentTimeout({ enabled: true, hours: 24, minutes: 0 });
  try {
    return normalizePaymentTimeout(JSON.parse(row.value));
  } catch {
    return normalizePaymentTimeout({ enabled: true, hours: 24, minutes: 0 });
  }
}

let paymentExpireRunning = false;
async function expireUnpaidOrders() {
  if (paymentExpireRunning) return;
  paymentExpireRunning = true;
  try {
    const settings = await getPaymentTimeoutFromDb();
    if (!settings.enabled) return;
    const orders = await allQuery(
      "SELECT * FROM orders WHERE LOWER(status) = 'unpaid' AND LOWER(COALESCE(payment_method, '')) != 'cod'"
    );
    for (const order of orders) {
      if (!shouldAutoCancelPayment(order, settings)) continue;
      try {
        await withTransaction(async () => {
          const fresh = await getQuery("SELECT * FROM orders WHERE id = ?", [order.id]);
          if (!shouldAutoCancelPayment(fresh, settings)) return;
          await reverseOrderEffects(fresh, { reason: "timeout" });
          await runQuery("UPDATE orders SET status = ?, void_reason = ?, shipment_status = ? WHERE id = ?", [
            "void",
            "timeout",
            "cancelled",
            order.id,
          ]);
        });
        console.log(`Order #${order.id} dibatalkan otomatis (batas waktu bayar).`);
      } catch (error) {
        console.error(`Gagal auto-batal order #${order.id}:`, error);
      }
    }
  } catch (error) {
    console.error("Gagal memproses batas waktu pembayaran:", error);
  } finally {
    paymentExpireRunning = false;
  }
}

app.get("/api/admin/settings/payment-timeout", authMiddleware, requireRole(["admin"]), async (_req, res) => {
  try {
    res.json({ settings: await getPaymentTimeoutFromDb() });
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat batas waktu pembayaran." });
  }
});

app.put("/api/admin/settings/payment-timeout", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const settings = normalizePaymentTimeout(req.body?.settings || req.body || {});
    await runQuery(
      "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ["payment_timeout", JSON.stringify(settings)]
    );
    res.json({ message: "Batas waktu pembayaran berhasil disimpan.", settings });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan batas waktu pembayaran." });
  }
});

app.get("/api/admin/banks", authMiddleware, requireRole(["admin"]), async (_req, res) => {
  try {
    const rows = await allQuery(
      "SELECT id, bank_name, account_number, account_name, is_active, sort_order FROM bank_accounts ORDER BY sort_order ASC, id ASC"
    );
    res.json(rows.map(mapBankAccountRow));
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat master bank." });
  }
});

app.post("/api/admin/banks", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const bankName = String(req.body?.bankName || "").trim();
  const accountNumber = String(req.body?.accountNumber || "").trim();
  const accountName = String(req.body?.accountName || "").trim();
  const isActive = req.body?.isActive !== false;
  const sortOrder = Number(req.body?.sortOrder) || 0;
  if (!bankName || !accountNumber) {
    res.status(400).json({ message: "Nama bank dan nomor rekening wajib diisi." });
    return;
  }
  try {
    const result = await runQuery(
      "INSERT INTO bank_accounts (bank_name, account_number, account_name, is_active, sort_order) VALUES (?, ?, ?, ?, ?)",
      [bankName, accountNumber, accountName, isActive ? 1 : 0, sortOrder]
    );
    const row = await getQuery(
      "SELECT id, bank_name, account_number, account_name, is_active, sort_order FROM bank_accounts WHERE id = ?",
      [result.lastID]
    );
    res.status(201).json({ message: "Rekening bank ditambahkan.", bank: mapBankAccountRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal menambah rekening bank." });
  }
});

app.put("/api/admin/banks/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID bank tidak valid." });
    return;
  }
  const bankName = String(req.body?.bankName || "").trim();
  const accountNumber = String(req.body?.accountNumber || "").trim();
  const accountName = String(req.body?.accountName || "").trim();
  const isActive = req.body?.isActive !== false;
  const sortOrder = Number(req.body?.sortOrder) || 0;
  if (!bankName || !accountNumber) {
    res.status(400).json({ message: "Nama bank dan nomor rekening wajib diisi." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id FROM bank_accounts WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Rekening bank tidak ditemukan." });
      return;
    }
    await runQuery(
      "UPDATE bank_accounts SET bank_name = ?, account_number = ?, account_name = ?, is_active = ?, sort_order = ? WHERE id = ?",
      [bankName, accountNumber, accountName, isActive ? 1 : 0, sortOrder, id]
    );
    const row = await getQuery(
      "SELECT id, bank_name, account_number, account_name, is_active, sort_order FROM bank_accounts WHERE id = ?",
      [id]
    );
    res.json({ message: "Rekening bank diperbarui.", bank: mapBankAccountRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui rekening bank." });
  }
});

app.delete("/api/admin/banks/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID bank tidak valid." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id FROM bank_accounts WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Rekening bank tidak ditemukan." });
      return;
    }
    await runQuery("DELETE FROM bank_accounts WHERE id = ?", [id]);
    res.json({ message: "Rekening bank dihapus." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus rekening bank." });
  }
});

async function getShippingSettingsFromDb() {
  const row = await getQuery("SELECT value FROM app_settings WHERE key = ?", ["shipping_settings"]);
  if (!row?.value) return mergeShippingSettings(DEFAULT_SHIPPING_SETTINGS);
  try {
    return mergeShippingSettings(JSON.parse(row.value));
  } catch {
    return mergeShippingSettings(DEFAULT_SHIPPING_SETTINGS);
  }
}

app.get("/api/shipping/options", async (req, res) => {
  try {
    const settings = await getShippingSettingsFromDb();
    res.json({ options: getShippingOptions(settings) });
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat opsi pengiriman." });
  }
});

app.post("/api/shipping/resolve-location", async (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) {
    res.status(400).json({
      message: "Tempel link Maps, share location WhatsApp, atau koordinat lat,lng.",
    });
    return;
  }
  try {
    const resolved = await resolveLocationFromText(text);
    if (!resolved) {
      res.status(400).json({
        message:
          "Tidak bisa membaca koordinat dari link itu. Salin ulang link Google Maps yang lengkap.",
      });
      return;
    }
    res.json(resolved);
  } catch (error) {
    res.status(400).json({ message: error.message || "Gagal membaca lokasi dari tautan." });
  }
});

app.post("/api/shipping/quote", authMiddleware, async (req, res) => {
  const { method, address, destLat, destLng, productsSubtotal } = req.body || {};
  if (!method) {
    res.status(400).json({ message: "Pilih metode pengiriman." });
    return;
  }
  try {
    const settings = await getShippingSettingsFromDb();
    const methodKey = String(method).trim();
    const customCfg = (settings.customMethods || []).find((m) => m.id === methodKey);
    const storeNeedsDestination =
      methodKey === "store" &&
      settings.storeDelivery?.requireGpsQuote !== false &&
      Number(settings.storeDelivery?.perKmRate) > 0;
    const customNeedsDestination =
      Boolean(customCfg) &&
      customCfg.requireGpsQuote !== false &&
      Number(customCfg.perKmRate) > 0;
    const needsDestination =
      methodKey === "lalamove" ||
      methodKey === "gosend" ||
      storeNeedsDestination ||
      customNeedsDestination;
    if (!address && !(destLat && destLng) && needsDestination) {
      res.status(400).json({ message: "Isi alamat pengiriman terlebih dahulu." });
      return;
    }
    const quote = await calculateShippingQuote({
      method: methodKey,
      address: String(address || "").trim(),
      destLat,
      destLng,
      productsSubtotal: Number(productsSubtotal) || 0,
      settings,
    });
    res.json(quote);
  } catch (error) {
    res.status(400).json({ message: error.message || "Gagal menghitung ongkir." });
  }
});

app.get("/api/admin/settings/shipping", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const settings = await getShippingSettingsFromDb();
    const providers = getShippingProviderStatus();
    res.json({
      settings,
      lalamoveConfigured: providers.lalamove.configured,
      gosendConfigured: providers.gosend.configured,
      providers,
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat pengaturan pengiriman." });
  }
});

app.post("/api/admin/settings/shipping/resolve-location", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) {
    res.status(400).json({
      message: "Tempel link Maps, share location WhatsApp, atau koordinat lat,lng.",
    });
    return;
  }
  try {
    const resolved = await resolveLocationFromText(text);
    if (!resolved) {
      res.status(400).json({
        message:
          "Tidak bisa membaca koordinat. Kirim lokasi biasa di WhatsApp (bukan live location), lalu salin link Maps-nya.",
      });
      return;
    }
    res.json(resolved);
  } catch (error) {
    res.status(400).json({ message: error.message || "Gagal membaca lokasi dari tautan." });
  }
});

app.post("/api/admin/settings/shipping/test", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const provider = String(req.body?.provider || "").toLowerCase();
    if (!["lalamove", "gosend", "all"].includes(provider)) {
      res.status(400).json({ message: "Provider harus lalamove, gosend, atau all." });
      return;
    }
    const settings = await getShippingSettingsFromDb();
    if (provider === "all") {
      const [lalamove, gosend] = await Promise.all([
        testShippingProvider("lalamove", settings),
        testShippingProvider("gosend", settings),
      ]);
      res.json({ results: [lalamove, gosend] });
      return;
    }
    const result = await testShippingProvider(provider, settings);
    res.json(result);
  } catch (error) {
    res.status(400).json({ message: error.message || "Gagal menguji koneksi API." });
  }
});

app.put("/api/admin/settings/shipping", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const payload = req.body?.settings || req.body || {};
    const settings = mergeShippingSettings(payload);
    const originLat = Number(settings.originLat);
    const originLng = Number(settings.originLng);
    if (
      !Number.isFinite(originLat) ||
      !Number.isFinite(originLng) ||
      (Math.abs(originLat) < 0.0001 && Math.abs(originLng) < 0.0001)
    ) {
      res.status(400).json({
        message: "Koordinat gudang tidak valid. Ambil dari GPS, link Maps, atau share location WhatsApp.",
      });
      return;
    }
    await runQuery(
      "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ["shipping_settings", JSON.stringify(settings)]
    );
    res.json({ message: "Pengaturan pengiriman berhasil disimpan.", settings });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan pengaturan pengiriman." });
  }
});

function mapUserAddressRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    label: row.label || "",
    recipientName: row.recipient_name,
    phone: row.phone,
    address: row.address,
    lat: row.lat != null ? Number(row.lat) : null,
    lng: row.lng != null ? Number(row.lng) : null,
    isDefault: Boolean(row.is_default),
    createdAt: row.created_at,
  };
}

async function clearDefaultAddresses(userId) {
  await runQuery("UPDATE user_addresses SET is_default = 0 WHERE user_id = ?", [userId]);
}

app.get("/api/addresses", authMiddleware, async (req, res) => {
  try {
    const rows = await allQuery(
      "SELECT id, user_id, label, recipient_name, phone, address, lat, lng, is_default, created_at FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC",
      [req.user.id]
    );
    res.json(rows.map(mapUserAddressRow));
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat alamat." });
  }
});

app.post("/api/addresses", authMiddleware, async (req, res) => {
  const { label, recipientName, phone, address, lat, lng, isDefault } = req.body || {};
  const name = String(recipientName || "").trim();
  const phoneStr = String(phone || "").trim();
  const addressStr = String(address || "").trim();
  if (!name || !phoneStr || !addressStr) {
    res.status(400).json({ message: "Nama penerima, telepon, dan alamat wajib diisi." });
    return;
  }
  try {
    const latNum = lat != null && lat !== "" ? Number(lat) : null;
    const lngNum = lng != null && lng !== "" ? Number(lng) : null;
    const wantDefault = Boolean(isDefault);
    const countRow = await getQuery("SELECT COUNT(*) AS c FROM user_addresses WHERE user_id = ?", [req.user.id]);
    const isFirst = Number(countRow?.c || 0) === 0;
    const setDefault = wantDefault || isFirst;

    if (setDefault) await clearDefaultAddresses(req.user.id);

    const result = await runQuery(
      `INSERT INTO user_addresses (user_id, label, recipient_name, phone, address, lat, lng, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        String(label || "").trim(),
        name,
        phoneStr,
        addressStr,
        Number.isFinite(latNum) ? latNum : null,
        Number.isFinite(lngNum) ? lngNum : null,
        setDefault ? 1 : 0,
      ]
    );
    const row = await getQuery(
      "SELECT id, user_id, label, recipient_name, phone, address, lat, lng, is_default, created_at FROM user_addresses WHERE id = ?",
      [result.lastID]
    );
    res.status(201).json({ message: "Alamat berhasil ditambahkan.", address: mapUserAddressRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal menambah alamat." });
  }
});

app.put("/api/addresses/:id", authMiddleware, async (req, res) => {
  const addressId = Number(req.params.id);
  if (!addressId) {
    res.status(400).json({ message: "ID alamat tidak valid." });
    return;
  }
  const { label, recipientName, phone, address, lat, lng, isDefault } = req.body || {};
  const name = String(recipientName || "").trim();
  const phoneStr = String(phone || "").trim();
  const addressStr = String(address || "").trim();
  if (!name || !phoneStr || !addressStr) {
    res.status(400).json({ message: "Nama penerima, telepon, dan alamat wajib diisi." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id, user_id FROM user_addresses WHERE id = ?", [addressId]);
    if (!existing || existing.user_id !== req.user.id) {
      res.status(404).json({ message: "Alamat tidak ditemukan." });
      return;
    }
    const latNum = lat != null && lat !== "" ? Number(lat) : null;
    const lngNum = lng != null && lng !== "" ? Number(lng) : null;
    const current = await getQuery(
      "SELECT is_default FROM user_addresses WHERE id = ? AND user_id = ?",
      [addressId, req.user.id]
    );
    let defaultFlag = current?.is_default ? 1 : 0;
    if (typeof isDefault === "boolean") {
      if (isDefault) {
        await clearDefaultAddresses(req.user.id);
        defaultFlag = 1;
      } else {
        defaultFlag = 0;
      }
    }

    await runQuery(
      `UPDATE user_addresses SET label = ?, recipient_name = ?, phone = ?, address = ?, lat = ?, lng = ?, is_default = ?
       WHERE id = ? AND user_id = ?`,
      [
        String(label || "").trim(),
        name,
        phoneStr,
        addressStr,
        Number.isFinite(latNum) ? latNum : null,
        Number.isFinite(lngNum) ? lngNum : null,
        defaultFlag,
        addressId,
        req.user.id,
      ]
    );
    const row = await getQuery(
      "SELECT id, user_id, label, recipient_name, phone, address, lat, lng, is_default, created_at FROM user_addresses WHERE id = ?",
      [addressId]
    );
    res.json({ message: "Alamat berhasil diperbarui.", address: mapUserAddressRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui alamat." });
  }
});

app.put("/api/addresses/:id/default", authMiddleware, async (req, res) => {
  const addressId = Number(req.params.id);
  if (!addressId) {
    res.status(400).json({ message: "ID alamat tidak valid." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id, user_id FROM user_addresses WHERE id = ?", [addressId]);
    if (!existing || existing.user_id !== req.user.id) {
      res.status(404).json({ message: "Alamat tidak ditemukan." });
      return;
    }
    await clearDefaultAddresses(req.user.id);
    await runQuery("UPDATE user_addresses SET is_default = 1 WHERE id = ? AND user_id = ?", [
      addressId,
      req.user.id,
    ]);
    res.json({ message: "Alamat default berhasil diatur." });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengatur alamat default." });
  }
});

app.delete("/api/addresses/:id", authMiddleware, async (req, res) => {
  const addressId = Number(req.params.id);
  if (!addressId) {
    res.status(400).json({ message: "ID alamat tidak valid." });
    return;
  }
  try {
    const existing = await getQuery(
      "SELECT id, user_id, is_default FROM user_addresses WHERE id = ?",
      [addressId]
    );
    if (!existing || existing.user_id !== req.user.id) {
      res.status(404).json({ message: "Alamat tidak ditemukan." });
      return;
    }
    await runQuery("DELETE FROM user_addresses WHERE id = ? AND user_id = ?", [addressId, req.user.id]);
    if (existing.is_default) {
      const next = await getQuery(
        "SELECT id FROM user_addresses WHERE user_id = ? ORDER BY id DESC LIMIT 1",
        [req.user.id]
      );
      if (next) {
        await runQuery("UPDATE user_addresses SET is_default = 1 WHERE id = ?", [next.id]);
      }
    }
    res.json({ message: "Alamat berhasil dihapus." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus alamat." });
  }
});

app.get("/api/categories", async (req, res) => {
  try {
    const categories = await allQuery(
      "SELECT id, name FROM categories ORDER BY name ASC"
    );
    const subs = await allQuery(
      "SELECT id, category_id, name FROM subcategories ORDER BY name ASC"
    );
    const counts = await allQuery(
      "SELECT category as categoryName, subcategory as subName, COUNT(*) as count FROM products GROUP BY category, subcategory"
    );

    const countMap = new Map();
    counts.forEach((c) => {
      countMap.set(`${c.categoryName}|||${c.subName}`, c.count);
    });

    const byCategory = new Map();
    categories.forEach((c) => {
      byCategory.set(c.id, { id: c.id, name: c.name, count: 0, subcategories: [] });
    });

    subs.forEach((s) => {
      const cat = byCategory.get(s.category_id);
      if (!cat) return;
      const c = Number(countMap.get(`${cat.name}|||${s.name}`) || 0);
      cat.count += c;
      cat.subcategories.push({ id: s.id, name: s.name, count: c });
    });

    res.json(Array.from(byCategory.values()));
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil kategori." });
  }
});

const BRAND_LOGO_PRESETS = {
  center: { x: 50, y: 50 },
  "top-left": { x: 16, y: 16 },
  "top-right": { x: 84, y: 16 },
  "bottom-left": { x: 16, y: 84 },
  "bottom-right": { x: 84, y: 84 },
};

function normalizeBrandLogoPosition(value) {
  const position = String(value || "")
    .trim()
    .toLowerCase();
  if (position === "custom" || BRAND_LOGO_PRESETS[position]) return position;
  return "bottom-right";
}

function clampBrandLogoCoord(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(92, Math.max(8, Math.round(number * 10) / 10));
}

function clampBrandLogoScale(value, fallback = 30) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(70, Math.max(8, Math.round(number * 10) / 10));
}

function brandLogoCoords(position, x, y) {
  const preset = BRAND_LOGO_PRESETS[position] || BRAND_LOGO_PRESETS["bottom-right"];
  return {
    position: normalizeBrandLogoPosition(position),
    x: clampBrandLogoCoord(x, preset.x),
    y: clampBrandLogoCoord(y, preset.y),
  };
}

function mapBrandRow(row) {
  const coords = brandLogoCoords(row.logo_position, row.logo_x, row.logo_y);
  return {
    id: row.id,
    name: row.name,
    coverUrl: row.cover_url || "",
    logoUrl: row.logo_url || "",
    logoPosition: coords.position,
    logoX: coords.x,
    logoY: coords.y,
    logoScale: clampBrandLogoScale(row.logo_scale, 30),
    sortOrder: Number(row.sort_order) || 0,
    category: String(row.category || "").trim(),
    categories: [],
  };
}

app.get("/api/brands", async (req, res) => {
  try {
    const rows = await allQuery("SELECT * FROM brands ORDER BY sort_order ASC, id ASC");
    const products = await allQuery("SELECT name, category FROM products");
    res.json(
      rows.map((row) => {
        const brand = mapBrandRow(row);
        const cats = new Set();
        if (brand.category) cats.add(brand.category);
        const needle = String(brand.name || "").trim().toLowerCase();
        if (needle) {
          products.forEach((product) => {
            const productName = String(product.name || "").toLowerCase();
            const category = String(product.category || "").trim();
            if (category && productName.includes(needle)) cats.add(category);
          });
        }
        brand.categories = Array.from(cats);
        return brand;
      })
    );
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil daftar merek." });
  }
});

app.post("/api/admin/brands", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const coverUrl = String(req.body?.coverUrl || "").trim();
  const logoUrl = String(req.body?.logoUrl || "").trim();
  const coords = brandLogoCoords(req.body?.logoPosition, req.body?.logoX, req.body?.logoY);
  const logoScale = clampBrandLogoScale(req.body?.logoScale, 30);
  const sortOrder = Number(req.body?.sortOrder);
  const category = String(req.body?.category || "").trim().slice(0, 80);
  if (!name) {
    res.status(400).json({ message: "Nama merek wajib diisi." });
    return;
  }
  try {
    const result = await runQuery(
      "INSERT INTO brands (name, cover_url, logo_url, logo_position, logo_x, logo_y, logo_scale, sort_order, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        name,
        coverUrl,
        logoUrl,
        coords.position,
        coords.x,
        coords.y,
        logoScale,
        Number.isFinite(sortOrder) ? sortOrder : 0,
        category,
      ]
    );
    const row = await getQuery("SELECT * FROM brands WHERE id = ?", [result.lastID]);
    res.status(201).json({ message: "Merek berhasil ditambahkan.", brand: mapBrandRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal menambah merek." });
  }
});

app.put("/api/admin/brands/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body?.name || "").trim();
  const coverUrl = String(req.body?.coverUrl || "").trim();
  const logoUrl = String(req.body?.logoUrl || "").trim();
  const coords = brandLogoCoords(req.body?.logoPosition, req.body?.logoX, req.body?.logoY);
  const logoScale = clampBrandLogoScale(req.body?.logoScale, 30);
  const sortOrder = Number(req.body?.sortOrder);
  const category = String(req.body?.category || "").trim().slice(0, 80);
  if (!id) {
    res.status(400).json({ message: "ID merek tidak valid." });
    return;
  }
  if (!name) {
    res.status(400).json({ message: "Nama merek wajib diisi." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id FROM brands WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Merek tidak ditemukan." });
      return;
    }
    await runQuery(
      "UPDATE brands SET name = ?, cover_url = ?, logo_url = ?, logo_position = ?, logo_x = ?, logo_y = ?, logo_scale = ?, sort_order = ?, category = ? WHERE id = ?",
      [
        name,
        coverUrl,
        logoUrl,
        coords.position,
        coords.x,
        coords.y,
        logoScale,
        Number.isFinite(sortOrder) ? sortOrder : 0,
        category,
        id,
      ]
    );
    const row = await getQuery("SELECT * FROM brands WHERE id = ?", [id]);
    res.json({ message: "Merek berhasil diperbarui.", brand: mapBrandRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui merek." });
  }
});

app.delete("/api/admin/brands/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID merek tidak valid." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id FROM brands WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Merek tidak ditemukan." });
      return;
    }
    await runQuery("DELETE FROM brands WHERE id = ?", [id]);
    res.json({ message: "Merek dihapus." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus merek." });
  }
});

function slugifyArticle(text) {
  const slug = String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "artikel";
}

function mapArticleRow(row) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    category: row.category,
    excerpt: row.excerpt || "",
    body: row.body || "",
    coverUrl: row.cover_url || "",
    published: Number(row.published) === 1,
    publishedAt: row.published_at || row.created_at,
    createdAt: row.created_at,
  };
}

async function uniqueArticleSlug(base, excludeId) {
  let slug = slugifyArticle(base);
  for (let i = 0; i < 20; i += 1) {
    const candidate = i === 0 ? slug : `${slug}-${i + 1}`;
    const existing = await getQuery(
      excludeId
        ? "SELECT id FROM articles WHERE slug = ? AND id != ?"
        : "SELECT id FROM articles WHERE slug = ?",
      excludeId ? [candidate, excludeId] : [candidate]
    );
    if (!existing) return candidate;
  }
  return `${slug}-${Date.now()}`;
}

const ARTICLE_CATEGORIES = ["berita", "tips", "inspirasi", "tren"];

function parseArticlePayload(body) {
  const title = String(body?.title || "").trim();
  const category = String(body?.category || "").trim();
  const excerpt = String(body?.excerpt || "").trim();
  const content = String(body?.body || "").trim();
  const coverUrl = String(body?.coverUrl || "").trim();
  const published = body?.published === false || body?.published === 0 || body?.published === "0" ? 0 : 1;
  const publishedAt = String(body?.publishedAt || "").trim() || new Date().toISOString();
  return { title, category, excerpt, content, coverUrl, published, publishedAt };
}

app.get("/api/articles", async (req, res) => {
  const category = String(req.query?.category || "").trim();
  try {
    const params = [];
    let sql =
      "SELECT id, title, slug, category, excerpt, cover_url, published, published_at, created_at FROM articles WHERE published = 1";
    if (ARTICLE_CATEGORIES.includes(category)) {
      sql += " AND category = ?";
      params.push(category);
    }
    sql += " ORDER BY datetime(published_at) DESC, id DESC";
    const rows = await allQuery(sql, params);
    res.json(rows.map(mapArticleRow));
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat artikel." });
  }
});

app.get("/api/articles/:slug", async (req, res) => {
  const slug = String(req.params.slug || "").trim();
  if (!slug) {
    res.status(400).json({ message: "Artikel tidak valid." });
    return;
  }
  try {
    const row = await getQuery("SELECT * FROM articles WHERE slug = ? AND published = 1", [slug]);
    if (!row) {
      res.status(404).json({ message: "Artikel tidak ditemukan." });
      return;
    }
    res.json(mapArticleRow(row));
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat artikel." });
  }
});

app.get("/api/admin/articles", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const rows = await allQuery("SELECT * FROM articles ORDER BY datetime(published_at) DESC, id DESC");
    res.json(rows.map(mapArticleRow));
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat artikel." });
  }
});

app.post("/api/admin/articles", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const data = parseArticlePayload(req.body);
  if (!data.title || !data.content) {
    res.status(400).json({ message: "Judul dan isi artikel wajib diisi." });
    return;
  }
  if (!ARTICLE_CATEGORIES.includes(data.category)) {
    res.status(400).json({ message: "Kategori artikel tidak valid." });
    return;
  }
  try {
    const slug = await uniqueArticleSlug(data.title);
    const result = await runQuery(
      `INSERT INTO articles (title, slug, category, excerpt, body, cover_url, published, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.title, slug, data.category, data.excerpt, data.content, data.coverUrl, data.published, data.publishedAt]
    );
    const row = await getQuery("SELECT * FROM articles WHERE id = ?", [result.lastID]);
    res.status(201).json({ message: "Artikel disimpan.", article: mapArticleRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan artikel." });
  }
});

app.put("/api/admin/articles/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  const data = parseArticlePayload(req.body);
  if (!id) {
    res.status(400).json({ message: "ID artikel tidak valid." });
    return;
  }
  if (!data.title || !data.content) {
    res.status(400).json({ message: "Judul dan isi artikel wajib diisi." });
    return;
  }
  if (!ARTICLE_CATEGORIES.includes(data.category)) {
    res.status(400).json({ message: "Kategori artikel tidak valid." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id, slug FROM articles WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Artikel tidak ditemukan." });
      return;
    }
    const slug = await uniqueArticleSlug(req.body?.slug || data.title, id);
    await runQuery(
      `UPDATE articles SET title = ?, slug = ?, category = ?, excerpt = ?, body = ?, cover_url = ?, published = ?, published_at = ? WHERE id = ?`,
      [data.title, slug, data.category, data.excerpt, data.content, data.coverUrl, data.published, data.publishedAt, id]
    );
    const row = await getQuery("SELECT * FROM articles WHERE id = ?", [id]);
    res.json({ message: "Artikel diperbarui.", article: mapArticleRow(row) });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui artikel." });
  }
});

app.delete("/api/admin/articles/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID artikel tidak valid." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id FROM articles WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Artikel tidak ditemukan." });
      return;
    }
    await runQuery("DELETE FROM articles WHERE id = ?", [id]);
    res.json({ message: "Artikel dihapus." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus artikel." });
  }
});

// Admin: Category CRUD
app.post("/api/admin/categories", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const { name } = req.body;
  const n = (name || "").trim();
  if (!n) {
    res.status(400).json({ message: "Nama kategori wajib diisi." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id FROM categories WHERE name = ?", [n]);
    if (existing) {
      res.status(409).json({ message: "Kategori sudah ada." });
      return;
    }
    const result = await runQuery("INSERT INTO categories (name) VALUES (?)", [n]);
    // ensure at least one default subcategory
    await runQuery("INSERT INTO subcategories (category_id, name) VALUES (?, ?)", [
      result.lastID,
      "Umum",
    ]);
    res.status(201).json({ id: result.lastID, name: n });
  } catch (error) {
    res.status(500).json({ message: "Gagal membuat kategori." });
  }
});

app.put("/api/admin/categories/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  const { name } = req.body;
  const n = (name || "").trim();
  if (!id || !n) {
    res.status(400).json({ message: "Data tidak valid." });
    return;
  }
  try {
    const current = await getQuery("SELECT id, name FROM categories WHERE id = ?", [id]);
    if (!current) {
      res.status(404).json({ message: "Kategori tidak ditemukan." });
      return;
    }
    const dup = await getQuery("SELECT id FROM categories WHERE name = ? AND id != ?", [
      n,
      id,
    ]);
    if (dup) {
      res.status(409).json({ message: "Nama kategori sudah dipakai." });
      return;
    }

    await runQuery("UPDATE categories SET name = ? WHERE id = ?", [n, id]);
    // keep products consistent
    await runQuery("UPDATE products SET category = ? WHERE category = ?", [n, current.name]);
    res.json({ message: "Kategori berhasil diubah." });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengubah kategori." });
  }
});

app.delete("/api/admin/categories/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID tidak valid." });
    return;
  }
  try {
    const current = await getQuery("SELECT id, name FROM categories WHERE id = ?", [id]);
    if (!current) {
      res.status(404).json({ message: "Kategori tidak ditemukan." });
      return;
    }

    // Reassign products to Lainnya/Umum
    await runQuery(
      "UPDATE products SET category = 'Lainnya', subcategory = 'Umum' WHERE category = ?",
      [current.name]
    );

    await runQuery("DELETE FROM subcategories WHERE category_id = ?", [id]);
    await runQuery("DELETE FROM categories WHERE id = ?", [id]);
    res.json({ message: "Kategori berhasil dihapus." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus kategori." });
  }
});

// Admin: Subcategory CRUD
app.post(
  "/api/admin/categories/:id/subcategories",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const categoryId = Number(req.params.id);
    const { name } = req.body;
    const n = (name || "").trim();
    if (!categoryId || !n) {
      res.status(400).json({ message: "Data tidak valid." });
      return;
    }
    try {
      const cat = await getQuery("SELECT id, name FROM categories WHERE id = ?", [categoryId]);
      if (!cat) {
        res.status(404).json({ message: "Kategori tidak ditemukan." });
        return;
      }
      const existing = await getQuery(
        "SELECT id FROM subcategories WHERE category_id = ? AND name = ?",
        [categoryId, n]
      );
      if (existing) {
        res.status(409).json({ message: "Sub-kategori sudah ada." });
        return;
      }
      const result = await runQuery(
        "INSERT INTO subcategories (category_id, name) VALUES (?, ?)",
        [categoryId, n]
      );
      res.status(201).json({ id: result.lastID, name: n });
    } catch (error) {
      res.status(500).json({ message: "Gagal membuat sub-kategori." });
    }
  }
);

app.get("/api/admin/products", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const rows = await allQuery("SELECT * FROM products ORDER BY id DESC");
    res.json(rows.map(enrichProduct));
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data produk admin." });
  }
});

app.post(
  "/api/admin/products/upload-image",
  authMiddleware,
  requireRole(["admin"]),
  pictureMemoryUpload.single("image"),
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ message: "File gambar produk wajib diupload." });
      return;
    }
    try {
      const imageUrl = await processUpload(req.file, "products");
      res.json({ imageUrl, message: "Gambar produk berhasil diupload dan dikompres." });
    } catch (error) {
      res.status(400).json({ message: error.message || "Gagal memproses upload gambar produk." });
    }
  }
);

app.post("/api/admin/products", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const payload = req.body || {};
  const name = String(payload.name || "").trim();
  const category = String(payload.category || "").trim();
  const subcategory = String(payload.subcategory || "Umum").trim() || "Umum";
  const description = String(payload.description || "").trim();
  const { image: primaryImage, imagesJson } = serializeProductImages(payload);
  const waPhone = String(payload.waPhone || "").trim();
  const price = Number(payload.price);
  const rating = Number(payload.rating || 4.5);
  const discount = normalizeDiscount(payload.discount);
  const { stockSjs, stockSjl, stock } = readStockFromPayload(payload);
  const sizesStr = normalizeSizesPayload(payload.sizes);
  const pointsPerPurchase = readPointsFromPayload(payload);

  if (!name || !category || !description || !primaryImage || Number.isNaN(price) || price <= 0 || stockSjs < 0 || stockSjl < 0) {
    res.status(400).json({ message: "Nama, kategori, deskripsi, gambar, harga, dan stok wajib valid." });
    return;
  }

  try {
    const result = await runQuery(
      `INSERT INTO products (name, category, subcategory, price, rating, description, image, images, discount, wa_phone, stock, stock_sjs, stock_sjl, sizes, points_per_purchase)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, category, subcategory, Math.round(price), Number.isNaN(rating) ? 4.5 : rating, description, primaryImage, imagesJson, discount, waPhone, stock, stockSjs, stockSjl, sizesStr, pointsPerPurchase]
    );

    if (stock > 0) {
      await runQuery(
        `INSERT INTO inventory_ledger (product_id, type, quantity, description) VALUES (?, ?, ?, ?)`,
        [result.lastID, "IN", stock, "Stok awal"]
      );
    }

    res.status(201).json({ id: result.lastID, message: "Produk berhasil ditambahkan." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menambah produk." });
  }
});

app.put("/api/admin/products/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID produk tidak valid." });
    return;
  }

  const payload = req.body || {};
  const name = String(payload.name || "").trim();
  const category = String(payload.category || "").trim();
  const subcategory = String(payload.subcategory || "Umum").trim() || "Umum";
  const description = String(payload.description || "").trim();
  const { image: primaryImage, imagesJson } = serializeProductImages(payload);
  const waPhone = String(payload.waPhone || "").trim();
  const price = Number(payload.price);
  const rating = Number(payload.rating || 4.5);
  const discount = normalizeDiscount(payload.discount);
  const { stockSjs, stockSjl, stock } = readStockFromPayload(payload);
  const sizesStr = normalizeSizesPayload(payload.sizes);
  const pointsPerPurchase = readPointsFromPayload(payload);

  if (!name || !category || !description || !primaryImage || Number.isNaN(price) || price <= 0 || stockSjs < 0 || stockSjl < 0) {
    res.status(400).json({ message: "Nama, kategori, deskripsi, gambar, harga, dan stok wajib valid." });
    return;
  }

  try {
    const existing = await getQuery("SELECT id, stock FROM products WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Produk tidak ditemukan." });
      return;
    }

    const currentStock = existing.stock || 0;
    const diff = stock - currentStock;

    await runQuery(
      `UPDATE products
       SET name = ?, category = ?, subcategory = ?, price = ?, rating = ?, description = ?, image = ?, images = ?, discount = ?, wa_phone = ?, stock = ?, stock_sjs = ?, stock_sjl = ?, sizes = ?, points_per_purchase = ?
       WHERE id = ?`,
      [name, category, subcategory, Math.round(price), Number.isNaN(rating) ? 4.5 : rating, description, primaryImage, imagesJson, discount, waPhone, stock, stockSjs, stockSjl, sizesStr, pointsPerPurchase, id]
    );

    if (diff > 0) {
      await runQuery(
        `INSERT INTO inventory_ledger (product_id, type, quantity, description) VALUES (?, ?, ?, ?)`,
        [id, "IN", diff, "Penyesuaian stok admin"]
      );
    } else if (diff < 0) {
      await runQuery(
        `INSERT INTO inventory_ledger (product_id, type, quantity, description) VALUES (?, ?, ?, ?)`,
        [id, "OUT", Math.abs(diff), "Penyesuaian stok admin"]
      );
    }

    res.json({ message: "Produk berhasil diupdate." });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengupdate produk." });
  }
});

app.delete("/api/admin/products/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID produk tidak valid." });
    return;
  }
  try {
    const existing = await getQuery("SELECT id FROM products WHERE id = ?", [id]);
    if (!existing) {
      res.status(404).json({ message: "Produk tidak ditemukan." });
      return;
    }
    await runQuery("DELETE FROM products WHERE id = ?", [id]);
    res.json({ message: "Produk berhasil dihapus." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus produk." });
  }
});

app.put(
  "/api/admin/subcategories/:subId",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const subId = Number(req.params.subId);
    const { name } = req.body;
    const n = (name || "").trim();
    if (!subId || !n) {
      res.status(400).json({ message: "Data tidak valid." });
      return;
    }
    try {
      const current = await getQuery(
        "SELECT s.id, s.name, s.category_id, c.name AS category_name FROM subcategories s JOIN categories c ON c.id = s.category_id WHERE s.id = ?",
        [subId]
      );
      if (!current) {
        res.status(404).json({ message: "Sub-kategori tidak ditemukan." });
        return;
      }
      const dup = await getQuery(
        "SELECT id FROM subcategories WHERE category_id = ? AND name = ? AND id != ?",
        [current.category_id, n, subId]
      );
      if (dup) {
        res.status(409).json({ message: "Nama sub-kategori sudah dipakai." });
        return;
      }
      await runQuery("UPDATE subcategories SET name = ? WHERE id = ?", [n, subId]);
      // keep products consistent
      await runQuery(
        "UPDATE products SET subcategory = ? WHERE category = ? AND subcategory = ?",
        [n, current.category_name, current.name]
      );
      res.json({ message: "Sub-kategori berhasil diubah." });
    } catch (error) {
      res.status(500).json({ message: "Gagal mengubah sub-kategori." });
    }
  }
);

app.delete(
  "/api/admin/subcategories/:subId",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const subId = Number(req.params.subId);
    if (!subId) {
      res.status(400).json({ message: "ID tidak valid." });
      return;
    }
    try {
      const current = await getQuery(
        "SELECT s.id, s.name, c.name AS category_name FROM subcategories s JOIN categories c ON c.id = s.category_id WHERE s.id = ?",
        [subId]
      );
      if (!current) {
        res.status(404).json({ message: "Sub-kategori tidak ditemukan." });
        return;
      }

      // Reassign products to Umum within same category
      await runQuery(
        "UPDATE products SET subcategory = 'Umum' WHERE category = ? AND subcategory = ?",
        [current.category_name, current.name]
      );
      await runQuery("DELETE FROM subcategories WHERE id = ?", [subId]);
      res.json({ message: "Sub-kategori berhasil dihapus." });
    } catch (error) {
      res.status(500).json({ message: "Gagal menghapus sub-kategori." });
    }
  }
);

app.post(
  "/api/admin/logo",
  authMiddleware,
  requireRole(["admin"]),
  pictureMemoryUpload.single("logo"),
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ message: "File logo wajib diupload." });
      return;
    }

    try {
      const logoUrl = await processUpload(req.file, "logo");
      await runQuery(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ["logo_url", logoUrl]
      );
      res.json({ message: "Logo berhasil diupload dan dikompres.", logoUrl });
    } catch (error) {
      res.status(400).json({ message: error.message || "Gagal memproses upload logo." });
    }
  }
);

app.get("/api/products", async (req, res) => {
  try {
    const products = await allQuery("SELECT * FROM products ORDER BY id DESC");
    res.json(products.map(enrichProduct));
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil produk." });
  }
});

app.get("/api/products/:id", async (req, res) => {
  try {
    const product = await getQuery("SELECT * FROM products WHERE id = ?", [
      req.params.id,
    ]);
    if (!product) {
      res.status(404).json({ message: "Produk tidak ditemukan." });
      return;
    }
    res.json(enrichProduct(product));
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil detail produk." });
  }
});

app.post("/api/checkout", authMiddleware, async (req, res) => {
  const {
    items,
    customerName,
    customerPhone,
    customerAddress,
    paymentMethod,
    shippingMethod,
    shippingFee,
    destLat,
    destLng,
  } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ message: "Keranjang kosong." });
    return;
  }
  if (!customerName || !customerPhone || !customerAddress || !paymentMethod) {
    res.status(400).json({ message: "Lengkapi data checkout dan metode pembayaran." });
    return;
  }
  if (!shippingMethod) {
    res.status(400).json({ message: "Pilih jasa kirim dan hitung ongkir terlebih dahulu." });
    return;
  }

  try {
    const normalizedItems = items.map((item) => {
      if (typeof item === "object" && item !== null) {
        const qtyValue = Number(item.qty ?? item.quantity ?? item.qtyOrdered);
        return {
          id: Number(item.id),
          size: item.size ? String(item.size).trim() : "",
          qty: Math.max(1, Number.isFinite(qtyValue) ? qtyValue : 1),
        };
      }
      return {
        id: Number(item),
        size: "",
        qty: 1,
      };
    });

    const itemGroupMap = new Map();
    normalizedItems.forEach((item) => {
      if (Number.isNaN(item.id)) return;
      const key = `${item.id}-${item.size}`;
      if (!itemGroupMap.has(key)) {
        itemGroupMap.set(key, { id: item.id, size: item.size, qty: 0 });
      }
      itemGroupMap.get(key).qty += item.qty;
    });

    const productIds = Array.from(new Set(normalizedItems.map((item) => item.id))).filter((id) => !Number.isNaN(id));
    if (!productIds.length) {
      res.status(400).json({ message: "Item checkout tidak valid." });
      return;
    }

    const placeholders = productIds.map(() => "?").join(",");
    const rows = await allQuery(
      `SELECT id, name, price, discount, stock, stock_sjs, stock_sjl, sizes, points_per_purchase FROM products WHERE id IN (${placeholders})`,
      productIds
    );
    const foundMap = new Map(rows.map((r) => [r.id, r]));

    const orderItems = [];
    let total = 0;

    for (const group of itemGroupMap.values()) {
      const row = foundMap.get(group.id);
      if (!row) continue;

      const parsedSizes = parseProductSizes(row);
      let basePrice = row.price;

      if (parsedSizes.length > 0) {
        if (!group.size) {
          res.status(400).json({ message: `Pilih ukuran untuk produk "${row.name}".` });
          return;
        }
        const matchedSize = parsedSizes.find((item) => item.size === group.size);
        if (!matchedSize) {
          res.status(400).json({ message: `Ukuran "${group.size}" untuk produk "${row.name}" tidak tersedia.` });
          return;
        }
        basePrice = Number(matchedSize.price) || row.price;
        const sizeTotalStock = getSizeTotalStock(matchedSize);
        if (sizeTotalStock < group.qty) {
          res.status(400).json({
            message: `Stok ukuran "${group.size}" untuk produk "${row.name}" tidak mencukupi (Tersedia: ${sizeTotalStock}, Diminta: ${group.qty}).`,
          });
          return;
        }
      } else if ((row.stock || 0) < group.qty) {
        res.status(400).json({
          message: `Stok produk "${row.name}" tidak mencukupi (Tersedia: ${row.stock || 0}, Diminta: ${group.qty}).`,
        });
        return;
      }

      const finalPrice = calculateFinalPrice(basePrice, row.discount);
      const subtotal = finalPrice * group.qty;
      total += subtotal;
      orderItems.push({
        productId: group.id,
        productName: row.name,
        price: basePrice,
        discount: normalizeDiscount(row.discount),
        finalPrice,
        qty: group.qty,
        subtotal,
        size: group.size,
      });
    }

    if (!orderItems.length) {
      res.status(400).json({ message: "Produk checkout tidak ditemukan." });
      return;
    }

    const productsSubtotal = total;
    let shippingQuote;
    try {
      const shippingSettings = await getShippingSettingsFromDb();
      shippingQuote = await calculateShippingQuote({
        method: String(shippingMethod).trim(),
        address: String(customerAddress).trim(),
        destLat,
        destLng,
        productsSubtotal,
        settings: shippingSettings,
      });
    } catch (quoteError) {
      res.status(400).json({ message: quoteError.message || "Gagal validasi ongkir." });
      return;
    }

    const clientShippingFee = Math.max(0, Number(shippingFee) || 0);
    if (clientShippingFee !== shippingQuote.fee) {
      res.status(400).json({
        message: `Ongkir berubah (${formatRupiahServer(shippingQuote.fee)}). Hitung ulang ongkir.`,
        shippingFee: shippingQuote.fee,
      });
      return;
    }

    const tax = computeTax(productsSubtotal, await getTaxSettingsFromDb());
    const grandTotal = productsSubtotal + shippingQuote.fee + tax.addedToTotal;
    const shippingMeta = JSON.stringify({
      label: shippingQuote.label,
      source: shippingQuote.source,
      estimated: shippingQuote.estimated,
      note: shippingQuote.note || "",
      distanceKm: shippingQuote.distanceKm,
      quotationId: shippingQuote.quotationId || "",
    });
    const paymentTimeout = await getPaymentTimeoutFromDb();
    const skipTimeout = String(paymentMethod).trim().toLowerCase() === "cod" || !paymentTimeout.enabled;
    const paymentDueAt = skipTimeout
      ? ""
      : new Date(Date.now() + paymentTimeout.totalMinutes * 60 * 1000).toISOString();

    const checkoutResult = await withTransaction(async () => {
      const orderResult = await runQuery(
        `INSERT INTO orders (user_id, customer_name, customer_phone, customer_address, payment_method, total, status, shipping_method, shipping_fee, products_subtotal, shipping_meta, tax_mode, tax_percent, tax_amount, payment_due_at)
         VALUES (?, ?, ?, ?, ?, ?, 'unpaid', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          String(customerName).trim(),
          String(customerPhone).trim(),
          String(customerAddress).trim(),
          String(paymentMethod).trim(),
          grandTotal,
          String(shippingMethod).trim(),
          shippingQuote.fee,
          productsSubtotal,
          shippingMeta,
          tax.mode,
          tax.percent,
          tax.amount,
          paymentDueAt,
        ]
      );

      for (const item of orderItems) {
        await runQuery(
          `INSERT INTO order_items (order_id, product_id, product_name, price, discount, final_price, qty, subtotal, size)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [orderResult.lastID, item.productId, item.productName, item.price, item.discount, item.finalPrice, item.qty, item.subtotal, item.size || ""]
        );

        const productRow = await getQuery(
          `SELECT id, name, stock, stock_sjs, stock_sjl, sizes FROM products WHERE id = ?`,
          [item.productId]
        );
        if (!productRow) {
          throw new Error(`Produk "${item.productName}" tidak ditemukan saat update stok.`);
        }

        await applyStockDeduction(item.productId, productRow, item.qty, item.size || "");

        const sizeLabel = item.size ? ` (${item.size})` : "";
        await runQuery(
          `INSERT INTO inventory_ledger (product_id, type, quantity, description) VALUES (?, ?, ?, ?)`,
          [item.productId, "OUT", item.qty, `Terjual${sizeLabel} - Order #${orderResult.lastID}`]
        );
      }

      let totalPointsEarned = 0;
      for (const group of itemGroupMap.values()) {
        const row = foundMap.get(group.id);
        if (row && row.points_per_purchase) {
          totalPointsEarned += row.points_per_purchase * group.qty;
        }
      }

      if (totalPointsEarned > 0) {
        await runQuery(
          "INSERT INTO user_points (user_id, total_points) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET total_points = total_points + ?",
          [req.user.id, totalPointsEarned, totalPointsEarned]
        );
        await runQuery(
          "INSERT INTO user_point_history (user_id, type, points, description, order_id) VALUES (?, 'earn', ?, ?, ?)",
          [req.user.id, totalPointsEarned, `Pembelian Order #${orderResult.lastID}`, orderResult.lastID]
        );
      }

      return { orderId: orderResult.lastID, totalPointsEarned };
    });

    res.json({
      message: "Pesanan berhasil dibuat. Selesaikan pembayaran agar status menjadi lunas.",
      orderId: checkoutResult.orderId,
      total: grandTotal,
      productsSubtotal,
      shippingFee: shippingQuote.fee,
      shippingMethod,
      shippingLabel: shippingQuote.label,
      itemCount: orderItems.reduce((sum, item) => sum + item.qty, 0),
      paymentMethod,
      pointsEarned: checkoutResult.totalPointsEarned,
    });
  } catch (error) {
    const message = error?.message || "Gagal checkout.";
    const statusCode = message.includes("Stok") || message.includes("Ukuran") || message.includes("ukuran") ? 400 : 500;
    console.error("Checkout error:", error);
    res.status(statusCode).json({ message });
  }
});

function getMonthPeriodBounds(year, month) {
  const formattedMonth = String(month).padStart(2, "0");
  const start = `${year}-${formattedMonth}-01 00:00:00`;
  let nextMonth = month + 1;
  let nextYear = year;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }
  const formattedNextMonth = String(nextMonth).padStart(2, "0");
  const end = `${nextYear}-${formattedNextMonth}-01 00:00:00`;
  return { start, end };
}

function parseReportDate(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return raw;
}

function addDaysYmd(ymd, days) {
  const date = new Date(`${ymd}T00:00:00`);
  date.setDate(date.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getInventoryPeriodBounds(query) {
  const from = parseReportDate(query?.from);
  const to = parseReportDate(query?.to);
  if (from || to) {
    if (!from || !to) {
      return { error: "Tanggal dari dan sampai wajib diisi." };
    }
    if (from > to) {
      return { error: "Tanggal dari tidak boleh lebih besar dari tanggal sampai." };
    }
    return {
      start: `${from} 00:00:00`,
      end: `${addDaysYmd(to, 1)} 00:00:00`,
      label: `${from} s/d ${to}`,
    };
  }

  const year = Number(query?.year);
  const month = Number(query?.month);
  if (!year || !month || month < 1 || month > 12) {
    return { error: "Parameter tanggal atau tahun/bulan wajib diisi dengan benar." };
  }
  const bounds = getMonthPeriodBounds(year, month);
  return { ...bounds, label: `${year}-${String(month).padStart(2, "0")}` };
}

app.get("/api/admin/sales/report", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const year = Number(req.query.year);
  const month = Number(req.query.month);
  const statusFilter = String(req.query.status || "all").trim().toLowerCase();

  if (!year || !month || month < 1 || month > 12) {
    res.status(400).json({ message: "Parameter tahun dan bulan wajib diisi dengan benar." });
    return;
  }

  const { start, end } = getMonthPeriodBounds(year, month);
  const orderParams = [start, end];
  let statusClause = "";
  if (statusFilter && statusFilter !== "all") {
    statusClause = " AND o.status = ? ";
    orderParams.push(statusFilter);
  } else {
    statusClause = " AND o.status != 'void' ";
  }

  try {
    const orders = await allQuery(
      `SELECT o.id, o.customer_name, o.customer_phone, o.payment_method, o.total, o.status, o.created_at,
              u.email AS customer_email
       FROM orders o
       LEFT JOIN users u ON o.user_id = u.id
       WHERE o.created_at >= ? AND o.created_at < ?${statusClause}
       ORDER BY o.id DESC`,
      orderParams
    );

    const orderIds = orders.map((o) => o.id);
    let products = [];
    let totalItemsSold = 0;

    if (orderIds.length) {
      const placeholders = orderIds.map(() => "?").join(",");
      products = await allQuery(
        `SELECT oi.product_name, oi.size,
                SUM(oi.qty) AS qty_sold,
                SUM(oi.subtotal) AS revenue
         FROM order_items oi
         WHERE oi.order_id IN (${placeholders})
         GROUP BY oi.product_name, oi.size
         ORDER BY revenue DESC`,
        orderIds
      );

      const qtyRow = await getQuery(
        `SELECT SUM(oi.qty) AS total_qty
         FROM order_items oi
         WHERE oi.order_id IN (${placeholders})`,
        orderIds
      );
      totalItemsSold = Number(qtyRow?.total_qty) || 0;
    }

    const paymentMethods = await allQuery(
      `SELECT o.payment_method,
              COUNT(*) AS order_count,
              SUM(o.total) AS revenue
       FROM orders o
       WHERE o.created_at >= ? AND o.created_at < ?${statusClause}
       GROUP BY o.payment_method
       ORDER BY revenue DESC`,
      orderParams
    );

    const totalRevenue = orders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const orderCount = orders.length;
    const avgOrderValue = orderCount ? Math.round(totalRevenue / orderCount) : 0;

    res.json({
      period: { year, month, start, end, status: statusFilter },
      summary: {
        order_count: orderCount,
        total_revenue: totalRevenue,
        total_items_sold: totalItemsSold,
        avg_order_value: avgOrderValue,
      },
      products: products.map((row) => ({
        product_name: row.product_name,
        size: row.size || "",
        qty_sold: Number(row.qty_sold) || 0,
        revenue: Number(row.revenue) || 0,
      })),
      payment_methods: paymentMethods.map((row) => ({
        payment_method: row.payment_method,
        order_count: Number(row.order_count) || 0,
        revenue: Number(row.revenue) || 0,
      })),
      orders: orders.map((row) => ({
        id: row.id,
        customer_name: row.customer_name,
        customer_email: row.customer_email || "",
        customer_phone: row.customer_phone,
        payment_method: row.payment_method,
        total: Number(row.total) || 0,
        status: row.status,
        created_at: row.created_at,
      })),
    });
  } catch (error) {
    console.error("Sales report error:", error);
    res.status(500).json({ message: "Gagal mengambil laporan penjualan." });
  }
});

app.get("/api/admin/inventory/report", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const period = getInventoryPeriodBounds(req.query);
  if (period.error) {
    res.status(400).json({ message: period.error });
    return;
  }

  const targetPeriodStart = period.start;
  const targetPeriodEnd = period.end;

  try {
    const products = await allQuery("SELECT id, name FROM products ORDER BY name ASC");
    
    // Get all ledger entries
    const ledgers = await allQuery("SELECT * FROM inventory_ledger");
    
    const report = products.map((p) => {
      let opening_balance = 0;
      let in_qty = 0;
      let out_qty = 0;

      for (const l of ledgers) {
        if (l.product_id === p.id) {
          const lDate = l.created_at; // Format: YYYY-MM-DD HH:MM:SS
          
          if (lDate < targetPeriodStart) {
            // Before target month, contributes to opening balance
            if (l.type === "IN") opening_balance += l.quantity;
            if (l.type === "OUT") opening_balance -= l.quantity;
          } else if (lDate >= targetPeriodStart && lDate < targetPeriodEnd) {
            // Inside target month, contributes to in/out
            if (l.type === "IN") in_qty += l.quantity;
            if (l.type === "OUT") out_qty += l.quantity;
          }
        }
      }

      const ending_balance = opening_balance + in_qty - out_qty;

      return {
        id: p.id,
        name: p.name,
        opening_balance,
        in_qty,
        out_qty,
        ending_balance
      };
    });

    res.json(report);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil laporan stok." });
  }
});

app.get("/api/admin/orders", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  try {
    const orders = await allQuery(
      `SELECT ${ORDER_SELECT_FIELDS} FROM orders LEFT JOIN users ON orders.user_id = users.id ORDER BY orders.id DESC`
    );
    res.json(orders.map(mapOrderRow));
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil daftar pesanan." });
  }
});

app.get("/api/orders/my", authMiddleware, async (req, res) => {
  try {
    await expireUnpaidOrders();
    const orders = await allQuery(
      `SELECT ${ORDER_SELECT_FIELDS} FROM orders LEFT JOIN users ON orders.user_id = users.id WHERE orders.user_id = ? ORDER BY orders.id DESC`,
      [req.user.id]
    );
    const ids = orders.map((row) => row.id);
    let items = [];
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      items = await allQuery(
        `SELECT oi.order_id, oi.product_id, oi.product_name, oi.qty, oi.size, oi.subtotal, p.image, p.images
         FROM order_items oi
         LEFT JOIN products p ON p.id = oi.product_id
         WHERE oi.order_id IN (${placeholders})
         ORDER BY oi.id ASC`,
        ids
      );
    }
    const itemsByOrder = new Map();
    for (const item of items) {
      const list = itemsByOrder.get(item.order_id) || [];
      list.push({
        productId: item.product_id,
        productName: item.product_name,
        qty: item.qty,
        size: item.size || "",
        subtotal: item.subtotal,
        image: parseProductImagesField(item)[0] || "",
      });
      itemsByOrder.set(item.order_id, list);
    }
    res.json(
      await Promise.all(
        orders.map(async (row) => ({
          ...(await decorateOrderPaymentTimeout(mapOrderRow(row))),
          items: itemsByOrder.get(row.id) || [],
        }))
      )
    );
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil pesanan Anda." });
  }
});

app.get("/api/orders/:id", authMiddleware, async (req, res) => {
  const orderId = Number(req.params.id);
  if (!orderId) {
    res.status(400).json({ message: "ID pesanan tidak valid." });
    return;
  }

  try {
    await expireUnpaidOrders();
    const order = await getQuery(
      `SELECT ${ORDER_SELECT_FIELDS}, orders.payment_proof_path FROM orders LEFT JOIN users ON orders.user_id = users.id WHERE orders.id = ?`,
      [orderId]
    );
    if (!order) {
      res.status(404).json({ message: "Pesanan tidak ditemukan." });
      return;
    }

    // Check ownership if not admin/manager
    if (req.user.role !== "admin" && req.user.role !== "manager" && order.user_id !== req.user.id) {
      res.status(403).json({ message: "Akses ditolak." });
      return;
    }

    const items = await allQuery(
      "SELECT id, product_id, product_name, price, discount, final_price, qty, subtotal, size FROM order_items WHERE order_id = ?",
      [orderId]
    );

    res.json({ ...(await decorateOrderPaymentTimeout(mapOrderRow(order))), items });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil detail pesanan." });
  }
});

function canAccessOrder(req, order) {
  if (!order) return false;
  if (req.user.role === "admin" || req.user.role === "manager") return true;
  return order.user_id === req.user.id;
}

app.post(
  "/api/orders/:id/payment-proof",
  authMiddleware,
  paymentProofUploadMiddleware,
  async (req, res) => {
    const orderId = Number(req.params.id);
    if (!orderId) {
      res.status(400).json({ message: "ID pesanan tidak valid." });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "File bukti bayar wajib diunggah." });
      return;
    }
    try {
      const order = await getQuery("SELECT * FROM orders WHERE id = ?", [orderId]);
      if (!order) {
        unlinkPaymentProofFile(req.file.filename);
        res.status(404).json({ message: "Pesanan tidak ditemukan." });
        return;
      }
      if (!canAccessOrder(req, order)) {
        unlinkPaymentProofFile(req.file.filename);
        res.status(403).json({ message: "Akses ditolak." });
        return;
      }
      const status = String(order.status || "").toLowerCase();
      if (status === "void") {
        unlinkPaymentProofFile(req.file.filename);
        res.status(400).json({ message: "Invoice yang sudah di-void tidak bisa diunggah bukti bayar." });
        return;
      }
      if (status === "paid") {
        unlinkPaymentProofFile(req.file.filename);
        res.status(400).json({ message: "Pesanan sudah lunas. Bukti bayar tidak perlu diunggah lagi." });
        return;
      }

      if (order.payment_proof_path) {
        unlinkPaymentProofFile(order.payment_proof_path);
      }

      const originalName = String(req.file.originalname || req.file.filename).slice(0, 180);
      await runQuery(
        "UPDATE orders SET payment_proof_path = ?, payment_proof_name = ?, payment_proof_at = CURRENT_TIMESTAMP WHERE id = ?",
        [req.file.filename, originalName, orderId]
      );

      const updated = { ...order, payment_proof_name: originalName };
      notifyAdminsPaymentProof(updated).catch((error) => {
        console.error("Gagal membuat notifikasi bukti bayar:", error);
      });

      res.json({
        message: "Bukti bayar berhasil diunggah. Admin akan menerima notifikasi.",
        hasPaymentProof: true,
        paymentProofName: originalName,
      });
    } catch (error) {
      if (req.file?.filename) unlinkPaymentProofFile(req.file.filename);
      res.status(500).json({ message: "Gagal mengunggah bukti bayar." });
    }
  }
);

app.get("/api/orders/:id/payment-proof", authMiddleware, async (req, res) => {
  const orderId = Number(req.params.id);
  if (!orderId) {
    res.status(400).json({ message: "ID pesanan tidak valid." });
    return;
  }
  try {
    const order = await getQuery(
      "SELECT id, user_id, payment_proof_path, payment_proof_name FROM orders WHERE id = ?",
      [orderId]
    );
    if (!order) {
      res.status(404).json({ message: "Pesanan tidak ditemukan." });
      return;
    }
    if (!canAccessOrder(req, order)) {
      res.status(403).json({ message: "Akses ditolak." });
      return;
    }
    const filename = path.basename(String(order.payment_proof_path || ""));
    if (!filename) {
      res.status(404).json({ message: "Bukti bayar belum diunggah." });
      return;
    }
    const abs = path.join(paymentProofUploadDir, filename);
    if (!fs.existsSync(abs)) {
      res.status(404).json({ message: "File bukti bayar tidak ditemukan." });
      return;
    }
    res.download(abs, order.payment_proof_name || filename);
  } catch (error) {
    res.status(500).json({ message: "Gagal membuka bukti bayar." });
  }
});

app.get("/api/admin/notifications", authMiddleware, requireRole(["admin", "manager"]), async (_req, res) => {
  try {
    const items = await allQuery(
      `SELECT n.id, n.type, n.title, n.message, n.order_id, n.is_read, n.created_at, orders.status AS order_status
       FROM admin_notifications n
       LEFT JOIN orders ON orders.id = n.order_id
       ORDER BY n.id DESC LIMIT 50`
    );
    const unread = await getQuery(
      "SELECT COUNT(*) AS count FROM admin_notifications WHERE is_read = 0"
    );
    res.json({
      items: items.map((row) => {
        const orderStatus = String(row.order_status || "").toLowerCase();
        let paymentStatus = "unpaid";
        let paymentStatusLabel = "Belum lunas";
        if (orderStatus === "paid") {
          paymentStatus = "paid";
          paymentStatusLabel = "Lunas";
        } else if (orderStatus === "void") {
          paymentStatus = "void";
          paymentStatusLabel = "Dibatalkan";
        } else if (!row.order_id) {
          paymentStatus = "unknown";
          paymentStatusLabel = "Tidak diketahui";
        }
        return {
          ...row,
          isRead: Number(row.is_read) !== 0,
          orderStatus,
          paymentStatus,
          paymentStatusLabel,
        };
      }),
      unreadCount: Number(unread?.count) || 0,
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal memuat notifikasi." });
  }
});

app.post("/api/admin/notifications/read-all", authMiddleware, requireRole(["admin", "manager"]), async (_req, res) => {
  try {
    await runQuery("UPDATE admin_notifications SET is_read = 1 WHERE is_read = 0");
    res.json({ message: "Semua notifikasi ditandai sudah dibaca." });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui notifikasi." });
  }
});

app.post("/api/admin/notifications/:id/read", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    res.status(400).json({ message: "ID notifikasi tidak valid." });
    return;
  }
  try {
    await runQuery("UPDATE admin_notifications SET is_read = 1 WHERE id = ?", [id]);
    res.json({ message: "Notifikasi ditandai sudah dibaca." });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui notifikasi." });
  }
});

app.put("/api/admin/orders/:id/status", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const orderId = Number(req.params.id);
  const status = String(req.body?.status || "").trim().toLowerCase();
  if (!orderId) {
    res.status(400).json({ message: "ID pesanan tidak valid." });
    return;
  }
  if (status !== "paid" && status !== "unpaid") {
    res.status(400).json({ message: "Status harus unpaid atau paid." });
    return;
  }

  try {
    const existing = await getQuery("SELECT id, status FROM orders WHERE id = ?", [orderId]);
    if (!existing) {
      res.status(404).json({ message: "Pesanan tidak ditemukan." });
      return;
    }
    if (String(existing.status).toLowerCase() === "void") {
      res.status(400).json({ message: "Invoice yang sudah di-void tidak bisa diubah statusnya." });
      return;
    }

    await runQuery("UPDATE orders SET status = ? WHERE id = ?", [status, orderId]);
    res.json({
      message: status === "paid" ? "Pesanan ditandai lunas." : "Pesanan ditandai belum dibayar.",
      status,
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui status pesanan." });
  }
});

app.put("/api/admin/orders/:id/entity", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const orderId = Number(req.params.id);
  const { entity } = req.body;
  if (!orderId) {
    res.status(400).json({ message: "ID pesanan tidak valid." });
    return;
  }

  try {
    const existing = await getQuery("SELECT id FROM orders WHERE id = ?", [orderId]);
    if (!existing) {
      res.status(404).json({ message: "Pesanan tidak ditemukan." });
      return;
    }

    await runQuery("UPDATE orders SET fulfillment_entity = ? WHERE id = ?", [String(entity || "").trim(), orderId]);
    res.json({ message: "Entitas pesanan berhasil diperbarui." });
  } catch (error) {
    res.status(500).json({ message: "Gagal memperbarui entitas pesanan." });
  }
});

app.put("/api/admin/orders/:id/shipment", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  const orderId = Number(req.params.id);
  if (!orderId) {
    res.status(400).json({ message: "ID pesanan tidak valid." });
    return;
  }
  try {
    const existing = await getQuery("SELECT * FROM orders WHERE id = ?", [orderId]);
    if (!existing) {
      res.status(404).json({ message: "Pesanan tidak ditemukan." });
      return;
    }
    if (String(existing.status).toLowerCase() === "void") {
      res.status(400).json({ message: "Invoice void tidak bisa diubah status pengirimannya." });
      return;
    }
    const shipmentStatus = normalizeShipmentStatus(req.body?.shipmentStatus || req.body?.status);
    if (shipmentStatus === "cancelled") {
      res.status(400).json({ message: "Untuk membatalkan pesanan, gunakan Void." });
      return;
    }
    const trackingNumber = String(req.body?.trackingNumber || "").trim().slice(0, 80);
    const trackingUrl = String(req.body?.trackingUrl || "").trim().slice(0, 300);
    const shipmentNote = String(req.body?.shipmentNote || "").trim().slice(0, 300);
    await runQuery(
      `UPDATE orders SET shipment_status = ?, tracking_number = ?, tracking_url = ?, shipment_note = ?, shipment_updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [shipmentStatus, trackingNumber, trackingUrl, shipmentNote, orderId]
    );
    const updated = await getQuery(
      `SELECT ${ORDER_SELECT_FIELDS} FROM orders LEFT JOIN users ON orders.user_id = users.id WHERE orders.id = ?`,
      [orderId]
    );
    res.json({
      message: "Status pengiriman disimpan.",
      order: mapOrderRow(updated),
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan pengiriman." });
  }
});

app.post("/api/orders/track", async (req, res) => {
  const orderId = Number(String(req.body?.orderId || req.body?.id || "").replace(/[^\d]/g, ""));
  const phone = String(req.body?.phone || "").trim();
  if (!orderId || !phone) {
    res.status(400).json({ message: "Nomor invoice dan telepon wajib diisi." });
    return;
  }
  try {
    await expireUnpaidOrders();
    const order = await getQuery(
      `SELECT ${ORDER_SELECT_FIELDS} FROM orders LEFT JOIN users ON orders.user_id = users.id WHERE orders.id = ?`,
      [orderId]
    );
    if (!order || !phonesMatch(order.customer_phone, phone)) {
      res.status(404).json({ message: "Pesanan tidak ditemukan. Cek nomor invoice dan telepon." });
      return;
    }
    let shippingMeta = {};
    try {
      shippingMeta = order.shipping_meta ? JSON.parse(order.shipping_meta) : {};
    } catch {
      shippingMeta = {};
    }
    const mapped = await decorateOrderPaymentTimeout(mapOrderRow(order));
    const items = await allQuery(
      "SELECT product_name, qty, size, subtotal FROM order_items WHERE order_id = ? ORDER BY id ASC",
      [orderId]
    );
    res.json({
      orderId: mapped.id,
      createdAt: mapped.created_at,
      customerName: mapped.customer_name,
      paymentStatus: mapped.status,
      shippingMethod: mapped.shipping_method,
      shippingLabel: shippingMeta.label || mapped.shipping_method || "-",
      shipmentStatus: mapped.shipmentStatus,
      shipmentStatusLabel: mapped.shipmentStatusLabel,
      trackingNumber: mapped.trackingNumber,
      trackingUrl: mapped.trackingUrl,
      shipmentNote: mapped.shipmentNote,
      shipmentSteps: mapped.shipmentSteps,
      shipmentUpdatedAt: mapped.shipmentUpdatedAt,
      items: items.map((item) => ({
        productName: item.product_name,
        qty: item.qty,
        size: item.size || "",
      })),
    });
  } catch (error) {
    res.status(500).json({ message: "Gagal melacak pengiriman." });
  }
});

app.post("/api/admin/orders/:id/void", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const orderId = Number(req.params.id);
  if (!orderId) {
    res.status(400).json({ message: "ID pesanan tidak valid." });
    return;
  }
  try {
    const order = await getQuery("SELECT * FROM orders WHERE id = ?", [orderId]);
    if (!order) {
      res.status(404).json({ message: "Pesanan tidak ditemukan." });
      return;
    }
    if (String(order.status).toLowerCase() === "void") {
      res.json({ message: "Invoice ini sudah di-void." });
      return;
    }
    await withTransaction(async () => {
      await reverseOrderEffects(order);
      await runQuery("UPDATE orders SET status = ?, void_reason = ?, shipment_status = ? WHERE id = ?", [
        "void",
        "admin",
        "cancelled",
        orderId,
      ]);
    });
    res.json({ message: `Invoice #${orderId} di-void. Stok dikembalikan.`, status: "void" });
  } catch (error) {
    console.error("Void order error:", error);
    res.status(500).json({ message: error.message || "Gagal void invoice." });
  }
});

app.delete("/api/admin/orders/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const orderId = Number(req.params.id);
  if (!orderId) {
    res.status(400).json({ message: "ID pesanan tidak valid." });
    return;
  }
  try {
    const order = await getQuery("SELECT * FROM orders WHERE id = ?", [orderId]);
    if (!order) {
      res.status(404).json({ message: "Pesanan tidak ditemukan." });
      return;
    }
    await withTransaction(async () => {
      await reverseOrderEffects(order);
      await runQuery("DELETE FROM order_items WHERE order_id = ?", [orderId]);
      await runQuery("DELETE FROM admin_notifications WHERE order_id = ?", [orderId]);
      await runQuery("DELETE FROM orders WHERE id = ?", [orderId]);
    });
    unlinkPaymentProofFile(order.payment_proof_path);
    res.json({ message: `Invoice #${orderId} dihapus permanen.` });
  } catch (error) {
    console.error("Delete order error:", error);
    res.status(500).json({ message: error.message || "Gagal menghapus invoice." });
  }
});

// --- Points & Rewards API ---

app.get("/api/points/my", authMiddleware, async (req, res) => {
  try {
    const points = await getQuery("SELECT total_points FROM user_points WHERE user_id = ?", [req.user.id]);
    res.json({ totalPoints: points ? points.total_points : 0 });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil saldo poin." });
  }
});

app.get("/api/points/my/history", authMiddleware, async (req, res) => {
  try {
    const history = await allQuery("SELECT * FROM user_point_history WHERE user_id = ? ORDER BY id DESC", [req.user.id]);
    res.json(history);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil riwayat poin." });
  }
});

app.get("/api/points/rewards", async (req, res) => {
  try {
    const rewards = await allQuery("SELECT * FROM point_rewards WHERE is_active = 1 ORDER BY points_required ASC");
    res.json(rewards);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil daftar hadiah." });
  }
});

app.post("/api/points/redeem", authMiddleware, async (req, res) => {
  const { rewardId } = req.body;
  if (!rewardId) return res.status(400).json({ message: "ID hadiah diperlukan." });

  try {
    const reward = await getQuery("SELECT * FROM point_rewards WHERE id = ? AND is_active = 1", [rewardId]);
    if (!reward) return res.status(404).json({ message: "Hadiah tidak ditemukan atau tidak aktif." });

    const userPointsRow = await getQuery("SELECT total_points FROM user_points WHERE user_id = ?", [req.user.id]);
    const currentPoints = userPointsRow ? userPointsRow.total_points : 0;

    if (currentPoints < reward.points_required) {
      return res.status(400).json({ message: `Poin tidak mencukupi. Butuh ${reward.points_required} poin.` });
    }

    await runQuery("UPDATE user_points SET total_points = total_points - ? WHERE user_id = ?", [reward.points_required, req.user.id]);
    await runQuery(
      "INSERT INTO user_point_history (user_id, type, points, description, reward_id) VALUES (?, 'redeem', ?, ?, ?)",
      [req.user.id, reward.points_required, `Klaim: ${reward.name}`, reward.id]
    );

    res.json({ message: "Klaim berhasil. Hadiah telah dicatat di sistem.", remainingPoints: currentPoints - reward.points_required });
  } catch (error) {
    res.status(500).json({ message: "Gagal melakukan klaim hadiah." });
  }
});

app.get("/api/admin/points/users", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const users = await allQuery(`
      SELECT u.id, u.name, u.email, COALESCE(p.total_points, 0) as total_points
      FROM users u
      LEFT JOIN user_points p ON u.id = p.user_id
      ORDER BY total_points DESC
    `);
    res.json(users);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil poin pengguna." });
  }
});

app.get("/api/admin/points/history", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    const history = await allQuery(`
      SELECT h.*, u.name as user_name, u.email as user_email
      FROM user_point_history h
      JOIN users u ON h.user_id = u.id
      ORDER BY h.id DESC
    `);
    res.json(history);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil riwayat poin." });
  }
});

app.get("/api/admin/points/rewards", authMiddleware, requireRole(["admin"]), async (_req, res) => {
  try {
    const rewards = await allQuery("SELECT * FROM point_rewards ORDER BY points_required ASC, id DESC");
    res.json(rewards);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil daftar hadiah." });
  }
});

app.post("/api/admin/points/rewards", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const { name, description, reward_type, reward_value, points_required, is_active } = req.body;
  if (!name || !reward_type || !points_required) {
    return res.status(400).json({ message: "Nama, tipe hadiah, dan poin yang dibutuhkan wajib diisi." });
  }
  try {
    const result = await runQuery(
      "INSERT INTO point_rewards (name, description, reward_type, reward_value, points_required, is_active) VALUES (?, ?, ?, ?, ?, ?)",
      [name, description || "", reward_type, Number(reward_value) || 0, Number(points_required), is_active !== undefined ? Number(is_active) : 1]
    );
    res.status(201).json({ message: "Hadiah berhasil ditambahkan.", id: result.lastID });
  } catch (error) {
    res.status(500).json({ message: "Gagal menambah hadiah." });
  }
});

app.put("/api/admin/points/rewards/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const { name, description, reward_type, reward_value, points_required, is_active } = req.body;
  const id = Number(req.params.id);
  if (!name || !reward_type || !points_required) {
    return res.status(400).json({ message: "Nama, tipe hadiah, dan poin yang dibutuhkan wajib diisi." });
  }
  try {
    await runQuery(
      "UPDATE point_rewards SET name = ?, description = ?, reward_type = ?, reward_value = ?, points_required = ?, is_active = ? WHERE id = ?",
      [name, description || "", reward_type, Number(reward_value) || 0, Number(points_required), is_active !== undefined ? Number(is_active) : 1, id]
    );
    res.json({ message: "Hadiah berhasil diupdate." });
  } catch (error) {
    res.status(500).json({ message: "Gagal mengupdate hadiah." });
  }
});

app.delete("/api/admin/points/rewards/:id", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const id = Number(req.params.id);
  try {
    await runQuery("DELETE FROM point_rewards WHERE id = ?", [id]);
    res.json({ message: "Hadiah berhasil dihapus." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menghapus hadiah." });
  }
});

app.post("/api/admin/points/adjust", authMiddleware, requireRole(["admin"]), async (req, res) => {
  const { user_id, amount, description } = req.body;
  if (!user_id || !amount) return res.status(400).json({ message: "User ID dan jumlah poin diperlukan." });
  
  const numAmount = Number(amount);
  if (Number.isNaN(numAmount) || numAmount === 0) return res.status(400).json({ message: "Jumlah poin tidak valid." });

  try {
    // ensure user exists in points table
    await runQuery("INSERT OR IGNORE INTO user_points (user_id, total_points) VALUES (?, 0)", [user_id]);
    
    // adjust points
    await runQuery("UPDATE user_points SET total_points = total_points + ? WHERE user_id = ?", [numAmount, user_id]);
    
    const type = numAmount > 0 ? 'earn' : 'redeem';
    const absPoints = Math.abs(numAmount);
    await runQuery(
      "INSERT INTO user_point_history (user_id, type, points, description) VALUES (?, ?, ?, ?)",
      [user_id, type, absPoints, description || `Penyesuaian manual oleh admin`]
    );
    res.json({ message: "Poin berhasil disesuaikan." });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyesuaikan poin." });
  }
});

// --- WhatsApp Bot Webhook ---
app.get("/api/whatsapp/webhook", (req, res) => {
  res.status(200).send("Webhook active");
});
app.post("/api/whatsapp/webhook", (req, res) => {
  handleWebhook({ req, res, getQuery, allQuery, runQuery }).catch((err) => {
    console.error("Webhook unhandled error:", err);
    if (!res.headersSent) res.status(500).json({ status: false, message: "Internal error" });
  });
});

const csChatRate = new Map();
app.post("/api/chat", async (req, res) => {
  const message = String(req.body?.message || "").trim();
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
  if (!message) {
    res.status(400).json({ message: "Tulis pertanyaan dulu." });
    return;
  }
  const ip = String(req.ip || req.headers["x-forwarded-for"] || "local").split(",")[0].trim();
  const now = Date.now();
  const bucket = csChatRate.get(ip) || { count: 0, start: now };
  if (now - bucket.start > 60 * 1000) {
    bucket.count = 0;
    bucket.start = now;
  }
  bucket.count += 1;
  csChatRate.set(ip, bucket);
  if (bucket.count > 20) {
    res.status(429).json({ message: "Terlalu banyak pertanyaan. Coba lagi sebentar." });
    return;
  }
  try {
    const reply = await answerCustomerQuestion({
      message,
      history,
      getQuery,
      allQuery,
    });
    res.json({
      reply,
      source: "ai",
      note: "Jawaban AI sementara berdasarkan data produk, harga, dan fungsi di toko ini.",
    });
  } catch (error) {
    console.error("CS chat error:", error);
    res.status(400).json({
      message: "Sasa sedang sibuk. Silakan tanya lagi atau lanjut ke WhatsApp CS.",
    });
  }
});

// --- WhatsApp Bot Admin Settings ---
app.get("/api/admin/settings/whatsapp", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  try {
    const row = await getQuery("SELECT value FROM app_settings WHERE key = 'whatsapp_settings'");
    const settings = row && row.value ? JSON.parse(row.value) : { enabled: false, fallbackMessage: "" };
    res.json(settings);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil pengaturan WhatsApp." });
  }
});

app.put("/api/admin/settings/whatsapp", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  try {
    const row = await getQuery("SELECT value FROM app_settings WHERE key = 'whatsapp_settings'");
    let current = {};
    if (row?.value) {
      try {
        current = JSON.parse(row.value) || {};
      } catch {
        current = {};
      }
    }
    const idleRaw = Number(req.body?.webChatIdleMinutes);
    const webChatIdleMinutes = Number.isFinite(idleRaw)
      ? Math.max(0, Math.min(180, Math.round(idleRaw)))
      : Number.isFinite(Number(current.webChatIdleMinutes))
        ? Math.max(0, Math.min(180, Math.round(Number(current.webChatIdleMinutes))))
        : 5;
    const settings = {
      ...current,
      enabled: Boolean(req.body?.enabled),
      botNumber: String(req.body?.botNumber || "").trim(),
      notifyPhone: String(req.body?.notifyPhone ?? current.notifyPhone ?? "").trim(),
      fallbackMessage: String(req.body?.fallbackMessage || "").trim(),
      webChatEnabled: req.body?.webChatEnabled !== false,
      webChatIdleMinutes,
    };
    await runQuery(
      "INSERT INTO app_settings (key, value) VALUES ('whatsapp_settings', ?) ON CONFLICT(key) DO UPDATE SET value = ?",
      [JSON.stringify(settings), JSON.stringify(settings)]
    );
    res.json({ message: "Pengaturan WhatsApp berhasil disimpan.", settings });
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan pengaturan WhatsApp." });
  }
});

app.get("/api/admin/whatsapp/sessions", authMiddleware, requireRole(["admin", "manager"]), async (req, res) => {
  try {
    const sessions = await allQuery("SELECT * FROM whatsapp_sessions ORDER BY created_at DESC LIMIT 50");
    res.json(sessions);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil riwayat WhatsApp." });
  }
});

app.get("/api/admin/backup", authMiddleware, requireRole(["admin"]), async (req, res) => {
  try {
    await streamBackup({ res, runQuery, rootDir: __dirname, dbPath });
  } catch (error) {
    console.error("Backup error:", error);
    if (!res.headersSent) {
      res.status(500).json({ message: error.message || "Gagal membuat backup." });
    }
  }
});

app.post(
  "/api/admin/backup/restore",
  authMiddleware,
  requireRole(["admin"]),
  backupZipUpload.single("backup"),
  async (req, res) => {
    if (!req.file?.path) {
      res.status(400).json({ message: "Unggah file ZIP backup terlebih dahulu." });
      return;
    }
    try {
      const result = await restoreFromZip({
        zipPath: req.file.path,
        rootDir: __dirname,
      });
      let applied = false;
      let dbClosed = false;
      try {
        await closeLiveDatabase();
        dbClosed = true;
        applyIncomingDatabase(__dirname, dbPath);
        await openLiveDatabase();
        applied = true;
        await setupDatabase();
      } catch (swapError) {
        console.error("Restore DB overwrite:", swapError);
        if (dbClosed && !applied) {
          try {
            await openLiveDatabase();
          } catch (reopenError) {
            console.error("Gagal membuka ulang database:", reopenError);
          }
        }
      }
      res.json({
        ...result,
        overwritten: true,
        needsRestart: !applied,
        message: applied
          ? "Restore menimpa database, produk, dan semua foto dengan isi ZIP. Refresh halaman untuk melihat data baru."
          : "Foto sudah ditimpa. Restart server agar database backup aktif.",
      });
    } catch (error) {
      console.error("Restore error:", error);
      try {
        if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch {
        /* ignore */
      }
      res.status(400).json({ message: error.message || "Gagal merestore backup." });
    }
  }
);

app.use("/api", (req, res) => {
  res.status(404).json({ message: "Endpoint API tidak ditemukan." });
});

app.use((err, req, res, next) => {
  if (err?.code === "LIMIT_FILE_SIZE") {
    res.status(400).json({ message: "Ukuran file terlalu besar untuk diunggah." });
    return;
  }
  if (err) {
    res.status(500).json({ message: err.message || "Terjadi error server." });
    return;
  }
  next();
});

const STATIC_ASSET_EXT = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".ico",
  ".mp4",
  ".webm",
  ".css",
  ".js",
  ".map",
  ".woff",
  ".woff2",
  ".ttf",
  ".json",
]);

app.use((req, res) => {
  const ext = path.extname(req.path || "").toLowerCase();

  if (req.path.startsWith("/api/")) {
    res.status(404).json({ message: "Endpoint tidak ditemukan." });
    return;
  }

  // Jangan arahkan request gambar/file ke index.html — supaya 404 jelas, bukan halaman web
  if (STATIC_ASSET_EXT.has(ext)) {
    res.status(404).type("text/plain").send("Not found");
    return;
  }

  if (ext === ".html") {
    const htmlPath = path.join(__dirname, "public", req.path);
    if (fs.existsSync(htmlPath)) {
      res.sendFile(htmlPath);
      return;
    }
    res.status(404).type("text/plain").send("Not found");
    return;
  }

  res.sendFile(path.join(__dirname, "public", "index.html"));
});

setupDatabase()
  .then(() => {
    const server = app.listen(PORT, HOST, () => {
      console.log(`Marketplace app running at http://${HOST}:${PORT}`);
      expireUnpaidOrders().catch(() => {});
      setInterval(() => {
        expireUnpaidOrders().catch(() => {});
      }, 60 * 1000);
    });

    server.on("error", (error) => {
      if (error.code === "EADDRINUSE") {
        console.error(`Port ${PORT} sedang dipakai aplikasi lain.`);
        console.error("Ganti PORT di file .env lalu jalankan ulang npm start.");
        return;
      }
      console.error("Server failed:", error);
    });
  })
  .catch((error) => {
    console.error("Database setup failed:", error);
    process.exit(1);
  });
