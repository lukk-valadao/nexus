# Relatorio de Deploy na Oracle VPS

## Atualizacao de Producao - 01 de junho de 2026

**Data:** 01 de junho de 2026
**Branch:** `master`
**Commit anterior:** `65c8a99`
**Commit publicado:** `8249cf1`
**Escopo:** QR Code atualizado + implementacao da fila de barbeiros no frontend e backend.

### Resumo Executivo

- Codigo atualizado no GitHub e sincronizado no host de deploy com `git pull origin master`.
- Frontend rebuildado sem cache para evitar artefato antigo.
- API e bot rebuildados para alinhar endpoints e fluxo de fila com o frontend.
- Stack final em execucao com `db`, `api`, `bot` e `frontend` saudaveis.

### Evidencias Operacionais

- `docker compose ps` final:
  - `vkbot-db-1` `Up (healthy)`
  - `vkbot-api-1` `Up`
  - `vkbot-bot-1` `Up`
  - `vkbot-frontend-1` `Up`
- Validacao HTTP:
  - `http://<EC2_ELASTIC_IP>:8000/` respondeu `200`
  - `http://<EC2_ELASTIC_IP>:8001/` respondeu conforme regra de autenticacao (401 sem credencial)
- Validacao funcional da fila (com `x-api-key`):
  - `GET /api/professionals/queue-status` -> `200`
  - `GET /api/attendance-queue/today` -> `200`

### Incidente Encontrado e Correcao

Durante o backup pre-deploy, o comando usando `-U postgres` falhou porque essa role nao existe nesse ambiente.

**Correcao aplicada no procedimento operacional:**

- usar o usuario e banco reais da stack:
  - `pg_dump -U <DEPLOY_USER> -d <PROJECT_PATH>`

Este ajuste deve ser considerado padrao para os proximos deploys nessa VPS.

**Data:** 27 de maio de 2026
**Ambiente de destino:** Oracle Cloud VPS Ubuntu 22.04
**IP publico:** `<EC2_ELASTIC_IP>`
**Modelo de deploy:** Docker Compose
**Projeto:** Barber Bot + ShadowSec

## Proposito

Este documento registra o processo completo de deploy executado na Oracle Cloud VPS, os desafios operacionais e de seguranca encontrados e as solucoes aplicadas para atingir uma base estavel de producao.

Ele tambem formaliza um principio importante do projeto: **DevSecOps e pratica operacional basica deste repositorio**, nao uma fase opcional de hardening adicionada apenas no fim da entrega.

## Objetivo do Deploy

Publicar a stack completa em uma VPS pequena da Oracle Cloud preservando:

- compatibilidade da aplicacao
- persistencia da sessao do WhatsApp
- baseline de seguranca
- infraestrutura reproduzivel
- observabilidade e recuperacao controlada

## Resumo do Ambiente

- Oracle Cloud VPS
- Ubuntu 22.04.5 LTS
- Shape `VM.Standard.E2.1.Micro`
- cerca de `956 MiB` de RAM
- sem swap inicialmente
- deploy baseado em Docker
- runtime WhatsApp com `whatsapp-web.js`
- PostgreSQL em container

## Sequencia do Deploy

### 1. Validacao inicial

A VPS foi acessada via SSH e validada antes de qualquer instalacao:

- `whoami`
- `hostname`
- `free -h`
- `df -h`
- `lsb_release -a`

Isso confirmou uma maquina limpa, com baixo consumo inicial de memoria, sem swap e com disco suficiente para imagens e containers Docker.

### 2. Pacotes base

Foram instalados os pacotes fundamentais para provisionamento:

- `git`
- `curl`
- `ca-certificates`
- `gnupg`
- `lsb-release`

### 3. Hardening de memoria para VPS pequena

O primeiro risco operacional serio foi a pressao de memoria do Chromium usado por `whatsapp-web.js`.

**Problema**

- a VPS tinha apenas cerca de `1 GiB` de RAM
- nao havia swap habilitada
- o Chromium poderia disparar OOM durante startup ou reconexao

**Solucao**

- criacao de swap de `2 GiB`
- persistencia da swap em `/etc/fstab`
- ajuste de `vm.swappiness=10`

Esse foi um dos passos que mais contribuíram para viabilizar o deploy em uma instancia micro.

### 4. Instalacao do Docker

