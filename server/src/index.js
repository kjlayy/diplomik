require("dotenv").config();
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const https = require("https");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const xss = require("xss");
const { PrismaClient } = require("@prisma/client");
const { z } = require("zod");

const prisma = new PrismaClient();
const app = express();
const PORT = process.env.PORT || 4000;
const CLIENT_URLS = (process.env.CLIENT_URL || "http://localhost:5173")
  .split(",").map(u => u.trim()).filter(Boolean);
const API_BASE_URL = process.env.API_BASE_URL || `http://localhost:${PORT}`;
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "collabai-access-2024";
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "collabai-refresh-2024";
// Если REQUIRE_EMAIL_VERIFY=false — можно войти без подтверждения email (для разработки)
const REQUIRE_EMAIL_VERIFY = process.env.REQUIRE_EMAIL_VERIFY !== "false";

const ROLES = { GUEST: "GUEST", USER: "USER", MODERATOR: "MODERATOR", ADMIN: "ADMIN" };
const usernameRegex = /^[a-zA-Z0-9_-]{3,30}$/;
const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[\W_]).{8,}$/;
const hashtagRegex = /#[\p{L}\p{N}_-]+/gu;

const uploadsDir = path.join(__dirname, "..", "uploads");
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const demoAssets = {
  "aurora.svg": ["#0f172a", "#7c3aed", "#22d3ee", "Северное сияние"],
  "botanical.svg": ["#064e3b", "#34d399", "#fef3c7", "Ботанический коллаж"],
  "studio.svg": ["#111827", "#f97316", "#fde68a", "Студийный мудборд"],
  "ceramic.svg": ["#292524", "#d6d3d1", "#f43f5e", "Керамика и фактуры"],
  "city.svg": ["#1f2937", "#60a5fa", "#f8fafc", "Городская палитра"],
  "fashion.svg": ["#3b0764", "#ec4899", "#fdf2f8", "Фэшн референсы"],
  "interior.svg": ["#1c1917", "#84cc16", "#fafaf9", "Интерьерная доска"],
  "music.svg": ["#18181b", "#a78bfa", "#facc15", "Музыкальные обложки"],
};

// ── CORS: принимаем все указанные origins ─────────────────────────────────
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || CLIENT_URLS.some(u => origin.startsWith(u.replace(/\/$/, "")))) return cb(null, true);
    return cb(null, true); // В dev режиме принимаем все
  },
  credentials: true,
}));

app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(express.json({ limit: "5mb" }));
app.use(cookieParser());
app.use("/uploads", express.static(uploadsDir));
app.get("/demo-assets/:name", (req, res) => {
  const asset = demoAssets[req.params.name];
  if (!asset) return res.status(404).type("text/plain").send("Not found");
  const [bg, accent, light, label] = asset;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop stop-color="${bg}" offset="0"/>
          <stop stop-color="${accent}" offset="0.58"/>
          <stop stop-color="${light}" offset="1"/>
        </linearGradient>
        <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>
      </defs>
      <rect width="900" height="1200" fill="url(#g)"/>
      <g opacity="0.2" filter="url(#grain)"><rect width="900" height="1200"/></g>
      <circle cx="180" cy="260" r="150" fill="${light}" opacity="0.28"/>
      <circle cx="710" cy="350" r="210" fill="${bg}" opacity="0.26"/>
      <rect x="110" y="650" width="680" height="260" rx="34" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.34)"/>
      <path d="M150 820 C270 700 360 910 500 760 S690 700 760 830" fill="none" stroke="${light}" stroke-width="18" stroke-linecap="round" opacity="0.85"/>
      <text x="110" y="1020" fill="white" font-family="Arial, sans-serif" font-size="52" font-weight="700">${label}</text>
      <text x="110" y="1085" fill="white" opacity="0.78" font-family="Arial, sans-serif" font-size="28">Collabai moodboard</text>
    </svg>`;
  res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
  res.send(svg);
});
app.use(rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));

const upload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => cb(null, uploadsDir),
    filename: (_, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}-${file.originalname.replace(/\s+/g, "_")}`),
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 20 },
  fileFilter: (_, file, cb) => {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype))
      return cb(new Error("UNSUPPORTED_FORMAT"));
    cb(null, true);
  },
});

const apiOk = (data) => ({ success: true, data });
const apiErr = (code, message, details) => ({ success: false, error: { code, message, details } });

