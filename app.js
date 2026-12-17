const express = require("express");
const path = require("path");
const mysql = require("mysql2");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const dbConfig = require("./config/db.config.js");

const sendComplaintReply = require("./config/mail.js");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Пул соединений с облачной БД filess.io
const pool = mysql.createPool({
    host: dbConfig.HOST,
    port: dbConfig.PORT,
    user: dbConfig.USER,
    password: dbConfig.PASSWORD,
    database: dbConfig.DB,
    connectionLimit: 4,
    // Настройки для закрытия неиспользуемых соединений
    maxIdle: 1,
    idleTimeout: 10000
}).promise();

app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// Получаем токен из заголовка Authorization.
function getToken(req) {
    const token = req.get("authorization") || "";
    if (token.length !== 36) return "";
    return token;
}

// В базе хранится хэш токена, а не сам токен.
function sessionDigest(token) {
    const hash = crypto.createHash("sha256");
    hash.update(token);
    return hash.digest("base64");
}

// Поиск активной сессии и её зарегистрированного клиента.
async function getSessionUser(req) {
    const token = getToken(req);
    if (!token) return null;
    const [results] = await pool.query(
        "SELECT c.id, c.surname, c.givenName, c.patronymic, c.phone, c.email, c.policy, c.region, c.address, c.role FROM sessions s JOIN clients c ON c.id = s.clientId WHERE s.digest = ? AND s.expires > UTC_TIMESTAMP()",
        [sessionDigest(token)]
    );
    if (results.length === 0) {
        return null;
    }
    return results[0];
}

// Middleware: проверяем сессию и наличие клиента в базе.
async function requireAuth(req, res, next) {
    try {
        const user = await getSessionUser(req);
        if (!user) {
            return res.status(401).json({ message: "Необходима авторизация" });
        }
        req.user = user;
        next();
    } catch (err) {
        databaseError(err, res);
    }
}

function requireAdmin(req, res, next) {
    if (req.user.role !== "admin") {
        return res.status(403).json({ message: "Доступно только администратору" });
    }
    next();
}

app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    const host = req.get("host");
    if (req.method === "POST" && origin && origin !== "http://" + host && origin !== "https://" + host) {
        return res.status(403).json({ message: "Запрос отклонён" });
    }
    next();
});

// Проверка полиса ОМС
app.post("/api/check", express.json(), async (req, res) => {
    const data = req.body || {};
    const policy = policyNumber(data.policy);
    if (!policy) return res.status(400).json({ message: "Введите 16 цифр полиса ОМС" });

    try {
        const [results] = await pool.query("SELECT id FROM clients WHERE policy = ?", [policy]);
        res.json({ registered: results.length > 0 });
    } catch (err) {
        databaseError(err, res);
    }
});

// 1. Регистрация с хэшированием пароля (bcryptjs)
app.post("/api/register", express.json(), async (req, res) => {
    const data = req.body || {};
    const surname = text(data.surname);
    const givenName = text(data.givenName);
    const patronymic = text(data.patronymic);
    const originalPhone = text(data.phone);
    let phone = originalPhone.replace(/[\s()-]/g, "");
    if (phone.startsWith("8")) phone = "+7" + phone.slice(1);
    const email = text(data.email).toLowerCase();
    const policy = policyNumber(data.policy);
    const region = text(data.region);
    const address = text(data.address);
    const password = data.password;

    if (!surname || !givenName || !phone || !email || !policy || !region || !password) {
        return res.status(400).json({ message: "Заполните все обязательные поля. Полис должен содержать 16 цифр." });
    }
    if (surname.length > 80 || givenName.length > 80 || patronymic.length > 80 ||
        originalPhone.length > 30 || email.length > 254 || region.length > 100 || address.length > 255) {
        return res.status(400).json({ message: "Проверьте длину введённых данных" });
    }
    if (!/^\+7\d{10}$/.test(phone) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ message: "Проверьте телефон и электронную почту" });
    }
    if (typeof password !== "string" || password.length < 10 || Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({ message: "Пароль: от 10 символов и до 72 байт" });
    }

    try {
        const hash = await bcrypt.hash(password, 10);
        await pool.query(
            "INSERT INTO clients (surname, givenName, patronymic, phone, email, policy, region, address, passwordHash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [surname, givenName, patronymic, phone, email, policy, region, address, hash]
        );
        res.status(201).json({ message: "Регистрация прошла успешно! Теперь войдите в аккаунт." });
    } catch (err) {
        if (err.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ message: "Этот полис уже зарегистрирован. Выполните вход." });
        }
        databaseError(err, res);
    }
});

