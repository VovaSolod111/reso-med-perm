const alertBox = document.getElementById("message");
const applicantFields = ["surname", "givenName", "patronymic", "phone", "email", "policy"];

function showAlert(text, type = "success") {
    alertBox.textContent = text;
    if (type === "error") {
        alertBox.className = "alert alert-danger";
    } else {
        alertBox.className = "alert alert-success";
    }
}

function hideAlert() {
    alertBox.className = "alert d-none";
}

function fillForm(form, user) {
    form.elements.surname.value = user.surname || "";
    form.elements.givenName.value = user.givenName || "";
    form.elements.patronymic.value = user.patronymic || "";
    form.elements.phone.value = user.phone || "";
    form.elements.email.value = user.email || "";
    form.elements.policy.value = user.policy || "";

    if (user.region) {
        const region = form.elements.region;
        region.value = user.region;
        if (!region.value) {
            region.add(new Option(user.region, user.region));
            region.value = user.region;
        }
    }
    if (user.address !== undefined) {
        form.elements.address.value = user.address || "";
    }
}

// Страница входа и регистрации
function accountPage() {
    const registerForm = document.getElementById("register");
    const loginForm = document.getElementById("login");
    const registerButton = document.getElementById("registerButton");
    const loginButton = document.getElementById("loginButton");
    const tabRegister = document.getElementById("tabRegister");
    const tabLogin = document.getElementById("tabLogin");
    const draft = JSON.parse(sessionStorage.getItem("registration") || "{}");
    fillForm(registerForm, draft);
    loginForm.elements.policy.value = draft.policy || "";

    if (location.search === "?new") {
        document.getElementById("reason").textContent = "Полис не найден в базе. Проверьте данные и зарегистрируйтесь.";
    }

    function showAccount() {
        if (location.hash === "#login") {
            registerForm.hidden = true;
            loginForm.hidden = false;
            document.querySelector("h1").textContent = "Вход в личный кабинет";
            tabLogin.setAttribute("aria-current", "");
            tabRegister.removeAttribute("aria-current");
        } else {
            registerForm.hidden = false;
            loginForm.hidden = true;
            document.querySelector("h1").textContent = "Регистрация клиента";
            tabRegister.setAttribute("aria-current", "");
            tabLogin.removeAttribute("aria-current");
        }
    }
    showAccount();
    window.addEventListener("hashchange", showAccount);
    tabRegister.addEventListener("click", hideAlert);
    tabLogin.addEventListener("click", hideAlert);

    // Регистрация
    registerForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const formData = new FormData(registerForm);
        const body = Object.fromEntries(formData);
        registerButton.disabled = true;
        try {
            const res = await fetch("/api/register", {
                method: "POST",
                credentials: "omit",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body)
            });
            const data = await res.json();

            if (res.ok) {
                registerForm.reset();
                loginForm.elements.policy.value = body.policy;
                location.hash = "#login";
                showAccount();
                showAlert(data.message, "success");
            } else {
                showAlert(data.message || "Ошибка регистрации", "error");
            }
        } catch (err) {
            showAlert("Не удалось связаться с сервером", "error");
        } finally {
            registerButton.disabled = false;
        }
    });

    // Авторизация
    loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const formData = new FormData(loginForm);
        const body = Object.fromEntries(formData);
        loginButton.disabled = true;
        try {
            const res = await fetch("/api/login", {
                method: "POST",
                credentials: "omit",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": sessionStorage.getItem("resoDbToken") || ""
                },
                body: JSON.stringify(body)
            });
            const data = await res.json();

            if (res.ok) {
                sessionStorage.setItem("resoDbToken", data.token);
                loginForm.reset();
                sessionStorage.removeItem("registration");
                location.assign("/account.html");
            } else {
                showAlert(data.message || "Ошибка входа", "error");
            }
        } catch (err) {
            showAlert("Не удалось связаться с сервером", "error");
        } finally {
            loginButton.disabled = false;
        }
    });
}

