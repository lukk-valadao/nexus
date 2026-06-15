Refaça e aprimore o módulo ShadowSec com foco em IP real, origem confiável e detecção de acesso fora do padrão.

Objetivo:
Toda vez que alguém cadastrar um perfil/admin, capturar o IP, dispositivo e origem aproximada do cadastro. Depois, toda vez que essa pessoa acessar o sistema, comparar com a origem inicial e marcar se o acesso parece normal ou suspeito.

Regra principal:
Implementar em fases pequenas. Ao final de cada fase, parar, explicar o que foi feito, listar arquivos alterados, rodar testes/build quando possível e pedir minha validação antes de avançar.

FASE 1 — Auditoria atual
Verificar:
- como o IP é capturado hoje
- se está salvando IP real ou IP Docker, como 172.x.x.x
- quais tabelas armazenam eventos
- quais eventos são reais e quais são polling automático
- como funciona cadastro de perfil/admin
- como funciona login/admin session

FASE 2 — Captura correta do IP real
Implementar:
- app.set("trust proxy", true)
- leitura de x-forwarded-for
- fallback para req.ip e req.socket.remoteAddress
- normalização de IPv4/IPv6
- evitar salvar IP interno Docker quando houver IP externo

Adicionar .env:
TRUST_PROXY=true
AUDIT_LOG_ENABLED=true
AUDIT_IGNORE_POLLING=true

FASE 3 — Origem confiável no cadastro
Ao cadastrar um perfil/admin, salvar:

- registration_ip
- registration_user_agent
- registration_browser
- registration_os
- registration_device
- registration_country
- registration_region
- registration_city
- registration_isp
- registration_asn
- registration_fingerprint
- registration_created_at

Se já existir tabela de usuários/admins, adicionar esses campos ou criar tabela profile_trusted_origins.

FASE 4 — Verificação em cada acesso
A cada login/acesso administrativo, comparar o acesso atual com a origem confiável.

Comparar:
- IP atual
- país
- região
- cidade
- ISP
- ASN
- navegador
- sistema operacional
- dispositivo
- fingerprint

Classificar:
- SAME_ORIGIN
- KNOWN_DEVICE
- NEW_IP
- NEW_CITY
- NEW_REGION
- NEW_COUNTRY
- NEW_DEVICE
- NEW_BROWSER
- NEW_ASN
- SUSPICIOUS_ORIGIN

FASE 5 — Eventos de segurança
Registrar eventos:

- PROFILE_REGISTERED
- TRUSTED_ORIGIN_CREATED
- LOGIN_SUCCESS
- LOGIN_FAILED
- NEW_DEVICE_LOGIN
- NEW_IP_LOGIN
- NEW_LOCATION_LOGIN
- ORIGIN_MISMATCH
- SUSPICIOUS_ORIGIN
- SESSION_REVOKED

Cada evento deve conter:
- user/admin
- IP real
- User-Agent
- localização aproximada
- fingerprint
- origem esperada
- origem atual
- severidade
- motivo do risco
- data/hora

FASE 6 — Risk Engine
Criar score explicável:

Exemplo:
- +5 login normal
- +10 novo IP
- +15 novo dispositivo
- +20 nova cidade/região
- +30 novo país
- +25 novo ASN/ISP
- +40 muitas falhas de login
- +50 tentativa de acesso negado repetida

O score deve retornar motivos:
“Risco 45/100: novo IP, novo dispositivo, cidade diferente da origem.”

FASE 7 — ShadowSec interativo
Atualizar dashboard para mostrar dados reais e clicáveis.

Cards:
- Logins 24h
- IPs únicos
- Novos dispositivos
- Acessos fora da origem
- Origem confiável
- Sessões ativas
- Falhas login
- Risk Score

Todos os cards devem ser clicáveis e aplicar filtro na tabela.

FASE 8 — Perfil de origem
Criar seção “Origem Confiável”.

Mostrar:
- IP de cadastro
- cidade/região/país
- ISP/ASN
- navegador inicial
- sistema inicial
- dispositivo inicial
- data do cadastro

Mostrar também:
- último acesso
- diferença entre origem inicial e acesso atual
- status: normal, atenção ou suspeito

FASE 9 — Acessos recentes melhorados
Priorizar eventos humanos:
- login
- logout
- cadastro
- novo dispositivo
- novo IP
- origem divergente
- falha de login

Não destacar polling técnico.

Rotas como /api/bot/status, /api/health e /api/container-status devem ser ignoradas ou classificadas como API_POLLING.

FASE 10 — Sessões ativas
Criar lista real de sessões:
- IP
- navegador
- dispositivo
- localização
- última atividade
- origem normal/suspeita
- botão encerrar sessão

Ao encerrar:
- invalidar sessão/token quando possível
- registrar SESSION_REVOKED

FASE 11 — Geo/IP opcional
Implementar geolocalização de IP sem quebrar login.

.env:
IP_GEO_ENABLED=false
IP_GEO_PROVIDER=
IP_GEO_API_KEY=

Se desativado:
mostrar “Localização não configurada”.

Se ativado:
salvar país, estado, cidade, ISP e ASN.

FASE 12 — Privacidade e segurança
Nunca salvar:
- senha
- JWT completo
- cookies completos
- API keys
- conteúdo de conversas WhatsApp

Mas pode salvar:
- IP
- User-Agent
- fingerprint técnico
- cidade aproximada
- ISP/ASN
- eventos administrativos

Mascarar headers sensíveis.

FASE 13 — Política de alerta
Quando detectar acesso fora da origem:
- mostrar alerta no ShadowSec
- registrar evento SUSPICIOUS_ORIGIN
- aumentar risk score
- opcionalmente exigir reautenticação

Não bloquear automaticamente no início.
Primeiro apenas registrar e alertar.

FASE 14 — Testes manuais
Validar:

1. cadastro de novo perfil salva origem
2. login do mesmo dispositivo marca SAME_ORIGIN
3. login de outro navegador marca NEW_BROWSER
4. login de outro computador marca NEW_DEVICE
5. login de outra rede marca NEW_IP
6. login via celular/4G marca NEW_LOCATION ou NEW_ASN
7. ShadowSec mostra evento clicável
8. card “Acessos fora da origem” atualiza corretamente

Critério final:
Quando alguém cadastrar um perfil, o sistema salva a origem inicial. Quando essa pessoa acessar depois, o ShadowSec compara origem inicial vs origem atual e mostra claramente se é acesso normal ou suspeito.