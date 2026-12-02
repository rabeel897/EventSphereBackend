import nodemailer from 'nodemailer';

let transporter = null;
if (process.env.SMTP_HOST) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}

// Never throws: a mail problem must not break registration or booking.
export async function sendMail({ to, subject, html }) {
  try {
    if (!transporter) {
      if (process.env.NODE_ENV === 'test') return;
      console.log(`\n[MAIL - not sent, SMTP not configured]\nTo: ${to}\nSubject: ${subject}\n${html.replace(/<[^>]+>/g, ' ')}\n`);
      return;
    }
    await transporter.sendMail({ from: process.env.MAIL_FROM, to, subject, html });
  } catch (err) {
    console.error('Mail error:', err.message);
  }
}
