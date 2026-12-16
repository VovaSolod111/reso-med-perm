const messageBox = document.getElementById("portal-message");
const page = document.body.dataset.page;

function showMessage(text, isError = false) {
    messageBox.textContent = text;
    messageBox.hidden = !text;
    messageBox.classList.toggle("error", isError);
}

async function request(path, method = "GET", data) {
    const headers = {
        Authorization: sessionStorage.getItem("resoDbToken") || ""
    };
    const options = { method: method, headers: headers, credentials: "omit" };
    if (data !== undefined) {
        headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(data);
    }

    const response = await fetch(path, options);
    if (response.status === 401) {
        sessionStorage.removeItem("resoDbToken");
        location.replace("/register.html#login");
    }

    let result;
    try {
        result = await response.json();
    } catch {
        result = {};
    }

    if (!response.ok) {
        throw new Error(result.message || "Не удалось выполнить запрос");
    }
    return result;
}

function createTextElement(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
}

function showFields(container, fields) {
    container.replaceChildren();
    for (const field of fields) {
        container.append(createTextElement("dt", field[0]));
        container.append(createTextElement("dd", field[1] || "—"));
    }
}

function fullName(person) {
    const parts = [];
    if (person.surname) parts.push(person.surname);
    if (person.givenName) parts.push(person.givenName);
    if (person.patronymic) parts.push(person.patronymic);
    return parts.join(" ");
}

function complaintStatus(complaint) {
    if (complaint.processedAt) return "Обработано";
    return "Принято";
}

function formatDate(value) {
    if (!value) return "—";
    const datePart = String(value).slice(0, 10);
    const parts = datePart.split("-");
    return parts.reverse().join(".");
}

function createComplaintCard(complaint) {
    const card = document.createElement("article");
    card.className = "portal-item";
    const title = "Обращение № " + complaint.id;
    const details = formatDate(complaint.submittedAt) + " · " +
        complaint.category + " · " + complaintStatus(complaint);
    card.append(createTextElement("h3", title));
    card.append(createTextElement("p", details));
    return card;
}

function showAdminLink(user) {
    const link = document.getElementById("admin-link");
    link.hidden = !user || user.role !== "admin";
}

async function showHome() {
    const number = sessionStorage.getItem("submittedComplaint");
    if (number) {
        sessionStorage.removeItem("submittedComplaint");
        showMessage("Обращение № " + number + " принято. Статус можно посмотреть в разделе «Мой аккаунт».");
    }

    if (sessionStorage.getItem("resoDbToken")) {
        const result = await request("/api/me");
        showAdminLink(result.user);
    }
}

async function signOut() {
    try {
        await request("/api/logout", "POST");
        sessionStorage.removeItem("resoDbToken");
        location.replace("/");
    } catch (error) {
        showMessage(error.message, true);
    }
}

async function showProfile(user) {
    showFields(document.getElementById("profile"), [
        ["ФИО", fullName(user)],
        ["Телефон", user.phone],
        ["Почта", user.email],
        ["Полис ОМС", user.policy],
        ["Регион", user.region],
        ["Адрес", user.address]
    ]);
    document.getElementById("account-content").hidden = false;
    document.getElementById("sign-out").addEventListener("click", signOut);

    const result = await request("/api/my-complaints");
    const list = document.getElementById("complaint-list");

    if (result.complaints.length === 0) {
        list.append(createTextElement("p", "Вы ещё не подавали обращения."));
    }

    for (const complaint of result.complaints) {
        const card = createComplaintCard(complaint);
        if (!complaint.processedAt) {
            let text = "Вы выбрали ответ заказным письмом.";
            if (complaint.reply === "email") {
                text = "Ожидайте ответа на электронную почту.";
            }
            card.append(createTextElement("p", text));
        } else if (complaint.responseText) {
            const response = createTextElement("p", complaint.responseText);
            response.className = "portal-text";
            card.append(createTextElement("strong", "Ответ"));
            card.append(response);
        }
        list.append(card);
    }
    showMessage("");
}

async function downloadFile(file, button) {
    button.disabled = true;
    try {
        const token = sessionStorage.getItem("resoDbToken") || "";
        const response = await fetch("/api/admin/attachments/" + file.id, {
            headers: { Authorization: token },
            credentials: "omit"
        });
        if (!response.ok) throw new Error("Не удалось скачать вложение");

        const content = await response.blob();
        const url = URL.createObjectURL(content);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        showMessage(error.message, true);
    } finally {
        button.disabled = false;
    }
}

function readJson(value, fallback) {
    // Поле MySQL может прийти как объект или как строка JSON.
    if (typeof value !== "string") return value || fallback;

    try {
        return JSON.parse(value) || fallback;
    } catch {
        return fallback;
    }
}

function showAttachments(attachments) {
    const list = document.getElementById("detail-files");
    list.replaceChildren();
    if (attachments.length === 0) {
        list.append(createTextElement("li", "Вложений нет."));
    }

    for (const file of attachments) {
        const row = document.createElement("li");
        const button = createTextElement("button", "Скачать " + file.filename);
        button.type = "button";
        button.className = "portal-back";
        button.addEventListener("click", () => downloadFile(file, button));
        row.append(button);
        list.append(row);
    }
}