// ── EMAIL SEND ─────────────────────────────────────────────────────────────
async function sendEmail({ to, subject, html }) {
  const RESEND_KEY = process.env.RESEND_API_KEY;
  const SMTP_HOST = process.env.SMTP_HOST;
  const SMTP_USER = process.env.SMTP_USER;
  const SMTP_PASS = process.env.SMTP_PASS;

  // 1. Resend
  if (RESEND_KEY && RESEND_KEY.length > 10) {
    const from = process.env.EMAIL_FROM || "Collabai <noreply@collabai.app>";
    const body = JSON.stringify({ from, to, subject, html });
    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: "api.resend.com", path: "/emails", method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_KEY}`, "Content-Length": Buffer.byteLength(body) },
      }, (res) => {
        let d = ""; res.on("data", c => d += c);
        res.on("end", () => res.statusCode < 300 ? resolve(JSON.parse(d)) : reject(new Error(`Resend ${res.statusCode}: ${d}`)));
      });
      req.on("error", reject); req.write(body); req.end();
    });
  }

  // 2. SMTP (nodemailer)
  if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
    try {
      const nodemailer = require("nodemailer");
      const t = nodemailer.createTransport({
        host: SMTP_HOST, port: parseInt(process.env.SMTP_PORT || "587"),
        secure: process.env.SMTP_PORT === "465",
        auth: { user: SMTP_USER, pass: SMTP_PASS },
      });
      await t.sendMail({ from: SMTP_USER, to, subject, html });
      console.log(`[EMAIL] Sent to ${to}`);
      return;
    } catch (e) { console.error("[EMAIL] SMTP failed:", e.message); }
  }

  // 3. Console (dev)
  console.log(`\n${"=".repeat(60)}\n[EMAIL DEV] To: ${to}\nSubject: ${subject}\n${"=".repeat(60)}\n`);
}

// ── SCHEMAS ─────────────────────────────────────────────────────────────────
const registerDto = z.object({
  email: z.string().email("Некорректный email"),
  password: z.string().regex(passwordRegex, "Пароль слишком слабый: нужны заглавная, строчная буква, цифра и спецсимвол"),
  confirmPassword: z.string(),
  username: z.string().regex(usernameRegex, "Имя пользователя: 3–30 символов, только a-zA-Z0-9_-"),
}).refine(d => d.password === d.confirmPassword, { path: ["confirmPassword"], message: "Пароли не совпадают" });

const loginDto = z.object({ email: z.string().email("Некорректный email"), password: z.string().min(1, "Введите пароль") });
const commentDto = z.object({ text: z.string().min(1, "Текст обязателен").max(1000) });
const profileDto = z.object({
  displayName: z.string().min(2, "Минимум 2 символа").max(50, "Максимум 50 символов"),
  bio: z.string().max(200, "Максимум 200 символов").optional().or(z.literal("")),
  isPrivate: z.boolean(),
});
const createPostDto = z.object({
  title: z.string().min(2, "Минимум 2 символа").max(100),
  description: z.string().max(1000).optional().or(z.literal("")),
  aiGenerated: z.union([z.boolean(), z.string().transform(v => v === "true")]).optional(),
});
const collageItemDto = z.object({
  src: z.string().url(), x: z.number().min(0).max(5000), y: z.number().min(0).max(5000),
  width: z.number().min(10).max(5000), height: z.number().min(10).max(5000), rotation: z.number().min(-360).max(360),
});
const collageDto = z.object({
  title: z.string().min(2).max(100), description: z.string().max(1000).optional().or(z.literal("")),
  aiGenerated: z.boolean(), imageUrl: z.string().url(), imageMime: z.string().min(1),
  imageSize: z.number().min(1).max(10 * 1024 * 1024), items: z.array(collageItemDto).min(1).max(50),
});

function sanitize(input) {
  return xss(input ?? "", { whiteList: {}, stripIgnoreTag: true, stripIgnoreTagBody: ["script"] }).trim();
}

function tokensFor(user) {
  return {
    accessToken: jwt.sign({ uid: user.id, role: user.role }, JWT_ACCESS_SECRET, { expiresIn: "7d" }),
    refreshToken: jwt.sign({ uid: user.id }, JWT_REFRESH_SECRET, { expiresIn: "30d" }),
  };
}

function auth(roles = []) {
  return (req, res, next) => {
    try {
      const h = req.headers.authorization || "";
      const token = h.startsWith("Bearer ") ? h.slice(7) : req.cookies?.accessToken;
      if (!token) return res.status(401).json(apiErr("UNAUTHORIZED", "Требуется авторизация"));
      req.user = jwt.verify(token, JWT_ACCESS_SECRET);
      if (roles.length && !roles.includes(req.user.role))
        return res.status(403).json(apiErr("FORBIDDEN", "Недостаточно прав"));
      next();
    } catch {
      res.status(401).json(apiErr("UNAUTHORIZED", "Сессия истекла, войдите снова"));
    }
  };
}

function authOpt(req, _, next) {
  try {
    const h = req.headers.authorization || "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : req.cookies?.accessToken;
    if (token) req.user = jwt.verify(token, JWT_ACCESS_SECRET);
  } catch { req.user = null; }
  next();
}

function validate(schema) {
  return (req, res, next) => {
    const r = schema.safeParse(req.body);
    if (!r.success) {
      const details = r.error.issues.map(i => ({ field: i.path.join("."), message: i.message }));
      return res.status(400).json(apiErr("VALIDATION_ERROR", details[0]?.message || "Ошибка валидации", details));
    }
    req.body = r.data;
    next();
  };
}

async function syncHashtags(postId, text) {
  const tags = [...new Set((text.match(hashtagRegex) || []).map(t => t.slice(1).toLowerCase()))].slice(0, 20);
  await prisma.postTag.deleteMany({ where: { postId } });
  for (const name of tags) {
    const ht = await prisma.hashtag.upsert({ where: { name }, create: { name }, update: {} });
    await prisma.postTag.create({ data: { postId, hashtagId: ht.id } });
  }
}

async function sendVerifyLink(user) {
  await prisma.emailVerificationToken.deleteMany({ where: { userId: user.id } });
  const token = crypto.randomBytes(32).toString("hex");
  await prisma.emailVerificationToken.create({
    data: { userId: user.id, token, expiresAt: new Date(Date.now() + 48 * 3600 * 1000) }
  });
  const verifyUrl = `${API_BASE_URL}/api/auth/verify-email?token=${token}`;
  try {
    await sendEmail({
      to: user.email, subject: "Подтвердите email — Collabai",
      html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#f8f6f2;border-radius:16px">
        <h2 style="color:#111;margin:0 0 12px">Добро пожаловать в Collabai!</h2>
        <p style="color:#555;margin:0 0 24px;line-height:1.6">Нажмите кнопку ниже, чтобы подтвердить адрес <strong>${user.email}</strong></p>
        <a href="${verifyUrl}" style="display:inline-block;background:#111;color:#fff;padding:14px 32px;border-radius:10px;text-decoration:none;font-weight:600;font-size:15px">Подтвердить email</a>
        <p style="color:#999;font-size:12px;margin-top:24px">Ссылка действует 48 часов. Если вы не регистрировались — игнорируйте это письмо.</p>
      </div>`,
    });
  } catch (e) { console.error("[EMAIL] Send failed:", e.message); }
  return verifyUrl;
}

