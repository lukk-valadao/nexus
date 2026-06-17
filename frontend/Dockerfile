# Estágio de Build
FROM node:20-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

# Injeta a API key como variável de ambiente do Vite no build
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build

# Estágio de Servidor (Nginx com Security Headers)
FROM nginx:alpine

COPY --from=build /app/dist /usr/share/nginx/html

# Configuração Nginx com Security Headers
RUN echo 'server { \
    listen 80; \
    client_max_body_size 50M; \
    resolver 127.0.0.11 ipv6=off valid=10s; \
    \
    # Security Headers \
    add_header X-Frame-Options "SAMEORIGIN" always; \
    add_header X-Content-Type-Options "nosniff" always; \
    add_header X-XSS-Protection "1; mode=block" always; \
    add_header Referrer-Policy "strict-origin-when-cross-origin" always; \
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always; \
    \
    # Proxy para API \
    location /api { \
        set $api_upstream api:3001; \
        proxy_pass http://$api_upstream; \
        proxy_set_header Host $host; \
        proxy_set_header X-Real-IP $remote_addr; \
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; \
        proxy_set_header X-Forwarded-Proto $scheme; \
        \
        # Configuracoes vitais para SSE (Server-Sent Events) fluirem pelo Nginx \
        proxy_http_version 1.1; \
        proxy_set_header Connection ""; \
        proxy_buffering off; \
        proxy_cache off; \
        proxy_read_timeout 86400s; \
        add_header X-Accel-Buffering no; \
    } \
    \
    # Proxy para Assets (Imagens do Bot) \
    location /bot_assets { \
        set $api_upstream api:3001; \
        proxy_pass http://$api_upstream; \
        proxy_set_header Host $host; \
        proxy_cache_bypass $http_upgrade; \
    } \
    \
    # Assets versionados do Vite podem ser cacheados agressivamente. \
    location /assets/ { \
        root /usr/share/nginx/html; \
        add_header Cache-Control "public, max-age=31536000, immutable" always; \
        try_files $uri =404; \
    } \
    \
    # O HTML da SPA precisa revalidar sempre para evitar frontend antigo no browser. \
    location = /index.html { \
        root /usr/share/nginx/html; \
        add_header Cache-Control "no-store, no-cache, must-revalidate, proxy-revalidate" always; \
        add_header Pragma "no-cache" always; \
        add_header Expires "0" always; \
    } \
    \
    location / { \
        root /usr/share/nginx/html; \
        index index.html index.htm; \
        add_header Cache-Control "no-store, no-cache, must-revalidate, proxy-revalidate" always; \
        add_header Pragma "no-cache" always; \
        add_header Expires "0" always; \
        try_files $uri $uri/ /index.html; \
    } \
    \
    # Bloqueia acesso a dotfiles \
    location ~ /\. { \
        deny all; \
        return 404; \
    } \
}' > /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