async function showAdmin(user) {
    if (user.role !== "admin") {
        showMessage("Этот раздел доступен только администратору.", true);
        return;
    }

    const list = document.getElementById("complaint-list");
    const filter = document.getElementById("status-filter");
    const listPanel = document.getElementById("admin-list");
    const detail = document.getElementById("admin-detail");
    const title = document.getElementById("detail-title");
    const reply = document.getElementById("reply-text");
    const replyButton = document.getElementById("reply-button");
    const back = document.getElementById("back-to-list");

    let complaints = [];
    let selected = null;

    // Обновление списка при загрузке страницы или смене фильтра.
    function showList() {
        list.replaceChildren();

        for (const complaint of complaints) {
            if (filter.value === "pending" && complaint.processedAt) continue;
            if (filter.value === "done" && !complaint.processedAt) continue;

            const card = createComplaintCard(complaint);
            const button = createTextElement("button", "Открыть обращение № " + complaint.id);
            button.type = "button";
            button.className = "portal-button";
            button.addEventListener("click", () => openFromList(complaint.id, button));
            card.append(button);
            list.append(card);
        }

        if (list.children.length === 0) {
            list.append(createTextElement("p", "Обращений с таким статусом пока нет."));
        }
    }

    async function openFromList(id, button) {
        button.disabled = true;
        try {
            await openComplaint(id);
            showMessage("");
        } catch (error) {
            showMessage(error.message, true);
        } finally {
            button.disabled = false;
        }
    }

    // Карточка обращения и поле для ответа.
    async function openComplaint(id) {
        const result = await request("/api/admin/complaints/" + id);
        const complaint = result.complaint;
        selected = complaint;

        const applicant = readJson(complaint.applicant, {});
        const demands = readJson(complaint.demands, []);
        let replyMethod = "Электронная почта";
        let recipient = complaint.email;
        let buttonLabel = "Отправить ответ";

        if (complaint.reply !== "email") {
            replyMethod = "Заказное письмо";
            const address = [];
            if (applicant.region) address.push(applicant.region);
            if (applicant.address) address.push(applicant.address);
            recipient = address.join(", ");
            buttonLabel = "Отметить обработанным";
        }

        title.textContent = "Обращение № " + complaint.id;
        showFields(document.getElementById("detail-facts"), [
            ["Статус", complaintStatus(complaint)],
            ["Заявитель", fullName(applicant)],
            ["Телефон", applicant.phone],
            ["Способ ответа", replyMethod],
            ["Получатель", recipient],
            ["Медорганизация", complaint.clinic],
            ["Врач", complaint.doctor],
            ["Дата события", formatDate(complaint.eventDate)],
            ["Вид помощи", complaint.care],
            ["Категория", complaint.category],
            ["Требования", demands.join(", ")]
        ]);
        document.getElementById("detail-description").textContent = complaint.description;
        showAttachments(result.attachments);

        const processed = Boolean(complaint.processedAt);
        reply.value = complaint.responseText || "";
        reply.readOnly = processed;
        replyButton.hidden = processed;
        replyButton.textContent = buttonLabel;
        listPanel.hidden = true;
        detail.hidden = false;
        title.focus();
    }

    async function loadList() {
        const result = await request("/api/admin/complaints");
        complaints = result.complaints;
        showList();
    }

    function returnToList() {
        selected = null;
        detail.hidden = true;
        listPanel.hidden = false;
        filter.focus();
    }

    async function sendReply(event) {
        event.preventDefault();
        if (!selected || selected.processedAt) return;

        const id = selected.id;
        replyButton.disabled = true;
        reply.readOnly = true;
        back.disabled = true;

        try {
            const path = "/api/admin/complaints/" + id + "/reply";
            const result = await request(path, "POST", { responseText: reply.value });
            selected.processedAt = true;
            replyButton.hidden = true;
            showMessage(result.message);
            await openComplaint(id);
            await loadList();
        } catch (error) {
            showMessage(error.message, true);
        } finally {
            replyButton.disabled = false;
            reply.readOnly = Boolean(selected && selected.processedAt);
            back.disabled = false;
        }
    }

    filter.addEventListener("change", showList);
    back.addEventListener("click", returnToList);
    document.getElementById("reply-form").addEventListener("submit", sendReply);

    await loadList();
    document.getElementById("admin-content").hidden = false;
    showMessage("");
}

async function start() {
    if (page === "home") {
        await showHome();
        return;
    }

    const result = await request("/api/me");
    const user = result.user;
    if (!user) {
        sessionStorage.removeItem("resoDbToken");
        location.replace("/register.html#login");
        return;
    }

    showAdminLink(user);
    if (page === "profile") await showProfile(user);
    if (page === "admin") await showAdmin(user);
}

start().catch(error => showMessage(error.message, true));