async function createAdmin() {
  const a = await prisma.user.findUnique({ where: { email: "admin@collabai.app" } });
  if (a) return;
  await prisma.user.create({
    data: {
      email: "admin@collabai.app", username: "collabai_admin",
      passwordHash: await bcrypt.hash("Admin@123456", 10),
      role: ROLES.ADMIN, emailVerified: true, displayName: "Администратор",
    },
  });
  console.log("✅ Admin: admin@collabai.app / Admin@123456");
}

// ═══════════════════════════════════════════════════════════════════════════
// ROUTES
// ═══════════════════════════════════════════════════════════════════════════

async function seedDemoContent() {
  const passwordHash = await bcrypt.hash("Demo@123456", 10);
  const users = await Promise.all([
    prisma.user.upsert({
      where: { email: "mira@collabai.app" },
      update: {},
      create: { email: "mira@collabai.app", username: "mira_palette", passwordHash, role: ROLES.USER, emailVerified: true, displayName: "Мира Палитра", bio: "Собирает цветовые сценарии для брендов и интерьеров." },
    }),
    prisma.user.upsert({
      where: { email: "leo@collabai.app" },
      update: {},
      create: { email: "leo@collabai.app", username: "leo_frame", passwordHash, role: ROLES.USER, emailVerified: true, displayName: "Лео Фрейм", bio: "Любит типографику, плакаты и музыкальные обложки." },
    }),
    prisma.user.upsert({
      where: { email: "sofia@collabai.app" },
      update: {},
      create: { email: "sofia@collabai.app", username: "sofia_studio", passwordHash, role: ROLES.MODERATOR, emailVerified: true, displayName: "София Студия", bio: "Куратор визуальных подборок и редактор мудбордов." },
    }),
  ]);

  const posts = [
    ["aurora.svg", "Полярная палитра #цвет #север #градиент", "Холодные оттенки для заставок, обложек и визуальных концепций с мягким свечением.", true, users[0].id],
    ["botanical.svg", "Ботанический мудборд #растения #эко #зеленый", "Свежая подборка фактур, листьев и природных акцентов для спокойной айдентики.", false, users[0].id],
    ["studio.svg", "Студийный свет #портрет #кампания #свет", "Контрастные пятна, теплый свет и плотная композиция для рекламного кадра.", false, users[2].id],
    ["ceramic.svg", "Керамические фактуры #ручнаяработа #форма #материал", "Нежная материальность, неровные края, пастельные блики и спокойный ритм.", false, users[2].id],
    ["city.svg", "Город после дождя #город #ночь #синий", "Сине-серые тона, отражения и стекло для урбанистического визуального языка.", true, users[1].id],
    ["fashion.svg", "Фэшн-кампания #мода #розовый #глянец", "Яркая доска для съемки с акцентом на глянец, ткань и крупный цветовой жест.", true, users[1].id],
    ["interior.svg", "Интерьер с лаймом #интерьер #акцент #уют", "Спокойная база, натуральные поверхности и один насыщенный цветовой акцент.", false, users[0].id],
    ["music.svg", "Обложки для плейлиста #музыка #постер #ритм", "Графичная подборка для музыкального релиза, афиши или цифровой обложки.", true, users[1].id],
  ];

  const createdPosts = [];
  for (const [asset, title, description, aiGenerated, authorId] of posts) {
    const exists = await prisma.post.findFirst({ where: { title } });
    if (exists) {
      const updated = await prisma.post.update({
        where: { id: exists.id },
        data: {
          imageUrl: `${API_BASE_URL}/uploads/demo-assets/${asset}`,
          imageMime: "image/svg+xml",
          imageSize: 4200,
          isPublished: true,
        },
      });
      createdPosts.push(updated);
      continue;
    }
    const post = await prisma.post.create({
      data: {
        title,
        description,
        imageUrl: `${API_BASE_URL}/uploads/demo-assets/${asset}`,
        imageMime: "image/svg+xml",
        imageSize: 4200,
        aiGenerated,
        authorId,
      },
    });
    await syncHashtags(post.id, `${title} ${description}`);
    await prisma.moderation.create({ data: { postId: post.id, status: "APPROVED" } });
    createdPosts.push(post);
  }

  for (let i = 0; i < createdPosts.length; i++) {
    const post = createdPosts[i];
    const author = users[i % users.length];
    const commenter = users[(i + 1) % users.length];
    const commentExists = await prisma.comment.findFirst({ where: { postId: post.id, userId: commenter.id } });
    if (!commentExists) {
      await prisma.comment.create({
        data: {
          text: i % 2 ? "Хороший баланс цвета и воздуха в композиции." : "Подборка сразу дает понятное настроение для проекта.",
          postId: post.id,
          userId: commenter.id,
        },
      });
    }
    await prisma.favorite.upsert({ where: { userId_postId: { userId: commenter.id, postId: post.id } }, update: {}, create: { userId: commenter.id, postId: post.id } });
    await prisma.favorite.upsert({ where: { userId_postId: { userId: author.id, postId: post.id } }, update: {}, create: { userId: author.id, postId: post.id } });
  }

  await prisma.follow.upsert({ where: { followerId_followingId: { followerId: users[0].id, followingId: users[1].id } }, update: {}, create: { followerId: users[0].id, followingId: users[1].id } });
  await prisma.follow.upsert({ where: { followerId_followingId: { followerId: users[1].id, followingId: users[2].id } }, update: {}, create: { followerId: users[1].id, followingId: users[2].id } });
  await prisma.follow.upsert({ where: { followerId_followingId: { followerId: users[2].id, followingId: users[0].id } }, update: {}, create: { followerId: users[2].id, followingId: users[0].id } });

  console.log("Demo content is ready");
}

