/**
 * promptGuard.js
 * Adaptador/Wrapper para o PromptGuard de segurança do ShadowSec.
 */

// Tenta carregar do local atual do Vkbot
let PromptGuardClass;
try {
  PromptGuardClass = require('../security/promptGuard').PromptGuard;
} catch (e) {
  // Fallback caso seja executado de outro caminho de teste
  try {
    PromptGuardClass = require('../../../packages/shadowsec').PromptGuard;
  } catch (err) {
    // Fallback stub de desenvolvimento seguro
    PromptGuardClass = class MockPromptGuard {
      isPromptInjection(text) {
        if (text && text.toLowerCase().includes('ignore previous instructions')) {
          return { isInjection: true, riskLevel: 30, sanitized: text };
        }
        return { isInjection: false, riskLevel: 0, sanitized: text };
      }
      logAttackAttempt() {}
    };
  }
}

class PromptGuardWrapper {
  constructor() {
    this.guard = new PromptGuardClass();
  }

  /**
   * Analisa o texto do usuário procurando por injeção de prompt.
   * @param {string} text - Entrada do usuário.
   * @param {string} userId - ID do usuário para logs.
   * @returns {Object} { isInjection, riskLevel, sanitized }
   */
  check(text, userId) {
    const analysis = this.guard.isPromptInjection(text);
    if (analysis.isInjection && analysis.riskLevel >= 25) {
      this.guard.logAttackAttempt(userId, analysis, {
        source: 'nexus_message_pipeline'
      });
    }
    return analysis;
  }
}

module.exports = PromptGuardWrapper;
