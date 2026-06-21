const BaseFlow = require('../baseFlow');
const { Stages, Flows } = require('../../state/stateTypes');

class OnboardingFlow extends BaseFlow {
  constructor() {
    super();
    // Lista de nomes inválidos e termos genéricos que não devem ser aceitos como nome próprio
    this._nomesInvalidos = new Set([
      'eu', 'tu', 'ele', 'ela', 'nós', 'eles', 'elas', 'você', 'vc', 'cê', 'vcs',
      'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'meu', 'minha', 'seu', 'sua',
      'sim', 'não', 'nao', 'ok', 'beleza', 'menu', 'voltar', 'inicio', 'início',
      'oi', 'ola', 'olá', 'obrigado', 'obrigada', 'valeu', 'tchau', 'fui', 'sair', 'parar', 'cancelar',
      'quero', 'preciso', 'gostaria', 'estou', 'vou', 'queria', 'pergunta', 'duvida',
      'esqueci', 'lembrei', 'pera', 'espera', 'ah', 'oh', 'talvez', 'não sei', 'sei la', 'sei lá',
      'que', 'qual', 'quem', 'onde', 'como', 'pq', 'por', 'pra', 'para', 'de', 'do', 'da',
      'bot', 'bots', 'robo', 'robô', 'automacao', 'automação', 'whatsapp', 'chatbot',
      'servico', 'serviço', 'sistema', 'atendimento', 'barbearia', 'corte', 'cabelo', 'barba',
      'agendar', 'horario', 'horário', 'marcar', 'agenda', 'cliente', 'amigo', 'colega'
    ]);

    // Prefixos conversacionais comuns a serem removidos para extrair o nome limpo
    this._prefixes = [
      /^.*eu sou\s+(o\s+|a\s+)?/i,
      /^.*meu nome [é|e]\s+/i,
      /^.*me chamo\s+/i,
      /^.*pode me chamar de\s+/i,
      /^.*sou\s+(o\s+|a\s+)?/i,
      /^.*aqui [é|e]\s+(o\s+|a\s+)?/i,
      /^.*o meu nome [é|e]\s+/i
    ];
  }

  /**
   * Remove acentos e caracteres especiais para comparação
   */
  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  /**
   * Tenta extrair e limpar o nome do texto do usuário
   */
  _extrairNome(text) {
    let nome = text.trim();
    for (const prefix of this._prefixes) {
      if (prefix.test(nome)) {
        nome = nome.replace(prefix, '').trim();
        break;
      }
    }
    // Remove pontuação e caracteres não alfabéticos do primeiro nome
    const clean = nome.split(' ')[0].replace(/[^a-zA-ZÀ-ÿ]/g, '').trim();
    return clean;
  }

  /**
   * Verifica se a string contém termos suspeitos de ser uma frase em vez de um nome
   */
  _isSuspeito(originalText, cleanName) {
    const textLower = originalText.toLowerCase();
    
    // Se contém termos de intenção como "quero", "agendar", "marcar"
    if (textLower.includes('quero') || textLower.includes('agendar') || textLower.includes('marcar') || textLower.includes('corte')) {
      return true;
    }
    // Se o texto original for muito longo e conter espaços (várias palavras)
    if (originalText.split(/\s+/).length > 3) {
      return true;
    }
    return false;
  }

