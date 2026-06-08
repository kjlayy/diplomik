import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import axios from "axios";
import logo from "./assets/collabai-logo.png";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:4000/api",
  withCredentials: true,
});
const passRule = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[\W_]).{8,}$/;
const usernameRule = /^[a-zA-Z0-9_-]{3,30}$/;

const registerSchema = z.object({
  email: z.string().email("Некорректный email"),
  username: z.string().regex(usernameRule, "3-30 символов, только a-zA-Z0-9_-"),
  password: z.string().regex(passRule, "Минимум 8 символов, заглавная, строчная, цифра, спецсимвол"),
  confirmPassword: z.string(),
}).refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "Пароли не совпадают" });
const loginSchema = z.object({ email: z.string().email("Некорректный email"), password: z.string().min(1, "Введите пароль") });
const commentSchema = z.object({ text: z.string().min(1, "Комментарий обязателен").max(1000, "Максимум 1000 символов") });
const profileSchema = z.object({ displayName: z.string().min(2, "Минимум 2 символа").max(50, "Максимум 50"), bio: z.string().max(200, "Максимум 200 символов").optional(), isPrivate: z.boolean() });
const postSchema = z.object({
  title: z.string().min(2, "Минимум 2 символа").max(100, "Максимум 100"),
  description: z.string().max(1000, "Максимум 1000").optional(),
  aiGenerated: z.boolean(),
  image: z.instanceof(FileList)
    .refine((f) => f.length > 0, "Выберите файл")
    .refine((f) => f[0]?.size <= 10 * 1024 * 1024, "Файл слишком большой (макс 10МБ)")
    .refine((f) => ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(f[0]?.type), "Только JPEG, PNG, WebP, GIF"),
});
const collageSchema = z.object({
  title: z.string().min(2, "Минимум 2 символа").max(100, "Максимум 100"),
  description: z.string().max(1000, "Максимум 1000").optional(),
  aiGenerated: z.boolean(),
  coverUrl: z.string().url("Укажите корректный URL обложки"),
});

const roleLabel = { GUEST: "Гость", USER: "Пользователь", MODERATOR: "Модератор", ADMIN: "Администратор" };
const roleColor = { GUEST: "#94a3b8", USER: "#8b5cf6", MODERATOR: "#f59e0b", ADMIN: "#ef4444" };

// ---- AI CHAT (uses Claude API via Anthropic) ----
const AI_SYSTEM = `Ты — ИИ-помощник платформы Collabai для создания фотоколлажей и мудбордов. 
Ты помогаешь пользователям красиво сочетать и располагать изображения в коллажах, советуешь цветовые палитры, 
композицию, стили. Отвечай кратко, практично и вдохновляюще. Пиши на русском языке.`;

async function askAI(messages) {
  const aiResponse = await api.post("/ai/chat", { system: AI_SYSTEM, messages });
  return aiResponse.data.data?.text || "Не удалось получить ответ.";
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: AI_SYSTEM,
      messages,
    }),
  });
  const data = await response.json();
  return data.content?.[0]?.text || "Не удалось получить ответ.";
}

// ---- ICONS ----
const Icon = ({ name, size = 20 }) => {
  const icons = {
    home: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><polyline points="9,22 9,12 15,12 15,22" /></svg>,
    search: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>,
    plus: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>,
    user: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>,
    ai: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M12 2a2 2 0 012 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 017 7h1a1 1 0 010 2h-1v1a2 2 0 01-2 2H5a2 2 0 01-2-2v-1H2a1 1 0 010-2h1a7 7 0 017-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 012-2z" /></svg>,
    edit: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>,
    shield: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>,
    heart: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z" /></svg>,
    chat: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" /></svg>,
    close: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>,
    send: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22,2 15,22 11,13 2,9" /></svg>,
    sparkle: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 17l-6.2 4.3 2.4-7.4L2 9.4h7.6z" /></svg>,
    refresh: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="23,4 23,10 17,10" /><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10" /></svg>,
    logout: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" /><polyline points="16,17 21,12 16,7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>,
    image: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21,15 16,10 5,21" /></svg>,
    trash: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="3,6 5,6 21,6" /><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>,
    auto: <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>,
  };
  return icons[name] || null;
};

// ---- TOAST ----
function Toast({ message, onClose }) {
  useEffect(() => { const t = setTimeout(onClose, 3500); return () => clearTimeout(t); }, []);
  if (!message) return null;
  return (
    <div style={{
      position: "fixed", bottom: 24, right: 24, zIndex: 9999,
      background: "linear-gradient(135deg, #6d28d9, #db2777)",
      color: "#fff", padding: "14px 20px", borderRadius: 16,
      boxShadow: "0 8px 32px rgba(109,40,217,0.4)",
      fontWeight: 600, fontSize: 14, maxWidth: 320,
      animation: "slideUp 0.3s ease",
    }}>
      {message}
    </div>
  );
}

