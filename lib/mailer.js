const nodemailer = require("nodemailer");

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER &&
    process.env.SMTP_PASSWORD && (process.env.SMTP_FROM || process.env.SMTP_USER));
}

async function sendVerificationEmail(email, link) {
  if (!isSmtpConfigured()) throw new Error("SMTP email is not configured.");
  const port = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a valid port.");
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
  });
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: email,
    subject: "Verify your sādhana planner email",
    text: `Use this link within 30 minutes to verify your email and activate your planner:\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Use this link within 30 minutes to verify your email and activate your planner:</p><p><a href="${link}">Verify my email</a></p><p>If you did not request this, you can ignore this email.</p>`
  });
}

module.exports = { isSmtpConfigured, sendVerificationEmail };
