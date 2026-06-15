#!/bin/bash
# ==========================================================
#    🛠️  Nexus - Utilitário Master do Desenvolvedor
#    Versão 3.0 - Commercial & Distribution Ready
# ==========================================================

# Caminhos base
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
BASE_DIR=$(cd "$SCRIPT_DIR/.." && pwd)
CORE_DIR="$BASE_DIR"
DEV_DIR="$BASE_DIR/.super"

# Carregar variáveis do .env
if [ -f "$BASE_DIR/.env" ]; then
    # --- AUTO_GENERATED_VARS_START ---
    DB_USER=$(grep "^DB_USER=" "$BASE_DIR/.env" | cut -d '=' -f2)
    DB_NAME=$(grep "^DB_NAME=" "$BASE_DIR/.env" | cut -d '=' -f2)
    PROJECT_NAME=$(grep "^PROJECT_NAME=" "$BASE_DIR/.env" | cut -d '=' -f2)
    # --- AUTO_GENERATED_VARS_END ---
    # Export proxy settings if defined in .env for Docker commands
    # Docker needs both HTTP_PROXY and HTTPS_PROXY (lowercase and uppercase)
    if grep -q "^HTTPS_PROXY=" "$BASE_DIR/.env"; then
        PROXY_VALUE=$(grep "^HTTPS_PROXY=" "$BASE_DIR/.env" | cut -d '=' -f2-)
        export https_proxy="$PROXY_VALUE"
        export HTTPS_PROXY="$PROXY_VALUE"
    elif grep -q "^https_proxy=" "$BASE_DIR/.env"; then
        PROXY_VALUE=$(grep "^https_proxy=" "$BASE_DIR/.env" | cut -d '=' -f2-)
        export https_proxy="$PROXY_VALUE"
        export HTTPS_PROXY="$PROXY_VALUE"
    fi
    
    # Also support HTTP_PROXY
    if grep -q "^HTTP_PROXY=" "$BASE_DIR/.env"; then
        PROXY_VALUE=$(grep "^HTTP_PROXY=" "$BASE_DIR/.env" | cut -d '=' -f2-)
        export http_proxy="$PROXY_VALUE"
        export HTTP_PROXY="$PROXY_VALUE"
    elif grep -q "^http_proxy=" "$BASE_DIR/.env"; then
        PROXY_VALUE=$(grep "^http_proxy=" "$BASE_DIR/.env" | cut -d '=' -f2-)
        export http_proxy="$PROXY_VALUE"
        export HTTP_PROXY="$PROXY_VALUE"
    fi
fi

# Removed hardcoded proxy fallback to avoid forcing an invalid proxy.
# If you need to use a proxy, define HTTPS_PROXY/HTTP_PROXY (or https_proxy/http_proxy)
# in your .env file or export them in your shell before running this script.
# Example (set these in .env instead for persistence):
# export HTTPS_PROXY="http://my-proxy:8080"
# export HTTP_PROXY="http://my-proxy:8080"

# Set NO_PROXY for internal addresses to avoid proxy issues
export NO_PROXY="localhost,127.0.0.1,.local,host.docker.internal"
export no_proxy="$NO_PROXY"

# Configure Docker daemon proxy for builds (if proxy defined and systemd present)
# This ensures apt-get inside containers can use the proxy when a real proxy is configured.
if [ -n "$https_proxy" ]; then
    # Only attempt to configure daemon if systemd is present
    if command -v systemctl >/dev/null 2>&1 && [ "$(ps -p 1 -o comm=)" = "systemd" ]; then
        sudo mkdir -p /etc/systemd/system/docker.service.d/ 2>/dev/null || true

        if [ ! -f /etc/systemd/system/docker.service.d/http-proxy.conf ]; then
            echo -e "${YELLOW}🔧 Configurando proxy no Docker daemon...${RESET}"
            if sudo tee /etc/systemd/system/docker.service.d/http-proxy.conf > /dev/null << EOF
[Service]
Environment="HTTP_PROXY=$http_proxy"
Environment="HTTPS_PROXY=$https_proxy"
Environment="NO_PROXY=localhost,127.0.0.1,.local,host.docker.internal"
EOF
            then
                sudo systemctl daemon-reload || true
                sudo systemctl restart docker || echo -e "${YELLOW}⚠️ Não foi possível reiniciar o Docker automaticamente. Reinicie manualmente.${RESET}"
            else
                echo -e "${RED}❌ Falha ao escrever a configuração do proxy do Docker. Verifique permissões sudo.${RESET}"
            fi
        fi
    else
        echo -e "${YELLOW}⚠️ Proxy definido, mas systemd não detectado. Pulando configuração automática do daemon.${RESET}"
    fi