// 2. Авторизация и создание сессии
app.post("/api/login", express.json(), async (req, res) => {
    const { policy, password } = req.body || {};
    if (typeof password !== "string" || Buffer.byteLength(password, "utf8") > 72) {
        return res.status(401).json({ message: "Неверный полис или пароль" });
    }
    const number = policyNumber(policy);
    if (!number) return res.status(400).json({ message: "Введите 16 цифр полиса ОМС" });

    try {
        const [results] = await pool.query("SELECT * FROM clients WHERE policy = ?", [number]);
        if (results.length === 0) {
            return res.status(401).json({ message: "Неверный полис или пароль" });
        }
        const user = results[0];
        const isMatch = await bcrypt.compare(password, user.passwordHash);
        if (!isMatch) {
            return res.status(401).json({ message: "Неверный полис или пароль" });
        }
        // Удаляем просроченные сессии и старую сессию этой вкладки.
        await pool.query("DELETE FROM sessions WHERE expires <= UTC_TIMESTAMP()");
        const oldToken = getToken(req);
        if (oldToken) {
            await pool.query("DELETE FROM sessions WHERE digest = ?", [sessionDigest(oldToken)]);
        }
        const token = crypto.randomUUID();
        await pool.query(
            "INSERT INTO sessions (digest, clientId, expires) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 2 HOUR))",
            [sessionDigest(token), user.id]
        );
        res.json({ message: "Вход выполнен", token: token });
    } catch (err) {
        databaseError(err, res);
    }
});

// 3. Проверка текущей сессии и выход
app.get("/api/me", async (req, res) => {
    try {
        const user = await getSessionUser(req);
        res.json({ user: user });
    } catch (err) {
        databaseError(err, res);
    }
});

app.post("/api/logout", async (req, res) => {
    try {
        const token = getToken(req);
        if (token) {
            await pool.query("DELETE FROM sessions WHERE digest = ?", [sessionDigest(token)]);
        }
        res.json({ message: "Вы вышли из системы" });
    } catch (err) {
        databaseError(err, res);
    }
});

// Мои обращения: номер клиента берётся из действующей сессии.
app.get("/api/my-complaints", requireAuth, async (req, res) => {
    try {
        const [complaints] = await pool.query(
            "SELECT id, submittedAt, category, reply, processedAt, CASE WHEN processedAt IS NOT NULL THEN responseText END AS responseText FROM complaints WHERE clientId = ? ORDER BY id DESC",
            [req.user.id]
        );
        res.json({ complaints });
    } catch (err) {
        databaseError(err, res);
    }
});

app.get("/api/admin/complaints", requireAuth, requireAdmin, async (req, res) => {
    try {
        const [complaints] = await pool.query(
            "SELECT id, submittedAt, category, clinic, reply, processedAt FROM complaints ORDER BY id DESC"
        );
        res.json({ complaints });
    } catch (err) {
        databaseError(err, res);
    }
});

app.get("/api/admin/complaints/:id", requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Некорректный номер обращения" });

    try {
        const [rows] = await pool.query(
            "SELECT c.id, c.applicant, c.clinic, c.doctor, c.eventDate, c.care, c.category, c.description, c.demands, c.reply, c.responseText, c.processedAt, u.email FROM complaints c JOIN clients u ON u.id = c.clientId WHERE c.id = ?",
            [id]
        );
        if (!rows.length) return res.status(404).json({ message: "Обращение не найдено" });
        const [attachments] = await pool.query(
            "SELECT id, filename, bytes FROM attachments WHERE complaintId = ? ORDER BY id",
            [id]
        );
        res.json({ complaint: rows[0], attachments });
    } catch (err) {
        databaseError(err, res);
    }
});

app.get("/api/admin/attachments/:id", requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Некорректный номер файла" });

    try {
        const [files] = await pool.query("SELECT filename, bytes FROM attachments WHERE id = ?", [id]);
        if (!files.length) return res.status(404).json({ message: "Файл не найден" });
        const [parts] = await pool.query("SELECT content FROM attachment_chunks WHERE attachmentId = ? ORDER BY part", [id]);
        const file = Buffer.concat(parts.map(part => part.content));
        if (file.length !== files[0].bytes) return res.status(500).json({ message: "Не удалось восстановить файл" });
        res.attachment(files[0].filename).type("application/octet-stream");
        res.set("X-Content-Type-Options", "nosniff");
        res.send(file);
    } catch (err) {
        databaseError(err, res);
    }
});

