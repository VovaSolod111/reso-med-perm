CREATE DATABASE IF NOT EXISTS reso_practice CHARACTER SET utf8mb4;
USE reso_practice;


-- Зарегистрированные клиенты
CREATE TABLE IF NOT EXISTS clients (
    id INT PRIMARY KEY AUTO_INCREMENT,
    surname VARCHAR(80) NOT NULL,
    givenName VARCHAR(80) NOT NULL,
    patronymic VARCHAR(80) NOT NULL DEFAULT '',
    phone VARCHAR(20) NOT NULL,
    email VARCHAR(254) NOT NULL,
    policy VARCHAR(16) NOT NULL UNIQUE,
    region VARCHAR(100) NOT NULL,
    address VARCHAR(255) NOT NULL DEFAULT '',
    passwordHash VARCHAR(200) NOT NULL,
    role ENUM('client', 'admin') NOT NULL DEFAULT 'client'
);

-- Сессии пользователей
CREATE TABLE IF NOT EXISTS sessions (
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    clientId INT NOT NULL,
    expires DATETIME NOT NULL,
    INDEX (expires),
    FOREIGN KEY (clientId) REFERENCES clients(id) ON DELETE CASCADE
);

-- Обращения клиентов и ответы администратора
CREATE TABLE IF NOT EXISTS complaints (
    id INT PRIMARY KEY AUTO_INCREMENT,
    clientId INT NOT NULL,
    requestKey VARCHAR(36) NOT NULL,
    submittedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    applicant JSON NOT NULL,
    clinic VARCHAR(255) NOT NULL,
    doctor VARCHAR(255) NOT NULL,
    eventDate DATE NOT NULL,
    care VARCHAR(100) NOT NULL,
    category VARCHAR(100) NOT NULL,
    description TEXT NOT NULL,
    demands JSON NOT NULL,
    reply VARCHAR(10) NOT NULL,
    consent BOOLEAN NOT NULL,
    confirmation BOOLEAN NOT NULL,
    responseText TEXT NULL,
    processedAt DATETIME NULL,
    UNIQUE (clientId, requestKey),
    FOREIGN KEY (clientId) REFERENCES clients(id)
);

-- Данные о прикреплённых файлах
CREATE TABLE IF NOT EXISTS attachments (
    id INT PRIMARY KEY AUTO_INCREMENT,
    complaintId INT NOT NULL,
    filename VARCHAR(255) NOT NULL,
    bytes INT NOT NULL,
    FOREIGN KEY (complaintId) REFERENCES complaints(id) ON DELETE CASCADE
);

-- Содержимое прикреплённых файлов, разбитое на части
CREATE TABLE IF NOT EXISTS attachment_chunks (
    attachmentId INT NOT NULL,
    part SMALLINT NOT NULL,
    content MEDIUMBLOB NOT NULL,
    PRIMARY KEY (attachmentId, part),
    FOREIGN KEY (attachmentId) REFERENCES attachments(id) ON DELETE CASCADE
);