fi
DB_USER=${DB_USER:-nexus}
DB_NAME=${DB_NAME:-nexus_data}
PROJECT_NAME=${PROJECT_NAME:-nexus}

SCRIPT_ARG=$1

# --- CORES ---
RED='\033[38;5;196m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RESET='\033[0m'

show_menu() {
    clear
    echo -e "${RED}"
    cat << "EOF"
    ╔══════════════════════════════════════════════════════════════╗
    ║ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ ║
    ║ ▓▓     █ █ █   NOIR CODE TECH - MASTER CORE    █ █ █      ▓▓ ║
    ║ ▓▓                                                        ▓▓ ║
    ║ ▓▓      ██╗    ██╗██████╗  ██████╗ ████████╗███████╗      ▓▓ ║
    ║ ▓▓      ██║    ██║██╔══██╗██╔═══██╗╚══██╔══╝╚══███╔╝      ▓▓ ║
    ║ ▓▓      ██║ █╗ ██║██████╔╝██║   ██║   ██║     ███╔╝       ▓▓ ║
    ║ ▓▓      ██║███╗██║██╔══██╗██║   ██║   ██║    ███╔╝        ▓▓ ║
    ║ ▓▓      ╚███╔███╔╝██████╔╝╚██████╔╝   ██║   ███████╗      ▓▓ ║
    ║ ▓▓       ╚══╝╚══╝ ╚═════╝  ╚═════╝    ╚═╝   ╚══════╝      ▓▓ ║
    ║ ▓▓                                                        ▓▓ ║
    ║ ▓▓              Nexus Toolkit Master v3.0                 ▓▓ ║
    ║ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ ║
    ╚══════════════════════════════════════════════════════════════╝
EOF

    echo -e "${RESET}"
    echo -e "${GREEN}"
    echo "1. 🚀 Iniciar Sistema (Docker Build)"
    echo "2. 🛑 Desligar Sistema (Safe Down)"
    echo "3. 🔄 Reiniciar containers"
    echo "4. 📊 Ver Estado dos Containers"
    echo "----------------------------------------------------------"
    echo "5. 📦 Backup PARCIAL (Apenas Banco de Dados)"
    echo "6. 🗄️  Backup COMPLETO (Banco + Arquivos + Assets)"
    echo "7. 🛡️  Checkpoint (Git Commit Local)"
    echo "8. 🚚 Gerar Arquivo de Instalação (Clean Build)"
    echo "---------------------------------------------------------"
    echo "9. 🤖 Executar Agente (Auditoria de Segurança)"
    echo "10. 🧹 Limpar Dados (Wipe Leads/Sessions)"
    echo "----------------------------------------------------------"
    echo "11. 🔍 Git Status (Estado dos Arquivos)"
    echo "12. 📜 Git History (Log de Commits)"
    echo "13. 📝 Git Commit (Mensagem Personalizada)"
    # --- AUTO_GENERATED_MENU_START ---
    # --- AUTO_GENERATED_MENU_END ---
    echo "0. ❌ Sair"
    echo "=========================================================="
    echo -e "${RESET}"
}

# --- CHECKS & HELPERS ---
check_prereqs() {
    # Check docker binary
    if ! command -v docker >/dev/null 2>&1; then
        echo -e "${RED}Docker não encontrado. Instale o Docker antes de prosseguir.${RESET}"
        return 1
    fi

    # Check docker daemon
    if ! docker info >/dev/null 2>&1; then
        echo -e "${RED}Docker daemon não está rodando ou você não tem permissão para acessá-lo.${RESET}"
        return 1
    fi

    # Check docker compose availability
    if ! docker compose version >/dev/null 2>&1; then
        echo -e "${YELLOW}Aviso: 'docker compose' não disponível. Verifique sua instalação do Docker/Compose.${RESET}"
        # not fatal, some systems may use docker-compose binary
    fi

    return 0
}

ensure_env() {
    if [ ! -f "$BASE_DIR/.env" ]; then
        if [ -f "$BASE_DIR/.env.example" ]; then
            echo -e "${YELLOW}⚠️  .env não encontrado. Copiando .env.example para .env (valores de exemplo).${RESET}"
            cp "$BASE_DIR/.env.example" "$BASE_DIR/.env"
        else
            echo -e "${RED}❌ Arquivo .env não encontrado e .env.example ausente. Por favor crie .env antes de continuar.${RESET}"
            return 1
        fi
    fi
    return 0
}

handle_choice() {
    case $1 in
        1) start_system ;;
        start|up) start_system ;;
        2) stop_system ;;
        stop|down) stop_system ;;
        3) restart_system ;;
        restart) restart_system ;;
        4) check_status ;;
        status) check_status ;;
        5) backup_parcial ;;
        6) backup_completo ;;
        7) git_checkpoint ;;
        8) gerar_instalador ;;
        export) gerar_instalador ;;
        9) executar_agente ;;
        10) wipe_data ;;
        wipe) wipe_data ;;
        11) git_status ;;
        12) git_log ;;
        13) git_commit_custom ;;
        # --- AUTO_GENERATED_CHOICE_START ---
        # --- AUTO_GENERATED_CHOICE_END ---
        0) echo -e "${BLUE}👋 Saindo... Até logo!${RESET}"; exit 0 ;;
        *) echo -e "${RED}Opção inválida!${RESET}"; sleep 1 ;;
    esac
}