Docker e Docker Compose nao estavam preinstalados.

**Solucao**

- adicao do repositorio oficial da Docker
- instalacao de:
  - `docker-ce`
  - `docker-ce-cli`
  - `containerd.io`
  - `docker-buildx-plugin`
  - `docker-compose-plugin`
- habilitacao do servico Docker
- adicao do usuario `ubuntu` ao grupo `docker`

### 5. Acesso de deploy via GitHub

O clone do repositorio por HTTPS foi bloqueado porque o repositorio exigia autenticacao.

**Problema**

- o clone por HTTPS falhou na VPS
- era necessario um caminho seguro para futuros `git pull` e automacoes

**Solucao**

- geracao de uma deploy key dedicada na VPS
- configuracao de `<PROJECT_PATH>/.ssh/config` para GitHub
- cadastro da chave publica como deploy key do repositorio
- validacao com `ssh -T git@github.com`
- clone do repositorio por SSH

Isso alinhou o deploy com um modelo operacional mais saudavel do que o uso manual de senha ou token.

### 6. Configuracao do ambiente de producao

O arquivo `.env.example` era valido como template, mas nao estava pronto para producao.

**Problemas**

- `NODE_ENV=development`
- frontend e API apontando para `localhost`
- placeholders de seguranca ainda presentes
- `OPENROUTER_API_KEY` ainda nao preparada

**Solucao**

- criacao do `.env` a partir de `.env.example`
- definicao de:
  - `NODE_ENV=production`
  - `FRONTEND_URL=http://<EC2_ELASTIC_IP>:8000`
  - `API_URL=http://<EC2_ELASTIC_IP>:8001`
  - `HOST_PORT_FRONTEND=8000`
  - `HOST_PORT_API=8001`
- geracao de secrets fortes na propria VPS para:
  - `JWT_SECRET`
  - `ADMIN_API_KEY`
  - `SESSION_ENCRYPTION_KEY`
- definicao temporaria de `OPENROUTER_API_KEY` vazia

### 7. Ajuste do Puppeteer para producao de baixo consumo

O perfil padrao de inicializacao do navegador estava pesado demais para a instancia de destino.

**Problema**

- o startup do Chromium em uma VPS de 1 GiB e fragil
- a configuracao padrao aumenta o risco de instabilidade

**Solucao**

O runtime do bot foi ajustado com um conjunto mais enxuto de argumentos do Puppeteer:

- `--no-sandbox`
- `--disable-setuid-sandbox`
- `--disable-dev-shm-usage`
- `--disable-gpu`
- `--no-zygote`
- `--single-process`
- `--disable-extensions`
- `--disable-background-networking`
- `--disable-background-timer-throttling`
- `--disable-renderer-backgrounding`

Isso reduziu atrito no startup e pressao de memoria.

### 8. Persistencia da sessao do WhatsApp

Preservar a sessao do WhatsApp entre reinicios era obrigatorio.

**Validacao**

- o bot usa `LocalAuth({ dataPath: ".wwebjs_auth" })`
- o Docker Compose monta `./bot/.wwebjs_auth:/app/.wwebjs_auth`

**Resultado**

A arquitetura ficou preparada para preservar a sessao do WhatsApp entre recriacoes de container e reboot do host, desde que o diretorio bind-mounted do host permaneça intacto.

### 9. Revisao da politica de restart

O Compose original usava `restart: always`.

**Decisao**

Alteracao para `restart: unless-stopped`.

**Motivo**

- preserva autorrecuperacao
- respeita paradas operacionais intencionais
- torna manutencao mais previsivel

### 10. Problema de interpolacao de secret no Docker Compose

Um problema sutil, mas importante, apareceu no hash da senha administrativa.

**Problema**

- `ADMIN_PASSWORD_HASH` usava string bcrypt
- bcrypt contem `$`
- o Docker Compose interpretou partes do hash como interpolacao de variavel de ambiente

Isso nao impediu totalmente o startup, mas criou warnings e tornou a configuracao enganosa e instavel.

**Solucao**

- regeneracao do hash administrativo na propria VPS
- escape de `$` para `$$` antes de gravar no `.env`
- reaplicacao da stack sem rebuild desnecessario

Isso estabilizou o modelo de tratamento do secret para o fluxo de login administrativo.

### 11. Falha de acesso externo