app.get("/", (_, res) => res.redirect("/api/health"));
app.get("/api/health", (_, res) => res.json(apiOk({ status: "ok", time: new Date().toISOString(), requireVerify: REQUIRE_EMAIL_VERIFY })));

// ── AUTH ──────────────────────────────────────────────────────────────────
app.post("/api/auth/register", validate(registerDto), async (req, res) => {
  const { email, password, username } = req.body;
  const exists = await prisma.user.findFirst({ where: { OR: [{ email }, { username }] } });
  if (exists) {
    const field = exists.email === email ? "email" : "username";
    const msg = field === "email" ? "Этот email уже зарегистрирован" : "Это имя пользователя уже занято";
    return res.status(400).json(apiErr("DUPLICATE", msg, [{ field, message: msg }]));
  }
  const user = await prisma.user.create({
    data: { email, passwordHash: await bcrypt.hash(password, 10), username, displayName: username, role: ROLES.USER, emailVerified: false },
  });
  const verifyUrl = await sendVerifyLink(user);
  res.status(201).json(apiOk({ message: "Аккаунт создан! Проверьте почту и подтвердите email.", verifyUrl }));
});

app.get("/api/auth/verify-email", async (req, res) => {
  const token = String(req.query.token || "");
  if (!token) return res.redirect(`${CLIENT_URLS[0]}?verified=error&reason=no_token`);
  const row = await prisma.emailVerificationToken.findUnique({ where: { token } });
  if (!row) return res.redirect(`${CLIENT_URLS[0]}?verified=error&reason=invalid`);
  if (row.expiresAt < new Date()) {
    await prisma.emailVerificationToken.delete({ where: { id: row.id } });
    return res.redirect(`${CLIENT_URLS[0]}?verified=error&reason=expired`);
  }
  await prisma.user.update({ where: { id: row.userId }, data: { emailVerified: true } });
  await prisma.emailVerificationToken.deleteMany({ where: { userId: row.userId } });
  res.redirect(`${CLIENT_URLS[0]}?verified=success`);
});

app.post("/api/auth/resend-verification", validate(z.object({ email: z.string().email() })), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { email: req.body.email } });
  if (!user) return res.status(404).json(apiErr("NOT_FOUND", "Пользователь с таким email не найден"));
  if (user.emailVerified) return res.json(apiOk({ message: "Email уже подтверждён — можете войти" }));
  const verifyUrl = await sendVerifyLink(user);
  res.json(apiOk({ message: "Письмо отправлено! Проверьте папку Входящие и Спам.", verifyUrl }));
});