  async handle(session, message, context) {
    const text = message.body.trim();
    const textLower = text.toLowerCase();

    // 1. ESTADO: INICIO
    if (session.etapa === Stages.INICIO) {
      session.etapa = Stages.COLETAR_NOME;
      return {
        responseText: 'Olá! Seja bem-vindo. Como posso te chamar?',
        nextStage: Stages.COLETAR_NOME,
        nextFlow: Flows.ONBOARDING
      };
    }

    // 2. ESTADO: COLETAR_NOME
    if (session.etapa === Stages.COLETAR_NOME) {
      if (!text) {
        return {
          responseText: '😊 Gostaria muito de te ajudar com isso, mas antes preciso apenas saber o seu nome!\n\n*Como posso te chamar?*',
          nextStage: Stages.COLETAR_NOME,
          nextFlow: Flows.ONBOARDING
        };
      }

      const cleanName = this._extrairNome(text);
      const normalized = this._normalizar(cleanName);

      // Validação contra nomes inválidos ou palavras curtas
      if (this._nomesInvalidos.has(normalized) || cleanName.length < 2 || /^\d+$/.test(cleanName)) {
        return {
          responseText: '😊 Gostaria muito de te ajudar com isso, mas antes preciso apenas saber o seu nome!\n\n*Como posso te chamar?*',
          nextStage: Stages.COLETAR_NOME,
          nextFlow: Flows.ONBOARDING
        };
      }

      // Verificação de nome suspeito (frases longas ou que parecem intenções)
      if (this._isSuspeito(text, cleanName)) {
        session.etapa = Stages.CONFIRMACAO_NOME;
        session.contexto = session.contexto || {};
        session.contexto.temp_name = cleanName;

        return {
          responseText: `Entendi. Seu nome é realmente '${cleanName}'?\n\n1 - Sim\n2 - Não, quero digitar outro nome`,
          nextStage: Stages.CONFIRMACAO_NOME,
          nextFlow: Flows.ONBOARDING
        };
      }

      // Nome válido -> Salva no banco de dados e finaliza onboarding
      return await this._finalizarCadastro(cleanName, session, message, context);
    }

    // 3. ESTADO: CONFIRMACAO_NOME
    if (session.etapa === Stages.CONFIRMACAO_NOME) {
      const isSim = text === '1' || ['sim', 's', 'yes', 'y', 'confirmar', 'confirma'].includes(normalizedResponseText(textLower));
      const isNao = text === '2' || ['nao', 'não', 'n', 'no'].includes(normalizedResponseText(textLower));

      if (isSim) {
        const cleanName = session.contexto.temp_name;
        delete session.contexto.temp_name;
        return await this._finalizarCadastro(cleanName, session, message, context);
      } else if (isNao) {
        delete session.contexto.temp_name;
        session.etapa = Stages.COLETAR_NOME;
        return {
          responseText: 'Tudo bem. Como posso te chamar?',
          nextStage: Stages.COLETAR_NOME,
          nextFlow: Flows.ONBOARDING
        };
      } else {
        const cleanName = session.contexto.temp_name;
        return {
          responseText: `Não entendi. Por favor, responda se o seu nome é realmente '${cleanName}':\n\n1 - Sim\n2 - Não, quero digitar outro nome`,
          nextStage: Stages.CONFIRMACAO_NOME,
          nextFlow: Flows.ONBOARDING
        };
      }
    }

    return {
      responseText: 'Desculpe, ocorreu um erro no processamento. Digite "menu" para reiniciar.',
      nextStage: Stages.MENU,
      nextFlow: null
    };
  }

  /**
   * Finaliza o onboarding, cria o cliente no banco de dados e move para o menu principal
   */
  async _finalizarCadastro(name, session, message, context) {
    const phone = message.from.replace(/\D/g, '');

    // Salva o cliente usando o serviço de banco de dados injetado
    if (context.services && context.services.db) {
      try {
        await context.services.db.saveCustomer({
          phone_id: message.from,
          name: name,
          whatsapp: phone
        }, context.tenant?.companyId || context.configs?.__tenant?.companyId || null);
      } catch (err) {
        console.error('[OnboardingFlow] Falha ao persistir cadastro mínimo do cliente:', err.message);
      }
    }

    session.nome = name;
    session.etapa = Stages.MENU;
    session.fluxo_atual = null; // retorna para o roteamento principal (menu)

    return {
      responseText: `Prazer, ${name}! Agora posso te ajudar por aqui. Quer agendar um horário?`,
      nextStage: Stages.MENU,
      nextFlow: null
    };
  }
}

/**
 * Normalização simples para respostas de confirmação sim/não
 */
function normalizedResponseText(text) {
  return text.toLowerCase().trim().replace(/[^a-z]/g, '');
}

module.exports = OnboardingFlow;
