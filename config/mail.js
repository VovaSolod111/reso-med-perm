const nodemailer = require("nodemailer");

async function sendComplaintReply(email, number, responseText) {
    const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env;
    const port = Number(process.env.SMTP_PORT || 587);
    if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) {
        throw new Error("Не настроены параметры SMTP");
    }

    const transport = nodemailer.createTransport({
        host: SMTP_HOST,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 12000
    });
    const result = await transport.sendMail({
        from: SMTP_FROM,
        to: { address: email, name: "" },
        subject: "Ответ на обращение № " + number,
        text: responseText
    });
    if (!result.accepted.length) throw new Error("Почтовый сервер не принял письмо");
}

module.exports = sendComplaintReply;