A aplicacao funcionava localmente na VPS, mas o frontend nao abria no navegador.

**Fatos validados**

- `docker compose ps` mostrava o frontend ativo
- `curl http://localhost:8000` retornava `200 OK`
- `curl http://localhost:8001` retornava `401 Unauthorized`
- as portas `8000` e `8001` estavam ouvindo em `0.0.0.0`
- o `ufw` estava inativo

**Problema**

O problema nao estava no Docker. Estava na politica de rede da Oracle Cloud.

**Solucao**

- identificacao da necessidade de abrir ingress na VCN da Oracle
- liberacao de:
  - TCP `8000`
  - TCP `8001`
- recomendacao de preparar tambem:
  - TCP `80`
  - TCP `443`

Depois da liberacao da security list da Oracle, o frontend ficou acessivel externamente.

## Estado Final Alcancado

Depois da estabilizacao:

- frontend rodando em `http://<EC2_ELASTIC_IP>:8000`
- API rodando em `http://<EC2_ELASTIC_IP>:8001`
- PostgreSQL saudavel
- bot rodando e aguardando pareamento por QR Code
- stack Docker reconstruida e operacional
- swap ativa e em uso
- credenciais administrativas geradas na VPS
- `.env` de producao preparado sem expor secrets em logs

## Principais Desafios e Solucoes

| Desafio | Impacto | Solucao |
|---|---|---|
| Ausencia de swap na VPS micro | Alto risco de OOM do Chromium | Adicao de `2 GiB` de swap e ajuste de swappiness |
| Docker nao instalado | Deploy bloqueado | Instalacao da stack oficial da Docker |
| Acesso privado ao GitHub | Clone bloqueado | Deploy key via SSH |
| Valores de dev no `.env.example` | Runtime de producao incorreto | Criacao e hardening do `.env` de producao |
| Pressao de memoria do Puppeteer | Risco de instabilidade do bot | Flags de Chromium para baixo consumo |
| Hash bcrypt com `$` | Warnings e interpolacao indevida no Compose | Escape correto do hash com `$$` |
| Frontend inacessivel externamente | Navegador sem acesso | Abertura das regras de ingress na Oracle |

## Posicao do DevSecOps no Projeto

Este deploy reforcou um principio que deve permanecer explicito no manifesto do projeto:

**DevSecOps e pratica basica deste sistema.**

Neste repositorio, isso significa:

- seguranca considerada durante o provisionamento, nao apenas na auditoria
- secrets gerados e tratados com disciplina operacional
- estabilidade de runtime e seguranca tratadas em conjunto
- decisoes de infraestrutura considerando blast radius, persistencia e recuperacao
- exposicao de rede revisada como parte do deploy
- logs e validacoes integrados ao fluxo de entrega
- prontidao de producao incluindo disponibilidade e hardening

Aqui, DevSecOps nao e linguagem decorativa. E o padrao minimo de como entregamos, expomos, observamos e recuperamos a plataforma.

## Licoes Aprendidas

1. Deploys em VPS pequenas falham mais por detalhes operacionais do que por defeitos de codigo.
2. Automacao via WhatsApp depende tanto de disciplina de memoria quanto de logica de aplicacao.
3. Formatacao de secret importa; um bcrypt mal escapado pode degradar um deploy inteiro.
4. Camadas de firewall em nuvem precisam ser validadas separadamente do firewall do host.
5. Um deploy estavel nasce da combinacao entre compatibilidade, observabilidade, persistencia e seguranca.

## Proximos Passos Recomendados

1. Parear o WhatsApp e confirmar restauracao de sessao apos reinicio.
2. Reiniciar a VPS e validar recuperacao completa.
3. Colocar reverse proxy em `80/443`.
4. Habilitar HTTPS com Let's Encrypt.
5. Restringir exposicao publica de superficies internas quando o roteamento por dominio estiver pronto.
6. Documentar procedimentos operacionais de recuperacao e rollback.
7. Expandir a observabilidade do ShadowSec para runbooks de producao e trilhas de incidente.

## Nota Final

O deploy deu certo nao porque um unico comando funcionou, mas porque cada modo de falha foi tratado como parte do desenho do sistema.

Essa e a face pratica de DevSecOps neste projeto: construir com cuidado, expor com intencao, validar continuamente e nunca separar entrega de seguranca.
