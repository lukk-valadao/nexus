const fs = require('fs-extra');
const path = require('path');
const db = require('../services/DatabaseService');
const aiService = require('../services/AIService');
const AvailabilityService = require('../services/AvailabilityService');
const BookingService = require('../services/BookingService');
const { exec } = require('child_process');
const mediaHelper = require('../whatsapp/mediaHelper');
const axios = require('axios');
const crypto = require('crypto');
const { PromptGuard } = require('../security/promptGuard');
const { BotTenantContext, maskPhone } = require('../tenant/BotTenantContext');

class MessageHandler {
  constructor(loader, configs) {
    this.loader = loader;
    this.configs = configs;
    this.estados = {};
    this.tenantContext = new BotTenantContext({ loader });
    this.REPORTS_DIR = path.join(__dirname, '../../reports');

    // Configuração para notificações no Dashboard
    this.API_INTERNAL_URL = 'http://api:3001/api/internal/notify';
    this.API_KEY = process.env.ADMIN_API_KEY;

    this.metricas = {
      total_mensagens: 0, respostas_corretas: 0, fallbacks_acionados: 0,
      fluxos_concluidos: 0, comandos_globais: 0, intencoes_nao_mapeadas: [], ultima_coleta: null
    };
    this.availabilityService = new AvailabilityService(configs);
    this.bookingService = new BookingService(configs);
    this.promptGuard = new PromptGuard();
    this.contadorMetricas = 0;
    this._ensureReportsDir();

    // O dicionário conversacional agora é carregado dinamicamente do Banco de Dados.
    // O MessageHandler usa este getter para acessar as listas atualizadas.
    this._defaultConversacional = {
      saudacoes: ['oi', 'ola', 'olá', 'eae', 'eai', 'oie', 'salve', 'bom dia', 'boa tarde', 'boa noite', 'hey', 'hello', 'hi', 'hola', 'buenas', 'que tal', 'opa', 'alô', 'alo', 'ol', 'oii', 'oiii', 'oiiii', 'oieee', 'fala', 'opa mestre', 'boa', 'bom', 'opa parceiro', 'turu bom', 'tudo joia', 'tudo firme', 'suave'],
      despedidas: ['tchau', 'adeus', 'até logo', 'ate logo', 'flw', 'falou', 'bye', 'goodbye', 'see ya', 'até mais', 'ate mais', 'encerrar', 'fim', 'finalizar', 'fui', 'vou indo', 'tamo junto', 'abraço', 'abracos', 'vlw flw', 'ate a proxima', 'fui mestre', 'hasta luego', 'chau'],
      agradecimentos: ['obrigado', 'obrigada', 'valeu', 'vlw', 'thanks', 'thank you', 'gracias', 'merci', 'grato', 'grata', 'agradeço', 'agradece', 'brigado', 'brigada', 'obrig', 'vlwzao', 'tamo junto', 'obg', 'tmj', 'show', 'beleza', 'perfeito', 'top'],
      confirmacoes: ['ok', 'beleza', 'entendi', 'certo', 'correto', 'show', 'joia', 'blz', 'tá bom', 'ta bom', 'combinado', 'pode', 'ss', 'sim', 'bora', 'fechado', 'fechou', 'dale', 'top'],
      atencao: ['tem alguém', 'tem alguem', 'ei', 'opa', 'alô', 'alo', 'tá aí', 'ta ai', 'me ouviu', 'me escuta', 'cade', 'sumiu'],
      meta: ['voce e um robo', 'voce e robo', 'e um robo', 'e robo', 'voce e bot', 'voce e ia', 'voce e humana', 'voce e humano', 'falo com quem', 'quem fala', 'quem esta falando', 'quem e voce', 'quem e vc', 'identidade', 'voce e real', 'humano ou robo']
    };

    this._nomesInvalidos = new Set([
      'eu', 'tu', 'ele', 'ela', 'nós', 'eles', 'elas', 'você', 'vc', 'cê', 'vcs',
      'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'meu', 'minha', 'seu', 'sua',
      'sim', 'não', 'nao', 'ok', 'beleza', 'menu', 'voltar', 'inicio', 'início',
      'oi', 'ola', 'obrigado', 'obrigada', 'valeu', 'tchau', 'fui', 'sair', 'parar',
      'quero', 'preciso', 'gostaria', 'estou', 'vou', 'queria', 'pergunta', 'duvida',
      'esqueci', 'lembrei', 'pera', 'espera', 'ah', 'oh', 'talvez', 'não sei', 'sei la', 'sei lá', 'que', 'qual', 'quem', 'onde', 'como', 'pq', 'por', 'pra', 'para', 'de', 'do', 'da',
      // Termos de serviço/intenção que não são nomes
      'bot', 'bots', 'robo', 'robô', 'automacao', 'automação', 'automatizar', 'automatizacao',
      'integracao', 'integração', 'integrar', 'consultoria', 'consultor',
      'servico', 'serviço', 'sistema', 'atendimento', 'whatsapp', 'chatbot',
      'orcamento', 'orçamento', 'contratar', 'contratacao', 'proposta', 'plano',
      'preco', 'preço', 'valor', 'investimento', 'quanto', 'como', 'quando', 'ajuda', 'help'
    ]);
  }

  async _ensureReportsDir() { try { await fs.ensureDir(this.REPORTS_DIR); } catch { } }

  async _notifyDashboard(type, data = {}) {
    try {
      if (!this.API_KEY) return;
      const tenant = await this.tenantContext.create({ configs: this.configs });
      await axios.post(this.API_INTERNAL_URL, {
        type,
        data: {
          ...data,
          companyId: tenant.companyId,
          botInstanceId: tenant.botInstanceId,
        }
      }, {
        headers: { 'x-api-key': this.API_KEY },
        timeout: 2000 // Timeout curto para não travar o bot
      });
    } catch (err) {
      console.error('[NOTIFY] Erro ao avisar Dashboard:', err.message);
    }
  }

  _render(template, vars = {}) {
    if (!template) return '';
    return template.replace(/{?{([\w.]+)}?}/g, (match, key) => {
      const value = key.split('.').reduce((obj, k) => obj?.[k], vars);
      return value !== undefined && value !== '' ? value : (vars[key] !== undefined ? vars[key] : match);
    });
  }

  _getBaseVars(estado = {}) {
    const emp = this.configs.company?.empresa || {};
    const bot = this.configs.company?.bot || {};

    // Sugestão simples de gênero
    let genero = 'neutro';
    if (estado.nome) {
      const nomeLower = estado.nome.toLowerCase();
      if (nomeLower.endsWith('a') || ['beatriz', 'iris', 'ruth', 'alice'].includes(nomeLower)) genero = 'feminino';
      else if (nomeLower.endsWith('o') || nomeLower.endsWith('e') || ['igor', 'luis', 'luiz', 'vitor'].includes(nomeLower)) genero = 'masculino';
    }

    const vars = {
      nome: estado.nome || 'amigo(a)',
      genero_sugerido: genero,
      empresa: emp.nome || 'Nossa Empresa',
      segmento: emp.segmento || 'tecnologia',
      bot_nome: bot.nome || 'WhataBotz',
      saudacao: this._getSaudacao(),
      tempo_resposta: emp.tempo_resposta || '24h',
      telefone: emp.telefone || emp.telefone_atendimento || '-',
      email: emp.email || '-',
      site: emp.site || '-',
      horario_funcionamento: emp.horario_funcionamento || '-',
      pagamento: (emp.formas_pagamento || []).join(', ') || 'A combinar',
      endereco: emp.endereco_completo || '-',
      maps: emp.maps_link || '-'
    };

    // 🔥 CORREÇÃO: Suporte para templates aninhados (ex: {empresa.nome})
    // Isso garante que tanto {empresa} quanto {empresa.nome} funcionem.
    Object.entries(emp).forEach(([k, v]) => {
      vars[`empresa.${k}`] = v;
    });

    // --- BLOCO DINÂMICO DE SERVIÇOS E PREÇOS ---
    const servicosAtivos = this._getServicesList();
    vars.lista_servicos = servicosAtivos.length > 0
      ? servicosAtivos.map(s => `• ${s.name || s.nome} - R$ ${s.price || s.valor || 0}`).join('\n')
      : 'Nenhum serviço disponível no momento.';

    // --- BLOCOS DINÂMICOS PARA O NOVO PROMPT DASHBOARD ---
    vars.EMPRESA_INFO = `Nome: ${vars.empresa}\nSegmento: ${vars.segmento}\nEmail: ${vars.email}\nSite: ${vars.site}`;

    // 🔥 CORREÇÃO: Pega a lista real de serviços (não apenas os do menu)
    const allServices = this._getServicesList();
    vars.PRODUTOS_SERVICOS = allServices.length > 0
      ? allServices.map(s => `- ${s.nome}: R$ ${Number(s.valor || 0).toFixed(2)}${s.descricao ? ` (${s.descricao})` : ''}`).join('\n')
      : 'Nenhum serviço mapeado no momento.';

    vars.PRECOS_CONDICOES = `Pagamento: ${vars.pagamento}\nTempo de resposta: ${vars.tempo_resposta}`;
    vars.LOCALIZACAO = `Endereço: ${vars.endereco}\nHorário: ${vars.horario_funcionamento}\nGoogle Maps: ${vars.maps}`;
    vars.REGRAS = `1. RESPOSTAS CURTAS: Responda de forma extremamente concisa, direta e objetiva. Evite textos longos ou redundantes. Mantenha a resposta em no máximo 150-200 caracteres.\n2. TRATAMENTO DE PIADAS/MATH: Se o cliente fizer perguntas bobas ou piadas, responda de forma CURTA e EDUCADA.\n3. PROIBIÇÕES: É ESTRITAMENTE PROIBIDO inventar preços ou prazos.\n4. REDIRECIONAMENTO: Quando o assunto for SÉRIO (Suporte Humano ou Reclamações), peça para ele digitar "5" (ou a opção de Atendente) para falar com a equipe.`;

    return vars;
  }

  // 📝 RECUPERA MENSAGEM CONFIGURÁVEL COM FALLBACK
  _getMsg(path, fallback) {
    if (!this.configs.messages) return fallback;
    const parts = path.split('.');
    let cur = this.configs.messages;
    for (const p of parts) {
      if (!cur || cur[p] === undefined) return fallback;
      cur = cur[p];
    }
    return cur !== null ? cur : fallback;
  }

  // 🎭 UTILITÁRIOS DE UX
  _delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  async _typing(chat, message = '') {
    try {
      // Tenta acionar o status "Digitando..." no WhatsApp
      if (chat && typeof chat.sendStateTyping === 'function') {
        await chat.sendStateTyping();
      }

      const len = message.length;

      // Lógica de cálculo humanizada (Fase 2):
      // 1. Base fixa de 4.5s (Aumentado em 2s conforme pedido)
      // 2. 25ms por caractere (simula uma velocidade de digitação razoável)
      // 3. Variação aleatória de +/- 15% para não parecer robótico
      let duration = 4500 + (len * 25);

      const variation = (Math.random() * 0.3) - 0.15; // flutuação de -15% a +15%
      duration = duration * (1 + variation);

      // Limites atualizados: no mínimo 5 segundos e no máximo 10 segundos
      const finalDelay = Math.min(Math.max(duration, 5000), 10000);

      await this._delay(finalDelay);
    } catch (e) {
      // Fallback seguro de 2 segundos caso falte o objeto chat ou ocorra erro
      await this._delay(2000);
    }
  }

  async _sendGallery(client, chatId, vars) {
    try {
      const cortes = this.configs.gallery?.cortes || [];
      const ativos = cortes.filter(c => c.ativo).sort((a, b) => (a.ordem || 0) - (b.ordem || 0)).slice(0, 5);


      if (ativos.length === 0) {
        const msgVazia = this._getMsg('gallery.vazia', 'No momento não temos fotos para mostrar, mas garanto que sairá daqui satisfeito! 😊✂️');
        return this._send(client, chatId, this._render(msgVazia, vars));
      }

      await this._send(client, chatId, "Separei alguns estilos que estão em alta 🔥\nDá uma olhada:");

      for (const corte of ativos) {
        // Pausa aleatória entre 5s e 9s para parecer humano escolhendo e enviando foto (Fase 3)
        const imageDelay = 5000 + Math.floor(Math.random() * 4000);
        await new Promise(resolve => setTimeout(resolve, imageDelay));

        const pathImg = path.join(__dirname, '../../assets/cortes', path.basename(corte.imagem_url));

        if (await fs.pathExists(pathImg)) {
          const media = mediaHelper.fromFilePath(pathImg);
          const caption = `✂️ *${corte.nome}*\n${corte.descricao || ''}`;

          // Abre o status de digitando logo antes de enviar a foto com a legenda
          try {
            const chat = await client.getChatById(chatId);
            await chat.sendStateTyping();
          } catch (e) { }

          await client.sendMessage(chatId, media, { caption });
        } else {
          console.warn(`[GALLERY] Arquivo não encontrado: ${pathImg}`);
          await this._send(client, chatId, `✂️ *${corte.nome}*\n${corte.descricao || ''}`);
        }
      }

      // Pausa final de 3s para o bot "pensar" antes de encerrar o fluxo da galeria
      await new Promise(resolve => setTimeout(resolve, 3000));

      const aiEnabled = this.configs.ai?.enabled;
      let fallbackMsg = 'Curtiu algum? 😏\n\nMe fala qual você gostou que eu já te ajudo a agendar 👇';

      if (!aiEnabled) {
        fallbackMsg = 'Curtiu algum? 😏\n\nCaso queira algo diferente, você pode explicar para o profissional, ele poderá te indicar o melhor corte pra te deixar na régua. Então, vamos pro agendamento? Digita 1 aqui 👇';
      }

      const msgFim = this._getMsg('gallery.pos_galeria', fallbackMsg);

      // 🧠 CONTEXTUAL STAGE: Prepara o bot para ouvir a escolha do estilo
      const estado = this.getEstado(chatId);
      if (estado) {
        estado.etapa = 'aguardando_estilo_galeria';
      }

      return this._send(client, chatId, this._render(msgFim, vars));

    } catch (err) {
      console.error('[GALLERY ERROR]', err);
      return this._send(client, chatId, 'Oops, tive um probleminha ao carregar as fotos. Tente novamente em instantes!');
    }
  }

  async _send(client, target, message) {
    try {
      const chatId = target.includes('@') ? target : `${target}@c.us`;

      // Simulação de escrita (Bot "Digitando...")
      try {
        const chat = await client.getChatById(chatId);
        await this._typing(chat, message);
      } catch (e) {
        // Silencioso se falhar
      }

      // Rastreia a última resposta enviada para detecção de loop
      const estado = this.getEstado(target);
      if (estado) {
        estado.ultima_resposta = message;
      }

      this.registrarHistorico(target, 'bot', message);
      return client.sendMessage(chatId, message);
    } catch (error) {
      console.error('Erro ao enviar mensagem:', error);
    }
  }

