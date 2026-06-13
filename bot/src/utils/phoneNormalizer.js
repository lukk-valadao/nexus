/**
 * phoneNormalizer.js
 * Utilitários para normalização de números de telefone e formatação de mensagens.
 */

/**
 * Normaliza um número de telefone recebido do WhatsApp (remove sufixos e caracteres especiais).
 * @param {string} phone - Telefone bruto (ex: "5511999999999@c.us").
 * @returns {string} Telefone normalizado contendo apenas números.
 */
function normalizePhone(phone) {
  if (!phone) return '';
  return phone.replace(/@c\.us$/, '').replace(/\D/g, '');
}

/**
 * Formata um número de telefone no padrão brasileiro amigável.
 * @param {string} phone - Telefone contendo apenas números (ex: "5511999999999").
 * @returns {string} Telefone formatado (ex: "+55 (11) 99999-9999").
 */
function formatPhone(phone) {
  const clean = normalizePhone(phone);
  if (clean.length === 13) {
    return `+${clean.substring(0, 2)} (${clean.substring(2, 4)}) ${clean.substring(4, 9)}-${clean.substring(9)}`;
  }
  return phone;
}

module.exports = {
  normalizePhone,
  formatPhone
};