// Страница жалобы
async function complaintPage() {
    const form = document.getElementById("mainform");
    const lookup = document.getElementById("lookup");
    const fileInput = document.getElementById("files");
    const entry = document.getElementById("entry");
    const logoutBtn = document.getElementById("logout");
    const fileList = document.getElementById("filelist");
    const drop = document.getElementById("drop");
    let user = null;
    let files = [];
    let requestKey = crypto.randomUUID();
    let timer;
    let checkNumber = 0;

    // Автозаполнение данных из сессии
    function showUser() {
        if (user) {
            fillForm(form, user);
            lookup.textContent = "Вы вошли как " + user.givenName + " " + user.surname + ".";
        }
        for (const key of applicantFields) {
            form.elements[key].readOnly = user !== null;
        }
        entry.hidden = user !== null;
        logoutBtn.hidden = user === null;
    }

    // Проверка активной сессии при загрузке страницы
    async function checkSession() {
        const res = await fetch("/api/me", {
            credentials: "omit",
            headers: { "Authorization": sessionStorage.getItem("resoDbToken") || "" }
        });
        const data = await res.json();
        if (!res.ok) throw new Error("Не удалось проверить сессию");

        user = data.user;
        if (!user) sessionStorage.removeItem("resoDbToken");
        showUser();
    }

    try {
        await checkSession();
    } catch (err) {
        showAlert("Не удалось проверить сессию", "error");
    }

    // Выход
    logoutBtn.addEventListener("click", async () => {
        try {
            const res = await fetch("/api/logout", {
                method: "POST",
                credentials: "omit",
                headers: { "Authorization": sessionStorage.getItem("resoDbToken") || "" }
            });
            const data = await res.json();
            if (res.ok) {
                sessionStorage.removeItem("resoDbToken");
                user = null;
                form.reset();
                await checkSession();
                showAlert(data.message, "success");
            } else {
                showAlert(data.message || "Ошибка выхода", "error");
            }
        } catch (err) {
            showAlert("Не удалось связаться с сервером", "error");
        }
    });

    // Проверка полиса после заполнения первых шести полей
    async function checkPolicy() {
        if (user) return;
        checkNumber++;
        const number = checkNumber;
        const body = {};
        for (const key of applicantFields) {
            const input = form.elements[key];
            if (!input.validity.valid) return;
            body[key] = input.value;
        }
        if (body.policy.replaceAll(" ", "").length !== 16) return;

        try {
            const res = await fetch("/api/check", {
                method: "POST",
                credentials: "omit",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ policy: body.policy })
            });
            const data = await res.json();
            if (number !== checkNumber) return;
            if (!res.ok) {
                lookup.textContent = data.message || "Ошибка проверки полиса";
                return;
            }
            sessionStorage.setItem("registration", JSON.stringify(body));
            if (!data.registered) {
                location.assign("/register.html?new#register");
            } else {
                lookup.innerHTML = 'Полис найден. <a href="/register.html#login">Войти по полису и паролю</a>';
            }
        } catch (err) {
            if (number === checkNumber) lookup.textContent = err.message;
        }
    }

    for (const key of applicantFields) {
        form.elements[key].addEventListener("input", () => {
            checkNumber++;
            lookup.textContent = "";
            clearTimeout(timer);
            timer = setTimeout(checkPolicy, 350);
        });
    }
    checkPolicy();
    // Выбор и удаление файлов
    function showFiles() {
        fileList.innerHTML = "";
        for (let i = 0; i < files.length; i++) {
            const item = document.createElement("li");
            item.textContent = files[i].name + " ";
            const button = document.createElement("button");
            button.type = "button";
            button.className = "link";
            button.textContent = "Убрать";
            button.addEventListener("click", () => {
                files.splice(i, 1);
                showFiles();
            });
            item.append(button);
            fileList.append(item);
        }
    }

    function addFiles(newFiles) {
        if (files.length + newFiles.length > 5) {
            showAlert("Можно приложить не более пяти файлов.", "error");
            return;
        }
        const extensions = [".pdf", ".jpg", ".jpeg", ".png", ".docx"];
        for (const file of newFiles) {
            const dot = file.name.lastIndexOf(".");
            const extension = file.name.slice(dot).toLowerCase();
            if (!file.size || file.size > 10 * 1024 * 1024 || !extensions.includes(extension)) {
                showAlert("Допустимы непустые файлы PDF, JPG, PNG, DOCX размером до 10 МБ.", "error");
                return;
            }
        }
        for (const file of newFiles) {
            files.push(file);
        }
        showFiles();
    }
    fileInput.addEventListener("change", () => {
        addFiles(fileInput.files);
        fileInput.value = "";
    });

    drop.addEventListener("dragover", (e) => {
        e.preventDefault();
        drop.classList.add("drag");
    });
    drop.addEventListener("dragleave", () => {
        drop.classList.remove("drag");
    });
    drop.addEventListener("drop", (e) => {
        e.preventDefault();
        drop.classList.remove("drag");
        addFiles(e.dataTransfer.files);
    });

    function addressRule() {
        form.elements.address.required = form.elements.reply.value === "post";
    }
    form.addEventListener("change", addressRule);
    form.addEventListener("reset", () => {
        clearTimeout(timer);
        checkNumber++;
        files = [];
        showFiles();
        requestKey = crypto.randomUUID();
        lookup.textContent = "";
        hideAlert();
        setTimeout(() => {
            showUser();
            addressRule();
        }, 0);
    });

    // Отправка жалобы
    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!user) {
            await checkPolicy();
            showAlert("Для отправки обращения войдите в личный кабинет.", "error");
            return;
        }
        const resetButton = document.getElementById("resetButton");
        const submitButton = document.getElementById("submitButton");
        submitButton.disabled = true;
        resetButton.disabled = true;
        try {
            const formData = new FormData(form);
            const body = Object.fromEntries(formData);
            body.demands = formData.getAll("demands");
            body.requestKey = requestKey;
            body.files = [];
            for (const file of files.slice()) {
                body.files.push(await readFile(file));
            }

            const res = await fetch("/api/complaints", {
                method: "POST",
                credentials: "omit",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": sessionStorage.getItem("resoDbToken") || ""
                },
                body: JSON.stringify(body)
            });
            const data = await res.json().catch(() => ({}));

            if (res.ok && data.number) {
                form.reset();
                sessionStorage.setItem("submittedComplaint", String(data.number));
                location.assign("/");
            } else {
                showAlert(data.message || "Ошибка сохранения обращения", "error");
                if (res.status === 401) {
                    sessionStorage.removeItem("resoDbToken");
                    user = null;
                    showUser();
                    lookup.textContent = "Сессия завершилась. Войдите в личный кабинет.";
                }
            }
        } catch (err) {
            showAlert(err.message, "error");
        } finally {
            submitButton.disabled = false;
            resetButton.disabled = false;
        }
    });
}

// Читаем файл, чтобы передать его в JSON
function readFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const content = reader.result.split(",")[1];
            resolve({ name: file.name, content: content });
        };
        reader.onerror = () => {
            reject(new Error("Не удалось прочитать файл: " + file.name));
        };
        reader.readAsDataURL(file);
    });
}

if (document.body.dataset.page === "account") {
    accountPage();
} else {
    complaintPage().catch(err => showAlert(err.message, "error"));
}