# --- FUNÇÕES DE STATUS ---

# Verifica se uma porta está ocupada e por quem
check_port_conflicts() {
    local PORTS_TO_CHECK=()
    local API_PORT
    local FRONTEND_PORT

    # Lê portas do .env (com fallback para os padrões)
    API_PORT=$(grep "^HOST_PORT_API=" "$BASE_DIR/.env" 2>/dev/null | cut -d '=' -f2)
    FRONTEND_PORT=$(grep "^HOST_PORT_FRONTEND=" "$BASE_DIR/.env" 2>/dev/null | cut -d '=' -f2)
    API_PORT=${API_PORT:-8001}
    FRONTEND_PORT=${FRONTEND_PORT:-8000}
    PORTS_TO_CHECK=("$API_PORT" "$FRONTEND_PORT")

    local CONFLICTS=()
    for PORT in "${PORTS_TO_CHECK[@]}"; do
        if ss -tlnp 2>/dev/null | grep -q ":${PORT} "; then
            CONFLICTS+=("$PORT")
        fi
    done

    if [ ${#CONFLICTS[@]} -gt 0 ]; then
        echo -e "${RED}⚠️  CONFLITO DE PORTA DETECTADO!${RESET}"
        echo -e "${YELLOW}As seguintes portas já estão em uso: ${CONFLICTS[*]}${RESET}"
        echo ""

        # Verifica se é docker-proxy (container zumbi)
        local IS_DOCKER_PROXY=false
        for PORT in "${CONFLICTS[@]}"; do
            if ss -tlnp 2>/dev/null | grep ":${PORT} " | grep -q "docker"; then
                IS_DOCKER_PROXY=true
                break
            fi
        done

        if $IS_DOCKER_PROXY; then
            echo -e "${YELLOW}🔍 Causa provável: container Docker anterior não foi derrubado corretamente (docker-proxy ativo).${RESET}"
        else
            echo -e "${YELLOW}🔍 Outro processo está usando essas portas.${RESET}"
        fi

        echo ""
        read -p "❓ Deseja executar 'docker compose down --remove-orphans' para limpar? (s/n): " answer
        if [[ "$answer" =~ ^[Ss]$ ]]; then
            echo -e "${YELLOW}🧹 Limpando containers e liberando portas...${RESET}"
            docker compose down --remove-orphans
            echo -e "${GREEN}✅ Portas liberadas. Prosseguindo com o start...${RESET}"
            echo ""
        else
            echo -e "${RED}❌ Start cancelado. Libere as portas manualmente antes de tentar novamente.${RESET}"
            pause
            return 1
        fi
    fi
    return 0
}
# --- AUTO_GENERATED_FUNCTIONS_START ---
# --- AUTO_GENERATED_FUNCTIONS_END ---

start_system() {
    echo -e "${GREEN}🚀 Iniciando core...${RESET}"
    echo ""

    # Garante que .env exista (copia de exemplo se necessário)
    if ! ensure_env; then
        pause
        return
    fi

    # Verifica pré-requisitos (docker instalado e daemon rodando)
    if ! check_prereqs; then
        echo -e "${RED}❌ Pré-requisitos não atendidos. Instale/inicie o Docker e tente novamente.${RESET}"
        pause
        return
    fi

    # Verifica conflitos de porta antes de subir
    check_port_conflicts || return

    # Build with proxy settings for Docker to access external registries
    if [ -n "$https_proxy" ]; then
        echo -e "${YELLOW}🔧 Construindo com proxy: $https_proxy${RESET}"
        export DOCKER_BUILDKIT=1
        export COMPOSE_DOCKER_CLI_BUILD=1
        export HTTP_PROXY="$http_proxy"
        export HTTPS_PROXY="$https_proxy"
        export NO_PROXY="$NO_PROXY"
        export http_proxy="$http_proxy"
        export https_proxy="$https_proxy"
        export no_proxy="$NO_PROXY"

        # First attempt: run with proxy active
        if docker compose up -d --build; then
            : # success
        else
            echo -e "${YELLOW}⚠️ Falha ao construir com o proxy configurado. Tentando novamente SEM proxy (temporariamente).${RESET}"
            # Retry the compose command with proxy env vars removed for this invocation only
            if env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy docker compose up -d --build; then
                echo -e "${GREEN}✅ Build bem-sucedido sem usar o proxy.${RESET}"
            else
                echo -e "${RED}❌ Erro ao executar 'docker compose up' mesmo sem proxy. Verifique a conexão de rede ou configurações do Docker.${RESET}"
                return
            fi
        fi
    else
        docker compose up -d --build
    fi
    # --- AUTO_GENERATED_START_HOOK_START ---
    # --- AUTO_GENERATED_START_HOOK_END ---
    echo "✅ Online."
    pause
}

stop_system() {
    echo -e "${YELLOW}🛑 Parando core...${RESET}"
    docker compose down
    echo "✅ Recursos liberados."
    pause
}

restart_system() {
    echo -e "${BLUE}🔄 Reiniciando containers...${RESET}"
    docker compose restart
    pause
}

check_status() {
    echo -e "${BLUE}📊 Verificando estado dos containers...${RESET}"
    docker compose ps
    pause
}

# --- FUNÇÕES DE BACKUP ---
backup_parcial() {
    echo -e "${BLUE}📦 Iniciando Backup Parcial (Banco de Dados)...${RESET}"
    mkdir -p "$BASE_DIR/backups"
    TIMESTAMP=$(date +%Y%m%d_%H%M%S)
    DUMP_FILE="$BASE_DIR/backups/db_backup_${PROJECT_NAME}_${TIMESTAMP}.sql"

    docker exec db pg_dump -U "$DB_USER" "$DB_NAME" > "$DUMP_FILE" 2>/dev/null

    if [ $? -eq 0 ]; then
        echo -e "${GREEN}✅ Dump do banco concluído em: $DUMP_FILE${RESET}"
    else
        echo -e "${RED}❌ Erro ao realizar dump. Verifique se o container 'db' está rodando.${RESET}"
    fi
    pause
}

backup_completo() {
    echo -e "${BLUE}🗄️  Iniciando Backup Completo...${RESET}"
    mkdir -p "$BASE_DIR/backups"
    TIMESTAMP=$(date +%Y%m%d_%H%M%S)
    TEMP_DIR="$BASE_DIR/backups/temp_$TIMESTAMP"
    mkdir -p "$TEMP_DIR"

    # 1. Dump DB
    docker exec db pg_dump -U "$DB_USER" "$DB_NAME" > "$TEMP_DIR/db.sql" 2>/dev/null

    # 2. Copiar arquivos vitais
    cp "$BASE_DIR/.env" "$TEMP_DIR/" 2>/dev/null
    cp -r "$BASE_DIR/bot/.wwebjs_auth" "$TEMP_DIR/" 2>/dev/null
    cp -r "$BASE_DIR/bot/assets" "$TEMP_DIR/" 2>/dev/null

    # 3. Compactar
    ZIP_FILE="$BASE_DIR/backups/FULL_BACKUP_${PROJECT_NAME}_${TIMESTAMP}.zip"
    cd "$TEMP_DIR" && zip -r -q "$ZIP_FILE" .

    rm -rf "$TEMP_DIR"
    echo -e "${GREEN}✅ Backup completo finalizado: $ZIP_FILE${RESET}"
    pause
}

# --- FUNÇÃO DE CHECKPOINT (GIT) ---
git_checkpoint() {
    echo -e "${YELLOW}🛡️  Iniciando Checkpoint (Git)...${RESET}"
    if [ ! -d "$BASE_DIR/.git" ]; then
        echo "❌ Repositório Git não encontrado."
        read -p "Deseja inicializar um novo repositório? (s/n): " init_git
        if [ "$init_git" == "s" ]; then
            git init
            echo "✅ Git inicializado."
        else
            echo "Operação cancelada."
            pause
            return
        fi
    fi

    # Verifica se há algo para commitar
    if [ -z "$(git status --porcelain)" ]; then
        echo -e "${BLUE}ℹ️  Nada para commitar. A árvore de trabalho está limpa.${RESET}"
    else
        TIMESTAMP=$(date +"%m-%d %H:%M:%S")
        git add .
        if git commit -m "Checkpoint: $TIMESTAMP"; then
            echo -e "${GREEN}✅ Checkpoint registrado: $TIMESTAMP${RESET}"
        else
            echo -e "${RED}❌ Erro ao realizar commit.${RESET}"
        fi
    fi
    pause
}

git_status() {
    echo -e "${BLUE}🔍 Verificando estado do Git...${RESET}"
    git status
    pause
}

git_log() {
    echo -e "${BLUE}📜 Histórico de Commits...${RESET}"
    git log --oneline --graph --decorate -n 15
    pause
}

git_commit_custom() {
    echo -e "${YELLOW}📝 Realizando Commit Personalizado...${RESET}"
    if [ -z "$(git status --porcelain)" ]; then
        echo -e "${BLUE}ℹ️  Nada para commitar. A árvore de trabalho está limpa.${RESET}"
    else
        read -p "Digite a mensagem do commit: " msg
        if [ -z "$msg" ]; then
            echo "❌ Mensagem não pode ser vazia."
        else
            git add .
            if git commit -m "$msg"; then
                echo -e "${GREEN}✅ Commit realizado: $msg${RESET}"
            else
                echo -e "${RED}❌ Erro ao realizar commit.${RESET}"
            fi
        fi
    fi
    pause
}

# --- FUNÇÃO DE INSTALADOR ---
gerar_instalador() {
    echo -e "${BLUE}🚚 Gerando arquivo de exportação para cliente...${RESET}"
    mkdir -p "$BASE_DIR/exports"
    TIMESTAMP=$(date +%Y%m%d)
    ZIP_FILE="$BASE_DIR/exports/INSTALL_NEXUS_${PROJECT_NAME}_${TIMESTAMP}.zip"

    cd "$BASE_DIR"
    zip -r -q "$ZIP_FILE" . \
        -x "*/node_modules/*" \
        -x "*.zip" \
        -x "*.tar" \
        -x "*.tar.gz" \
        -x "*.sql" \
        -x "*.dump" \
        -x "*.backup" \
        -x ".git/*" \
        -x "backups/*" \
        -x "exports/*" \
        -x "logs/*" \
        -x "*.log" \
        -x ".super/checkpoints/*" \
        -x ".agents/*" \
        -x ".codex/*" \
        -x ".antigravitycli/*" \
        -x ".sec/*" \
        -x "bot/.wwebjs_auth/*" \
        -x "bot/.nexus_wwebjs_auth/*" \
        -x "bot/.wwebjs_cache/*" \
        -x ".wwebjs_auth/*" \
        -x ".wwebjs_cache/*" \
        -x ".env" \
        -x ".env.*" \
        -x "secrets/*" \
        -x "scratch/*" \
        -x "dist/*" \
        -x "build/*" \
        -x "scripts/security/scanner/security-audit.json"

    echo -e "${GREEN}✅ Instalador limpo gerado em: $ZIP_FILE${RESET}"
    echo -e "${YELLOW}⚠️  Lembre-se de fornecer um arquivo .env.example para o cliente.${RESET}"
    pause
}

# --- AGENTE E JS ---
executar_agente() {
    echo -e "${YELLOW}🤖 Iniciando Agente de Auditoria...${RESET}"
    cd "$BASE_DIR/scripts/security/scanner"
    if [ ! -d "node_modules" ]; then
        echo "📦 Instalando dependências do agente..."
        npm install --quiet
    fi
    echo "🔍 Rodando auditoria de segurança..."
    npm run security:audit:report
    echo -e "${GREEN}✅ Relatório gerado em: docs/security/reports/security-audit-report.md${RESET}"
    pause
}

wipe_data() {
    echo -e "${RED}🧹 Limpando dados de teste...${RESET}"
    docker exec db psql -U "$DB_USER" -d "$DB_NAME" -c "TRUNCATE leads, sessions, appointments CASCADE;" 2>/dev/null
    echo "✅ Dados removidos."
    pause
}

pause() {
    if [ -z "$SCRIPT_ARG" ]; then
        read -p "Pressione Enter para continuar..."
    fi
}

# Início
if [ -n "$SCRIPT_ARG" ]; then
    handle_choice "$SCRIPT_ARG"
else
    while true; do
        show_menu
        read -p "Escolha uma opção: " opt
        handle_choice "$opt"
    done
fi