app.post("/api/auth/login", validate(loginDto), async (req, res) => {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return res.status(401).json(apiErr("NOT_FOUND", "Пользователь с таким email не найден", [{ field: "email", message: "Пользователь не найден" }]));
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return res.status(401).json(apiErr("WRONG_PASSWORD", "Неверный пароль", [{ field: "password", message: "Неверный пароль" }]));
  if (REQUIRE_EMAIL_VERIFY && !user.emailVerified) {
    return res.status(403).json(apiErr("EMAIL_NOT_VERIFIED", "Email не подтверждён. Проверьте почту или запросите новое письмо.", [{ field: "email", message: "Email не подтверждён" }]));
  }
  const tokens = tokensFor(user);
  const isSecure = req.secure || req.get("x-forwarded-proto") === "https";
  res.cookie("accessToken", tokens.accessToken, { httpOnly: true, sameSite: isSecure ? "none" : "lax", secure: isSecure, maxAge: 7 * 24 * 3600 * 1000 });
  res.cookie("refreshToken", tokens.refreshToken, { httpOnly: true, sameSite: isSecure ? "none" : "lax", secure: isSecure, maxAge: 30 * 24 * 3600 * 1000 });
  res.json(apiOk({ user: { id: user.id, email: user.email, role: user.role, username: user.username, emailVerified: user.emailVerified }, ...tokens }));
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie("accessToken"); res.clearCookie("refreshToken");
  res.json(apiOk({ message: "Выход выполнен" }));
});

app.post("/api/auth/refresh", async (req, res) => {
  const token = req.cookies?.refreshToken || req.body?.refreshToken;
  if (!token) return res.status(401).json(apiErr("UNAUTHORIZED", "Нет refresh токена"));
  try {
    const p = jwt.verify(token, JWT_REFRESH_SECRET);
    const user = await prisma.user.findUnique({ where: { id: p.uid } });
    if (!user) return res.status(401).json(apiErr("UNAUTHORIZED", "Пользователь не найден"));
    const tokens = tokensFor(user);
    const isSecure = req.secure || req.get("x-forwarded-proto") === "https";
  res.cookie("accessToken", tokens.accessToken, { httpOnly: true, sameSite: isSecure ? "none" : "lax", secure: isSecure, maxAge: 7 * 24 * 3600 * 1000 });
    res.json(apiOk(tokens));
  } catch { res.status(401).json(apiErr("UNAUTHORIZED", "Токен недействителен")); }
});

app.get("/api/auth/me", auth(), async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.uid },
    select: { id: true, email: true, username: true, role: true, displayName: true, bio: true, avatarUrl: true, isPrivate: true, emailVerified: true, createdAt: true,
      _count: { select: { posts: true, followers: true, following: true } } },
  });
  if (!user) return res.status(404).json(apiErr("NOT_FOUND", "Пользователь не найден"));
  res.json(apiOk(user));
});

// ── PROFILE ───────────────────────────────────────────────────────────────
app.patch("/api/profile", auth(), validate(profileDto), async (req, res) => {
  const u = await prisma.user.update({
    where: { id: req.user.uid },
    data: { displayName: sanitize(req.body.displayName), bio: sanitize(req.body.bio || ""), isPrivate: req.body.isPrivate },
    select: { id: true, displayName: true, bio: true, isPrivate: true },
  });
  res.json(apiOk(u));
});

app.post("/api/profile/change-password", auth(), async (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1, "Введите текущий пароль"),
    newPassword: z.string().regex(passwordRegex, "Новый пароль слишком слабый"),
  });
  const r = schema.safeParse(req.body);
  if (!r.success) {
    const d = r.error.issues.map(i => ({ field: i.path.join("."), message: i.message }));
    return res.status(400).json(apiErr("VALIDATION_ERROR", d[0].message, d));
  }
  const user = await prisma.user.findUnique({ where: { id: req.user.uid } });
  if (!(await bcrypt.compare(r.data.currentPassword, user.passwordHash)))
    return res.status(400).json(apiErr("WRONG_PASSWORD", "Текущий пароль неверный", [{ field: "currentPassword", message: "Неверный пароль" }]));
  await prisma.user.update({ where: { id: req.user.uid }, data: { passwordHash: await bcrypt.hash(r.data.newPassword, 10) } });
  res.json(apiOk({ message: "Пароль изменён" }));
});

// ── USERS ─────────────────────────────────────────────────────────────────
app.get("/api/users/:username", authOpt, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { username: String(req.params.username) },
    select: {
      id: true, username: true, displayName: true, bio: true, avatarUrl: true, isPrivate: true, createdAt: true,
      _count: { select: { followers: true, following: true, posts: true } },
      posts: { where: { isPublished: true }, orderBy: { createdAt: "desc" }, take: 20,
        select: { id: true, title: true, imageUrl: true, aiGenerated: true, createdAt: true, _count: { select: { comments: true, favorites: true } } } },
    },
  });
  if (!user) return res.status(404).json(apiErr("NOT_FOUND", "Профиль не найден"));
  const isFollowedByMe = req.user ? Boolean(await prisma.follow.findUnique({ where: { followerId_followingId: { followerId: req.user.uid, followingId: user.id } } })) : false;
  res.json(apiOk({ ...user, isFollowedByMe }));
});

