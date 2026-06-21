# Estrategia de Read Replicas

## Objetivo

Preparar o Nexus para futuras replicas de leitura sem introduzir complexidade operacional prematura.

## Estado atual

Hoje a aplicacao opera com:

* um `Pool` PostgreSQL unico na API
* bot com acesso proprio ao mesmo banco
* nenhuma separacao formal entre leitura e escrita

## Conclusao da auditoria

Ainda nao ha justificativa para implantar replica agora, mas ja existe justificativa para desenhar o caminho:

* dashboards
* relatorios
* metricas historicas
* exportacoes

## Diretriz aprovada

### Fase 7.2B (Concluído)

* **Otimização de Índices Multi-Tenant**: Aplicados índices compostos e específicos ordenados por data e status começando com `company_id` em tabelas críticas como `appointments` e `leads`. Isso permite que buscas por tenant reduzam varreduras sequenciais (`Seq Scan`) e maximizem a eficiência em leituras analíticas e operacionais no Primary antes de qualquer escalonamento de topologia.

### Futuro

* writes seguem no primary
* leituras pesadas migram para replica
* relatorios passam a depender de jobs


## Consultas candidatas a replica

* resumo financeiro
* dashboard historico
* consolidacoes de relatorio diario
* consultas de inteligencia
* exportacoes administrativas

## Preparacoes exigidas para Fase 1

* inventariar consultas pesadas
* separar leitura operacional de leitura analitica
* reduzir DDL runtime
* padronizar acesso ao banco para permitir roteamento futuro

## Riscos a evitar

* replica usada para leituras sensiveis a consistencia imediata
* uso de replica antes de isolar tenant
* mix de workloads operacionais e analiticos sem governanca

## Nao objetivos desta fase

* provisionar replica
* mudar pools atuais
* separar codigo entre reader e writer