app.post("/api/admin/complaints/:id/reply", requireAuth, requireAdmin, express.json(), async (req, res) => {
    const id = Number(req.params.id);
    const responseText = text(req.body?.responseText);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Некорректный номер обращения" });
    if (!responseText || responseText.length > 6000) {
        return res.status(400).json({ message: "Напишите ответ длиной до 6000 символов" });
    }

    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        // Блокировка строки не даёт отправить два ответа одновременно.
        const [rows] = await connection.query(
            "SELECT c.reply, c.processedAt, u.email FROM complaints c JOIN clients u ON u.id = c.clientId WHERE c.id = ? FOR UPDATE",
            [id]
        );
        if (!rows.length || rows[0].processedAt) {
            await connection.rollback();
            if (!rows.length) return res.status(404).json({ message: "Обращение не найдено" });
            return res.status(409).json({ message: "Обращение уже обработано" });
        }
        const complaint = rows[0];
        await connection.query("UPDATE complaints SET responseText = ? WHERE id = ?", [responseText, id]);

        if (complaint.reply === "email") {
            try {
                await sendComplaintReply(complaint.email, id, responseText);
            } catch (err) {
                // Сохраняем текст для повторной отправки, статус остаётся «Принято».
                await connection.commit();
                console.error("Ошибка SMTP", err.code || err.name);
                return res.status(503).json({ message: "Письмо не отправлено. Ответ сохранён, повторите отправку после проверки SMTP." });
            }
        }

        await connection.query("UPDATE complaints SET processedAt = UTC_TIMESTAMP() WHERE id = ?", [id]);
        await connection.commit();
        res.json({ message: complaint.reply === "email" ? "Ответ отправлен, обращение обработано" : "Ответ сохранён для заказного письма, обращение обработано" });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        databaseError(err, res);
    } finally {
        if (connection) connection.release();
    }
});


// 4. Подача жалобы (только авторизованным)
app.post("/api/complaints", requireAuth, express.json({ limit: "70mb" }), async (req, res) => {
    const data = req.body || {};
    const { eventDate, care, category, reply, consent, confirmation, requestKey } = data;
    const clinic = text(data.clinic);
    const doctor = text(data.doctor);
    const description = text(data.description);
    const region = text(data.region);
    const address = text(data.address);
    if (!clinic || !description || !region) {
        return res.status(400).json({ message: "Заполните все обязательные поля" });
    }
    if (clinic.length > 255 || doctor.length > 255 || description.length > 6000 || region.length > 100 || address.length > 255) {
        return res.status(400).json({ message: "Проверьте длину введённых данных" });
    }
    if (!careOptions.includes(care) || !categoryOptions.includes(category)) {
        return res.status(400).json({ message: "Выберите вид помощи и категорию" });
    }
    if (!validDate(eventDate)) return res.status(400).json({ message: "Проверьте дату события" });
    if (reply !== "email" && reply !== "post") return res.status(400).json({ message: "Выберите способ получения ответа" });
    if (reply === "post" && !address) return res.status(400).json({ message: "Укажите адрес для письма" });
    if (consent !== "on" || confirmation !== "on") return res.status(400).json({ message: "Отметьте оба подтверждения" });
    if (typeof requestKey !== "string" || requestKey.length !== 36) {
        return res.status(400).json({ message: "Обновите страницу" });
    }

    const selectedDemands = data.demands || [];
    if (!Array.isArray(selectedDemands)) {
        return res.status(400).json({ message: "Проверьте требования обращения" });
    }
    const demands = [];
    for (const value of selectedDemands) {
        if (!demandOptions.includes(value)) return res.status(400).json({ message: "Проверьте требования обращения" });
        if (!demands.includes(value)) demands.push(value);
    }

    let files;
    try {
        files = readFiles(data.files);
    } catch (err) {
        return res.status(400).json({ message: err.message });
    }
    const user = req.user;
    const clientId = user.id;
    const applicant = {
        surname: user.surname,
        givenName: user.givenName,
        patronymic: user.patronymic,
        phone: user.phone,
        email: user.email,
        policy: user.policy,
        region: region,
        address: address
    };

    // Жалоба и документы записываются одной транзакцией.
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();

        const [result] = await connection.query(
            "INSERT INTO complaints (clientId, requestKey, applicant, clinic, doctor, eventDate, care, category, description, demands, reply, consent, confirmation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)",
            [clientId, requestKey, JSON.stringify(applicant), clinic, doctor, eventDate, care,
                category, description, JSON.stringify(demands), reply]
        );

        for (const file of files) {
            const [attachment] = await connection.query(
                "INSERT INTO attachments (complaintId, filename, bytes) VALUES (?, ?, ?)",
                [result.insertId, file.name, file.buffer.length]
            );
            // Запись содержимого файла по частям (256 КБ).
            const size = 256 * 1024;
            for (let offset = 0; offset < file.buffer.length; offset += size) {
                await connection.query(
                    "INSERT INTO attachment_chunks (attachmentId, part, content) VALUES (?, ?, ?)",
                    [attachment.insertId, offset / size, file.buffer.subarray(offset, offset + size)]
                );
            }
        }

        await connection.commit();
        res.status(201).json({ message: "Обращение успешно сохранено", number: result.insertId });
    } catch (err) {
        if (connection) {
            await connection.rollback();
            // Если тот же запрос уже выполнен, возвращаем существующий номер.
            if (err.code === "ER_DUP_ENTRY") {
                const [results] = await connection.query(
                    "SELECT id FROM complaints WHERE clientId = ? AND requestKey = ?",
                    [clientId, requestKey]
                );
                if (results.length > 0) {
                    return res.json({ message: "Обращение уже сохранено", number: results[0].id });
                }
            }
        }
        databaseError(err, res);
    } finally {
        if (connection) connection.release();
    }
});

