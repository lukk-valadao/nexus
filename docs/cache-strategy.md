# Estrategia de Cache

## Objetivo

Definir o uso futuro de cache como acelerador controlado, nao como compensacao de query ruim.

## Estado atual

Achados da auditoria:

* existe cache em memoria tenant-aware para `settings` na API e no bot
* a API explicita `no-store` em rotas sensiveis

## Aplicacao atual em `settings`

Na Fase 3:

* a API mantem cache em memoria segregado por `company_id`
* o bot mantem cache em memoria segregado por `company_id`
* o TTL padrao e controlado por `SETTINGS_CACHE_TTL_MS`
* salvar `settings` invalida o cache do tenant na API e tenta notificar o bot para invalidacao imediata
* na indisponibilidade dessa notificacao, o sistema continua funcional e recarrega por TTL

## Diretriz aprovada

Cache futuro:

* Redis
* chaves segregadas por `company_id`
* TTL obrigatorio
* invalidacao explicita para mutacoes criticas

## Candidatos aprovados

* settings por tenant
* catalogo de servicos por tenant
* catalogo de produtos por tenant
* disponibilidade calculada
* dashboard agregado de leitura
* permissao resumida do usuario

## Itens proibidos ou restritos

Nao cachear por padrao:

* tokens
* sessoes sensiveis do WhatsApp
* dados pessoais completos sem justificativa
* qualquer dado sem namespace de tenant

## Convencao de chave

Padrao:

* `tenant:{company_id}:settings:{category}`
* `tenant:{company_id}:services:list`
* `tenant:{company_id}:products:list`
* `tenant:{company_id}:dashboard:summary:{date}`

## Regras de invalidacao

* alterou `settings` -> invalida cache do tenant afetado
* alterou `services` -> invalida lista e disponibilidade correlata
* alterou `products` -> invalida catalogo do tenant
* alterou agenda -> invalida disponibilidade e resumo do dia

## Nao objetivos desta fase

* ligar Redis
* instrumentar cache na API
* otimizar queries via cache imediatamente