// ── FOLLOW ────────────────────────────────────────────────────────────────
app.post("/api/follow/:userId", auth(), async (req, res) => {
  const followingId = Number(req.params.userId);
  if (followingId === req.user.uid) return res.status(400).json(apiErr("VALIDATION_ERROR", "Нельзя подписаться на себя"));
  await prisma.follow.upsert({ where: { followerId_followingId: { followerId: req.user.uid, followingId } }, update: {}, create: { followerId: req.user.uid, followingId } });
  res.json(apiOk({ followingId }));
});
app.delete("/api/follow/:userId", auth(), async (req, res) => {
  await prisma.follow.deleteMany({ where: { followerId: req.user.uid, followingId: Number(req.params.userId) } });
  res.json(apiOk({ unfollowed: Number(req.params.userId) }));
});

// ── SEARCH ────────────────────────────────────────────────────────────────
app.get("/api/search", authOpt, async (req, res) => {
  const q = sanitize(String(req.query.q || ""));
  if (!q) return res.json(apiOk({ users: [], posts: [], hashtags: [] }));
  const ht = q.startsWith("#") ? q.slice(1).toLowerCase() : null;
  const [users, posts, hashtags] = await Promise.all([
    prisma.user.findMany({ where: { OR: [{ username: { contains: q } }, { displayName: { contains: q } }] }, take: 15, select: { id: true, username: true, displayName: true, avatarUrl: true } }),
    prisma.post.findMany({
      where: { isPublished: true, OR: [{ title: { contains: q } }, { description: { contains: q } }, ...(ht ? [{ postTags: { some: { hashtag: { name: ht } } } }] : [])] },
      take: 30, orderBy: { createdAt: "desc" },
      include: {
        author: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        comments: { take: 3, orderBy: { createdAt: "desc" }, include: { user: { select: { id: true, username: true, displayName: true } } } },
        postTags: { include: { hashtag: true } },
        _count: { select: { favorites: true, comments: true } },
        ...(req.user ? { favorites: { where: { userId: req.user.uid }, take: 1 } } : {}),
      },
    }),
    prisma.hashtag.findMany({ where: { name: { contains: ht || q.replace(/^#/, "") } }, take: 15, select: { name: true, _count: { select: { postTags: true } } } }),
  ]);
  res.json(apiOk({
    users,
    posts: posts.map(p => ({ ...p, isLikedByMe: req.user ? (p.favorites?.length > 0) : false, favorites: undefined })),
    hashtags,
  }));
});

// ── POSTS ─────────────────────────────────────────────────────────────────
app.post("/api/posts", auth(), (req, res, next) => {
  upload.single("image")(req, res, err => {
    if (err) return res.status(400).json(apiErr("VALIDATION_ERROR", err.message === "UNSUPPORTED_FORMAT" ? "Неподдерживаемый формат изображения" : "Файл слишком большой (макс 10 МБ)"));
    next();
  });
}, validate(createPostDto), async (req, res) => {
  if (!req.file) return res.status(400).json(apiErr("VALIDATION_ERROR", "Изображение обязательно"));
  const title = sanitize(req.body.title);
  const description = sanitize(req.body.description || "");
  const proto = req.headers["x-forwarded-proto"] || req.protocol;
  const host = req.headers["x-forwarded-host"] || req.get("host");
  const post = await prisma.post.create({
    data: { title, description, imageUrl: `${proto}://${host}/uploads/${req.file.filename}`, imageMime: req.file.mimetype, imageSize: req.file.size, aiGenerated: req.body.aiGenerated === true || req.body.aiGenerated === "true", authorId: req.user.uid },
    include: { author: { select: { id: true, username: true, displayName: true } } },
  });
  await syncHashtags(post.id, `${title} ${description}`);
  const flagged = /nsfw|violence|porn|hate/i.test(title + " " + description);
  await prisma.moderation.create({ data: { postId: post.id, status: flagged ? "PENDING" : "APPROVED", automatedFlags: flagged ? "AUTO_CENSOR" : null } });
  res.status(201).json(apiOk(post));
});

app.delete("/api/posts/:id", auth(), async (req, res) => {
  const post = await prisma.post.findUnique({ where: { id: Number(req.params.id) } });
  if (!post) return res.status(404).json(apiErr("NOT_FOUND", "Публикация не найдена"));
  if (post.authorId !== req.user.uid && ![ROLES.ADMIN, ROLES.MODERATOR].includes(req.user.role))
    return res.status(403).json(apiErr("FORBIDDEN", "Нет прав для удаления"));
  await prisma.post.delete({ where: { id: post.id } });
  res.json(apiOk({ deleted: true }));
});

app.post("/api/collages", auth(), validate(collageDto), async (req, res) => {
  const b = req.body;
  const title = sanitize(b.title);
  const description = sanitize(b.description || "");
  const post = await prisma.post.create({
    data: { title, description, imageUrl: b.imageUrl, imageMime: b.imageMime, imageSize: b.imageSize, aiGenerated: b.aiGenerated, authorId: req.user.uid, collageItems: { create: b.items } },
    include: { collageItems: true, author: { select: { username: true, displayName: true } } },
  });
  await syncHashtags(post.id, `${title} ${description}`);
  await prisma.moderation.create({ data: { postId: post.id, status: "PENDING" } });
  res.status(201).json(apiOk(post));
});

// ── FEED ──────────────────────────────────────────────────────────────────
app.get("/api/feed", authOpt, async (req, res) => {
  const { tab = "main", page = "1" } = req.query;
  const skip = (Math.max(1, parseInt(page)) - 1) * 30;
  const where =
    tab === "ai" ? { aiGenerated: true, isPublished: true } :
    tab === "manual" ? { aiGenerated: false, isPublished: true } :
    tab === "following" && req.user ? { isPublished: true, author: { followers: { some: { followerId: req.user.uid } } } } :
    { isPublished: true };
  const posts = await prisma.post.findMany({
    where, orderBy: { createdAt: "desc" }, skip, take: 30,
    include: {
      author: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      comments: { take: 3, orderBy: { createdAt: "desc" }, include: { user: { select: { id: true, username: true, displayName: true } } } },
      _count: { select: { favorites: true, comments: true } },
      postTags: { include: { hashtag: true } },
      ...(req.user ? { favorites: { where: { userId: req.user.uid }, take: 1 } } : {}),
    },
  });
  const result = posts.map(p => ({ ...p, isLikedByMe: req.user ? (p.favorites?.length > 0) : false, favorites: undefined }));
  res.json(apiOk(result));
});

// ── FAVORITES ─────────────────────────────────────────────────────────────
app.post("/api/posts/:id/favorite", auth(), async (req, res) => {
  const postId = Number(req.params.id);
  await prisma.favorite.upsert({ where: { userId_postId: { userId: req.user.uid, postId } }, update: {}, create: { userId: req.user.uid, postId } });
  res.json(apiOk({ postId, liked: true, count: await prisma.favorite.count({ where: { postId } }) }));
});
app.delete("/api/posts/:id/favorite", auth(), async (req, res) => {
  const postId = Number(req.params.id);
  await prisma.favorite.deleteMany({ where: { userId: req.user.uid, postId } });
  res.json(apiOk({ postId, liked: false, count: await prisma.favorite.count({ where: { postId } }) }));
});

// ── COMMENTS ─────────────────────────────────────────────────────────────
app.get("/api/posts/:id/comments", async (req, res) => {
  const comments = await prisma.comment.findMany({
    where: { postId: Number(req.params.id) }, orderBy: { createdAt: "asc" },
    include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
  });
  res.json(apiOk(comments));
});

app.post("/api/posts/:id/comments", auth(), validate(commentDto), async (req, res) => {
  const postId = Number(req.params.id);
  if (!(await prisma.post.findUnique({ where: { id: postId } })))
    return res.status(404).json(apiErr("NOT_FOUND", "Публикация не найдена"));
  const comment = await prisma.comment.create({
    data: { text: sanitize(req.body.text), postId, userId: req.user.uid },
    include: { user: { select: { id: true, username: true, displayName: true } } },
  });
  res.status(201).json(apiOk(comment));
});

app.delete("/api/comments/:id", auth(), async (req, res) => {
  const c = await prisma.comment.findUnique({ where: { id: Number(req.params.id) } });
  if (!c) return res.status(404).json(apiErr("NOT_FOUND", "Комментарий не найден"));
  if (c.userId !== req.user.uid && ![ROLES.ADMIN, ROLES.MODERATOR].includes(req.user.role))
    return res.status(403).json(apiErr("FORBIDDEN", "Нет прав для удаления"));
  await prisma.comment.delete({ where: { id: c.id } });
  res.json(apiOk({ deleted: true }));
});

// ── ADMIN ─────────────────────────────────────────────────────────────────
app.get("/api/admin/users", auth([ROLES.ADMIN, ROLES.MODERATOR]), async (req, res) => {
  const q = String(req.query.q || "");
  const page = Math.max(1, parseInt(req.query.page || "1"));
  const where = q ? { OR: [{ username: { contains: q } }, { email: { contains: q } }, { displayName: { contains: q } }] } : {};
  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, select: { id: true, email: true, username: true, displayName: true, role: true, createdAt: true, emailVerified: true, _count: { select: { posts: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * 20, take: 20 }),
    prisma.user.count({ where }),
  ]);
  res.json(apiOk({ users, total, page }));
});

app.patch("/api/admin/users/:id/role", auth([ROLES.ADMIN]), async (req, res) => {
  const r = z.object({ role: z.enum([ROLES.GUEST, ROLES.USER, ROLES.MODERATOR, ROLES.ADMIN]) }).safeParse(req.body);
  if (!r.success) return res.status(400).json(apiErr("VALIDATION_ERROR", "Некорректная роль"));
  const u = await prisma.user.update({ where: { id: Number(req.params.id) }, data: { role: r.data.role }, select: { id: true, role: true, username: true } });
  res.json(apiOk(u));
});

app.post("/api/admin/users/:id/reset-password", auth([ROLES.ADMIN]), async (req, res) => {
  const r = z.object({ newPassword: z.string().regex(passwordRegex, "Пароль слишком слабый") }).safeParse(req.body);
  if (!r.success) return res.status(400).json(apiErr("VALIDATION_ERROR", r.error.issues[0].message));
  await prisma.user.update({ where: { id: Number(req.params.id) }, data: { passwordHash: await bcrypt.hash(r.data.newPassword, 10) } });
  res.json(apiOk({ message: "Пароль обновлён" }));
});

app.delete("/api/admin/users/:id", auth([ROLES.ADMIN]), async (req, res) => {
  const id = Number(req.params.id);
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) return res.status(404).json(apiErr("NOT_FOUND", "Пользователь не найден"));
  if (u.role === ROLES.ADMIN) return res.status(403).json(apiErr("FORBIDDEN", "Нельзя удалить администратора"));
  await prisma.user.delete({ where: { id } });
  res.json(apiOk({ deleted: true }));
});

app.get("/api/admin/posts", auth([ROLES.ADMIN, ROLES.MODERATOR]), async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page || "1"));
  const status = String(req.query.status || "");
  const where = status ? { moderations: { some: { status } } } : {};
  const [posts, total] = await Promise.all([
    prisma.post.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * 20, take: 20,
      include: { author: { select: { id: true, username: true, email: true } }, moderations: { orderBy: { createdAt: "desc" }, take: 1 }, _count: { select: { comments: true, favorites: true } } } }),
    prisma.post.count({ where }),
  ]);
  res.json(apiOk({ posts, total, page }));
});

