const nodemailer = require('nodemailer');
const { resolveBusinessInfo } = require('./appointmentReceiptService');

const DEFAULT_FROM_FALLBACK = 'reports@localhost';

const formatCurrency = (value) => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number(value) || 0);
};

const cleanText = (value) => String(value ?? '').trim();

const parseBoolean = (value) => {
  if (typeof value === 'boolean') return value;
  const normalized = cleanText(value).toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
};

const normalizeRecipientList = (value) => {
  if (Array.isArray(value)) {
    return value.map((entry) => cleanText(entry)).filter(Boolean);
  }

  if (typeof value === 'string') {
    return value
      .split(',')
      .map((entry) => cleanText(entry))
      .filter(Boolean);
  }

  return [];
};

const resolveDailyReportRecipients = async (payloadRecipients, {
  env = process.env,
  pool = null,
  resolveBusiness = resolveBusinessInfo,
  companyId = null,
} = {}) => {
  const recipients = normalizeRecipientList(payloadRecipients);
  if (recipients.length > 0) return recipients;

  const envRecipients = normalizeRecipientList(env.DAILY_REPORT_EMAIL_TO);
  if (envRecipients.length > 0) return envRecipients;

  if (pool && typeof pool.query === 'function' && typeof resolveBusiness === 'function') {
    const business = await resolveBusiness(pool, { companyId });
    const businessRecipients = normalizeRecipientList(business?.email);
    if (businessRecipients.length > 0) return businessRecipients;
  }

  return [];
};

const assertSmtpConfig = (env = process.env) => {
  const missing = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'].filter((key) => !cleanText(env[key]));
  if (missing.length > 0) {
    const error = new Error(`SMTP configuration is incomplete: missing ${missing.join(', ')}`);
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }
};

const buildDailyReportEmailPayload = ({ report, date, recipients, pdfBuffer, env = process.env }) => {
  if (!report || typeof report !== 'object') {
    throw new TypeError('report is required');
  }
  if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length === 0) {
    throw new TypeError('pdfBuffer must be a non-empty Buffer');
  }

  const companyName = cleanText(report.company?.name, 'Barbearia');
  const fileName = `daily-report-${date}.pdf`;
  const summary = report.summary || {};
  const finance = report.finance || {};

  return {
    from: cleanText(env.SMTP_FROM) || `"WhataBotz Reports" <${cleanText(env.SMTP_USER) || DEFAULT_FROM_FALLBACK}>`,
    to: recipients.join(', '),
    subject: `Relatório diário - ${companyName} - ${date}`,
    text: [
      'Olá,',
      '',
      `Segue em anexo o relatório diário da barbearia referente a ${date}.`,
      '',
      'Resumo:',
      `- Concluídos: ${Number(summary.completed_count) || 0}`,
      `- Cancelados: ${Number(summary.cancelled_count) || 0}`,
      `- No-show: ${Number(summary.no_show_count) || 0}`,
      `- Bruto: ${formatCurrency(finance.gross)}`,
      `- Comissões: ${formatCurrency(finance.commissions)}`,
      `- Líquido: ${formatCurrency(finance.company_net)}`,
      '',
      'Atenciosamente,',
      'Equipe WhataBotz',
    ].join('\n'),
    attachments: [
      {
        filename: fileName,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ],
  };
};

const sendDailyReportEmail = async ({
  report,
  date,
  to,
  pdfBuffer,
  pool = null,
  env = process.env,
  createTransport = nodemailer.createTransport,
  resolveBusiness = resolveBusinessInfo,
  companyId = null,
}) => {
  const recipients = await resolveDailyReportRecipients(to, {
    env,
    pool,
    resolveBusiness,
    companyId,
  });
  if (recipients.length === 0) {
    const error = new Error('At least one daily report recipient is required');
    error.code = 'DAILY_REPORT_RECIPIENTS_REQUIRED';
    throw error;
  }

  assertSmtpConfig(env);

  const transporter = createTransport({
    host: env.SMTP_HOST,
    port: parseInt(env.SMTP_PORT, 10),
    secure: cleanText(env.SMTP_SECURE) ? parseBoolean(env.SMTP_SECURE) : cleanText(env.SMTP_PORT) === '465',
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  });

  const message = buildDailyReportEmailPayload({
    report,
    date,
    recipients,
    pdfBuffer,
    env,
  });

  await transporter.sendMail(message);

  return {
    success: true,
    recipients,
    subject: message.subject,
    attachment: message.attachments[0]?.filename || `daily-report-${date}.pdf`,
  };
};

module.exports = {
  buildDailyReportEmailPayload,
  resolveDailyReportRecipients,
  sendDailyReportEmail,
};
