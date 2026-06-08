# Collabai — Платформа для мудбордов с ИИ-ассистентом

Веб-платформа для создания и публикации фотоколлажей (мудбордов) с интегрированным ИИ-ассистентом на базе Claude.

---

## Быстрый старт

### Требования

- **Node.js** версии 18 или выше
- Два открытых терминала (для сервера и клиента)

---

### Шаг 1 — Запуск сервера (первый терминал)

```bash
cd server
npm install
npm start
```

Проверка: открой http://localhost:4000 — должно перенаправить на страницу со статусом `"ok"`.

---

### Шаг 2 — Запуск клиента (второй терминал)

```bash
cd client
npm install
npm run dev
```

Сайт откроется по адресу: **http://localhost:5173**

> Оба терминала должны работать одновременно!

---

### Шаг 3 — Вход в систему

**Администратор (создаётся автоматически при первом запуске):**
- Email: `admin@collabai.app`
- Пароль: `Admin@123456`

**Обычная регистрация:**
1. Нажми «Войти» → вкладка «Регистрация»
2. Заполни форму (пароль: мин. 8 символов, заглавная, строчная, цифра, спецсимвол)
3. Нажми «Создать аккаунт»
4. Можно сразу войти — подтверждение email отключено (`REQUIRE_EMAIL_VERIFY=false`)

---

## Возможности

### Для пользователей
- Регистрация, вход, выход
- Личный кабинет — редактирование профиля, смена пароля
- Публикация изображений с хэштегами
- Редактор коллажей (перетаскивание, размер, поворот элементов)
- Лента публикаций (Все / ИИ / Ручные / Подписки)
- Лайки и комментарии
- Подписки на других пользователей
- Поиск по тексту, хэштегам, никам
- ИИ-ассистент для советов по коллажам (требует ключ API)
- Адаптивный дизайн (телефон, планшет, компьютер)

### Для администраторов
- Управление пользователями (роли, сброс пароля, удаление)
- Модерация публикаций (одобрить / отклонить)
- Авто-фильтр нежелательного контента

---

## Структура проекта

```
collabai/
├── client/                    # Фронтенд (React 19 + Vite)
│   ├── src/
│   │   ├── App.jsx            # Весь интерфейс (SPA)
│   │   ├── App.css            # Стили компонентов
│   │   └── index.css          # Глобальные стили
│   ├── public/
│   │   └── favicon.svg
│   ├── .env                   # URL API сервера
│   ├── vite.config.js
│   └── package.json
│
├── server/                    # Бэкенд (Node.js + Express 5)
│   ├── src/
│   │   └── index.js           # Весь API (590 строк)
│   ├── prisma/
│   │   └── schema.prisma      # Схема PostgreSQL
│   ├── uploads/               # Загруженные изображения
│   ├── .env                   # Конфигурация (не коммитить в git!)
│   └── package.json
│
└── README.md
```

---

## Конфигурация

### `server/.env`

```env
# База данных PostgreSQL
DATABASE_URL=postgresql://...

# Порт сервера
PORT=4000

# URL фронтенда (для CORS)
CLIENT_URL=http://localhost:5173

# URL сервера (для ссылок в email)
API_BASE_URL=http://localhost:4000

# JWT секреты
JWT_ACCESS_SECRET=...
JWT_REFRESH_SECRET=...

# false = без подтверждения email (разработка)
# true  = обязательное подтверждение (продакшн)
REQUIRE_EMAIL_VERIFY=false

# ИИ-ассистент Anthropic Claude
ANTHROPIC_API_KEY=sk-ant-...

# Email через Resend (опционально)
RESEND_API_KEY=
EMAIL_FROM=Collabai <onboarding@resend.dev>

# Email через Gmail SMTP (опционально)
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
```

### `client/.env`

```env
VITE_API_URL=http://localhost:4000/api
```

---

## Технологии

| Часть | Стек |
|-------|------|
| Фронтенд | React 19, Vite, React Hook Form, Zod, Axios |
| Бэкенд | Node.js, Express 5 |
| База данных | PostgreSQL, Prisma ORM |
| Аутентификация | JWT (access + refresh), bcrypt |
| Email | Resend API / Nodemailer SMTP (опционально) |
| ИИ | Anthropic Claude API (claude-sonnet-4-6) |

---

## Роли пользователей

| Роль | Возможности |
|------|-------------|
| Гость | Просматривать публичную ленту |
| Пользователь | Публиковать, комментировать, лайкать, подписываться |
| Модератор | + Модерировать публикации |
| Администратор | + Управлять пользователями, менять роли |

---

## Частые вопросы

**Почему localhost:4000 показывает JSON, а не сайт?**
Так и должно быть — это API. Сайт работает на `http://localhost:5173`.

**Не работает ИИ-ассистент?**
Нужен ключ `ANTHROPIC_API_KEY` в `server/.env`. Получить: https://console.anthropic.com

**Как зайти с телефона?**
Узнай IP компьютера (`ipconfig` в Windows), замени `localhost` на IP в обоих `.env` файлах, перезапусти сервер и клиент.

**Как подключить настоящую отправку email?**
Добавь `RESEND_API_KEY` (https://resend.com) или SMTP-параметры Gmail в `server/.env`.

**Как остановить сервер/клиент?**
В терминале нажми `Ctrl + C`.

---

## Деплой на хостинг

### Бэкенд — Render.com

1. New → Web Service → GitHub репозиторий
2. Root Directory: `server`
3. Build Command: `npm install && npx prisma generate`
4. Start Command: `npm start`
5. Environment Variables: все из `server/.env` + `REQUIRE_EMAIL_VERIFY=true`

### Фронтенд — Netlify

```bash
cd client
npm run build
```
Загрузи папку `client/dist` на Netlify. Environment Variable:
```
VITE_API_URL=https://твой-сервер.onrender.com/api
```