// Допустимые варианты формы
const careOptions = [
    "Амбулаторная (поликлиника)",
    "Стационарная",
    "Дневной стационар",
    "Скорая медицинская помощь"
];
const categoryOptions = [
    "Отказ в медицинской помощи",
    "Качество медицинской помощи",
    "Сроки ожидания",
    "Взимание платы",
    "Другое"
];
const demandOptions = [
    "Провести проверку действий врача / организации",
    "Провести независимую экспертизу качества медицинской помощи",
    "Принять меры к виновным лицам",
    "Передать обращение в Росздравнадзор / Минздрав"
];

// Проверка введённых данных
function text(value) {
    if (typeof value !== "string") return "";
    return value.trim();
}

function policyNumber(value) {
    if (typeof value !== "string") return "";
    const policy = value.replaceAll(" ", "").replaceAll("-", "");
    if (policy.length !== 16) return "";
    for (const digit of policy) {
        if (digit < "0" || digit > "9") return "";
    }
    return policy;
}

function validDate(value) {
    if (typeof value !== "string" || value.length !== 10 || value < "1000-01-01") return false;
    const date = new Date(value);
    if (isNaN(date.getTime())) return false;
    return date.toISOString().slice(0, 10) === value;
}

// Проверка и преобразование вложений
function readFiles(files = []) {
    if (!Array.isArray(files) || files.length > 5) throw new Error("Можно приложить до пяти файлов");
    const allowed = [".pdf", ".jpg", ".jpeg", ".png", ".docx"];
    const maxSize = 10 * 1024 * 1024;
    const result = [];
    for (const file of files) {
        if (!file || typeof file.name !== "string" || file.name.length > 255) throw new Error("Проверьте имя файла");
        const dot = file.name.lastIndexOf(".");
        const extension = file.name.slice(dot).toLowerCase();
        if (!allowed.includes(extension)) throw new Error("Разрешены PDF, JPG, PNG и DOCX");
        if (typeof file.content !== "string" || file.content.length > Math.ceil(maxSize / 3) * 4) {
            throw new Error("Размер файла должен быть до 10 МБ");
        }
        const buffer = Buffer.from(file.content, "base64");
        if (!buffer.length || buffer.length > maxSize || buffer.toString("base64") !== file.content) {
            throw new Error("Проверьте содержимое и размер файла");
        }
        result.push({ name: file.name, buffer });
    }
    return result;
}

// Общий ответ при ошибках базы данных.
function databaseError(err, res) {
    console.error("Ошибка базы данных", err.code || err.name);
    const codes = ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND",
        "PROTOCOL_CONNECTION_LOST", "ER_CON_COUNT_ERROR", "ER_USER_LIMIT_REACHED"];
    if (codes.includes(err.code)) return res.status(503).json({ message: "Не удалось связаться с базой данных" });
    return res.status(500).json({ message: "Ошибка базы данных" });
}

// Ошибки обработки запроса и подсистемы Express.
app.use((err, req, res, next) => {
    if (err.type === "entity.too.large") return res.status(413).json({ message: "Слишком большой запрос" });
    if (err.status === 400) return res.status(400).json({ message: "Некорректные данные запроса" });
    return databaseError(err, res);
});

// Обработчик ошибки 404
app.use((req, res) => {
    res.status(404).send("Ошибка 404! Такой страницы не существует");
});

app.listen(PORT, "0.0.0.0", () => console.log(`Сервер запущен на порту ${PORT}`));

const tls = require("tls");

const test = tls.connect({
    host: "smtp.rambler.ru",
    port: 465
});

test.setTimeout(10000);

test.on("secureConnect", () => {
    console.log("Соединение с SMTP установлено");
    test.end();
});

test.on("timeout", () => {
    console.log("SMTP недоступен с сервера Amvera");
    test.destroy();
});

test.on("error", (err) => {
    console.log("Ошибка проверки SMTP:", err.message);
});