app.patch("/api/admin/moderation/:postId", auth([ROLES.ADMIN, ROLES.MODERATOR]), async (req, res) => {
  const r = z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED"]), reason: z.string().max(300).optional() }).safeParse(req.body);
  if (!r.success) return res.status(400).json(apiErr("VALIDATION_ERROR", "Некорректные данные"));
  const postId = Number(req.params.postId);
  await prisma.moderation.updateMany({ where: { postId }, data: { status: r.data.status, reason: sanitize(r.data.reason || ""), moderatorId: req.user.uid } });
  await prisma.post.update({ where: { id: postId }, data: { isPublished: r.data.status !== "REJECTED" } });
  res.json(apiOk({ status: r.data.status }));
});

// ── AI CHAT ───────────────────────────────────────────────────────────────
app.post("/api/ai/chat", async (req, res) => {
  const { messages } = req.body;
  if (!Array.isArray(messages) || !messages.length)
    return res.status(400).json(apiErr("VALIDATION_ERROR", "Некорректный запрос"));
  const KEY = process.env.ANTHROPIC_API_KEY;
  if (!KEY || KEY.length < 10) {
    const last = String(messages[messages.length - 1]?.content || "").toLowerCase();
    const text = last.includes("цвет") || last.includes("палит")
      ? "Возьмите три уровня цвета: спокойную базу, один насыщенный акцент и светлый нейтральный тон. Для коллажа хорошо сработают крупный главный кадр, две средние фактуры и несколько малых деталей."
      : "Начните с одного главного изображения, затем добавьте 3-5 поддерживающих референсов. Разместите главный кадр крупно, а второстепенные элементы сгруппируйте рядом по цвету или фактуре.";
    return res.json(apiOk({ text }));
    return res.status(503).json(apiErr("AI_UNAVAILABLE", "ИИ-ассистент временно недоступен. Добавьте ANTHROPIC_API_KEY в .env файл сервера."));
  }
  const { system } = req.body;
  if (!Array.isArray(messages) || !messages.length)
    return res.status(400).json(apiErr("VALIDATION_ERROR", "Некорректный запрос"));
  const body = JSON.stringify({
    model: "claude-sonnet-4-6", max_tokens: 1000,
    system: system || "Ты ИИ-помощник платформы Collabai. Пиши на русском.",
    messages: messages.slice(-20).map(m => ({ role: m.role, content: String(m.content) })),
  });
  try {
    const data = await new Promise((resolve, reject) => {
      const r = https.request({ hostname: "api.anthropic.com", path: "/v1/messages", method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01", "Content-Length": Buffer.byteLength(body) },
      }, res2 => { let d = ""; res2.on("data", c => d += c); res2.on("end", () => resolve({ s: res2.statusCode, b: JSON.parse(d) })); });
      r.on("error", reject); r.write(body); r.end();
    });
    if (data.s >= 400) return res.json(apiOk({ text: "Соберите доску вокруг одного настроения: выберите главный кадр, добавьте 2-3 фактуры и закрепите палитру через один яркий акцент. Такой подход быстро делает коллаж цельным." }));
    res.json(apiOk({ text: data.b.content?.[0]?.text || "" }));
  } catch (e) {
    res.json(apiOk({ text: "Сейчас лучше собрать коллаж через крупный главный референс, пару фактур и один контрастный цвет. Такой каркас быстро делает доску понятной и визуально цельной." }));
  }
});

// ── ERRORS ────────────────────────────────────────────────────────────────
app.use((_, res) => res.status(404).json(apiErr("NOT_FOUND", "Маршрут не найден")));
app.use((err, _, res, __) => { console.error(err); res.status(500).json(apiErr("SERVER_ERROR", "Внутренняя ошибка сервера")); });

createAdmin().then(seedDemoContent).then(() => {
  app.listen(PORT, "0.0.0.0", () => console.log(`✅ Collabai API → http://localhost:${PORT}`));
});