// ---- POST CARD ----
function PostCard({ post, me, authHeaders, onOpenProfile, onToggleFollow, onToggleFavorite, onComment, commentForm }) {
  const [showComments, setShowComments] = useState(false);
  const isFollowed = Boolean(post.author?.isFollowedByMe);
  const isLiked = Boolean(post.isLikedByMe);
  return (
    <div className="post-card">
      <div className="post-image-wrap">
        <img src={post.imageUrl} alt={post.title} className="post-image" loading="lazy" />
        {post.aiGenerated && (
          <div className="ai-badge">
            <Icon name="sparkle" size={12} /> ИИ
          </div>
        )}
      </div>
      <div className="post-info">
        <p className="post-title">{post.title}</p>
        {post.description && <p className="post-desc">{post.description}</p>}
        <div className="post-tags">
          {post.postTags?.map((pt) => (
            <span key={pt.hashtagId} className="tag">#{pt.hashtag.name}</span>
          ))}
        </div>
        <div className="post-footer">
          <button className="author-btn" onClick={() => onOpenProfile(post.author.username)}>
            <div className="avatar-sm">{(post.author.displayName || post.author.username)[0].toUpperCase()}</div>
            <span>{post.author.displayName || post.author.username}</span>
          </button>
          <div className="post-actions">
            {me && me.id !== post.author.id && (
              <button className={`follow-btn-sm ${isFollowed ? "following" : ""}`}
                onClick={() => onToggleFollow(post.author.id, isFollowed)}>
                {isFollowed ? "Подписан" : "+ Подписаться"}
              </button>
            )}
            <button className={`icon-btn ${isLiked ? "liked" : ""}`} onClick={() => onToggleFavorite(post.id, isLiked)}>
              <Icon name="heart" size={16} />
              <span>{post._count?.favorites || 0}</span>
            </button>
            <button className="icon-btn" onClick={() => setShowComments(!showComments)}>
              <Icon name="chat" size={16} />
              <span>{post._count?.comments || 0}</span>
            </button>
          </div>
        </div>
        {showComments && (
          <div className="comments-panel">
            <div className="comments-list">
              {post.comments?.map((c) => (
                <div key={c.id} className="comment">
                  <span className="comment-author">@{c.user.username}</span>
                  <span className="comment-text">{c.text}</span>
                </div>
              ))}
              {(!post.comments || post.comments.length === 0) && (
                <p style={{ color: "#94a3b8", fontSize: 13 }}>Нет комментариев</p>
              )}
            </div>
            {me && (
              <div className="comment-input-row">
                <input
                  placeholder="Написать комментарий..."
                  {...commentForm.register("text")}
                  className="comment-input"
                />
                <button className="send-btn" onClick={() => onComment(post.id)}>
                  <Icon name="send" size={14} />
                </button>
              </div>
            )}
            {commentForm.formState.errors.text && (
              <small className="err">{commentForm.formState.errors.text.message}</small>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---- MAIN APP ----
function App() {
  const [token, setToken] = useState(() => localStorage.getItem("collabai_token") || "");
  const [me, setMe] = useState(null);
  const [feed, setFeed] = useState([]);
  const [tab, setTab] = useState("main");
  const [toast, setToast] = useState("");
  const [page, setPage] = useState("feed"); // feed | create | editor | profile | admin | auth
  const [searchQ, setSearchQ] = useState("");
  const [searchResult, setSearchResult] = useState({ users: [], posts: [], hashtags: [] });
  const [profileData, setProfileData] = useState(null);
  const [profileModal, setProfileModal] = useState(false);
  const [verifyLink, setVerifyLink] = useState("");

  // Collage editor
  const [collageItems, setCollageItems] = useState([]);
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [assetUrl, setAssetUrl] = useState("");
  const canvasRef = useRef(null);
  const dragRef = useRef(null);

  // AI Chat
  const [aiOpen, setAiOpen] = useState(false);
  const [aiMessages, setAiMessages] = useState([
    { role: "assistant", content: "Привет! Я ИИ-помощник Collabai 🎨 Помогу сочетать цвета, расположить изображения и создать стильный коллаж. Спроси меня что-нибудь!" }
  ]);
  const [aiInput, setAiInput] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const chatEndRef = useRef(null);

  const authHeaders = useMemo(() => (token ? { Authorization: `Bearer ${token}` } : {}), [token]);
  const isAdmin = me?.role === "ADMIN" || me?.role === "MODERATOR";
  const selectedItem = collageItems.find((i) => i.id === selectedItemId) || null;

  const notify = (msg) => setToast(msg);

  const registerForm = useForm({ resolver: zodResolver(registerSchema) });
  const loginForm = useForm({ resolver: zodResolver(loginSchema) });
  const commentForm = useForm({ resolver: zodResolver(commentSchema) });
  const profileForm = useForm({ resolver: zodResolver(profileSchema), defaultValues: { displayName: "", bio: "", isPrivate: false } });
  const postForm = useForm({ resolver: zodResolver(postSchema), defaultValues: { title: "", description: "", aiGenerated: false } });
  const collageForm = useForm({ resolver: zodResolver(collageSchema), defaultValues: { title: "", description: "", aiGenerated: false, coverUrl: "" } });
  const adminReset = useForm({ defaultValues: { userId: "", newPassword: "" } });

  const loadFeed = async (activeTab = tab) => {
    try {
      const { data } = await api.get(`/feed?tab=${activeTab}`);
      setFeed(data.data || []);
    } catch { setFeed([]); }
  };

  const loadMe = async (accessToken) => {
    try {
      const { data } = await api.get("/auth/me", { headers: { Authorization: `Bearer ${accessToken}` } });
      setMe(data.data);
      profileForm.reset({ displayName: data.data.displayName || "", bio: data.data.bio || "", isPrivate: Boolean(data.data.isPrivate) });
    } catch { setMe(null); }
  };

  useEffect(() => {
    loadFeed("main");
    if (token) loadMe(token);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [aiMessages]);

  // Drag for collage editor
  useEffect(() => {
    const onMove = (e) => {
      if (!dragRef.current) return;
      const { id, startX, startY, originX, originY } = dragRef.current;
      setCollageItems((items) => items.map((it) => it.id === id ? { ...it, x: Math.max(0, originX + e.clientX - startX), y: Math.max(0, originY + e.clientY - startY) } : it));
    };
    const onUp = () => { dragRef.current = null; };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, []);

  const handleRegister = registerForm.handleSubmit(async (values) => {
    try {
      const { data } = await api.post("/auth/register", values);
      setVerifyLink(data.data.verifyUrl || "");
      notify(data.data.message || "Аккаунт создан! Подтвердите email.");
      registerForm.reset();
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка регистрации"); }
  });

  const handleLogin = loginForm.handleSubmit(async (values) => {
    try {
      const { data } = await api.post("/auth/login", values);
      setToken(data.data.accessToken);
      localStorage.setItem("collabai_token", data.data.accessToken);
      await loadMe(data.data.accessToken);
      notify("Добро пожаловать!");
      setPage("feed");
    } catch (e) { notify(e.response?.data?.error?.message || "Неверные данные"); }
  });

  const handleLogout = () => {
    setToken(""); setMe(null);
    localStorage.removeItem("collabai_token");
    notify("Вы вышли из аккаунта");
    setPage("feed");
  };

  const handleProfileSave = profileForm.handleSubmit(async (values) => {
    try {
      await api.patch("/profile", values, { headers: authHeaders });
      notify("Профиль обновлён!");
      await loadMe(token);
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка сохранения"); }
  });

  const handlePost = postForm.handleSubmit(async (values) => {
    try {
      const formData = new FormData();
      formData.append("title", values.title);
      formData.append("description", values.description || "");
      formData.append("aiGenerated", String(values.aiGenerated));
      formData.append("image", values.image[0]);
      await api.post("/posts", formData, { headers: authHeaders });
      notify("Публикация добавлена!");
      postForm.reset();
      setPage("feed");
      await loadFeed(tab);
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка публикации"); }
  });

  const addItemByUrl = () => {
    if (!assetUrl.trim()) return notify("Введите URL изображения");
    const item = { id: Date.now(), src: assetUrl, x: 20, y: 20, width: 220, height: 160, rotation: 0 };
    setCollageItems((p) => [...p, item]);
    setSelectedItemId(item.id);
    setAssetUrl("");
  };

  const addItemByFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return notify("Файл слишком большой (макс 10 МБ)");
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) return notify("Только JPEG, PNG, WebP, GIF");
    const src = URL.createObjectURL(file);
    const item = { id: Date.now(), src, x: 30, y: 30, width: 230, height: 160, rotation: 0 };
    setCollageItems((p) => [...p, item]);
    setSelectedItemId(item.id);
  };

  const updateSelected = (patch) => {
    if (!selectedItemId) return;
    setCollageItems((items) => items.map((i) => i.id === selectedItemId ? { ...i, ...patch } : i));
  };

  const autoArrange = () => {
    if (collageItems.length === 0) return notify("Добавьте изображения в коллаж");
    const cols = Math.ceil(Math.sqrt(collageItems.length));
    const arranged = collageItems.map((item, i) => ({
      ...item,
      x: (i % cols) * 240 + 20,
      y: Math.floor(i / cols) * 180 + 20,
      width: 220, height: 160, rotation: 0,
    }));
    setCollageItems(arranged);
    notify("ИИ расставил изображения по сетке ✨");
  };

  const publishCollage = collageForm.handleSubmit(async (values) => {
    if (collageItems.length < 1) return notify("Добавьте хотя бы одно изображение");
    if (collageItems.length > 50) return notify("Максимум 50 элементов");
    try {
      await api.post("/collages", {
        title: values.title, description: values.description || "",
        aiGenerated: values.aiGenerated, imageUrl: values.coverUrl,
        imageMime: "image/jpeg", imageSize: 1000,
        items: collageItems.map((i) => ({ src: i.src, x: Number(i.x), y: Number(i.y), width: Number(i.width), height: Number(i.height), rotation: Number(i.rotation) })),
      }, { headers: authHeaders });
      notify("Коллаж опубликован! 🎉");
      setCollageItems([]); setSelectedItemId(null);
      collageForm.reset(); setPage("feed");
      await loadFeed(tab);
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка публикации коллажа"); }
  });

  const sendComment = async (postId) => {
    const values = commentForm.getValues();
    const parsed = commentSchema.safeParse(values);
    if (!parsed.success) { notify(parsed.error.issues[0].message); return; }
    try {
      await api.post(`/posts/${postId}/comments`, parsed.data, { headers: authHeaders });
      commentForm.reset();
      await loadFeed(tab);
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка отправки"); }
  };

  const refreshByTab = async (nextTab) => { setTab(nextTab); await loadFeed(nextTab); };

  const openProfile = async (username) => {
    try {
      const { data } = await api.get(`/users/${username}`);
      setProfileData(data.data);
      setProfileModal(true);
    } catch { notify("Профиль не найден"); }
  };

  const toggleFollow = async (userId, followed) => {
    if (!me) return notify("Войдите в аккаунт");
    try {
      if (followed) await api.delete(`/follow/${userId}`, { headers: authHeaders });
      else await api.post(`/follow/${userId}`, {}, { headers: authHeaders });
      notify(followed ? "Подписка отменена" : "Вы подписались!");
      if (profileData) await openProfile(profileData.username);
      await loadFeed(tab);
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка"); }
  };

  const toggleFavorite = async (postId, liked) => {
    if (!me) return notify("Войдите в аккаунт");
    try {
      if (liked) await api.delete(`/posts/${postId}/favorite`, { headers: authHeaders });
      else await api.post(`/posts/${postId}/favorite`, {}, { headers: authHeaders });
      await loadFeed(tab);
      if (searchQ.trim()) await runSearch();
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка лайка"); }
  };

  const runSearch = async () => {
    if (!searchQ.trim()) return;
    try {
      const { data } = await api.get(`/search?q=${encodeURIComponent(searchQ)}`);
      setSearchResult(data.data || { users: [], posts: [], hashtags: [] });
    } catch { notify("Ошибка поиска"); }
  };

  const resetPasswordByAdmin = adminReset.handleSubmit(async (values) => {
    if (!passRule.test(values.newPassword)) return notify("Пароль слишком слабый");
    try {
      await api.post(`/admin/users/${values.userId}/reset-password`, { newPassword: values.newPassword }, { headers: authHeaders });
      notify("Пароль сброшен!");
      adminReset.reset();
    } catch (e) { notify(e.response?.data?.error?.message || "Ошибка"); }
  });

  const sendAiMessage = async () => {
    if (!aiInput.trim()) return;
    const userMsg = { role: "user", content: aiInput };
    const newMessages = [...aiMessages, userMsg];
    setAiMessages(newMessages);
    setAiInput("");
    setAiLoading(true);
    try {
      const reply = await askAI(newMessages.filter(m => m.role !== "assistant" || newMessages.indexOf(m) > 0).map(m => ({ role: m.role, content: m.content })));
      setAiMessages([...newMessages, { role: "assistant", content: reply }]);
    } catch {
      setAiMessages([...newMessages, { role: "assistant", content: "Ошибка соединения с ИИ. Попробуйте позже." }]);
    }
    setAiLoading(false);
  };

  const isFollowedInProfile = Boolean(profileData?.isFollowedByMe);

  // ---- RENDER ----
  return (
    <div className="app">
      {/* SIDEBAR NAV */}
      <nav className="sidebar">
        <div className="sidebar-logo">
          <img src={logo} alt="Collabai" className="logo-img" />
          <span className="logo-text">Collabai</span>
        </div>

        <div className="nav-links">
          <button className={`nav-btn ${page === "feed" ? "active" : ""}`} onClick={() => setPage("feed")}>
            <Icon name="home" /> <span>Лента</span>
          </button>
          <button className={`nav-btn ${page === "search" ? "active" : ""}`} onClick={() => setPage("search")}>
            <Icon name="search" /> <span>Поиск</span>
          </button>
          {me && (
            <>
              <button className={`nav-btn ${page === "create" ? "active" : ""}`} onClick={() => setPage("create")}>
                <Icon name="plus" /> <span>Публикация</span>
              </button>
              <button className={`nav-btn ${page === "editor" ? "active" : ""}`} onClick={() => setPage("editor")}>
                <Icon name="edit" /> <span>Редактор</span>
              </button>
              <button className={`nav-btn ${page === "profile" ? "active" : ""}`} onClick={() => setPage("profile")}>
                <Icon name="user" /> <span>Профиль</span>
              </button>
              {isAdmin && (
                <button className={`nav-btn ${page === "admin" ? "active" : ""}`} onClick={() => setPage("admin")}>
                  <Icon name="shield" /> <span>Админ</span>
                </button>
              )}
            </>
          )}
        </div>

        <div className="sidebar-bottom">
          <button className="ai-toggle-btn" onClick={() => setAiOpen(!aiOpen)}>
            <Icon name="ai" /> <span>ИИ-помощник</span>
          </button>
          {me ? (
            <div className="user-pill">
              <div className="avatar">{(me.displayName || me.username)[0].toUpperCase()}</div>
              <div className="user-info">
                <span className="user-name">{me.displayName || me.username}</span>
                <span className="user-role" style={{ color: roleColor[me.role] }}>{roleLabel[me.role]}</span>
              </div>
              <button className="logout-btn" onClick={handleLogout} title="Выйти">
                <Icon name="logout" size={16} />
              </button>
            </div>
          ) : (
            <button className="nav-btn" onClick={() => setPage("auth")}>
              <Icon name="user" /> <span>Войти</span>
            </button>
          )}
        </div>
      </nav>

      {/* MAIN CONTENT */}
      <main className="main-content">

        {/* FEED PAGE */}
        {page === "feed" && (
          <div className="page-feed">
            <div className="feed-header">
              <h1 className="page-title">Лента</h1>
              <div className="feed-tabs">
                <button className={`tab-btn ${tab === "main" ? "active" : ""}`} onClick={() => refreshByTab("main")}>Все</button>
                <button className={`tab-btn ${tab === "ai" ? "active" : ""}`} onClick={() => refreshByTab("ai")}>
                  <Icon name="sparkle" size={14} /> ИИ
                </button>
                <button className={`tab-btn ${tab === "manual" ? "active" : ""}`} onClick={() => refreshByTab("manual")}>Ручные</button>
                <button className="tab-btn refresh-btn" onClick={() => loadFeed(tab)}>
                  <Icon name="refresh" size={14} />
                </button>
              </div>
            </div>
            <div className="masonry-grid">
              {feed.length === 0 && (
                <div className="empty-state">
                  <Icon name="image" size={48} />
                  <p>Пока нет публикаций</p>
                  <p style={{ fontSize: 14, color: "#94a3b8" }}>Будьте первым!</p>
                </div>
              )}
              {feed.map((post) => (
                <PostCard key={post.id} post={post} me={me} authHeaders={authHeaders}
                  onOpenProfile={openProfile} onToggleFollow={toggleFollow}
                  onToggleFavorite={toggleFavorite}
                  onComment={sendComment} commentForm={commentForm} />
              ))}
            </div>
          </div>
        )}

        {/* SEARCH PAGE */}
        {page === "search" && (
          <div className="page-inner">
            <h1 className="page-title">Поиск</h1>
            <div className="search-bar">
              <Icon name="search" size={18} />
              <input className="search-input" value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runSearch()}
                placeholder="Поиск по #хэштегу, тексту или @нику..." />
              <button className="btn-primary" onClick={runSearch}>Найти</button>
            </div>
            <div className="search-results">
              {searchResult.users.length > 0 && (
                <div className="result-section">
                  <h3 className="result-title">Пользователи</h3>
                  <div className="result-list">
                    {searchResult.users.map((u) => (
                      <button key={u.id} className="result-user" onClick={() => openProfile(u.username)}>
                        <div className="avatar">{(u.displayName || u.username)[0].toUpperCase()}</div>
                        <div><p style={{ fontWeight: 600 }}>@{u.username}</p><p style={{ fontSize: 13, color: "#94a3b8" }}>{u.displayName}</p></div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {searchResult.hashtags.length > 0 && (
                <div className="result-section">
                  <h3 className="result-title">Хэштеги</h3>
                  <div className="tags-row">
                    {searchResult.hashtags.map((h) => (
                      <span key={h.name} className="tag-large">#{h.name} <span className="tag-count">{h._count?.postTags}</span></span>
                    ))}
                  </div>
                </div>
              )}
              {searchResult.posts.length > 0 && (
                <div className="result-section">
                  <h3 className="result-title">Публикации</h3>
                  <div className="masonry-grid">
                    {searchResult.posts.map((post) => (
                      <PostCard key={post.id} post={post} me={me} authHeaders={authHeaders}
                        onOpenProfile={openProfile} onToggleFollow={toggleFollow}
                        onToggleFavorite={toggleFavorite}
                        onComment={sendComment} commentForm={commentForm} />
                    ))}
                  </div>
                </div>
              )}
              {searchResult.users.length === 0 && searchResult.hashtags.length === 0 && searchResult.posts.length === 0 && searchQ && (
                <div className="empty-state"><Icon name="search" size={48} /><p>Ничего не найдено</p></div>
              )}
            </div>
          </div>
        )}

        {/* AUTH PAGE */}
        {page === "auth" && (
          <div className="page-inner page-auth">
            <div className="auth-grid">
              <div className="auth-card">
                <h2 className="card-title">Регистрация</h2>
                <form onSubmit={handleRegister} className="form-grid">
                  <div className="field">
                    <input className="input" placeholder="Email" {...registerForm.register("email")} />
                    {registerForm.formState.errors.email && <small className="err">{registerForm.formState.errors.email.message}</small>}
                  </div>
                  <div className="field">
                    <input className="input" placeholder="Имя пользователя" {...registerForm.register("username")} />
                    {registerForm.formState.errors.username && <small className="err">{registerForm.formState.errors.username.message}</small>}
                  </div>
                  <div className="field">
                    <input className="input" type="password" placeholder="Пароль" {...registerForm.register("password")} />
                    {registerForm.formState.errors.password && <small className="err">{registerForm.formState.errors.password.message}</small>}
                  </div>
                  <div className="field">
                    <input className="input" type="password" placeholder="Подтверждение пароля" {...registerForm.register("confirmPassword")} />
                    {registerForm.formState.errors.confirmPassword && <small className="err">{registerForm.formState.errors.confirmPassword.message}</small>}
                  </div>
                  <button className="btn-primary btn-full" type="submit">Создать аккаунт</button>
                  {verifyLink && <a href={verifyLink} target="_blank" className="verify-link">📧 Подтвердить email</a>}
                </form>
              </div>

              <div className="auth-card">
                <h2 className="card-title">Вход</h2>
                <form onSubmit={handleLogin} className="form-grid">
                  <div className="field">
                    <input className="input" placeholder="Email" {...loginForm.register("email")} />
                    {loginForm.formState.errors.email && <small className="err">{loginForm.formState.errors.email.message}</small>}
                  </div>
                  <div className="field">
                    <input className="input" type="password" placeholder="Пароль" {...loginForm.register("password")} />
                    {loginForm.formState.errors.password && <small className="err">{loginForm.formState.errors.password.message}</small>}
                  </div>
                  <button className="btn-primary btn-full" type="submit">Войти</button>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* CREATE PAGE */}
        {page === "create" && me && (
          <div className="page-inner">
            <h1 className="page-title">Новая публикация</h1>
            <div className="create-card">
              <form onSubmit={handlePost} className="form-grid">
                <div className="field">
                  <label className="label">Название и хэштеги</label>
                  <input className="input" placeholder="Например: Весенний мудборд #весна #природа" {...postForm.register("title")} />
                  {postForm.formState.errors.title && <small className="err">{postForm.formState.errors.title.message}</small>}
                </div>
                <div className="field">
                  <label className="label">Описание</label>
                  <textarea className="textarea" placeholder="Расскажите об этой работе..." {...postForm.register("description")} />
                  {postForm.formState.errors.description && <small className="err">{postForm.formState.errors.description.message}</small>}
                </div>
                <div className="field">
                  <label className="label">Изображение</label>
                  <div className="file-drop">
                    <Icon name="image" size={32} />
                    <p>JPEG, PNG, WebP, GIF · макс. 10 МБ</p>
                    <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif" {...postForm.register("image")} />
                  </div>
                  {postForm.formState.errors.image && <small className="err">{postForm.formState.errors.image.message}</small>}
                </div>
                <label className="checkbox-row">
                  <input type="checkbox" {...postForm.register("aiGenerated")} />
                  <Icon name="sparkle" size={16} />
                  <span>Создано с помощью ИИ</span>
                </label>
                <button className="btn-primary btn-full" type="submit">Опубликовать</button>
              </form>
            </div>
          </div>
        )}

        {/* COLLAGE EDITOR PAGE */}
        {page === "editor" && me && (
          <div className="page-inner">
            <h1 className="page-title">Редактор коллажа</h1>
            <div className="editor-layout">
              <div className="editor-main">
                <div className="editor-toolbar">
                  <input className="input" placeholder="URL изображения" value={assetUrl}
                    onChange={(e) => setAssetUrl(e.target.value)} style={{ flex: 1 }} />
                  <button className="btn-secondary" onClick={addItemByUrl}>+ URL</button>
                  <label className="btn-secondary file-label">
                    + Файл <input type="file" accept=".jpg,.jpeg,.png,.webp,.gif" onChange={addItemByFile} hidden />
                  </label>
                  <button className="btn-ai" onClick={autoArrange}>
                    <Icon name="auto" size={16} /> ИИ-расстановка
                  </button>
                  <button className="btn-danger" onClick={() => { if (!selectedItem) return; setCollageItems((i) => i.filter((x) => x.id !== selectedItemId)); setSelectedItemId(null); }} disabled={!selectedItem}>
                    <Icon name="trash" size={16} />
                  </button>
                </div>
                <div className="canvas" ref={canvasRef}>
                  {collageItems.length === 0 && (
                    <div className="canvas-empty">
                      <Icon name="image" size={48} />
                      <p>Добавьте изображения для создания коллажа</p>
                    </div>
                  )}
                  {collageItems.map((item) => (
                    <img key={item.id} src={item.src}
                      className={`canvas-item ${selectedItemId === item.id ? "selected" : ""}`}
                      style={{ left: item.x, top: item.y, width: item.width, height: item.height, transform: `rotate(${item.rotation}deg)` }}
                      onMouseDown={(e) => { dragRef.current = { id: item.id, startX: e.clientX, startY: e.clientY, originX: item.x, originY: item.y }; setSelectedItemId(item.id); }}
                    />
                  ))}
                </div>
              </div>
              <div className="editor-sidebar">
                <div className="control-panel">
                  <h3 className="panel-title">Элемент</h3>
                  {selectedItem ? (
                    <div className="controls-grid">
                      {[["X", "x", 0, 5000], ["Y", "y", 0, 5000], ["Ширина", "width", 10, 5000], ["Высота", "height", 10, 5000], ["Угол °", "rotation", -360, 360]].map(([label, key, min, max]) => (
                        <div key={key} className="control-field">
                          <label className="label">{label}</label>
                          <input type="number" className="input-sm" value={selectedItem[key] || 0}
                            min={min} max={max} onChange={(e) => updateSelected({ [key]: Number(e.target.value) })} />
                        </div>
                      ))}
                    </div>
                  ) : <p style={{ color: "#94a3b8", fontSize: 13 }}>Выберите элемент на холсте</p>}
                </div>
                <div className="control-panel" style={{ marginTop: 16 }}>
                  <h3 className="panel-title">Публикация коллажа</h3>
                  <form onSubmit={publishCollage} className="form-grid">
                    <div className="field">
                      <input className="input" placeholder="Название" {...collageForm.register("title")} />
                      {collageForm.formState.errors.title && <small className="err">{collageForm.formState.errors.title.message}</small>}
                    </div>
                    <div className="field">
                      <textarea className="textarea" placeholder="Описание" {...collageForm.register("description")} style={{ minHeight: 60 }} />
                    </div>
                    <div className="field">
                      <input className="input" placeholder="URL обложки" {...collageForm.register("coverUrl")} />
                      {collageForm.formState.errors.coverUrl && <small className="err">{collageForm.formState.errors.coverUrl.message}</small>}
                    </div>
                    <label className="checkbox-row">
                      <input type="checkbox" {...collageForm.register("aiGenerated")} />
                      <span>Создано с ИИ</span>
                    </label>
                    <button className="btn-primary btn-full" type="submit">Опубликовать</button>
                  </form>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PROFILE PAGE */}
        {page === "profile" && me && (
          <div className="page-inner">
            <h1 className="page-title">Мой профиль</h1>
            <div className="profile-layout">
              <div className="profile-card">
                <div className="profile-avatar">{(me.displayName || me.username)[0].toUpperCase()}</div>
                <h2 className="profile-name">{me.displayName || me.username}</h2>
                <p className="profile-username">@{me.username}</p>
                <span className="role-badge" style={{ background: roleColor[me.role] + "22", color: roleColor[me.role] }}>
                  {roleLabel[me.role]}
                </span>
                <p className="profile-email">{me.emailVerified ? "✅ Email подтверждён" : "⚠️ Email не подтверждён"}</p>
              </div>
              <div className="profile-edit-card">
                <h3 className="card-title">Редактировать профиль</h3>
                <form onSubmit={handleProfileSave} className="form-grid">
                  <div className="field">
                    <label className="label">Отображаемое имя</label>
                    <input className="input" placeholder="Имя" {...profileForm.register("displayName")} />
                    {profileForm.formState.errors.displayName && <small className="err">{profileForm.formState.errors.displayName.message}</small>}
                  </div>
                  <div className="field">
                    <label className="label">О себе</label>
                    <textarea className="textarea" placeholder="Расскажите о себе..." {...profileForm.register("bio")} />
                    {profileForm.formState.errors.bio && <small className="err">{profileForm.formState.errors.bio.message}</small>}
                  </div>
                  <label className="checkbox-row">
                    <input type="checkbox" {...profileForm.register("isPrivate")} />
                    <span>Приватный профиль</span>
                  </label>
                  <button className="btn-primary btn-full" type="submit">Сохранить изменения</button>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* ADMIN PAGE */}
        {page === "admin" && isAdmin && (
          <div className="page-inner">
            <h1 className="page-title">Админ-панель</h1>
            <div className="admin-card">
              <h3 className="card-title">Сброс пароля пользователя</h3>
              <form onSubmit={resetPasswordByAdmin} className="form-grid">
                <div className="field">
                  <label className="label">ID пользователя</label>
                  <input className="input" placeholder="Введите ID" {...adminReset.register("userId")} />
                </div>
                <div className="field">
                  <label className="label">Новый пароль</label>
                  <input className="input" type="password" placeholder="Минимум 8 символов, заглавная, цифра, спецсимвол" {...adminReset.register("newPassword")} />
                </div>
                <button className="btn-danger-full" type="submit">Сбросить пароль</button>
              </form>
            </div>
          </div>
        )}
      </main>

      {/* AI CHAT PANEL */}
      {aiOpen && (
        <div className="ai-panel">
          <div className="ai-header">
            <div className="ai-title">
              <Icon name="sparkle" size={18} />
              <span>ИИ-помощник</span>
            </div>
            <button className="icon-btn" onClick={() => setAiOpen(false)}><Icon name="close" size={18} /></button>
          </div>
          <div className="ai-messages">
            {aiMessages.map((m, i) => (
              <div key={i} className={`ai-msg ${m.role}`}>
                {m.role === "assistant" && <div className="ai-avatar"><Icon name="sparkle" size={14} /></div>}
                <div className="ai-bubble">{m.content}</div>
              </div>
            ))}
            {aiLoading && (
              <div className="ai-msg assistant">
                <div className="ai-avatar"><Icon name="sparkle" size={14} /></div>
                <div className="ai-bubble ai-thinking">
                  <span></span><span></span><span></span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>
          <div className="ai-input-row">
            <input className="ai-input" value={aiInput} onChange={(e) => setAiInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && sendAiMessage()}
              placeholder="Спросите об идеях для коллажа..." />
            <button className="send-ai-btn" onClick={sendAiMessage} disabled={aiLoading}>
              <Icon name="send" size={16} />
            </button>
          </div>
        </div>
      )}

      {/* PROFILE MODAL */}
      {profileModal && profileData && (
        <div className="modal-overlay" onClick={() => setProfileModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="profile-avatar-lg">{(profileData.displayName || profileData.username)[0].toUpperCase()}</div>
              <button className="icon-btn" onClick={() => setProfileModal(false)}><Icon name="close" /></button>
            </div>
            <h2 className="profile-name">{profileData.displayName || profileData.username}</h2>
            <p className="profile-username">@{profileData.username}</p>
            {profileData.bio && <p style={{ color: "#64748b", marginTop: 8 }}>{profileData.bio}</p>}
            <div className="profile-stats">
              <div className="stat"><span className="stat-num">{profileData._count?.posts || 0}</span><span>постов</span></div>
              <div className="stat"><span className="stat-num">{profileData._count?.followers || 0}</span><span>подписчиков</span></div>
              <div className="stat"><span className="stat-num">{profileData._count?.following || 0}</span><span>подписок</span></div>
            </div>
            {me && me.id !== profileData.id && (
              <button className={`btn-follow ${isFollowedInProfile ? "following" : ""}`}
                onClick={() => toggleFollow(profileData.id, isFollowedInProfile)}>
                {isFollowedInProfile ? "Отписаться" : "+ Подписаться"}
              </button>
            )}
            <div className="mini-posts">
              {profileData.posts?.map((p) => (
                <img key={p.id} src={p.imageUrl} alt={p.title} className="mini-post-img" />
              ))}
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} onClose={() => setToast("")} />
    </div>
  );
}

export default App;
