// Small shared e-mail sender for account e-mails (admin approval requests, decisions).
// Uses the same SMTP_* settings as the report e-mails.
let transport = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  try {
    const port = Number(process.env.SMTP_PORT) || 465;
    transport = require('nodemailer').createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  } catch (e) { console.error('Account e-mails disabled: nodemailer is not installed (run npm install).'); }
}

const available = () => !!transport;

async function send({ to, subject, text, html }) {
  if (!transport) throw new Error('E-mail is not set up on the server');
  await transport.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text, html });
}

module.exports = { available, send };
