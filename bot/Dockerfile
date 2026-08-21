# Stage 1: Build & Obfuscate
FROM node:20-bullseye-slim AS builder

WORKDIR /app

# Instala todas as dependências (inclusive devDependencies para o build)
COPY package*.json ./
RUN npm install

# Copia os arquivos disponíveis (em Release, src/ não existirá)
COPY . .

# Só executa o build (ofuscação) se os fontes originais estiverem presentes.
# Caso contrário, utiliza o que já estiver na pasta dist/
RUN if [ -d "src" ] && [ -f "index.js" ]; then \
        npm run build; \
    else \
        echo "✅ Preparando ambiente de Release (Uso de binários ofuscados)..."; \
    fi

# Stage 2: Production Image limpa e blindada
FROM node:20-bullseye-slim

# Dependências essenciais de runtime (TLS, WebSocket, healthchecks)
RUN apt-get update && apt-get install -y \
    ca-certificates \
    wget \
    --no-install-recommends && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copia apenas os package.json para poder baixar os módulos de produção
COPY package*.json ./

# Instala apenas as dependências de produção para salvar espaço e não carregar o obfuscator
RUN npm install --omit=dev

# AGORA A MÁGICA: Traz os arquivos OFUSCADOS da fase de build para a imagem final, descartando originais
COPY --from=builder /app/dist/src /app/src
COPY --from=builder /app/dist/index.js /app/index.js

# Copia manualmente o certificado público de volta para o source ofuscado
COPY --from=builder /app/src/security/public.pem /app/src/security/public.pem

# O license.jwt e config devem ser injetados via volumes do docker-compose
CMD ["node", "index.js"]