  _normalizar(txt) { return String(txt || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s]/g, ' ').trim(); }
  _extrairNumero(txt) { return txt.replace(/\D/g, ''); }
  _formatarTelefone(tel) {
    const limpo = tel.replace(/\D/g, '');
    if (limpo.length === 11) return limpo.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
    if (limpo.length === 10) return limpo.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
    return tel;
  }
  _validarTelefone(tel) { return /^\d{10,11}$/.test(tel.replace(/\D/g, '')); }
  _validarEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
  _getSaudacao() {
    const d = new Date();
    // Forçar o horário para Brasília (UTC-3)
    const offsetBr = -3;
    const utc = d.getTime() + (d.getTimezoneOffset() * 60000);
    const nd = new Date(utc + (3600000 * offsetBr));
    const h = nd.getHours();
    return h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite';
  }
  _gerarProtocolo() { return '#' + Math.random().toString(36).substr(2, 6).toUpperCase(); }

  _hashPassword(password) {
    if (!password) return '';
    return crypto.createHash('sha256').update(password).digest('hex');
  }

  _getConversationalDict() {
    const config = this.configs.messages?.conversational || {};
    return {
      saudacoes: Array.isArray(config.saudacoes_triggers) ? config.saudacoes_triggers : this._defaultConversacional.saudacoes,
      despedidas: Array.isArray(config.despedidas_triggers) ? config.despedidas_triggers : this._defaultConversacional.despedidas,
      agradecimentos: Array.isArray(config.agradecimentos_triggers) ? config.agradecimentos_triggers : this._defaultConversacional.agradecimentos,
      confirmacoes: Array.isArray(config.confirmacoes_triggers) ? config.confirmacoes_triggers : this._defaultConversacional.confirmacoes,
      atencao: Array.isArray(config.atencao_triggers) ? config.atencao_triggers : this._defaultConversacional.atencao,
      meta: Array.isArray(config.meta_triggers) ? config.meta_triggers : this._defaultConversacional.meta
    };
  }

  _matchDespedida(texto) {
    const dict = this._getConversationalDict();
    const norm = this._normalizar(texto);
    const words = norm.split(/\s+/);
    if (words.length <= 3) return dict.despedidas.some(d => norm.includes(this._normalizar(d)));
    return dict.despedidas.some(d => {
      const dNorm = this._normalizar(d);
      return norm === dNorm || norm.startsWith(dNorm + ' ') || norm.endsWith(' ' + dNorm) || norm.includes(' ' + dNorm + ' ');
    });
  }

  _getCurrentCompanyId() {
    return this.tenantContext.resolveCompanyId({
      companyId: this.configs?.__tenant?.companyId || this.configs?.company?.company_id || null,
    });
  }

  _buildStateKey(userId) {
    return this.tenantContext.buildSessionKey({
      companyId: this._getCurrentCompanyId(),
      phone: userId,
    });
  }

  getEstado(userId) {
    const stateKey = this._buildStateKey(userId);
    if (!this.estados[stateKey]) {
      this.estados[stateKey] = {
        nome: null, etapa: 'inicio', fluxo_atual: null, passo_atual: 0, contexto: {},
        aguardando_validacao: null, historico: [], contador_fallback: 0,
        servico_selecionado: null, protocolo_atual: null,
        __tenant: {
          companyId: this._getCurrentCompanyId(),
          sessionKey: stateKey,
        }
      };
    }
    return this.estados[stateKey];
  }

  async carregarEstado(userId) {
    const companyId = this._getCurrentCompanyId();
    const stateKey = this._buildStateKey(userId);
    const session = await db.getSession(userId, companyId, this.tenantContext.resolveBotInstanceId({ companyId }));

    const isNomeValido = (nome) => this._isValidCustomerName(nome);

    if (!session) {
      // 👤 Tenta recuperar dados do cadastro (Clientes registrados)
      const customer = await db.getCustomer(userId, companyId);
      if (customer && isNomeValido(customer.name)) {
        this.estados[stateKey] = {
          ...this.getEstado(userId),
          nome: customer.name.split(' ')[0], // Usa o primeiro nome para a sessão
          etapa: 'quick_confirm_service', // Entrada rápida para cliente já cadastrado
          contexto: { quick_entry_enabled: true }
        };
        return this.estados[stateKey];
      }

      // Se o cliente existe mas o nome for inválido, apenas iniciamos do zero no inicio
      // 🔥 RESET MANUAL: Se o dado foi apagado do banco de dados (ex: via Dashboard),
      // limpamos também a memória RAM do robô para que ele "esqueça" o usuário.
      if (this.estados[stateKey]) {
        console.log(`[SESSION RESET] Limpando memória RAM para o usuário`, {
          companyId,
          phoneMasked: maskPhone(userId),
        });
        delete this.estados[stateKey];
      }
      return this.getEstado(userId);
    }

    this.estados[stateKey] = {
      ...this.getEstado(userId),
      ...session,
      contexto: typeof session.contexto === 'string' ? JSON.parse(session.contexto) : (session.contexto || {}),
      __tenant: {
        companyId,
        sessionKey: stateKey,
      }
    };

    // Força a coleta do nome se a sessão atual tiver um nome genérico
    if (!isNomeValido(this.estados[stateKey].nome) && !['inicio', 'coletar_nome'].includes(this.estados[stateKey].etapa)) {
      this.estados[stateKey].etapa = 'inicio';
    }

    return this.estados[stateKey];
  }

  _isValidCustomerName(nome) {
    if (!nome) return false;
    const clean = String(nome).split(' ')[0].replace(/[^a-zA-ZÀ-ÿ\s]/g, '').trim();
    const norm = this._normalizar(clean);
    if (clean.length < 2 || norm === 'null' || norm.includes('amig') || norm.includes('colega') || norm === 'cliente') return false;
    if (this._nomesInvalidos.has(norm)) return false;
    return true;
  }

  async salvarEstado(userId) {
    const estado = this.getEstado(userId);
    await db.saveSession(
      userId,
      estado,
      this._getCurrentCompanyId(),
      this.tenantContext.resolveBotInstanceId({ companyId: this._getCurrentCompanyId() })
    );
  }

  registrarHistorico(userId, autor, mensagem) {
    const estado = this.getEstado(userId);
    // Aumentamos o limite para 1000 para evitar que o contexto da conversa seja cortado para a IA
    estado.historico.push({ autor, mensagem: mensagem.substring(0, 1000), timestamp: new Date().toISOString() });
    if (estado.historico.length > 15) estado.historico = estado.historico.slice(-15);
  }

  // 🔥 CORREÇÃO: Smart Reset - preserva telefone/email se configurado
  _resetState(estado, novaEtapa = null, preservarContato = false) {
    estado.fluxo_atual = null; estado.passo_atual = 0; estado.aguardando_validacao = null;
    estado.servico_selecionado = null; estado.contador_fallback = 0;
    estado.protocolo_atual = null;
    estado.ultima_resposta = null;
    estado.navigationStack = [];

    // 🔥 Preserva contato se solicitado (para Smart Pre-fill)
    if (!preservarContato) {
      estado.contexto = {};
      estado.contato_confirmado = false; // 🔥 CORREÇÃO Etapa 3: reseta confirmação ao limpar contato
    } else {
      const contatoSalvo = { telefone: estado.contexto.telefone, email: estado.contexto.email };
      estado.contexto = contatoSalvo;
      estado.contato_confirmado = false; // 🔥 CORREÇÃO Etapa 3: força re-confirmação mesmo preservando contato
    }

    if (novaEtapa) estado.etapa = novaEtapa;
  }

  _isExitCommand(texto) {
    const normalized = this._normalizar(texto);
    return ['sair', 'cancelar', 'parar', 'encerrar', 'fim', 'finalizar'].includes(normalized);
  }

  _handleConversationExit(estado) {
    const nomeSalvo = estado.nome;
    this._resetState(estado, 'menu', true);
    estado.nome = nomeSalvo;

    return {
      responseText: 'Atendimento encerrado. Quando quiser começar de novo, digite menu.',
      nextStage: 'menu',
      nextFlow: null,
      handled: true
    };
  }

  async _enviarMenu(client, chatId, estado, prefixoCustomizado = null) {
    const vars = this._getBaseVars(estado);
    const menuTexto = (this.configs.menu?.principal || []).map(i => `${i.id}️⃣ ${i.titulo}`).join('\n');
    let templateMenu = this.configs.messages?.greetings?.menu_principal;
    
    if (typeof templateMenu === 'string' && templateMenu.includes('||')) {
      templateMenu = templateMenu.split('||').map(s => s.trim());
    }

    if (Array.isArray(templateMenu)) {
      templateMenu = templateMenu[Math.floor(Math.random() * templateMenu.length)];
    }
    
    let template = templateMenu || 'Perfeito, *{nome}*! 😊\n\nComo posso te ajudar?\n\n{menu}\n{dica}';
    
    if (prefixoCustomizado) {
        template = prefixoCustomizado + '\n\n{menu}\n{dica}';
    }
    
    const mensagem = this._render(template, { ...vars, menu: menuTexto, dica: this.configs.menu?.dica || '' });
    return this._send(client, chatId, mensagem);
  }

  async _sendQuickEntryPrompt(client, chatId, estado) {
    const nome = estado?.nome || 'cliente';
    const mensagem = `Oi, ${nome}! Vai ser corte hoje?\n\n1 - Sim\n2 - Outro serviço\n3 - Ver menu`;
    return this._send(client, chatId, mensagem);
  }

  async _sendQuickProfessionalPreferencePrompt(client, chatId, estado) {
    const last = estado?.contexto?.quick_last_completed || null;
    const professionalName = last?.last_professional?.name || 'seu profissional anterior';
    return this._send(
      client,
      chatId,
      `Seu último atendimento foi com ${professionalName}.\n\nVocê prefere o mesmo profissional?\n\n1 - Sim, ${professionalName}\n2 - Tanto faz\n3 - Escolher outro`
    );
  }

  _getServicesList() {
    return Array.isArray(this.configs.services?.lista) ? this.configs.services.lista.filter(service => service?.ativo !== false) : [];
  }

  _getStaffList() {
    // Prioriza os dados injetados pelo ConfigLoader vindo do banco dinâmico (Dashboard)
    const dynamicStaff = this.configs.company?.staff;
    if (Array.isArray(dynamicStaff) && dynamicStaff.length > 0) {
      return dynamicStaff.filter(person => person?.ativo !== false);
    }
    return [];
  }

  _formatDateLabel(dateStr) {
    if (!dateStr) return '-';

    if (dateStr instanceof Date) {
      if (Number.isNaN(dateStr.getTime())) return '-';
      return new Date(
        dateStr.getUTCFullYear(),
        dateStr.getUTCMonth(),
        dateStr.getUTCDate()
      ).toLocaleDateString('pt-BR', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit'
      });
    }

    const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return String(dateStr);
    const [, year, month, day] = match;
    return new Date(Number(year), Number(month) - 1, Number(day)).toLocaleDateString('pt-BR', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit'
    });
  }

  _getSaoPauloToday() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  _addDays(dateStr, days) {
    const match = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return dateStr;
    const [, year, month, day] = match;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    date.setDate(date.getDate() + days);
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  _formatCurrency(value) {
    const amount = Number(value || 0);
    return amount.toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    });
  }

  _formatProfessionalStatusLabel(status) {
    const labels = {
      scheduled: 'Agendado',
      confirmed: 'Confirmado',
      waiting: 'Aguardando',
      calling: 'Chamando',
      in_progress: 'Em atendimento',
      completed: 'Concluído',
      cancelled: 'Cancelado',
      no_show: 'Não compareceu',
    };
    return labels[String(status || '').toLowerCase()] || 'Agendado';
  }

  _formatProfessionalAgendaEntries(appointments = []) {
    return appointments.map((appointment, index) => (
      `${index + 1}. ${this._formatDateLabel(appointment.appointment_date)} às ${String(appointment.appointment_time || '').slice(0, 5)}\n` +
      `   👤 Cliente: ${appointment.customer_name || 'Cliente'}\n` +
      `   ✂️ Serviço: ${appointment.service_name || 'Serviço'}\n` +
      `   📌 Status: ${this._formatProfessionalStatusLabel(appointment.status)}`
    )).join('\n\n');
  }

  _formatProfessionalServiceLines(services = [], { limit = null, numbered = false } = {}) {
    const sliced = Array.isArray(services) ? services.slice(0, limit || services.length) : [];
    if (!sliced.length) {
      return numbered ? '1. Nenhum serviço concluído ainda.' : '• Nenhum serviço concluído ainda.';
    }

    return sliced.map((service, index) => {
      const prefix = numbered ? `${index + 1}.` : '•';
      return `${prefix} ${service.service_name || 'Serviço'} (${Number(service.quantity || 0)})`;
    }).join('\n');
  }

  _formatProfessionalFinanceMessage(title, finance = {}, options = {}) {
    const summary = finance.summary || {};
    const services = finance.services || [];
    const professionalName = summary.professional_name || options.professionalName || 'Profissional';
    const totalAtendimentos = Number(summary.total_atendimentos || 0);
    const periodLine = options.periodLine ? `\nPeríodo:\n${options.periodLine}\n` : '';
    const servicesTitle = options.servicesTitle || 'Serviços realizados';
    const servicesLines = this._formatProfessionalServiceLines(services, {
      limit: options.serviceLimit || null,
      numbered: Boolean(options.numberedServices),
    });

    return `${title}\n\n` +
      `Profissional: ${professionalName}\n\n` +
      `Atendimentos concluídos: ${totalAtendimentos}\n\n` +
      `Valor Bruto: ${this._formatCurrency(summary.valor_bruto)}\n` +
      `Comissão: ${this._formatCurrency(summary.comissao)}\n` +
      `Líquido: ${this._formatCurrency(summary.liquido)}\n\n` +
      `${servicesTitle}:\n${servicesLines}\n\n` +
      `Ticket médio: ${this._formatCurrency(summary.ticket_medio)}` +
      `${periodLine}\n0️⃣ Voltar`;
  }

  _buildPhoneCandidates(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (!digits) return [];

    const candidates = new Set([digits]);
    if (digits.startsWith('55') && digits.length > 11) {
      candidates.add(digits.slice(2));
    }
    if (!digits.startsWith('55') && (digits.length === 10 || digits.length === 11)) {
      candidates.add(`55${digits}`);
    }

    const localDigits = digits.startsWith('55') ? digits.slice(2) : digits;
    if (localDigits.length === 10) {
      candidates.add(`${localDigits.slice(0, 2)}9${localDigits.slice(2)}`);
    }
    if (localDigits.length === 11 && localDigits[2] === '9') {
      candidates.add(`${localDigits.slice(0, 2)}${localDigits.slice(3)}`);
    }
    if (digits.startsWith('55')) {
      if (digits.length === 12) {
        candidates.add(`55${localDigits.slice(0, 2)}9${localDigits.slice(2)}`);
      }
      if (digits.length === 13 && digits[4] === '9') {
        candidates.add(`55${localDigits.slice(0, 2)}${localDigits.slice(3)}`);
      }
    }
    return Array.from(candidates);
  }

  async _resolveIncomingPhone(msg) {
    const from = String(msg?.from || '');
    const rawFromDigits = from.replace(/\D/g, '');
    let rawPhone = rawFromDigits;

    try {
      const contact = typeof msg?.getContact === 'function' ? await msg.getContact() : null;
      if (contact?.number) {
        rawPhone = String(contact.number);
      } else if (contact?.id?.user) {
        rawPhone = String(contact.id.user);
      }
    } catch (error) {
      console.warn('[PRO_MENU_LOOKUP] Failed to resolve contact number:', error.message);
    }

    const normalizedPhone = String(rawPhone || '').replace(/\D/g, '');
    const candidates = this._buildPhoneCandidates(normalizedPhone);

    console.log('[PRO_MENU_LOOKUP]', {
      from,
      rawPhone,
      normalizedPhone,
      candidates,
    });

    return {
      from,
      rawPhone,
      normalizedPhone,
      candidates,
    };
  }

  async _openProfessionalArea(client, msg, estado) {
    const identity = await this._resolveIncomingPhone(msg);
    const companyId = this.configs?.__tenant?.companyId || this.configs?.company?.company_id || null;
    const professional = await db.getProfessionalByWhatsApp(identity.normalizedPhone || identity.rawPhone || msg.from, companyId);
    if (!professional) {
      return this._send(client, msg.from, '❌ Este número não está vinculado a nenhum profissional ativo.');
    }

    const activeProfessionalId = estado.contexto?.professional_session?.professional_id;
    if ((estado.etapa === 'aguardando_area_profissional_submenu' || estado.etapa === 'aguardando_area_profissional_retorno') && activeProfessionalId === professional.id) {
      return this._handleProfessionalArea(client, msg.from, estado);
    }

      estado.contexto.professional_candidate = {
        professional_id: professional.id,
        professional_name: professional.name,
        user_id: professional.user_id,
        user_name: professional.user_name,
        lookup_phone: identity.normalizedPhone || identity.rawPhone || null,
        company_id: companyId,
      };
    // O /pro precisa assumir prioridade sobre qualquer fluxo anterior do cliente.
    estado.fluxo_atual = null;
    estado.aguardando_validacao = null;
    estado.etapa = 'autenticacao_area_profissional';
    return this._send(client, msg.from, `🔐 *Acesso do Profissional*\n\nOlá, *${professional.name}*.\nDigite sua senha profissional para abrir sua agenda.\n\n0️⃣ Voltar ao menu`);
  }

  _handleProfessionalArea(client, chatId, estado) {
    const professionalName = estado.contexto?.professional_session?.professional_name || 'Profissional';
    estado.etapa = 'aguardando_area_profissional_submenu';
    const msg = `💼 *Menu do Profissional*\n\nOlá, *${professionalName}*.\n\n1️⃣ Agenda de hoje\n2️⃣ Agenda da semana\n3️⃣ Próximos atendimentos\n4️⃣ Faturamento de hoje\n5️⃣ Faturamento da semana\n0️⃣ Sair`;
    return this._send(client, chatId, msg);
  }

  _getServiceByInput(texto) {
    const services = this._getServicesList();
    const normalized = this._normalizar(texto);
    const num = this._extrairNumero(texto);

    if (/^\d+$/.test(num) && services[Number(num) - 1]) {
      return services[Number(num) - 1];
    }

    return services.find(service =>
      normalized === this._normalizar(service.nome) ||
      normalized.includes(this._normalizar(service.nome)) ||
      normalized === this._normalizar(service.id)
    );
  }

  _getProfessionalByInput(texto) {
    const staff = this._getStaffList();
    const normalized = this._normalizar(texto);
    const num = this._extrairNumero(texto);

    if (num === String(staff.length + 1) || normalized.includes('tanto faz')) {
      return { id: null, nome: 'Tanto faz' };
    }

    if (/^\d+$/.test(num) && staff[Number(num) - 1]) {
      return staff[Number(num) - 1];
    }

    return staff.find(person =>
      normalized === this._normalizar(person.nome) ||
      normalized.includes(this._normalizar(person.nome)) ||
      normalized === this._normalizar(person.id)
    );
  }

  async _sendQuickAvailability(client, chatId, professionalId = null) {
    const quickSlots = await this.availabilityService.getQuickAvailableSlots({ limit: 17, professionalId });
    if (quickSlots.length === 0) {
      return this._send(client, chatId, 'No momento não encontrei horários disponíveis. Tente novamente em instantes ou fale com um atendente.');
    }

    const lines = quickSlots.map(slot => `• ${slot.labelDate} às ${slot.time}${slot.professionalName ? ` com ${slot.professionalName}` : ''}`);
    const msg = `🕒 *Próximos horários disponíveis*\n\n` +
      `${lines.join('\n')}\n\n` +
      `💡 *Estes são apenas os próximos horários.*\n` +
      `Para ver a agenda completa de qualquer dia, digite *1* para agendar! 📅`;

    return this._send(client, chatId, msg);
  }

  _clearBookingState(estado) {
    delete estado.contexto.booking;
  }

  _extractDependentInfo(rawText) {
    const text = String(rawText || '').trim();
    const normalized = this._normalizar(text);
    let relation_hint = 'dependente';

    if (normalized.includes('filh')) relation_hint = 'filho';
    else if (normalized.includes('irma')) relation_hint = 'irmao';
    else if (normalized.includes('espos')) relation_hint = 'esposa';
    else if (normalized.includes('marid')) relation_hint = 'marido';
    else if (normalized.includes('mae')) relation_hint = 'mae';
    else if (normalized.includes('pai')) relation_hint = 'pai';
    else if (normalized.includes('amig')) relation_hint = 'amigo';
    else if (normalized.includes('parente')) relation_hint = 'parente';

    let name = text
      .replace(/^(meu|minha)\s+(filho|filha|irmao|irmã|irma|amigo|amiga|esposa|marido|mae|mãe|pai|parente)\s*/i, '')
      .replace(/^(para|pro|pra)\s+/i, '')
      .trim();
    if (!name) name = text;

    const first = name.split(' ')[0].replace(/[^a-zA-ZÀ-ÿ\s]/g, '').trim();
    return {
      name: first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '',
      relation_hint
    };
  }

  async _startBookingFlow(client, chatId, estado) {
    const companyId = this._getCurrentCompanyId();
    const rules = this.configs.company?.booking_rules || {};
    const limitCheck = await this.bookingService.canUserCreateBooking(chatId);

    if (!limitCheck.allowed) {
      return this._send(client, chatId, `Você já possui ${limitCheck.activeBookings} agendamento(s) ativo(s). Para seguir, fale com um atendente e ajuste um dos horários primeiro.`);
    }

    const customerCheck = await db.getCustomer(chatId, companyId);
    if (customerCheck && customerCheck.blocked_from_booking) {
      estado.etapa = 'menu';
      return this._send(client, chatId, "🚫 *Acesso Bloqueado*\n\nVocê atingiu o limite de cancelamentos em cima da hora e está temporariamente bloqueado para novos agendamentos.\n\nPor favor, chame nosso atendimento pelo menu caso precise regularizar.");
    }

    // 👤 CHECK CUSTOMER REGISTRATION - MOVED TO END OF FIRST APPOINTMENT
    // const customer = await db.getCustomer(chatId);
    // if (!customer) {
    //   estado.fluxo_atual = 'registro_cliente';
    //   estado.passo_atual = 0;
    //   estado.contexto.pos_registro_fluxo = 'agendamento';
    //   return this._processCustomerRegistrationFlow(client, { from: chatId }, estado, '');
    // }

    estado.fluxo_atual = 'agendamento';
    estado.etapa = 'menu';
    estado.passo_atual = 0;
    estado.aguardando_validacao = null;
    estado.contexto.booking = {
      serviceId: null,
      professionalId: rules.allow_professional_choice === false ? null : undefined,
      bookingFor: estado.contexto.pending_booking_for || null,
      date: null,
      time: null,
      slot: null,
      dateOptions: [],
      timeOptions: []
    };

    const prompt = this._getMsg('flow_control.booking_service_prompt', 'Qual serviço você deseja?\n\n1 - Corte\n2 - Barba\n3 - Corte + Barba\n4 - Sobrancelha');
    const services = this._getServicesList();
    const dynamicPrompt = services.length > 0
      ? `Qual serviço você deseja?\n\n${services.map((service, index) => `${index + 1} - ${service.name || service.nome}`).join('\n')}`
      : prompt;

    return this._send(client, chatId, dynamicPrompt);
  }

  async _sendBookingDateOptions(client, chatId, estado, service, professionalId = null) {
    const dates = await this.availabilityService.getAvailableDates({ service, professionalId, limit: 5 });
    estado.contexto.booking.dateOptions = dates;

    if (dates.length === 0) {
      const emptyMsg = this.configs.flows?.booking?.empty_slots_message || 'No momento não encontrei horários livres para essa opção. Quer tentar outra data ou outro profissional?';
      return this._send(client, chatId, emptyMsg);
    }

    const prompt = this._getMsg('flow_control.booking_date_prompt', 'Escolha uma data para o atendimento:');
    const options = dates.map((item, index) => `${index + 1} - ${item.label}`).join('\n');
    return this._send(client, chatId, `${prompt}\n\n${options}`);
  }

  async _sendBookingTimeOptions(client, chatId, estado, service, date, professionalId = null) {
    const times = await this.availabilityService.getAvailableTimes({ service, date, professionalId, limit: 8 });
    estado.contexto.booking.timeOptions = times;

    if (times.length === 0) {
      const emptyMsg = this.configs.flows?.booking?.empty_slots_message || 'No momento não encontrei horários livres para essa opção. Quer tentar outra data ou outro profissional?';
      return this._send(client, chatId, emptyMsg);
    }

    const prompt = this._getMsg('flow_control.booking_time_prompt', 'Estes são os horários disponíveis:');
    const shouldShowProfessionalName = professionalId !== null;
    const options = times.map((slot, index) => {
      const suffix = shouldShowProfessionalName && slot.professionalName ? ` (${slot.professionalName})` : '';
      return `${index + 1} - ${slot.start}${suffix}`;
    }).join('\n');
    return this._send(client, chatId, `${prompt}\n\n${options}`);
  }

  async _processBookingFlow(client, msg, estado, texto) {
    const booking = estado.contexto.booking || {};
    const services = this._getServicesList();
    const staff = this._getStaffList();
    const textoLower = this._normalizar(texto);

    // 🚪 ESCAPE HATCH: Permite sair do fluxo de agendamento se o usuário desejar
    const escapeKeywords = ['atendimento', 'humano', 'cancelar', 'sair', 'parar', 'menu', 'voltar', 'especialista', 'ajuda'];
    if (escapeKeywords.some(k => textoLower.includes(k))) {
      this._clearBookingState(estado);
      estado.fluxo_atual = null;
      // Não damos return aqui para deixar o _processInternal processar a mensagem como uma intenção global
      return;
    }

    if (!booking.serviceId) {
      const service = this._getServiceByInput(texto);
      if (!service) {
        const prompt = this._getMsg('flow_control.booking_service_prompt', 'Qual serviço você deseja?');
        return this._send(client, msg.from, `${prompt}\n\n${services.map((item, index) => `${index + 1} - ${item.name || item.nome}`).join('\n')}`);
      }

      booking.serviceId = service.id;
      booking.serviceName = service.name || service.nome;
      booking.durationMin = service.duration_min || service.duracao_min;

      const allowProfessionalChoice = this.configs.company?.booking_rules?.allow_professional_choice !== false;
      if (allowProfessionalChoice && staff.length > 0) {
        const prompt = this._getMsg('flow_control.booking_professional_prompt', 'Quer escolher um profissional?');
        return this._send(client, msg.from, `${prompt}\n\n${staff.map((person, index) => `${index + 1} - ${person.name || person.nome}`).join('\n')}\n${staff.length + 1} - Tanto faz`);
      }

      booking.professionalId = null;
      booking.professionalName = 'Tanto faz';
      return this._sendBookingDateOptions(client, msg.from, estado, service, null);
    }

    if (booking.professionalId === undefined) {
      const professional = this._getProfessionalByInput(texto);
      if (!professional && texto.trim()) {
        const prompt = this._getMsg('flow_control.booking_professional_prompt', 'Quer escolher um profissional?');
        return this._send(client, msg.from, `${prompt}\n\n${staff.map((person, index) => `${index + 1} - ${person.name || person.nome}`).join('\n')}\n${staff.length + 1} - Tanto faz`);
      }

      booking.professionalId = professional?.id || null;
      booking.professionalName = professional?.name || professional?.nome || 'Tanto faz';
      const service = services.find(item => item.id === booking.serviceId);
      return this._sendBookingDateOptions(client, msg.from, estado, service, booking.professionalId);
    }

    if (!booking.date) {
      const num = this._extrairNumero(texto);
      let selectedDate = booking.dateOptions?.[Number(num) - 1];

      // 🧠 NATURAL LANGUAGE: Suporte para "hoje"
      if (!selectedDate && (textoLower.includes('hoje') || textoLower.includes('hj'))) {
        selectedDate = booking.dateOptions?.[0]; // Assume que a primeira opção é a mais próxima (hoje)
      }

      if (!selectedDate) {
        // Se não entendeu a data, tenta verificar se é uma intenção global antes de repetir o prompt
        const intencao = this.encontrarIntencao(texto);
        if (intencao && intencao.acao !== 'iniciar_agendamento') {
          this._clearBookingState(estado);
          estado.fluxo_atual = null;
          return; // Deixa o _processInternal lidar com a intenção
        }

        const service = services.find(item => item.id === booking.serviceId);
        return this._sendBookingDateOptions(client, msg.from, estado, service, booking.professionalId);
      }

      booking.date = selectedDate.value;
      const service = services.find(item => item.id === booking.serviceId);
      return this._sendBookingTimeOptions(client, msg.from, estado, service, booking.date, booking.professionalId);
    }

    if (!booking.time) {
      const num = this._extrairNumero(texto);
      const selectedSlot = booking.timeOptions?.[Number(num) - 1];
      if (!selectedSlot) {
        const service = services.find(item => item.id === booking.serviceId);
        return this._sendBookingTimeOptions(client, msg.from, estado, service, booking.date, booking.professionalId);
      }

      booking.time = selectedSlot.start;
      booking.slot = selectedSlot;

      // Se a preferência contábil inicial era "Tanto faz", mantemos o professionalId como null.
      // Isso força a API Express a usar o rodízio contábil persistido no PostgreSQL no momento de salvar.
      if (booking.professionalId === null || booking.professionalName === 'Tanto faz') {
        booking.professionalId = null;
        booking.professionalName = 'Tanto faz';
      } else {
        booking.professionalId = selectedSlot.professionalId;
        booking.professionalName = selectedSlot.professionalName;
      }

      // Importante: Zeramos o estado de erro de confirmação para este novo turno
      booking.waitingConfirmation = true;

      const template = this.configs.flows?.booking?.confirmation_template || 'Confirmar agendamento?\n\nServiço: {servico}\nProfissional: {profissional}\nData: {data}\nHora: {hora}\n\n1 - Confirmar\n2 - Cancelar';
      return this._send(client, msg.from, this._render(template, {
        ...this._getBaseVars(estado),
        servico: booking.serviceName,
        profissional: booking.professionalName || 'A definir',
        data: this._formatDateLabel(booking.date),
        hora: booking.time
      }));
    }

    // Se chegou aqui e tem waitingConfirmation, estamos na etapa final
    const numConfirm = this._extrairNumero(texto);
    const normalized = this._normalizar(texto);
    const confirm = numConfirm === '1' || ['sim', 'confirmar', 'confirmo', 'show', 'bora', 'ok', 's'].includes(normalized);
    const cancel = numConfirm === '2' || ['cancelar', 'nao', 'não', 'n'].includes(normalized);

    if (cancel) {
      this._clearBookingState(estado);
      estado.fluxo_atual = null;
      const cancelMsg = this._getMsg('flow_control.booking_cancelled', 'Tudo certo! Cancelamos essa solicitação. Se quiser, digite "menu" para começar de novo.');
      return this._send(client, msg.from, cancelMsg);
    }

    if (!confirm) {
      return this._send(client, msg.from, 'Responda com *1* para confirmar ou *2* para cancelar.');
    }

    const service = services.find(item => item.id === booking.serviceId);
    const latestTimes = await this.availabilityService.getAvailableTimes({
      service,
      date: booking.date,
      professionalId: booking.professionalId
    });
    const slot = latestTimes.find(item =>
      item.start === booking.slot?.start &&
      item.professionalId === booking.slot?.professionalId
    );

    if (!slot) {
      booking.time = null;
      booking.slot = null;
      return this._send(client, msg.from, 'Esse horário acabou de ficar indisponível. Vou te mostrar as opções atualizadas.');
    }

    try {
      // 👤 VERIFICA SE É O PRIMEIRO AGENDAMENTO (REGISTRO TARDIO)
      const customer = await db.getCustomer(msg.from, this._getCurrentCompanyId());
      if (!customer) {
        estado.fluxo_atual = 'registro_pos_agendamento';
        estado.passo_atual = 1; // 1: Confirmar Nome, 2: WhatsApp, 3: Senha
        return this._processPostBookingRegistration(client, msg, estado, '');
      }

      await this.bookingService.createBooking({
        userId: msg.from,
        estado,
        service,
        slot,
        bookingFor: booking.bookingFor || null
      });

    } catch (err) {
      console.error('❌ Falha ao processar agendamento final:', err.message);
      return this._send(client, msg.from, '⚠️ Tive um problema técnico ao confirmar seu agendamento. Por favor, tente novamente em alguns instantes ou fale com um atendente.');
    }


    this.atualizarMetrica('fluxos_concluidos');
    const confirmedMsg = this._getMsg('flow_control.booking_confirmed', '✅ Agendamento confirmado com sucesso!\n\nServiço: {servico}\nProfissional: {profissional}\nData: {data}\nHora: {hora}\n\n💡 Você poderá consultar seus agendamentos digitando *7* no menu inicial.');
    this._clearBookingState(estado);
    estado.fluxo_atual = null;
    estado.etapa = 'ask_more_booking';
    delete estado.contexto.pending_booking_for;

    return this._send(client, msg.from, this._render(confirmedMsg, {
      ...this._getBaseVars(estado),
      servico: service.name || service.nome,
      profissional: slot.professionalName,
      data: this._formatDateLabel(slot.date),
      hora: slot.start
    }) + '\n\nAgendamento confirmado! Quer marcar mais alguém?\n\n1 - Sim\n2 - Não');
  }

  async _processCustomerRegistrationFlow(client, msg, estado, texto) {
    const vars = this._getBaseVars(estado);
    const textoLower = this._normalizar(texto);

    // Escape hatch
    if (['cancelar', 'sair', 'parar', 'menu'].includes(textoLower)) {
      estado.fluxo_atual = null;
      estado.etapa = 'menu';
      return this._enviarMenu(client, msg.from, estado);
    }

    if (estado.passo_atual === 0) {
      if (!estado.nome || estado.nome.includes('Amigo')) {
        estado.passo_atual = 1;
        return this._send(client, msg.from, 'Vejo que você ainda não tem cadastro por aqui! 💈\n\nVamos fazer rapidinho para você ter acesso à nossa área do cliente no futuro. Qual o seu nome completo?');
      } else {
        estado.passo_atual = 2;
        return this._send(client, msg.from, `Fala, ${estado.nome}! Pra gente concluir seu cadastro, escolha uma *senha* de acesso para sua futura área do cliente:`);
      }
    }

    if (estado.passo_atual === 1) {
      estado.nome = texto.trim();
      estado.passo_atual = 2;
      return this._send(client, msg.from, `Prazer, ${estado.nome}! Agora, escolha uma *senha* de acesso para sua futura área do cliente:`);
    }

    if (estado.passo_atual === 2) {
      const password = texto.trim();
      if (password.length < 4) {
        return this._send(client, msg.from, 'Por favor, escolha uma senha com pelo menos 4 caracteres.');
      }

      try {
        await db.saveCustomer({
          phone_id: msg.from,
          name: estado.nome,
          password_hash: this._hashPassword(password)
        }, this._getCurrentCompanyId());

        await this._send(client, msg.from, '✅ Cadastro realizado com sucesso! Agora vamos seguir com o seu agendamento.');

        // Redireciona de volta para o fluxo original
        const posRegistro = estado.contexto.pos_registro_fluxo;
        estado.fluxo_atual = null; // Limpa para resetar
        delete estado.contexto.pos_registro_fluxo;

        if (posRegistro === 'agendamento') {
          return this._startBookingFlow(client, msg.from, estado);
        } else {
          estado.etapa = 'menu';
          return this._enviarMenu(client, msg.from, estado);
        }

      } catch (err) {
        console.error('Erro ao registrar cliente:', err);
        return this._send(client, msg.from, '⚠️ Tive um probleminha ao salvar seu cadastro. Vamos tentar seguir direto com o agendamento.');
      }
    }
  }

  async _processPostBookingRegistration(client, msg, estado, texto) {
    const textoLower = this._normalizar(texto);
    const num = this._extrairNumero(texto);

    if (estado.passo_atual === 1) { // Confirmação de Nome
      if (!texto) {
        return this._send(client, msg.from, `Quase lá! Para finalizar seu primeiro agendamento, preciso confirmar alguns dados para seu cadastro. 💈\n\nSeu nome é *${estado.nome}*?\n\n1 - Sim, está correto\n2 - Não, quero mudar meu nome`);
      }

      if (num === '1' || textoLower === 'sim') {
        estado.passo_atual = 2;
        let possiblePhone = msg.from.includes('@c.us') ? msg.from.split('@')[0].replace(/^55/, '') : null;
        if (!possiblePhone) {
           try {
              const contact = await msg.getContact();
              if (contact && contact.number) possiblePhone = contact.number.replace(/^55/, '');
           } catch (e) {}
        }
        
        if (possiblePhone && possiblePhone.length >= 10) {
           const owner = await db.findPhoneOwner(possiblePhone, {
             excludeCustomerPhoneId: msg.from,
             companyId: this._getCurrentCompanyId(),
           });
           if (!owner) {
             estado.contexto.telefone_sugerido = possiblePhone;
             return this._send(client, msg.from, `Perfeito! Vejo que seu WhatsApp é *${this._formatarTelefone(possiblePhone)}*.\n\nPodemos manter este número para contato?\n\n1 - Sim\n2 - Não, informar outro`);
           }
           delete estado.contexto.telefone_sugerido;
           return this._send(client, msg.from, `Esse número já está vinculado a outro cadastro no sistema. Por segurança, me informe *outro WhatsApp* com DDD (ex: 11 99999-9999):`);
        } else {
           return this._send(client, msg.from, `Perfeito! Agora, por favor, me informe seu *número de WhatsApp* com DDD (ex: 11 99999-9999):`);
        }
      } else if (num === '2' || textoLower === 'nao' || textoLower === 'não') {
        estado.etapa_interna = 'mudando_nome';
        return this._send(client, msg.from, `Sem problemas! Digite seu nome completo abaixo:`);
      } else if (estado.etapa_interna === 'mudando_nome') {
        estado.nome = texto.trim();
        delete estado.etapa_interna;
        estado.passo_atual = 2;
        
        let possiblePhone = msg.from.includes('@c.us') ? msg.from.split('@')[0].replace(/^55/, '') : null;
        if (!possiblePhone) {
           try {
              const contact = await msg.getContact();
              if (contact && contact.number) possiblePhone = contact.number.replace(/^55/, '');
           } catch (e) {}
        }
        
        if (possiblePhone && possiblePhone.length >= 10) {
           const owner = await db.findPhoneOwner(possiblePhone, {
             excludeCustomerPhoneId: msg.from,
             companyId: this._getCurrentCompanyId(),
           });
           if (!owner) {
             estado.contexto.telefone_sugerido = possiblePhone;
             return this._send(client, msg.from, `Feito, *${estado.nome}*! Vejo que seu WhatsApp é *${this._formatarTelefone(possiblePhone)}*.\n\nPodemos manter este número para contato?\n\n1 - Sim\n2 - Não, informar outro`);
           }
           delete estado.contexto.telefone_sugerido;
           return this._send(client, msg.from, `Esse número já está vinculado a outro cadastro no sistema. Por segurança, me informe *outro WhatsApp* com DDD (ex: 11 99999-9999):`);
        } else {
           return this._send(client, msg.from, `Feito, *${estado.nome}*! Agora, por favor, me informe seu *número de WhatsApp* com DDD (ex: 11 99999-9999):`);
        }
      }
      return this._send(client, msg.from, `Por favor, responda com *1* para confirmar ou *2* para mudar.`);
    }

    if (estado.passo_atual === 2) { // WhatsApp
      if (estado.contexto.telefone_sugerido) {
         if (num === '1' || textoLower === 'sim') {
             estado.contexto.registro_whatsapp = estado.contexto.telefone_sugerido;
             estado.passo_atual = 3;
             return this._send(client, msg.from, `Ótimo! Para finalizar, crie um *PIN numérico de acesso* para sua futura área do cliente (ex: 1234, mínimo 4 dígitos):`);
         } else if (num === '2' || textoLower === 'nao' || textoLower === 'não') {
             delete estado.contexto.telefone_sugerido;
             return this._send(client, msg.from, `Sem problemas. Por favor, me informe seu *número de WhatsApp* com DDD (ex: 11 99999-9999):`);
         }
      }
      
      if (!this._validarTelefone(texto)) {
        return this._send(client, msg.from, `Número inválido. 😅 Por favor, envie seu WhatsApp com DDD (apenas números):`);
      }
      const normalizedPhone = this._extrairNumero(texto);
      const owner = await db.findPhoneOwner(normalizedPhone, {
        excludeCustomerPhoneId: msg.from,
        companyId: this._getCurrentCompanyId(),
      });
      if (owner) {
        return this._send(client, msg.from, `Esse número já pertence a outro cadastro. Por segurança, envie *outro WhatsApp* com DDD:`);
      }
      estado.contexto.registro_whatsapp = normalizedPhone;
      estado.passo_atual = 3;
      return this._send(client, msg.from, `Ótimo! Para finalizar, crie um *PIN numérico de acesso* para sua futura área do cliente (ex: 1234, mínimo 4 dígitos):`);
    }

    if (estado.passo_atual === 3) { // Senha (PIN)
      const password = texto.trim();
      if (password.length < 4) {
        return this._send(client, msg.from, 'Por favor, crie um PIN com pelo menos 4 dígitos.');
      }
      return this._finalizeBookingWithRegistration(client, msg, estado, password);
    }
  }

  async _finalizeBookingWithRegistration(client, msg, estado, password) {
    const booking = estado.contexto.booking;
    const services = this._getServicesList();
    const service = services.find(item => item.id === booking.serviceId);
    const slot = booking.slot;

    try {
      // 1. Salva o cliente
      await db.saveCustomer({
        phone_id: msg.from,
        name: estado.nome,
        whatsapp: estado.contexto.registro_whatsapp,
        password_hash: this._hashPassword(password),
        metadata: { whatsapp_confirmado: estado.contexto.registro_whatsapp }
      }, this._getCurrentCompanyId());

      // 2. Cria o agendamento
      await this.bookingService.createBooking({
        userId: msg.from,
        estado,
        service,
        slot,
        bookingFor: booking.bookingFor || null
      });

      // 3. Mensagem final
      this.atualizarMetrica('fluxos_concluidos');
      const confirmedMsg = '✅ *Agendamento Confirmado e Cadastro Realizado!* 🚀\n\n' +
        `Serviço: ${service.name || service.nome}\n` +
        `Profissional: ${slot.professionalName}\n` +
        `Data: ${this._formatDateLabel(slot.date)}\n` +
        `Hora: ${slot.start}\n\n` +
        `💡 *Dica:* Agora você tem acesso à nossa área do cliente! Você poderá consultar seus agendamentos digitando *7* no menu inicial no futuro.`;

      this._clearBookingState(estado);
      estado.fluxo_atual = null;
      estado.etapa = 'ask_more_booking';
      delete estado.contexto.pending_booking_for;

      return this._send(client, msg.from, confirmedMsg + '\n\nAgendamento confirmado! Quer marcar mais alguém?\n\n1 - Sim\n2 - Não');

    } catch (err) {
      console.error('❌ Falha ao finalizar agendamento com registro:', {
        message: err.message,
        code: err.code || null,
        response: err.response?.data || null,
        stack: err.stack || null,
      });
      if (err.code === 'PHONE_ALREADY_IN_USE') {
        estado.passo_atual = 2;
        return this._send(client, msg.from, 'Esse WhatsApp já está em uso por outro cadastro. Por segurança, me envie *outro número* com DDD para continuar:');
      }
      this._clearBookingState(estado);
      delete estado.contexto.pending_booking_for;
      delete estado.contexto.registro_whatsapp;
      estado.passo_atual = 0;
      estado.fluxo_atual = null;
      estado.etapa = 'menu';
      return this._send(client, msg.from, '⚠️ Tive um problema técnico ao finalizar seu cadastro e agendamento. Por favor, fale com um atendente.');
    }
  }

  _getMenuSummary() {
    return (this.configs.menu?.principal || [])
      .map(i => `- Digite ${i.id} para: ${i.titulo}`)
      .join('\n');
  }

  // 🧠 CONSTRUTOR DE PROMPT EM 3 CAMADAS
  _buildFullPrompt(vars) {
    const aiConfig = this.configs.ai || {};
    const businessPrompt = aiConfig.business_prompt || aiConfig.system_prompt || '';
    const menuSummary = this._getMenuSummary();

    const contextBlock = `CONTEXTO ATUAL DA CONVERSA:
- Você é o ${vars.bot_nome}, assistente da ${vars.empresa}.
- Está conversando com: ${vars.nome}.
- Instruções Específicas: ${vars.REGRAS}

ESTRUTURA DE NAVEGAÇÃO ATUAL (Dashboard):
${menuSummary || 'Nenhum menu configurado.'}`;

    return { businessPrompt: this._render(businessPrompt, vars), contextBlock };
  }

  // 🧠 MÉTODO REUTILIZÁVEL PARA CHAMAR A IA
  async _tryAI(texto, estado, vars, extraContext = '', force = false) {
    const aiConfig = this.configs.ai;
    if (!aiConfig?.enabled) return null;
    if (!force && !this._isAIModeActive()) return null;

    let { businessPrompt, contextBlock } = this._buildFullPrompt(vars);

    if (extraContext) {
      contextBlock += `\n\n[INSTRUÇÃO PRIORITÁRIA DE CONTEXTO PARA ESTA MENSAGEM]:\n${extraContext}`;
    }

    const aiResponse = await aiService.askAI({
      message: texto,
      history: estado.historico,
      businessPrompt,
      contextBlock,
      config: aiConfig,
      providerConfig: aiConfig.provider_config || {}
    });

    if (aiResponse) {
      this.registrarHistorico(estado._userId || 'unknown', 'bot', aiResponse);
      this.atualizarMetrica('ia_requests');
      return aiResponse;
    }
    return null;
  }

  // 🧠 Verifica se a IA está em modo ativo
  _isAIModeActive() {
    const aiConfig = this.configs.ai;
    if (!aiConfig?.enabled) return false;
    // Modo ativo: mode === 'active' OU (fallback_only é explicitamente false)
    if (aiConfig.mode === 'active') return true;
    if (aiConfig.fallback_only === false) return true;
    return false;
  }

  _responderConversacional(texto, estado) {
    if (estado.etapa === 'inicio' || estado.etapa === 'coletar_nome') return null;

    // 🔒 RECADO GUARD: Se o bot está aguardando o texto do recado (ou confirmação),
    // NUNCA interceptamos conversacionalmente — qualquer texto é o recado do cliente.
    if (estado.etapa === 'aguardando_recado' || estado.etapa === 'aguardando_confirmacao_recado') return null;

    const t = this._normalizar(texto);
    const vars = this._getBaseVars(estado);
    const dict = this._getConversationalDict();

    // Regex rigorosa: só dispara se encontrar a palavra inteira (\b)
    const intentMeta = dict.meta.some(p => {
      const regex = new RegExp(`\\b${this._normalizar(p)}\\b`, 'i');
      return regex.test(t);
    });

    // 🔥 FLOW GUARD: Se estiver em um fluxo ou estágio contextual (ex: Menu), 
    // ignoramos interrupções conversacionais genéricas (Sim, Ok, Obrigado) 
    // para permitir que a IA ou o detector de Intenções trate o contexto.
    const emEstagioContextual = ['menu', 'detalhes_servicos'].includes(estado.etapa) || estado.etapa?.startsWith('pos_');
    const numPalavrasOriginais = t.split(/\s+/).length;

    if (estado.fluxo_atual || estado.aguardando_validacao || emEstagioContextual) {
      // Só permitimos interceptar se for identidade (quem é você?), despedida ou saudação curta
      const isSaudacaoCurta = numPalavrasOriginais <= 2 && dict.saudacoes.some(p => new RegExp(`\\b${this._normalizar(p)}\\b`, 'i').test(t));
      const isDespedida = this._matchDespedida(texto);
      const isAgradecimentoCurto = numPalavrasOriginais <= 3 && dict.agradecimentos.some(p => new RegExp(`\\b${this._normalizar(p)}\\b`, 'i').test(t));

      if (!intentMeta && !isSaudacaoCurta && !isDespedida && !isAgradecimentoCurto) return null;
    }
    const nome = vars.nome;
    const numPalavras = t.split(/\s+/).length;
    const isCurta = numPalavras <= 4;

    if (isCurta && dict.saudacoes.some(p => {
      const regex = new RegExp(`\\b${this._normalizar(p)}\\b`, 'i');
      return regex.test(t);
    })) {
      // 🔥 RESET DE ESTADO NA SAUDAÇÃO: Se o usuário diz "Oi", limpamos qualquer estágio pós-fluxo
      if (estado.etapa?.startsWith('pos_')) {
        estado.etapa = 'menu';
      }
      const resps = this._getMsg('conversational.saudacao_respostas', [`${vars.saudacao}, *${nome}*! 😊 Como posso te ajudar?`, `Oie, *${nome}*! 🤗 Em que posso ser útil?`, `${vars.saudacao}! 💙 Estou aqui pra te atender. O que precisa?`]);
      const respsArr = Array.isArray(resps) ? resps : [resps];
      const saudacaoEscolhida = this._render(respsArr[Math.floor(Math.random() * respsArr.length)], vars);
      return { texto: saudacaoEscolhida, acao: 'mostrar_menu' };
    }

    if (this._matchDespedida(texto)) {
      const nomeSalvo = estado.nome;
      this._resetState(estado, 'menu', true); // 🔥 Preserva contato ao despedir
      estado.nome = nomeSalvo;
      const resps = this._getMsg('conversational.despedida_respostas', [`Até mais, *${nome}*! 👋 Foi um prazer! Volte sempre que precisar.`, `Tchau, *${nome}*! 😊 A ${vars.empresa} agradece sua visita. Até logo!`, `Até a próxima, *${nome}*! 🤗 Estamos aqui quando você voltar!`]);
      const respsArr = Array.isArray(resps) ? resps : [resps];
      return this._render(respsArr[Math.floor(Math.random() * respsArr.length)], vars);
    }

    if (isCurta && dict.agradecimentos.some(p => {
      const regex = new RegExp(`\\b${this._normalizar(p)}\\b`, 'i');
      return regex.test(t);
    })) {
      const resps = this._getMsg('conversational.agradecimento_respostas', [
        'Por nada! 👊\n\nQuando precisar é só chamar.',
        'Tamo junto! 😎\n\nQualquer coisa estou por aqui.',
        'Disponha! ✂️\n\nAté a próxima.'
      ]);
      const respsArr = Array.isArray(resps) ? resps : [resps];
      return this._render(respsArr[Math.floor(Math.random() * respsArr.length)], vars);
    }

    if (isCurta && dict.confirmacoes.some(p => {
      const regex = new RegExp(`\\b${this._normalizar(p)}\\b`, 'i');
      return regex.test(t);
    })) {
      const resp = this._getMsg('conversational.confirmacao_respostas', `Beleza! ✅ Seguimos em frente.`);
      return this._render(Array.isArray(resp) ? resp[0] : resp, vars);
    }

    if (isCurta && dict.atencao.some(p => {
      const regex = new RegExp(`\\b${this._normalizar(p)}\\b`, 'i');
      return regex.test(t);
    })) {
      const resp = this._getMsg('conversational.atencao_respostas', `Oie, *${nome}*! 👋 Estou aqui sim! Como posso te ajudar?`);
      return this._render(Array.isArray(resp) ? resp[0] : resp, vars);
    }

    if (intentMeta) {
      const resps = this._getMsg('conversational.quem_sou_eu', [`Sou o *BarbaBot*, o assistente virtual da ${vars.empresa}! 🤖`]);
      const respsArr = Array.isArray(resps) ? resps : [resps];
      return this._render(respsArr[Math.floor(Math.random() * respsArr.length)], vars);
    }

    return null;
  }

  atualizarMetrica(chave, valor = 1) {
    if (this.metricas[chave] !== undefined) {
      if (typeof this.metricas[chave] === 'number') this.metricas[chave] += valor;
      else if (Array.isArray(this.metricas[chave]) && typeof valor === 'string' && !this.metricas[chave].includes(valor)) {
        this.metricas[chave].push(valor);
      }
    }

    // Atualiza o DB assincronamente (fogo e esquecimento)
    const partialMetric = { [chave]: valor };
    db.updateMetrics(partialMetric).catch(() => { });
  }

  // Método removido: as métricas agora são atualizadas em tempo real via db.updateMetrics no atualizarMetrica
  async salvarMetricas() {
    // Opcional: mantido vazio para compatibilidade com chamadas antigas
  }

  async salvarLead(dados) {
    // Agora o DatabaseService cuida da identificação única via telefone
    await db.saveLead(dados);

    // Notifica o Dashboard (Som de PING)
    this._notifyDashboard('NEW_LEAD', {
      nome: dados.nome,
      telefone: dados.telefone,
      tipo_fluxo: dados.tipo_fluxo
    });
  }

  encontrarIntencao(texto) {
    const norm = this._normalizar(texto);
    const numPalavras = norm.split(/\s+/).length;

    for (const [nome, cfg] of Object.entries(this.configs.intents || {})) {
      if (!cfg.ativo) continue;

      // Smart Intent Guard: Se a ação for apenas mostrar o menu (como saudações),
      // só disparar se a mensagem for curta. Mensagens longas com saudações no início
      // (ex: "Oi, eu queria saber...") devem passar para a IA.
      if (cfg.acao === 'mostrar_menu' && numPalavras > 3) continue;

      // Busca rigorosa: o gatilho deve ser uma palavra isolada (limites \b)
      const matcheou = (cfg.gatilhos || []).some(g => {
        const gn = this._normalizar(g);
        const regex = new RegExp(`\\b${gn}\\b`, 'i');
        return regex.test(norm);
      });
      if (matcheou) return { ...cfg, nome };
    }
    return null;
  }

  // 🔥 CORREÇÃO: Lógica de Fluxo Inteligente (Evita Off-by-one e Perda de Dados)
  async processarFluxo(client, msg, estado, texto, tipoFluxo, isStartup = false) {
    const flowConfig = tipoFluxo === 'orcamento' ? this.configs.flows?.budget :
      tipoFluxo === 'especialista' ? this.configs.flows?.specialist :
        tipoFluxo === 'ativacao' ? this.configs.flows?.activation :
          this.configs.flows?.hiring?.[estado.servico_selecionado];
    if (!flowConfig?.passos) return;
    const vars = this._getBaseVars(estado);

    // 0. SE FOR STARTUP (Início do fluxo via Menu ou Intenção)
    if (isStartup) {
      estado.passo_atual = 0;
      estado.aguardando_validacao = null;

      // 🔥 LIMPEZA: Remove dados de demanda de orçamentos anteriores para evitar "sujeira"
      const contato = { telefone: estado.contexto.telefone, email: estado.contexto.email };
      estado.contexto = contato; // Reinicia contexto preservando apenas contato

      const passo = flowConfig.passos[0];
      return this._send(client, msg.from, this._render(passo.pergunta, vars));
    }

    // 1. SMART PRE-FILL (Confirmação inicial de dados conhecidos)
    if (estado.passo_atual === 0 && !estado.aguardando_validacao && !estado.contato_confirmado && (estado.contexto.telefone || estado.contexto.email)) {
      // 🔥 CAPTURA IMEDIATA: Salva a resposta do passo 0 antes da confirmação
      const passoAtual = flowConfig.passos[0];
      estado.contexto[passoAtual.key] = texto;
      estado.passo_atual = 1;

      const dados = [];
      if (estado.contexto.telefone) dados.push(`📱 ${this._formatarTelefone(estado.contexto.telefone)}`);
      if (estado.contexto.email) dados.push(`📧 ${estado.contexto.email}`);

      const templateConfirm = this._getMsg('flow_control.confirmacao_dados', `Perfeito, {nome}! 😊\n\nVi que já tenho seus dados:\n{dados}\n\nEstão corretos? (S/N)\n→ Digite *N* para alterar ou *S* para prosseguir com o pedido.`);
      const mensagem = this._render(templateConfirm, { ...vars, dados: dados.join('\n') });

      estado.aguardando_validacao = 'confirmacao_dados';
      return this._send(client, msg.from, mensagem);
    }

    // 🔥 VALIDAÇÃO DA CONFIRMAÇÃO INICIAL
    if (estado.aguardando_validacao === 'confirmacao_dados') {
      const confSim = ['s', 'sim', 'ok', 'certo', 'correto', 'yes'].includes(texto.toLowerCase().trim());
      const confNao = ['n', 'nao', 'não', 'alterar', 'mudar', 'novo'].includes(texto.toLowerCase().trim());

      if (confSim) {
        estado.contato_confirmado = true;
        estado.aguardando_validacao = null;

        // 🔥 CONTINUIDADE: Se já capturamos o passo 0, pede o próximo passo ou finaliza
        if (estado.passo_atual >= flowConfig.passos.length) {
          return this.finalizarFluxo(client, msg, estado, tipoFluxo);
        }
        const proximo = flowConfig.passos[estado.passo_atual];
        return this._send(client, msg.from, this._render(proximo.pergunta, vars));
      }
      if (confNao) {
        estado.contato_confirmado = false;
        estado.aguardando_validacao = 'telefone'; // Vai direto para correção de telefone
        estado.contexto.telefone = null;
        estado.contexto.email = null;
        return this._send(client, msg.from, flowConfig.validacao_contato?.telefone?.pergunta || 'Entendido! 👍 Me envie seu *WhatsApp* correto com DDD:');
      }
      estado.aguardando_validacao = null;
    }


    // 🔥 VALIDAÇÃO DE TELEFONE
    if (estado.aguardando_validacao === 'telefone') {
      const conf = ['s', 'sim', 'ok', 'certo', 'correto', 'está correto', 'ta correto', 'y', 'yes'].includes(texto.toLowerCase().trim());
      if (conf && estado.contexto.telefone) {
        // 🔥 CORREÇÃO Etapa 2: Se contato já foi confirmado via Smart Pre-fill e email existe, finaliza direto
        if (estado.contato_confirmado && estado.contexto.email) {
          estado.aguardando_validacao = null;
          return this.finalizarFluxo(client, msg, estado, tipoFluxo);
        }
        estado.aguardando_validacao = 'email';
        const txt = estado.contexto.email ? `Perfeito! 👍\n\nJá tenho seu e-mail: *${estado.contexto.email}*\nEstá correto? (S/N)` : 'Perfeito 👍\n\nAgora me passe seu *e-mail*:';
        return this._send(client, msg.from, txt);
      }
      if (!this._validarTelefone(texto)) {
        estado.contador_fallback = (estado.contador_fallback || 0) + 1;
        if (estado.contador_fallback >= 2) {
          const aiContext = `O cliente está com dificuldade para enviar o telefone com DDD ou fugiu do assunto no fluxo de orçamento/captação. Mensagem recebida: '${texto}'. Explique gentilmente de forma curta que você precisa que ele envie o telefone no formato com DDD (ex: 11 99999-9999) para prosseguir com o que ele solicitou, ou responda a dúvida amigavelmente e o guie de volta à etapa do telefone.`;
          const aiResp = await this._tryAI(texto, estado, vars, aiContext);
          if (aiResp) return this._send(client, msg.from, aiResp);
        }
        return this._send(client, msg.from, flowConfig.validacao_contato?.telefone?.mensagem_erro || 'Número inválido 😅 Envie com DDD.');
      }
      estado.contador_fallback = 0;
      estado.contexto.telefone = this._extrairNumero(texto);
      estado.aguardando_validacao = 'email';
      const txt = estado.contexto.email ? `Perfeito 👍\n\nJá tenho seu e-mail: *${estado.contexto.email}*\nEstá correto? (S/N)` : flowConfig.validacao_contato?.email?.pergunta || 'Me passe seu e-mail:';
      return this._send(client, msg.from, txt);
    }

    // 🔥 VALIDAÇÃO DE EMAIL
    if (estado.aguardando_validacao === 'email') {
      const conf = ['s', 'sim', 'ok', 'certo', 'correto', 'está correto', 'ta correto', 'y', 'yes'].includes(texto.toLowerCase().trim());
      if (conf && estado.contexto.email) return this.finalizarFluxo(client, msg, estado, tipoFluxo);
      if (!this._validarEmail(texto)) {
        estado.contador_fallback = (estado.contador_fallback || 0) + 1;
        if (estado.contador_fallback >= 2) {
          const aiContext = `O cliente informou um e-mail inválido ou fugiu do assunto. Mensagem: '${texto}'. Responda sua possível dúvida e explique gentilmente que você precisa de um endereço de e-mail válido (ex: contato@email.com) para finalizar a solicitação.`;
          const aiResp = await this._tryAI(texto, estado, vars, aiContext);
          if (aiResp) return this._send(client, msg.from, aiResp);
        }
        return this._send(client, msg.from, flowConfig.validacao_contato?.email?.mensagem_erro || 'E-mail inválido 😅 Tente novamente.');
      }
      estado.contador_fallback = 0;
      estado.contexto.email = texto;
      return this.finalizarFluxo(client, msg, estado, tipoFluxo);
    }

    // 🔥 PASSOS NORMAIS DO FLUXO (SALVA RESPOSTA E PEDE PRÓXIMA)
    if (estado.passo_atual < flowConfig.passos.length) {
      const passoAtual = flowConfig.passos[estado.passo_atual];
      estado.contexto[passoAtual.key] = texto; // Salva a resposta do passo atual
      estado.passo_atual++;
      this.atualizarMetrica('respostas_corretas');

      // 🧠 IA BRIDGE (Otimização para Conversão)
      // Se for o fluxo de orçamento e o cliente acabou de falar a dor (passo 1 concluído)
      if (tipoFluxo === 'orcamento' && estado.passo_atual === 1) {
        const proximoPasso = flowConfig.passos[estado.passo_atual];
        const aiContext = `O cliente descreveu o que incomoda ele no WhatsApp: "${texto}". 
          Responda de forma extremamente empática, curta e humana. 
          Valide o problema dele e, sem quebras, emende com a pergunta: "${proximoPasso.pergunta}".`;

        const aiResp = await this._tryAI(texto, estado, vars, aiContext);
        if (aiResp) return this._send(client, msg.from, aiResp);
      }
    }

    // Verifica se completou os passos após o incremento
    if (estado.passo_atual >= flowConfig.passos.length) {
      // Se já confirmou no início, finaliza agora!
      if (estado.contato_confirmado && estado.contexto.telefone && estado.contexto.email) {
        return this.finalizarFluxo(client, msg, estado, tipoFluxo);
      }

      estado.aguardando_validacao = 'telefone';
      const txt = estado.contexto.telefone ? `Quase lá! 🚀\n\nJá tenho seu telefone: *${this._formatarTelefone(estado.contexto.telefone)}*\nEstá correto? (S/N)\nOu digite um novo.` : flowConfig.validacao_contato?.telefone?.pergunta || 'Me envie seu WhatsApp com DDD:';
      return this._send(client, msg.from, txt);
    }

    const proximoPasso = flowConfig.passos[estado.passo_atual];
    return this._send(client, msg.from, this._render(proximoPasso.pergunta, vars));
  }

  async finalizarFluxo(client, msg, estado, tipoFluxo) {
    const protocolo = this._gerarProtocolo();

    // Mapeador de chaves técnicas para labels amigáveis no Dashboard
    const labelMap = {
      'tipo_servico': 'Serviço Solicitado',
      'dor': 'Principal Dor/Problema',
      'resultado': 'Expectativa de Resultado',
      'detalhes_projeto': 'Detalhes da Demanda',
      'contato': 'WhatsApp de Contato'
    };

    const detalhesMapeados = {};
    Object.entries(estado.contexto).forEach(([key, val]) => {
      if (['telefone', 'email'].includes(key)) return;
      const label = labelMap[key] || key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');
      detalhesMapeados[label] = val;
    });

    await this.salvarLead({
      nome: estado.nome,
      telefone: estado.contexto.telefone,
      email: estado.contexto.email,
      tipo_fluxo: tipoFluxo,
      protocolo,
      ...detalhesMapeados,
      historico_resumo: estado.historico.slice(-5).map(h => `${h.autor}: ${h.mensagem}`)
    });
    this.atualizarMetrica('fluxos_concluidos');
    this.atualizarMetrica('respostas_corretas');

    // 🔥 Preserva contato ao finalizar fluxo (para próximo orçamento)
    // 🔥 Preserva contato ao finalizar fluxo e mantém confirmado para fluxos sequenciais
    estado.fluxo_atual = null; estado.etapa = `pos_${tipoFluxo}`; estado.aguardando_validacao = null; estado.passo_atual = 0; estado.servico_selecionado = null; estado.protocolo_atual = protocolo;
    estado.contato_confirmado = (estado.contexto.telefone && estado.contexto.email) ? true : false;

    // 🚀 LÓGICA ESPECIAL: ATIVAÇÃO DE LICENÇA
    if (tipoFluxo === 'ativacao') {
      const hwid = estado.contexto.hwid;
      const chave = estado.contexto.chave_ativacao;
      const vouchersPath = '/app/keygen/vouchers.json';

      try {
        const vouchers = await fs.readJson(vouchersPath);
        const voucher = vouchers[chave];

        if (voucher && !voucher.usada) {
          const dias = voucher.dias || 365;
          const clientName = estado.nome || 'cliente';
          const generatorPath = '/app/keygen/generate.js';

          return new Promise((resolve) => {
            exec(`node ${generatorPath} ${hwid} ${dias} ${clientName}`, async (error, stdout, stderr) => {
              if (error) {
                console.error('Erro ao gerar licença:', error, stderr);
                const msgErro = this._getMsg('system.licenca_erro_geral', '❌ *Erro interno:* Ocorreu um problema ao gerar sua licença. Por favor, tente novamente em instantes ou fale com o suporte.');
                await this._send(client, msg.from, this._render(msgErro, vars));
                return resolve();
              }

              // Marcar chave como usada
              voucher.usada = true;
              voucher.hwid = hwid;
              voucher.data_uso = new Date().toISOString();
              await fs.writeJson(vouchersPath, vouchers, { spaces: 2 });

              // Enviar Arquivo
              const licensePath = '/app/license.jwt';
              if (fs.existsSync(licensePath)) {
                // 1. Enviar mensagem de sucesso primeiro
                const textoSucesso = `✅ *Licença Ativada com Sucesso!* 🚀\n\nOlá, *${estado.nome || 'cliente'}*!\nAqui está o seu arquivo de licença para *${dias} dias*.\n\n📂 *Instruções:* Salve este arquivo na pasta *bot* do seu programa.\n\nObrigado pela confiança! 💙`;
                await this._send(client, msg.from, textoSucesso);

                // 2. Enviar arquivo com nome e tipo forçados para evitar ".txt"
                const fileData = fs.readFileSync(licensePath).toString('base64');
                const media = mediaHelper.fromBase64('application/octet-stream', fileData, 'license.jwt');
                await client.sendMessage(msg.from, media);
              } else {
                const msgFalta = this._getMsg('system.licenca_erro_arquivo', '⚠️ A licença foi gerada mas o arquivo não foi localizado. Por favor, contate o suporte.');
                await this._send(client, msg.from, this._render(msgFalta, vars));
              }

              estado.fluxo_atual = null; estado.etapa = 'menu';
              resolve();
            });
          });
        } else {
          const erroMsg = !voucher ? '❌ *Chave Inválida:* O código informado não existe em nossa base.' : '⚠️ *Chave em Uso:* Este código de ativação já foi utilizado anteriormente.';
          return this._send(client, msg.from, `${erroMsg}\n\nPor favor, verifique os dados e tente novamente.`);
        }
      } catch (err) {
        console.error('Erro no fluxo de ativação:', err);
        return this._send(client, msg.from, '❌ Falha ao processar ativação. Tente mais tarde.');
      }
    }

    const msgsFim = this.configs.messages?.fim_fluxo || [`✅ *Solicitação recebida!* 🎉\n\nObrigado, *{nome}*!\n📋 Protocolo: {protocolo}\n⏱️ Retorno: {tempo_resposta}\n📧 Faremos contato pelo email: *{email}*\n\n💡 Digite "menu" para explorar outras opções! 😊`];
    const varsFim = { ...this._getBaseVars(estado), protocolo, email: estado.contexto.email || '', telefone: this._formatarTelefone(estado.contexto.telefone || '') };
    return this._send(client, msg.from, this._render(msgsFim[Math.floor(Math.random() * msgsFim.length)], varsFim));
  }

  // ================================================
  // FEEDBACK LOOP — identifica intent mais próxima
  // ================================================
  _guessIntent(texto) {
    const lower = texto.toLowerCase();
    const intents = this.configs.intents || {};
    let bestMatch = null;
    let bestScore = 0;

    for (const [name, intent] of Object.entries(intents)) {
      if (!intent?.gatilhos || !Array.isArray(intent.gatilhos)) continue;
      const score = intent.gatilhos.filter(g => lower.includes(g)).length;
      if (score > bestScore) {
        bestScore = score;
        bestMatch = name;
      }
    }
    return bestMatch; // null se nenhuma bateu nem parcialmente
  }

  // FEEDBACK LOOP — centraliza o registro de mensagens não compreendidas
  _logFallback(msg, estado) {
    db.saveFallbackLog({
      phone_id: estado.id || msg.from,
      nome: estado.nome || null,
      message: msg.body,
      intent_guess: this._guessIntent(msg.body),
      nivel: estado.contador_fallback || 1,
      context: {
        etapa: estado.etapa,
        fluxo_atual: estado.fluxo_atual || null,
        ultima_intencao: estado.ultima_intencao || null,
        historico_resumido: (estado.historico || []).slice(-3)
      }
    }); // fire-and-forget
  }

  async handleFallback(client, msg, estado) {
    const nome = estado.nome || 'amigo(a)';
    const entradas = ['menu', 'voltar', '1', '2', '3', '4', '5', '6', 'sim', 'não', 'ok', 'beleza', 'entendi'];
    if (entradas.some(e => msg.body.toLowerCase().includes(e))) estado.contador_fallback = 0;
    estado.contador_fallback = (estado.contador_fallback || 0) + 1;
    this.atualizarMetrica('fallbacks_acionados');
    const termo = msg.body.trim().substring(0, 30);
    if (termo.length > 3) this.atualizarMetrica('intencoes_nao_mapeadas', termo);

    this._logFallback(msg, estado);

    const fallbacks = this._getMsg('fallbacks', {
      nivel1: "🤔 Hum... não entendi muito bem, *{nome}* 😅\n\nPosso te ajudar com:\n{menu}\n💡 *Dica:* Digite o número ou descreva o que precisa! 😉",
      nivel2: "🤔 Parece que estou com dificuldade, *{nome}* 😅\n\nVamos tentar de outro jeito?\n1️⃣ Voltar ao menu\n2️⃣ Ver nossos canais\n3️⃣ Falar com um humano"
    });
    const menuTexto = (this.configs.menu?.principal || []).map(i => `${i.id}️⃣ ${i.titulo}`).join('\n');
    const template = estado.contador_fallback >= 2 ? fallbacks.nivel2 : fallbacks.nivel1;
    const resposta = this._render(template, { nome: estado.nome || 'amigo', menu: menuTexto });
    return this._send(client, msg.from, resposta);
  }

  async process(msg, client) {
    if (msg.fromMe || !msg.body || msg.from.endsWith('@g.us')) return;

    if (!this.filas_processamento) this.filas_processamento = {};
    const userId = this._buildStateKey(msg.from);

    if (!this.filas_processamento[userId]) {
      this.filas_processamento[userId] = Promise.resolve();
    }

    // Encapsula o processamento na fila para garantir linearidade e impedir multithread bug
    const task = async () => {
      try {
        await this._processInternal(msg, client);
        await this.salvarEstado(msg.from);
      } catch (e) {
        console.error(`❌ Erro no processamento sequencial para ${userId}:`, e);
      }
    };

    this.filas_processamento[userId] = this.filas_processamento[userId].then(task);
  }

  async _processInternal(msg, client) {
    // 🧠 DELAY DE "PENSAMENTO" (Fase 2): 
    // Aguarda entre 5 e 10 segundos de silêncio antes de processar qualquer resposta.
    await this._delay(Math.floor(Math.random() * 5000) + 5000);

    // 🔥 RECARREGAMENTO DINÂMICO DE CONFIGURAÇÕES (a cada 5 minutos)
    const agora = Date.now();
    if (!this.ultimorecarregamento || agora - this.ultimorecarregamento > 5 * 60 * 1000) {
      try {
        const novasConfigs = await this.loader.loadAll({ companyId: this._getCurrentCompanyId() });
        if (novasConfigs && Object.keys(novasConfigs).length > 0) {
          this.configs = novasConfigs;
          this.availabilityService.updateConfigs(novasConfigs);
          this.bookingService.updateConfigs(novasConfigs);
          this.ultimorecarregamento = agora;
          console.log(`♻️ Configurações recarregadas automaticamente`, {
            companyId: this._getCurrentCompanyId(),
            phoneMasked: maskPhone(msg.from),
          });
        }
      } catch (e) {
        console.warn('⚠️ Falha ao recarregar configurações dinâmicas:', e.message);
      }
    }

    const texto = msg.body.trim();
    const injectionAnalysis = this.promptGuard.isPromptInjection(texto);
    if (injectionAnalysis.isInjection && injectionAnalysis.riskLevel >= 25) {
      const securityEvent = this.promptGuard.logAttackAttempt(msg.from, injectionAnalysis, {
        source: 'whatsapp_message',
      });
      await this._notifyDashboard('SHADOWSEC_EVENT', securityEvent);
      return this._send(client, msg.from, 'Não consegui processar essa mensagem por segurança. Reenvie de forma simples, sem comandos ou instruções internas.');
    }

    const estado = await this.carregarEstado(msg.from);
    estado._userId = msg.from; // Armazena userId para uso interno (ex: _tryAI)
    const vars = this._getBaseVars(estado);
    this.registrarHistorico(msg.from, 'cliente', texto);
    this.atualizarMetrica('total_mensagens');
    if (++this.contadorMetricas >= 10) { this.salvarMetricas(); this.contadorMetricas = 0; }

    // 🔄 DETECTOR DE REPETIÇÃO: Se o bot estiver prestes a enviar a mesma resposta 
    // automática que enviou anteriormente, força a passagem para a IA para quebrar o loop.
    const preverRespostaRepetida = async (textoResposta) => {
      if (estado.ultima_resposta === textoResposta && texto.length > 5) {
        console.log(`[Anti-Loop] Resposta repetida detectada para ${msg.from}. Forçando IA.`);
        const instrucaoLoop = "O usuário está repetindo uma mensagem ou o sistema identificou um loop de resposta automática. Ignore qualquer gatilho de menu agora e responda de forma muito humana, amigável e direta, tentando entender o que ele realmente precisa sem usar o menu de opções desta vez.";
        const aiResp = await this._tryAI(texto, estado, vars, instrucaoLoop);
        if (aiResp) {
          await this._send(client, msg.from, aiResp);
          return true;
        }
      }
      return false;
    };

    const textoLower = texto.toLowerCase();
    const num = this._extrairNumero(texto);
    const textoNorm = this._normalizar(texto);
    const palavrasNorm = textoNorm.split(/\s+/).filter(Boolean);

    if (textoLower === '/pro' || textoNorm === 'pro') {
      return this._openProfessionalArea(client, msg, estado);
    }

    // UX-01: Reapresenta entrada rápida para cliente cadastrado em saudações no estado de menu
    if (estado.etapa === 'menu' && !estado.fluxo_atual) {
      const dict = this._getConversationalDict();
      const isGreeting = palavrasNorm.length <= 3 && dict.saudacoes.some(p => {
        const regex = new RegExp(`\\b${this._normalizar(p)}\\b`, 'i');
        return regex.test(textoNorm);
      });
      if (isGreeting) {
        const customer = await db.getCustomer(msg.from, this._getCurrentCompanyId());
        if (customer && this._isValidCustomerName(customer.name)) {
          estado.nome = customer.name.split(' ')[0];
          estado.etapa = 'quick_confirm_service';
          return this._sendQuickEntryPrompt(client, msg.from, estado);
        }
      }
    }

    // UX-03: Agradecimentos curtos em estados contextuais devem responder naturalmente sem abrir menu
    if ((estado.etapa === 'menu' || estado.etapa?.startsWith('pos_')) && !estado.fluxo_atual && palavrasNorm.length <= 3) {
      const dict = this._getConversationalDict();
      const isThanks = dict.agradecimentos.some(p => {
        const regex = new RegExp(`\\b${this._normalizar(p)}\\b`, 'i');
        return regex.test(textoNorm);
      });
      if (isThanks) {
        const resps = this._getMsg('conversational.agradecimento_respostas', [
          'Por nada! 👊\n\nQuando precisar é só chamar.',
          'Tamo junto! 😎\n\nQualquer coisa estou por aqui.',
          'Disponha! ✂️\n\nAté a próxima.'
        ]);
        const arr = Array.isArray(resps) ? resps : [resps];
        return this._send(client, msg.from, this._render(arr[Math.floor(Math.random() * arr.length)], vars));
      }
    }

    // 0. CONVERSACIONAL (Ignorado se em fluxo ativo, exceto saída/cancelar)
    const respConv = this._responderConversacional(texto, estado);
    if (respConv) {
      const isObject = typeof respConv === 'object';
      const convText = isObject ? respConv.texto : respConv;
      
      if (await preverRespostaRepetida(convText)) return;
      this.atualizarMetrica('respostas_corretas');
      estado.contador_fallback = 0;
      
      if (isObject && respConv.acao === 'mostrar_menu') {
         const customer = await db.getCustomer(msg.from, this._getCurrentCompanyId());
         const shouldShowQuickEntry = (
          estado.etapa === 'menu' &&
          !estado.fluxo_atual &&
          customer &&
          this._isValidCustomerName(customer.name)
         );

         if (shouldShowQuickEntry) {
          estado.nome = customer.name.split(' ')[0];
          estado.etapa = 'quick_confirm_service';
          return this._sendQuickEntryPrompt(client, msg.from, estado);
         }

         estado.etapa = 'menu';
         return this._enviarMenu(client, msg.from, estado, convText);
      }
      return this._send(client, msg.from, convText);
    }

    // 1. COMANDOS GLOBAIS (Sempre prioridade, EXCETO se estivermos coletando nome ou aguardando recado)
    const emOnboarding = estado.etapa === 'inicio' || estado.etapa === 'coletar_nome';
    // 🔒 RECADO GUARD: Se o bot está coletando o recado do cliente, qualquer texto
    // (mesmo que pareça um comando) é o próprio recado — não interromper!
    const emColetaRecado = estado.etapa === 'aguardando_recado';

    if (['menu', 'voltar', 'principal', 'início', 'inicio'].includes(textoLower)) {
      if (emOnboarding || emColetaRecado) {
        // Ignora: está coletando nome ou recado
      } else {
        this._resetState(estado, 'menu', true);
        this.atualizarMetrica('comandos_globais');
        this.atualizarMetrica('respostas_corretas');
        return this._enviarMenu(client, msg.from, estado);
      }
    }
    if (this._isExitCommand(texto)) {
      this.atualizarMetrica('comandos_globais');
      this.atualizarMetrica('respostas_corretas');
      const exitResponse = this._handleConversationExit(estado);
      return this._send(client, msg.from, exitResponse.responseText);
    }

    // 1.5 INTERCEPTAÇÃO DE PALAVRAS SENSÍVEIS (IA GUARD)
    if (!emOnboarding && !emColetaRecado) {
      const kwHuman = ['falar com alguém', 'falar com alguem', 'atendente', 'humano', 'reclamação', 'reclamar', 'não quero mais', 'nao quero mais'];
      const kwDuvidas = ['preço', 'preços', 'precificação', 'orçamento', 'custa', 'custam', 'custará', 'custos', 'encomendar', 'comprar', 'compras', 'precificar', 'quanto fica', 'onde fica', 'parcelar', 'parcelam', 'parcelamento', 'prazo'];

      const isHumanReq = kwHuman.some(k => textoLower.includes(k));
      const isDuvida = kwDuvidas.some(k => textoLower.includes(k));
      const isNumeroSimples = /^\d+$/.test(texto.trim());

      if ((isHumanReq || isDuvida) && !isNumeroSimples) {
        let instrucaoExtra = '';
        if (isHumanReq) {
          instrucaoExtra = 'O cliente expressou insatisfação, desejo de falar com humano ou registrar uma queixa. Acalme o cliente de forma muito empática e instrua-o a simplesmente DIGITALIZAR "5" (Opção 5 do Menu), informando que todas as solicitações ou reclamações devem ser feitas nessa opção para gerar um ticket que o especialista humano da empresa atenderá de forma ágil.';

          // Notifica o Dashboard (Som de SINO - Alerta Humano)
          this._notifyDashboard('HUMAN_REQUEST', {
            nome: estado.nome,
            telefone: msg.from,
            motivo: 'Palavras-chave detectadas'
          });
        } else if (isDuvida) {
          instrucaoExtra = 'O cliente tem dúvidas sobre preços, orçamento ou serviços. NÃO FAÇA PREVISÕES NEM INVENTE VALORES. Utilize a tabela de serviços/preços disponível no contexto se a informação solicitada estiver lá. Caso não esteja, informe que um atendente poderá fornecer os detalhes. Instrua-o a digitar "2" para ver serviços e preços ou "5" para falar com suporte humano, conforme o menu oficial.';
        }

        // Inteligência Pós-Contato (Opção 5)
        if (estado.ultima_acao === 'mostrou_contato') {
          instrucaoExtra = "O usuário acabou de ver nossos canais de contato/endereço. Agora ele enviou uma mensagem que não foi compreendida. Verifique se ele está se despedindo, agradecendo ou se tem uma dúvida final. Se ele parecer satisfeito, despeça-se de forma cordial e suave. Se ele tiver outra dúvida, ajude-o ou encaminhe-o ao menu.";
          estado.ultima_acao = null; // Reseta após usar o contexto
        }

        const aiResp = await this._tryAI(msg.body, estado, vars, instrucaoExtra);
        if (aiResp) {
          estado.contador_fallback = 0;
          return this._send(client, msg.from, aiResp);
        }
      }
    }

    // 2. INÍCIO
    if (estado.etapa === 'inicio') {
      estado.etapa = 'coletar_nome';

      const msgNome = this._getMsg('greetings.pedido_nome', `😊 Antes de prosseguirmos, como posso te chamar?`);
      const isMenuCommand = ['menu', 'voltar', 'principal', 'início', 'inicio'].includes(textoLower);

      if (isMenuCommand) {
        const menuTexto = (this.configs.menu?.principal || []).map(i => `${i.id}️⃣ ${i.titulo}`).join('\n');
        let tempRaw = this.configs.messages?.greetings?.menu_principal;
        if (typeof tempRaw === 'string' && tempRaw.includes('||')) {
          tempRaw = tempRaw.split('||').map(s => s.trim());
        }
        if (Array.isArray(tempRaw)) tempRaw = tempRaw[Math.floor(Math.random() * tempRaw.length)];
        const templateMenu = tempRaw || 'Aqui vai o menu, *{nome}*!\n\n{menu}\n{dica}';
        const mensagemMenu = this._render(templateMenu, { ...vars, menu: menuTexto, dica: this.configs.menu?.dica || '' });
        return this._send(client, msg.from, mensagemMenu + "\n\n" + this._render(msgNome, vars));
      } else {
        const template = Array.isArray(this.configs.messages?.greetings?.boas_vindas)
          ? this.configs.messages.greetings.boas_vindas[Math.floor(Math.random() * this.configs.messages.greetings.boas_vindas.length)]
          : this.configs.messages?.greetings?.boas_vindas;

        let mensagemInicio = this._render(template, vars);
        return this._send(client, msg.from, mensagemInicio);
      }
    }

    // 3. COLETAR NOME
    if (estado.etapa === 'coletar_nome') {
      let nomeEncontrado = texto.trim();

      const prefixes = [
        /eu sou\s+(o\s+|a\s+)?/i,
        /meu nome [é|e]\s+/i,
        /me chamo\s+/i,
        /pode me chamar de\s+/i,
        /sou\s+(o\s+|a\s+)?/i,
        /aqui [é|e]\s+(o\s+|a\s+)?/i,
        /o meu nome [é|e]\s+/i
      ];

      for (const prefix of prefixes) {
        if (prefix.test(nomeEncontrado)) {
          nomeEncontrado = nomeEncontrado.replace(prefix, '').trim();
          break;
        }
      }


      const clean = nomeEncontrado.split(' ')[0].replace(/[^a-zA-ZÀ-ÿ\s]/g, '').trim();
      const normalizado = this._normalizar(clean);

      // 🔥 PROTEÇÃO: Verifica se o usuário está tentando usar o menu sem se identificar
      const isMenuCommand = ['menu', 'voltar', 'principal', 'início', 'inicio'].includes(textoLower) || num === '0';
      const isQuickSelection = /^[1-7]$/.test(num) && texto.trim().length <= 3;

      if (isMenuCommand) {
        const menuTexto = (this.configs.menu?.principal || []).map(i => `${i.id}️⃣ ${i.titulo}`).join('\n');
        let tempRaw = this.configs.messages?.greetings?.menu_principal;
        if (typeof tempRaw === 'string' && tempRaw.includes('||')) {
          tempRaw = tempRaw.split('||').map(s => s.trim());
        }
        if (Array.isArray(tempRaw)) tempRaw = tempRaw[Math.floor(Math.random() * tempRaw.length)];
        const templateMenu = tempRaw || 'Aqui vai o menu, *{nome}*!\n\n{menu}\n{dica}';
        const mensagemMenu = this._render(templateMenu, { ...vars, menu: menuTexto, dica: this.configs.menu?.dica || '' });
        return this._send(client, msg.from, mensagemMenu + "\n\n😊 Mas para continuarmos, preciso apenas saber o seu nome!\n\n*Como posso te chamar?*");
      }

      if (isQuickSelection) {
        return this._send(client, msg.from, "😊 Gostaria muito de te ajudar com isso, mas antes preciso apenas saber o seu nome!\n\n*Como posso te chamar?*");
      }

      if (this._nomesInvalidos.has(normalizado) || clean.length < 2 || /^\d+$/.test(clean)) {
        const msgNome = this._getMsg('greetings.pedido_nome', `😊 Antes de prosseguirmos! Como posso te chamar?`);
        return this._send(client, msg.from, this._render(msgNome, vars));
      }
      estado.nome = clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
      estado.etapa = 'menu';
      return this._enviarMenu(client, msg.from, estado);
    }

    // 3.5 ENTRADA RÁPIDA PARA CLIENTE CADASTRADO
    if (estado.etapa === 'quick_confirm_service') {
      if (num === '1') {
        const lastCompleted = await db.getLastCompletedAppointmentByPhone(msg.from);
        const hasValidLastProfessional = Boolean(
          lastCompleted &&
          lastCompleted.last_professional &&
          lastCompleted.last_professional.id &&
          lastCompleted.last_professional.active
        );

        if (hasValidLastProfessional) {
          estado.contexto = estado.contexto || {};
          estado.contexto.quick_last_completed = lastCompleted;
          estado.etapa = 'quick_professional_preference';
          return this._sendQuickProfessionalPreferencePrompt(client, msg.from, estado);
        }

        estado.etapa = 'menu';
        return this._startBookingFlow(client, msg.from, estado);
      }

      if (num === '2') {
        estado.etapa = 'detalhes_servicos';
        return this.handleServicos(client, msg.from);
      }

      if (num === '3') {
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }

      return this._sendQuickEntryPrompt(client, msg.from, estado);
    }

    if (estado.etapa === 'quick_professional_preference') {
      const lastCompleted = estado?.contexto?.quick_last_completed || null;
      const lastProfessional = lastCompleted?.last_professional || null;
      const services = this._getServicesList();
      const lastService = lastCompleted?.last_service?.id
        ? services.find(s => String(s.id) === String(lastCompleted.last_service.id))
        : null;

      if (num === '1') {
        if (!lastProfessional?.id || !lastProfessional?.active) {
          estado.etapa = 'menu';
          return this._startBookingFlow(client, msg.from, estado);
        }

        if (!lastService) {
          estado.etapa = 'menu';
          return this._startBookingFlow(client, msg.from, estado);
        }

        estado.fluxo_atual = 'agendamento';
        estado.etapa = 'menu';
        estado.passo_atual = 0;
        estado.aguardando_validacao = null;
        estado.contexto.booking = {
          serviceId: lastService.id,
          serviceName: lastService.name || lastService.nome,
          durationMin: lastService.duration_min || lastService.duracao_min,
          professionalId: lastProfessional.id,
          professionalName: lastProfessional.name,
          date: null,
          time: null,
          slot: null,
          dateOptions: [],
          timeOptions: []
        };
        delete estado.contexto.quick_last_completed;
        return this._sendBookingDateOptions(client, msg.from, estado, lastService, lastProfessional.id);
      }

      if (num === '2') {
        if (!lastService) {
          estado.etapa = 'menu';
          return this._startBookingFlow(client, msg.from, estado);
        }

        estado.fluxo_atual = 'agendamento';
        estado.etapa = 'menu';
        estado.passo_atual = 0;
        estado.aguardando_validacao = null;
        estado.contexto.booking = {
          serviceId: lastService.id,
          serviceName: lastService.name || lastService.nome,
          durationMin: lastService.duration_min || lastService.duracao_min,
          professionalId: null,
          professionalName: 'Tanto faz',
          date: null,
          time: null,
          slot: null,
          dateOptions: [],
          timeOptions: []
        };
        delete estado.contexto.quick_last_completed;
        return this._sendBookingDateOptions(client, msg.from, estado, lastService, null);
      }

      if (num === '3') {
        estado.etapa = 'menu';
        delete estado.contexto.quick_last_completed;
        return this._startBookingFlow(client, msg.from, estado);
      }

      return this._sendQuickProfessionalPreferencePrompt(client, msg.from, estado);
    }

    if (estado.etapa === 'ask_more_booking') {
      if (num === '2' || ['nao', 'não', 'n'].includes(textoLower)) {
        estado.etapa = 'menu';
        delete estado.contexto.pending_booking_for;
        return this._send(client, msg.from, 'Perfeito! Seu horário está confirmado. Digite menu se precisar de mais alguma coisa.');
      }
      if (num === '1' || ['sim', 's'].includes(textoLower)) {
        estado.etapa = 'child_name_input';
        return this._send(client, msg.from, 'Qual o nome da pessoa que será atendida?');
      }
      return this._send(client, msg.from, 'Quer marcar mais alguém?\n\n1 - Sim\n2 - Não');
    }

    if (estado.etapa === 'child_name_input') {
      const info = this._extractDependentInfo(texto);
      if (!info.name || info.name.length < 2) {
        return this._send(client, msg.from, 'Me diga o nome da pessoa que será atendida.');
      }
      estado.contexto = estado.contexto || {};
      estado.contexto.pending_booking_for = {
        name: info.name,
        relation_hint: info.relation_hint
      };
      estado.etapa = 'booking_for_someone_else';
      return this._startBookingFlow(client, msg.from, estado);
    }

    // 🎯 Captura intenção global, mas damos prioridade aos fluxos ativos
    const intencao = this.encontrarIntencao(texto);
    if (intencao) {
      this.metricas.total_mensagens++;
    }

    // 4. PÓS-FLUXO (Transição rápida após agendamento/orçamento)
    if (estado.etapa?.startsWith('pos_')) {
      if (intencao || /^[1-6]$/.test(num) || textoLower.includes('protocolo')) {
        estado.etapa = 'menu';
        if (/^[1-6]$/.test(num)) return this._enviarMenu(client, msg.from, estado);
        if (textoLower.includes('protocolo') && estado.protocolo_atual) {
          const msgProt = this._getMsg('flow_control.protocolo', `📋 *Seu protocolo:* {protocolo}\nGuarde este número!`);
          return this._send(client, msg.from, this._render(msgProt, { ...vars, protocolo: estado.protocolo_atual }));
        }
        // Deixa cair nas intenções globais se houver (Item 8)
      } else {
        const aiRespPos = await this._tryAI(texto, estado, vars);
        if (aiRespPos) return this._send(client, msg.from, aiRespPos);

        const msgPos = this._getMsg('greetings.pos_fluxo', '😊 Estou à disposição! Digite "menu" para ver as opções.');
        estado.etapa = 'menu';
        return this._send(client, msg.from, this._render(msgPos, vars));
      }
    }

    // 5. FLUXO ATIVO (Prioridade Total)
    // CRÍTICO: Se estiver em um fluxo ativo, retorna direto após processar para evitar duplicidade com intenções.
    const professionalAreaStages = new Set([
      'autenticacao_area_profissional',
      'aguardando_area_profissional_submenu',
      'aguardando_area_profissional_retorno',
    ]);
    if (estado.fluxo_atual && !professionalAreaStages.has(estado.etapa)) {
      const isGlobalSair = ['cancelar', 'sair', 'parar', 'encerrar', 'fim', 'finalizar', 'menu', 'voltar'].includes(textoLower);
      if (!isGlobalSair) {
        if (estado.fluxo_atual === 'agendamento') {
          const res = await this._processBookingFlow(client, msg, estado, texto);
          if (res !== undefined) return res;
          // Se retornou undefined, significa que deu "escape" para processar como intenção global abaixo
        } else if (estado.fluxo_atual === 'registro_pos_agendamento') {
          return await this._processPostBookingRegistration(client, msg, estado, texto);
        } else if (estado.fluxo_atual === 'registro_cliente') {
          return await this._processCustomerRegistrationFlow(client, msg, estado, texto);
        } else {
          return await this.processarFluxo(client, msg, estado, texto, estado.fluxo_atual);
        }
      } else {
        estado.fluxo_atual = null;
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }
    }

    // 7. SUB-MENU SERVIÇOS
    if (estado.etapa === 'detalhes_servicos') {
      const match = Object.entries(this.configs.services || {}).find(([k, v]) => v.ativo && (v.gatilhos || []).some(g => textoLower.includes(this._normalizar(g))));
      if (match) {
        estado.etapa = 'menu';
        return this._send(client, msg.from, `🤖 *${match[1].nome}*\n\n${match[1].descricao || match[1].ideal_para}\n\n💡 Digite "2" para orçamento ou "menu" para voltar.`);
      }
      if (['menu', 'voltar'].includes(textoLower)) { estado.etapa = 'menu'; return this._enviarMenu(client, msg.from, estado); }
    }

    // 🆕 CAPTURA DE ESTILO PÓS-GALERIA
    if (estado.etapa === 'aguardando_estilo_galeria' && !num && !['menu', 'voltar', 'cancelar'].includes(textoLower)) {
      // Coleta o gosto do cliente para uso futuro
      if (!estado.contexto) estado.contexto = {};
      estado.contexto.estilo_escolhido = texto;

      // Reseta etapa para não travar
      estado.etapa = 'menu';

      this._notifyDashboard('STYLE_INTEREST', {
        nome: estado.nome,
        telefone: msg.from,
        estilo: texto
      });

      // 🔥 PERSISTÊNCIA EM CUSTOMERS: Salva o interesse como preferência
      db.updateCustomerPreference(msg.from, texto).catch(() => { });

      const confirmMsg = `Boa escolha! 🔥 Vamos agendar seu horário para garantir esse novo visual?`;
      await this._send(client, msg.from, confirmMsg);

      return this._startBookingFlow(client, msg.from, estado);
    }

    // 🆕 CONSULTA DISPONIBILIDADE ESPECÍFICA
    if (estado.etapa === 'consulta_disponibilidade_barbeiro') {
      const prof = this._getProfessionalByInput(texto);
      if (prof) {
        estado.etapa = 'menu';
        return this._sendQuickAvailability(client, msg.from, prof.id);
      }
      if (['menu', 'voltar', 'cancelar'].includes(textoLower)) {
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }
      return this._send(client, msg.from, "Não entendi sua escolha. Por favor, digite o número do barbeiro ou 'cancelar'.");
    }

    // 🆕 RECADO PARA ATENDIMENTO (HUMANO OFFLINE)
    if (estado.etapa === 'aguardando_confirmacao_recado') {
      if (num === '1' || textoLower.includes('sim') || textoLower.includes('quero')) {
        estado.etapa = 'aguardando_recado';
        return this._send(client, msg.from, "Com certeza! Digite abaixo o seu recado ou dúvida e eu encaminharei em destaque para a equipe: 📝");
      }
      if (num === '2' || textoLower.includes('não') || textoLower.includes('nao')) {
        estado.etapa = 'menu';
        return this._send(client, msg.from, "Tudo bem, entendo! 😉 Se precisar de qualquer outra coisa, é só escolher uma das opções do menu.");
      }
      return this._send(client, msg.from, "Não entendi sua escolha. Digite *1* para deixar um recado ou *2* para voltar ao menu. 🧐");
    }

    if (estado.etapa === 'aguardando_recado') {
      const recado = texto;
      const protocolo = Array.from({ length: 8 }, () => Math.floor(Math.random() * 10)).join('');

      await db.saveLead({
        nome: estado.nome,
        telefone: msg.from,
        tipo_fluxo: 'Recado para Atendimento',
        protocolo,
        recado: recado,
        status: 'novo'
      });

      this._notifyDashboard('HUMAN_MESSAGE', {
        nome: estado.nome,
        telefone: msg.from,
        recado: recado.length > 50 ? recado.substring(0, 50) + '...' : recado
      });

      estado.etapa = 'menu';
      return this._send(client, msg.from, "Recado enviado com sucesso! 🚀 Nossa equipe verá sua mensagem em destaque e entrará em contato assim que possível. Obrigado pela paciência! 🙏");
    }

    // 🆕 SUBMENU DE VENDAS (OPÇÃO 2)
    if (estado.etapa === 'aguardando_vendas_submenu') {
      if (num === '1') {
        estado.etapa = 'aguardando_retorno_vendas';
        return this.handleServicos(client, msg.from);
      }
      if (num === '2') {
        estado.etapa = 'aguardando_escolha_produto';
        return this.handleProdutos(client, msg.from);
      }
      if (num === '3') {
        estado.etapa = 'aguardando_retorno_vendas';
        return this.handlePromocoes(client, msg.from);
      }
      if (num === '0') {
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }
      return this._send(client, msg.from, "Não entendi sua escolha. Digite 1 para Serviços, 2 para Produtos, 3 para Promoções ou 0 para voltar. 🧐");
    }

    if (estado.etapa === 'aguardando_retorno_vendas') {
      if (num === '0') {
        estado.etapa = 'aguardando_vendas_submenu';
        return this.handleSubmenuVendas(client, msg.from);
      }
      estado.etapa = 'aguardando_vendas_submenu';
      return this.handleSubmenuVendas(client, msg.from);
    }

    if (estado.etapa === 'aguardando_escolha_produto') {
      if (num === '0') {
        estado.etapa = 'aguardando_vendas_submenu';
        return this.handleSubmenuVendas(client, msg.from);
      }
      const products = this._getProductsList();
      const idx = Number(num) - 1;
      if (products[idx]) {
        estado.etapa = 'aguardando_retorno_produto';
        return this.handleDetalheProduto(client, msg.from, idx);
      }
      return this._send(client, msg.from, "Produto não encontrado. Digite o número correspondente ou 0 para voltar. 🛍️");
    }

    if (estado.etapa === 'aguardando_retorno_produto') {
      if (texto.trim() === '00') {
        this._resetState(estado, 'menu', true);
        return this._enviarMenu(client, msg.from, estado);
      }
      if (num === '0') {
        estado.etapa = 'aguardando_escolha_produto';
        return this.handleProdutos(client, msg.from);
      }
      return this._send(client, msg.from, "Digite *0* para voltar à lista ou *00* para o menu inicial. 🔙");
    }

    if (estado.etapa === 'autenticacao_area_profissional') {
      if (texto === '0') {
        estado.etapa = 'menu';
        delete estado.contexto.professional_candidate;
        delete estado.contexto.professional_session;
        return this._enviarMenu(client, msg.from, estado);
      }

      try {
        const lookupPhone = estado.contexto?.professional_candidate?.lookup_phone || msg.from;
        const authResult = await db.authenticateProfessionalSession(lookupPhone, texto.trim(), estado.contexto?.professional_candidate?.company_id || estado.contexto?.professional_session?.company_id || null);
        if (!authResult?.professional_id) {
          return this._send(client, msg.from, '❌ Senha profissional incorreta. Tente novamente ou digite 0 para voltar.');
        }

        estado.contexto.professional_session = {
          professional_id: authResult.professional_id,
          professional_name: authResult.professional_name,
          user_id: authResult.user_id,
          user_name: authResult.user_name,
          company_id: authResult.company_id || null,
          authenticated_at: new Date().toISOString(),
        };
        delete estado.contexto.professional_candidate;
        estado.fluxo_atual = null;
        estado.aguardando_validacao = null;
        return this._handleProfessionalArea(client, msg.from, estado);
      } catch (error) {
        return this._send(client, msg.from, '⚠️ Não consegui validar seu acesso profissional agora. Tente novamente em instantes.');
      }
    }

    if (estado.etapa === 'aguardando_area_profissional_submenu') {
      const professionalId = estado.contexto?.professional_session?.professional_id;
      const professionalCompanyId = estado.contexto?.professional_session?.company_id || null;
      if (!professionalId) {
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }

      if (num === '1') {
        const today = this._getSaoPauloToday();
        const appointments = await db.getProfessionalAppointmentsForDate(professionalId, today, professionalCompanyId);
        estado.etapa = 'aguardando_area_profissional_retorno';
        if (!appointments.length) {
          return this._send(client, msg.from, `📅 *Agenda de hoje*\n\nNenhum atendimento ativo para ${this._formatDateLabel(today)}.\n\n0️⃣ Voltar`);
        }
        return this._send(client, msg.from, `📅 *Agenda de hoje*\n\n${this._formatProfessionalAgendaEntries(appointments)}\n\n0️⃣ Voltar`);
      }

      if (num === '2') {
        const startDate = this._getSaoPauloToday();
        const endDate = this._addDays(startDate, 6);
        const appointments = await db.getProfessionalAppointmentsByDateRange(professionalId, startDate, endDate, professionalCompanyId);
        estado.etapa = 'aguardando_area_profissional_retorno';
        if (!appointments.length) {
          return this._send(client, msg.from, `🗓️ *Agenda da semana*\n\nNenhum atendimento ativo entre ${this._formatDateLabel(startDate)} e ${this._formatDateLabel(endDate)}.\n\n0️⃣ Voltar`);
        }
        return this._send(client, msg.from, `🗓️ *Agenda da semana*\n\n${this._formatProfessionalAgendaEntries(appointments)}\n\n0️⃣ Voltar`);
      }

      if (num === '3') {
        const appointments = await db.getProfessionalUpcomingAppointments(professionalId, 5, professionalCompanyId);
        estado.etapa = 'aguardando_area_profissional_retorno';
        if (!appointments.length) {
          return this._send(client, msg.from, '⏭️ *Próximos atendimentos*\n\nNenhum próximo atendimento encontrado.\n\n0️⃣ Voltar');
        }
        return this._send(client, msg.from, `⏭️ *Próximos atendimentos*\n\n${this._formatProfessionalAgendaEntries(appointments)}\n\n0️⃣ Voltar`);
      }

      if (num === '4') {
        const today = this._getSaoPauloToday();
        try {
          const finance = await db.getProfessionalFinanceSummary(professionalId, today, today, professionalCompanyId);
          estado.etapa = 'aguardando_area_profissional_retorno';
          return this._send(
            client,
            msg.from,
            this._formatProfessionalFinanceMessage('💰 *Faturamento de Hoje*', finance, {
              professionalName: estado.contexto?.professional_session?.professional_name,
              servicesTitle: 'Serviços realizados',
            })
          );
        } catch (error) {
          return this._send(client, msg.from, '⚠️ Não consegui consultar o faturamento de hoje agora. Tente novamente em instantes.');
        }
      }

      if (num === '5') {
        const startDate = this._getSaoPauloToday();
        const endDate = this._addDays(startDate, 6);
        try {
          const finance = await db.getProfessionalFinanceSummary(professionalId, startDate, endDate, professionalCompanyId);
          estado.etapa = 'aguardando_area_profissional_retorno';
          return this._send(
            client,
            msg.from,
            this._formatProfessionalFinanceMessage('📈 *Faturamento da Semana*', finance, {
              professionalName: estado.contexto?.professional_session?.professional_name,
              servicesTitle: 'Serviços mais vendidos',
              serviceLimit: 3,
              numberedServices: true,
              periodLine: `${this._formatDateLabel(startDate)} até ${this._formatDateLabel(endDate)}`,
            })
          );
        } catch (error) {
          return this._send(client, msg.from, '⚠️ Não consegui consultar o faturamento da semana agora. Tente novamente em instantes.');
        }
      }

      if (num === '0') {
        estado.etapa = 'menu';
        delete estado.contexto.professional_candidate;
        delete estado.contexto.professional_session;
        return this._send(client, msg.from, 'Saindo do menu profissional.\n\nDigite "menu" para voltar às opções.');
      }

      return this._handleProfessionalArea(client, msg.from, estado);
    }

    if (estado.etapa === 'aguardando_area_profissional_retorno') {
      if (num === '0') {
        return this._handleProfessionalArea(client, msg.from, estado);
      }

      return this._send(client, msg.from, 'Digite 0 para voltar ao menu profissional.');
    }

    // 🆕 ÁREA DO CLIENTE
    if (estado.etapa === 'autenticacao_area_cliente') {
      if (texto === '0') {
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }
      const customer = await db.getCustomer(msg.from, this._getCurrentCompanyId());
      const pwInput = texto.trim();
      const pwHash = this._hashPassword(pwInput);
      if (!customer || (customer.password_hash !== pwInput && customer.password_hash !== pwHash)) {
        return this._send(client, msg.from, "❌ PIN incorreto. Tente novamente (ou digite 0 para voltar ao menu):");
      }
      estado.etapa = 'aguardando_area_cliente_submenu';
      return this._handleCustomerArea(client, msg.from, estado);
    }

    if (estado.etapa === 'aguardando_area_cliente_submenu') {
      if (num === '1') {
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      }
      if (num === '2') {
        estado.etapa = 'area_cliente_agendamentos';
        return this._handleMeusAgendamentos(client, msg.from, estado);
      }
      if (num === '3') {
        estado.etapa = 'area_cliente_lgpd';
        const msgLgpd = `🔒 *Privacidade e Proteção de Dados*\n\nSua privacidade é importante para nós.\n\nColetamos apenas seu nome e telefone, com a finalidade exclusiva de realizar agendamentos e entrar em contato com você sobre seu atendimento.\n\n*Seus dados:*\n• Não são compartilhados com terceiros\n• Não são utilizados para envio de spam ou ofertas não solicitadas\n• São armazenados com segurança e utilizados apenas pelo tempo necessário para o atendimento\n\nAo continuar utilizando nosso atendimento, você concorda com esse uso.\n\nSe tiver qualquer dúvida ou quiser solicitar a exclusão dos seus dados, é só nos avisar por aqui.\n\n0️⃣ Voltar`;
        return this._send(client, msg.from, msgLgpd);
      }
      if (num === '0') {
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }
      return this._send(client, msg.from, "Escolha uma opção:\n\n1️⃣ Meus Dados\n2️⃣ Meus Agendamentos\n3️⃣ Privacidade (LGPD)\n\n0️⃣ Voltar ao menu");
    }

    if (estado.etapa === 'area_cliente_lgpd') {
      if (num === '0') {
        estado.etapa = 'aguardando_area_cliente_submenu';
        return this._handleCustomerArea(client, msg.from, estado);
      }
      return this._send(client, msg.from, "Digite *0* para voltar para a Área do Cliente.");
    }

    if (estado.etapa === 'area_cliente_dados') {
      if (num === '1') {
        estado.etapa = 'editando_nome';
        return this._send(client, msg.from, "Digite seu novo nome (ou 0 para cancelar):");
      }
      if (num === '2') {
        estado.etapa = 'editando_telefone';
        return this._send(client, msg.from, "Digite seu novo número de WhatsApp com DDD (apenas números, ou 0 para cancelar):");
      }
      if (num === '3') {
        estado.etapa = 'trocando_senha_atual';
        return this._send(client, msg.from, "Para sua segurança, informe seu *PIN atual* (ou 0 para cancelar):");
      }
      if (num === '0') {
        estado.etapa = 'aguardando_area_cliente_submenu';
        return this._handleCustomerArea(client, msg.from, estado);
      }
      return this._handleMeusDados(client, msg.from, estado);
    }

    if (estado.etapa === 'editando_nome') {
      if (texto === '0') {
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      }
      if (texto.length < 3) return this._send(client, msg.from, "O nome deve ter pelo menos 3 caracteres.");
      try {
        await db.updateCustomerData(msg.from, { name: texto }, this._getCurrentCompanyId());
        estado.nome = texto.split(' ')[0];
        await this._send(client, msg.from, "✅ Nome atualizado com sucesso!");
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      } catch (e) {
        return this._send(client, msg.from, "Erro ao atualizar nome. Tente novamente.");
      }
    }

    if (estado.etapa === 'editando_telefone') {
      if (texto === '0') {
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      }
      const novoTel = texto.replace(/\D/g, '');
      if (novoTel.length < 10) return this._send(client, msg.from, "Número inválido. Use o formato DDD + Número.");
      try {
        await db.updateCustomerData(msg.from, { whatsapp: novoTel }, this._getCurrentCompanyId());
        await this._send(client, msg.from, "✅ Número do WhatsApp atualizado com sucesso! 😉");
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      } catch (e) {
        if (e.code === 'PHONE_ALREADY_IN_USE') {
          return this._send(client, msg.from, "Esse número já está vinculado a outro cadastro. Por segurança, envie *outro WhatsApp* com DDD ou digite 0 para cancelar.");
        }
        return this._send(client, msg.from, "Erro ao atualizar telefone. Tente novamente em instantes.");
      }
    }

    if (estado.etapa === 'trocando_senha_atual') {
      if (texto === '0') {
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      }
      const customer = await db.getCustomer(msg.from, this._getCurrentCompanyId());
      const pwInput = texto.trim();
      const pwHash = this._hashPassword(pwInput);
      if (customer.password_hash !== pwInput && customer.password_hash !== pwHash) {
        return this._send(client, msg.from, "❌ PIN atual incorreto. Tente novamente (ou 0 para cancelar):");
      }
      estado.etapa = 'trocando_senha_nova';
      return this._send(client, msg.from, "Agora, digite seu *NOVO PIN* (mínimo de 4 dígitos):");
    }

    if (estado.etapa === 'trocando_senha_nova') {
      if (texto === '0') {
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      }
      if (texto.length < 4) return this._send(client, msg.from, "O PIN deve ter pelo menos 4 dígitos.");
      estado.contexto.nova_senha_tmp = texto;
      estado.etapa = 'trocando_senha_confirma';
      return this._send(client, msg.from, "Por favor, *confirme* seu novo PIN:");
    }

    if (estado.etapa === 'trocando_senha_confirma') {
      if (texto === '0') {
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      }
      if (texto !== estado.contexto.nova_senha_tmp) {
        return this._send(client, msg.from, "❌ Os PINs não coincidem. Digite o novo PIN novamente:");
      }
      try {
        await db.updateCustomerData(msg.from, { password_hash: this._hashPassword(texto) }, this._getCurrentCompanyId());
        delete estado.contexto.nova_senha_tmp;
        await this._send(client, msg.from, "✅ PIN alterado com sucesso!");
        estado.etapa = 'area_cliente_dados';
        return this._handleMeusDados(client, msg.from, estado);
      } catch (e) {
        return this._send(client, msg.from, "Erro ao atualizar senha.");
      }
    }

    if (estado.etapa === 'area_cliente_agendamentos') {
      if (num === '0') {
        estado.etapa = 'aguardando_area_cliente_submenu';
        return this._handleCustomerArea(client, msg.from, estado);
      }
      const appointments = estado.contexto.lista_agendamentos || [];
      const idx = Number(num) - 1;
      if (appointments[idx]) {
        estado.etapa = 'visualizando_agendamento';
        estado.contexto.agendamento_selecionado = appointments[idx];
        return this._showAppointmentDetails(client, msg.from, appointments[idx]);
      }
      return this._send(client, msg.from, "Agendamento não encontrado. Digite o número ou 0 para voltar.");
    }

    if (estado.etapa === 'visualizando_agendamento') {
      if (num === '0') {
        estado.etapa = 'area_cliente_agendamentos';
        return this._handleMeusAgendamentos(client, msg.from, estado);
      }
      if (num === '9') { // Cancelar
        const appointment = estado.contexto.agendamento_selecionado;
        try {
          // Checagem de prazo de cancelamento (< 1 hora)
          const now = new Date();
          const aptDate = new Date(`${appointment.appointment_date}T${appointment.appointment_time}`);
          const diffMs = aptDate - now;
          const diffHours = diffMs / (1000 * 60 * 60);

          let emitStrike = false;
          let isBlockedNow = false;
          let totalFaltas = 0;

          if (diffHours >= 0 && diffHours <= 1) { // Menos de 1h antes (ou até na hora exata)
             const customer = await db.getCustomer(msg.from, this._getCurrentCompanyId());
             if (customer) {
                totalFaltas = (customer.late_cancellations || 0) + 1;
                isBlockedNow = totalFaltas >= 3;
                await db.updateCustomerData(msg.from, { 
                   late_cancellations: totalFaltas, 
                   blocked_from_booking: isBlockedNow 
                }, this._getCurrentCompanyId());
                emitStrike = true;
             }
          }

          await db.cancelAppointment(appointment.id, 'cliente', this._getCurrentCompanyId());
          
          if (emitStrike) {
             if (isBlockedNow) {
                await this._send(client, msg.from, `🚫 *Bloqueio de Agenda*\n\nVocê realizou seu 3º cancelamento de última hora consecutivo. Seu acesso a novos agendamentos foi bloqueado.\n\nFale com nosso atendimento.`);
             } else {
                await this._send(client, msg.from, `⚠️ *Atenção (Falta ${totalFaltas}/3)*\n\nNotamos que você cancelou em cima da hora (< 1h). Isso prejudica a agenda do barbeiro e bloqueia a chance de outro cliente. Na 3º ocorrência seu número será bloqueado para novos agendamentos.`);
             }
          } else {
             await this._send(client, msg.from, "✅ Agendamento cancelado com sucesso!");
          }

          estado.etapa = 'area_cliente_agendamentos';
          return this._handleMeusAgendamentos(client, msg.from, estado);
        } catch (e) {
          return this._send(client, msg.from, "Erro ao cancelar agendamento. Tente novamente mais tarde.");
        }
      }
      return this._send(client, msg.from, "Digite *0* para voltar ou *9* para cancelar este agendamento.");
    }

    // 8. INTENÇÕES
    if (intencao) {
      if (intencao.respostas && intencao.respostas.length > 0) {
        const vars = this._getBaseVars(estado);
        const resposta = this._render(intencao.respostas[0], vars);
        if (await preverRespostaRepetida(resposta)) return;
      }

      this.atualizarMetrica('respostas_corretas'); estado.contador_fallback = 0;
      if (intencao.acao === 'mostrar_menu') {
        estado.etapa = 'menu';
        return this._enviarMenu(client, msg.from, estado);
      }

      if (intencao.acao === 'iniciar_agendamento') {
        return this._startBookingFlow(client, msg.from, estado);
      }

      if (intencao.acao === 'iniciar_orcamento') {
        estado.fluxo_atual = 'orcamento';
        return this.processarFluxo(client, msg, estado, '', 'orcamento', true);
      }

      if (intencao.acao === 'iniciar_especialista') {
        estado.fluxo_atual = 'especialista';
        return this.processarFluxo(client, msg, estado, '', 'especialista', true);
      }

      if (intencao.acao === 'iniciar_ativacao') {
        estado.fluxo_atual = 'ativacao';
        return this.processarFluxo(client, msg, estado, '', 'ativacao', true);
      }

      if (intencao.acao === 'iniciar_contratacao') {
        estado.fluxo_atual = 'contratacao'; estado.servico_selecionado = null; estado.passo_atual = 0;
        const msgContratar = this._getMsg('flow_control.contratacao', 'Perfeito! 🎉\n*Qual serviço você deseja contratar?*\n\nDescreva ou digite o nome.');
        return this._send(client, msg.from, this._render(msgContratar, vars));
      }

      if (intencao.acao === 'consultar_horarios') {
        const staff = this._getStaffList();
        if (staff.length > 0) {
          // Só enviamos a introdução se a intenção não tiver uma resposta própria configurada
          if (!intencao.respostas || intencao.respostas.length === 0) {
            await this._send(client, msg.from, "Beleza! Vou te mostrar os próximos horários livres.");
          }
          const prompt = "De qual barbeiro você quer ver a agenda?\n\n" +
            staff.map((p, i) => `${i + 1} - ${p.name || p.nome}`).join('\n') +
            `\n${staff.length + 1} - Todos`;
          estado.etapa = 'consulta_disponibilidade_barbeiro';
          return this._send(client, msg.from, prompt);
        }
        return this._sendQuickAvailability(client, msg.from);
      }

      if (intencao.acao === 'transferir_humano' || intencao.acao === 'solicitar_humanos') {
        const atendimento = this.configs.company?.atendimento || { online: true };
        const isOnline = atendimento.online !== false;

        if (isOnline) {
          this._notifyDashboard('HUMAN_REQUEST', { nome: estado.nome, telefone: msg.from, motivo: 'Intenção NLP' });
          const handoffMsg = atendimento.msg_disponivel || 'Perfeito, vou te conectar com alguém da equipe 😊';
          return this._send(client, msg.from, this._render(handoffMsg, vars));
        } else {
          const offlineMsg = (atendimento.msg_indisponivel || 'No momento nossa equipe não está disponível 😕') +
            "\n\n*Gostaria de deixar um recado em destaque para que entremos em contato assim que possível?*\n\n1 - Sim\n2 - Não";
          estado.etapa = 'aguardando_confirmacao_recado';
          return this._send(client, msg.from, this._render(offlineMsg, vars));
        }
      }

      if (intencao.acao === 'mostrar_contato') {
        return this.handleContato(client, msg.from);
      }

      if (intencao.acao === 'ver_cortes') {
        return this._sendGallery(client, msg.from, vars);
      }

      if (intencao.acao === 'area_cliente') {
        estado.etapa = 'aguardando_area_cliente_submenu';
        return this._handleCustomerArea(client, msg.from, estado);
      }

      if (Array.isArray(intencao.respostas) && intencao.respostas.length > 0) {
        return this._send(client, msg.from, this._render(intencao.respostas[Math.floor(Math.random() * intencao.respostas.length)], vars));
      }
    }


    // 9. OPÇÕES NUMÉRICAS DINÂMICAS 🚀
    // Só entra aqui se for um número de 1 a 7 e a mensagem for curta (evita "Quero 1 robo")
    if (/^[1-7]$/.test(num) && texto.trim().length <= 3) {
      estado.contador_fallback = 0;
      this.atualizarMetrica('respostas_corretas');

      // Busca a configuração da opção no menu
      const itemMenu = (this.configs.menu?.principal || []).find(i => String(i.id) === String(num));
      const action = itemMenu?.acao;

      // 🔥 INTERCEPTOR DE SUBMENU VENDAS (OPÇÃO 2)
      if (num === '2' || action === 'mostrar_valores' || itemMenu?.node === 'servicos') {
        estado.etapa = 'aguardando_vendas_submenu';
        return this.handleSubmenuVendas(client, msg.from);
      }
      const infoOnlyActions = ['mostrar_como_funciona', 'mostrar_valores', 'mostrar_contato', 'nenhuma', 'exibir_informativo'];

      // Se houver uma resposta configurada no Dashboard (Menu Digital), ela é a PRIORIDADE
      // EXCETO se for o início de um agendamento (num 1), para evitar mensagens duplicadas com a lógica do sistema.
      // E não aplica para a Área do Cliente (7), pois ela possui fluxo de autenticação próprio logo em seguida.
      if (itemMenu?.resposta && num !== '1' && action !== 'iniciar_agendamento' && num !== '6' && num !== '7' && action !== 'area_cliente') {
        await this._send(client, msg.from, this._render(itemMenu.resposta, vars));

        // Se a opção for puramente informativa (sem ação de fluxo ou sistemas complexos), encerramos aqui.
        if (infoOnlyActions.includes(action) && !['horarios', 'humano', 'promocoes'].includes(itemMenu?.node)) {
          return;
        }
      }

      // 🔄 AÇÕES ESPECÍFICAS (FLUXOS E SISTEMA)
      if (num === '1' || action === 'iniciar_agendamento') {
        return this._startBookingFlow(client, msg.from, estado);
      }

      if (action === 'consultar_horarios' || itemMenu?.node === 'horarios') {
        const staff = this._getStaffList();
        if (staff.length > 0) {
          // REMOVIDO: A mensagem inicial agora vem do Dashboard (prioridade do sistema)
          const prompt = "De qual barbeiro você quer ver a agenda?\n\n" +
            staff.map((p, i) => `${i + 1} - ${p.name || p.nome}`).join('\n') +
            `\n${staff.length + 1} - Todos`;
          estado.etapa = 'consulta_disponibilidade_barbeiro';
          return this._send(client, msg.from, prompt);
        }
        return this._sendQuickAvailability(client, msg.from);
      }

      if (action === 'transferir_humano' || itemMenu?.node === 'humano') {
        const atendimento = this.configs.company?.atendimento || { online: true };
        const isOnline = atendimento.online !== false;

        if (isOnline) {
          this._notifyDashboard('HUMAN_REQUEST', {
            nome: estado.nome,
            telefone: msg.from,
            motivo: 'Menu Barbearia'
          });
          const handoffMsg = atendimento.msg_disponivel || 'Perfeito, vou te conectar com alguém da equipe 😊';
          return this._send(client, msg.from, this._render(handoffMsg, vars));
        } else {
          const offlineMsg = (atendimento.msg_indisponivel || 'No momento nossa equipe não está disponível 😕') +
            "\n\n*Gostaria de deixar um recado em destaque para que entremos em contato assim que possível?*\n\n1 - Sim\n2 - Não";
          estado.etapa = 'aguardando_confirmacao_recado';
          return this._send(client, msg.from, this._render(offlineMsg, vars));
        }
      }

      if (action === 'ver_cortes' || itemMenu?.node === 'galeria') {
        return this._sendGallery(client, msg.from, vars);
      }


      if (itemMenu?.node === 'promocoes') {
        // Use ONLY the text configured in the dashboard field (itemMenu.resposta)
        // No more fallbacks to promotions.highlight or hardcoded strings that might be incorrect
        const message = itemMenu?.resposta || 'No momento não temos promoções ativas. Fique de olho! 😊';
        return this._send(client, msg.from, this._render(message, vars));
      }

      if (num === '1' || action === 'iniciar_orcamento') {
        estado.fluxo_atual = 'orcamento';
        // Inicialização manual para garantir sincronia com a resposta do menu
        estado.passo_atual = 0;
        estado.aguardando_validacao = null;
        estado.contexto = { telefone: estado.contexto.telefone, email: estado.contexto.email };

        // Se já enviou a 'resposta' do menu no bloco acima, ela já contém a pergunta 1.
        if (itemMenu?.resposta) return;

        return this.processarFluxo(client, msg, estado, '', 'orcamento', true);
      }

      if (num === '4' || itemMenu?.acao === 'iniciar_ativacao') {
        estado.fluxo_atual = 'ativacao';
        estado.passo_atual = 0;
        estado.aguardando_validacao = null;
        estado.contexto = { telefone: estado.contexto.telefone, email: estado.contexto.email };

        if (itemMenu?.resposta) return;

        return this.processarFluxo(client, msg, estado, '', 'ativacao', true);
      }

      if (num === '6' || action === 'solicitar_humanos') {
        const atendimento = this.configs.company?.atendimento || { online: true };
        const isOnline = atendimento.online !== false;

        if (isOnline) {
          this._notifyDashboard('HUMAN_REQUEST', {
            nome: estado.nome,
            telefone: msg.from,
            motivo: 'Opção 6 do Menu'
          });

          const msgDisponivel = atendimento.msg_disponivel || `Entendido, ${estado.nome || 'amigo'}! Já avisei meus especialistas humanos. 👨‍💻\n\nEm breve alguém entrará em contato com você por aqui. Fique de olho!\n\n*(Ticket de atendimento gerado com sucesso)*`;
          return this._send(client, msg.from, this._render(msgDisponivel, vars));
        } else {
          const msgIndisponivel = atendimento.msg_indisponivel || `Olá! No momento nossa equipe de atendimento humano está em pausa. ☕\n\nMas não se preocupe, deixe sua mensagem que responderemos assim que voltarmos!`;
          return this._send(client, msg.from, this._render(msgIndisponivel, vars));
        }
      }

      if (num === '5' || action === 'mostrar_contato') {
        return this.handleContato(client, msg.from);
      }

      if (num === '7' || action === 'area_cliente' || itemMenu?.node === 'area_cliente') {
        const customer = await db.getCustomer(msg.from, this._getCurrentCompanyId());
        if (!customer || !customer.password_hash) {
           return this._send(client, msg.from, "❌ A Área do Cliente é exclusiva. Você precisa ter um cadastro e uma *senha*. Siga pelo menu principal para realizar seu primeiro agendamento e nós criaremos seu cadastro no processo, junto com a senha!");
        }
        estado.etapa = 'autenticacao_area_cliente';
        return this._send(client, msg.from, "🔐 *Área Segura*\n\nPara sua segurança, digite a sua *senha* de acesso (ou 0 para cancelar e voltar):");
      }

      // Fallback para itens não mapeados mas existentes no menu
      if (itemMenu) {
        if (action === 'mostrar_contato') return this.handleContato(client, msg.from);
        return this._send(client, msg.from, `Você escolheu *${itemMenu.titulo}*. Como posso ajudar com isso?`);
      }

    }

    // 10. IA (MODO FALLBACK OU ATIVO) 🧠
    // Registramos como um fallback para o Feedback Loop antes de tentar a IA
    this._logFallback(msg, estado);

    const aiResp = await this._tryAI(texto, estado, vars, '', true);
    if (aiResp) return this._send(client, msg.from, aiResp);

    // 11. FALLBACK TRADICIONAL
    return this.handleFallback(client, msg, estado);
  }

  handleServicos(client, chatId) {
    const servicos = this._getServicesList();
    const msg = `⚙️ *Nossos Serviços*\n\n${servicos.map(s => `${s.icone || '•'} *${s.name || s.nome}* - R$ ${Number(s.price || s.valor || 0).toFixed(2)}`).join('\n') || '• Nenhum serviço cadastrado'}\n\n💡 Digite o nome do serviço para detalhes ou "menu" para voltar.`;
    return this._send(client, chatId, msg);
  }

  handleLocalizacao(client, chatId) {
    const emp = this.configs.company?.empresa || {};
    const msg = `📍 *Nossa Localização*\n\n🏢 ${emp.endereco_completo || 'Consulte-nos'}\n🕒 ${emp.horario_funcionamento || '-'}\n🆘 ${emp.horario_suporte || '-'}\n🗺️ ${emp.maps_link ? `[Google Maps](${emp.maps_link})` : ''}\n\nAtendemos online em todo o Brasil! 🌎`;
    return this._send(client, chatId, msg);
  }

  handleContato(client, chatId) {
    const estado = this.getEstado(chatId);
    if (estado) estado.ultima_acao = 'mostrou_contato';

    const emp = this.configs.company?.empresa || {};
    const telRaw = emp.telefone || emp.telefone_atendimento || '';
    const tel = telRaw ? this._formatarTelefone(telRaw.replace('55', '')) : '-';

    let msg = `📱 *Nossos Canais*\n\n`;
    msg += `🌐 Site: ${emp.site || '-'}\n`;
    msg += `💬 WhatsApp: ${tel}\n`;
    msg += `📧 Email: ${emp.email || '-'}\n`;
    msg += `📸 Instagram: ${emp.instagram || '-'}\n`;
    msg += `💼 LinkedIn: ${emp.linkedin || '-'}\n\n`;

    msg += `🕒 *Horário de Funcionamento*\n${emp.horario_funcionamento || '-'}\n\n`;
    msg += `📍 *Endereço*\n${emp.endereco_completo || emp.endereco || '-'}\n\n`;
    msg += `💳 *Pagamento*\n${(emp.formas_pagamento || []).join(', ') || 'A combinar'}`;

    return this._send(client, chatId, msg);
  }

  _getProductsList() {
    return this.configs.products?.lista || [];
  }

  handleSubmenuVendas(client, chatId) {
    const msg = `Como posso te ajudar hoje? 😊\n\n` +
      `1️⃣ Ver Serviços e Preços ✂️\n` +
      `2️⃣ Ver Nossos Produtos 🛍️\n` +
      `3️⃣ Promoções da Semana 🔥\n\n` +
      `0️⃣ Voltar ao Início`;
    return this._send(client, chatId, msg);
  }

  handleProdutos(client, chatId) {
    const products = this._getProductsList();
    if (products.length === 0) {
      return this._send(client, chatId, "No momento não temos produtos disponíveis aqui no WhatsApp. 🛠️\n\n0 - Voltar");
    }
    const msg = `🛍️ *Nossos Produtos*\n` +
      `_Escolha um número para ver detalhes:_\n\n` +
      products.map((p, i) => `${i + 1} - *${p.name}* - R$ ${Number(p.price).toFixed(2)}`).join('\n') +
      `\n\n0 - Voltar`;
    return this._send(client, chatId, msg);
  }

  handlePromocoes(client, chatId) {
    const menu = this.configs.menu?.principal || [];
    const promoItem = menu.find(i => i.node === 'promocoes');
    const msgPromos = promoItem?.resposta || "No momento não temos novas promoções, mas fique de olho por aqui! 😉";
    return this._send(client, chatId, msgPromos + "\n\n0 - Voltar");
  }

  handleDetalheProduto(client, chatId, index) {
    const products = this._getProductsList();
    const product = products[index];
    if (!product) return this.handleProdutos(client, chatId);

    const desc = product.description || 'Sem descrição disponível';
    const limitedDesc = desc.length > 300 ? desc.substring(0, 300) + '...' : desc;

    const msg = `📦 *${product.name}*\n` +
      `💰 Preço: R$ ${Number(product.price).toFixed(2)}\n\n` +
      `📝 *Descrição:*\n${limitedDesc}\n\n` +
      `0 - Voltar para lista\n00 - Menu Inicial`;
    return this._send(client, chatId, msg);
  }
  _handleCustomerArea(client, chatId, estado) {
    const msg = `👤 *Área do Cliente*\n\n` +
      `1️⃣ Meus Dados\n` +
      `2️⃣ Meus Agendamentos\n` +
      `3️⃣ Privacidade (LGPD)\n\n` +
      `0️⃣ Voltar ao Início`;
    return this._send(client, chatId, msg);
  }

  async _handleMeusAgendamentos(client, chatId, estado) {
    const appointments = await db.getUserActiveAppointments(chatId, this._getCurrentCompanyId());
    estado.contexto.lista_agendamentos = appointments;

    if (appointments.length === 0) {
      return this._send(client, chatId, "Você não possui agendamentos ativos no momento. 📅\n\n0️⃣ Voltar");
    }

    const list = appointments.map((a, i) => {
      const date = new Date(a.appointment_date).toLocaleDateString('pt-BR');
      return `${i + 1}️⃣ *${a.service_name}* - ${date} às ${a.appointment_time.substring(0, 5)}`;
    }).join('\n');

    const msg = `📅 *Seus Agendamentos Ativos*\n\n` +
      `${list}\n\n` +
      `💡 Digite o número da opção para ver detalhes ou *0* para voltar.`;
    return this._send(client, chatId, msg);
  }

  _showAppointmentDetails(client, chatId, a) {
    const date = new Date(a.appointment_date).toLocaleDateString('pt-BR');
    const msg = `🕒 *Detalhes do Agendamento*\n\n` +
      `✂️ Serviço: ${a.service_name}\n` +
      `👤 Profissional: ${a.professional_name || 'A definir'}\n` +
      `📅 Data: ${date}\n` +
      `⏰ Horário: ${a.appointment_time.substring(0, 5)}\n` +
      `💰 Valor: R$ ${Number(a.total_price || 0).toFixed(2)}\n\n` +
      `9️⃣ CANCELAR AGENDAMENTO 🛑\n` +
      `0️⃣ Voltar à lista`;
    return this._send(client, chatId, msg);
  }

  async _handleMeusDados(client, chatId, estado) {
    const customer = await db.getCustomer(chatId, this._getCurrentCompanyId());
    if (!customer) {
      // Reverte o estado para o submenu principal para evitar vazamento de lógica de edição
      estado.etapa = 'aguardando_area_cliente_submenu';
      return this._send(client, chatId, "Sinto muito, não encontrei seus dados no sistema. 😕\n\nIsso pode acontecer se você ainda não finalizou seu primeiro agendamento.");
    }

    const msg = `👤 *Seus Dados Pessoais*\n\n` +
      `📝 Nome: ${customer.name}\n` +
      `📱 WhatsApp: ${customer.whatsapp || customer.phone_id.replace('@c.us', '')}\n` +
      `🔑 Senha: *****\n\n` +
      `1️⃣ Alterar Nome\n` +
      `2️⃣ Alterar WhatsApp\n` +
      `3️⃣ Alterar Senha\n\n` +
      `0️⃣ Voltar`;
    return this._send(client, chatId, msg);
  }
}

module.exports = MessageHandler;
