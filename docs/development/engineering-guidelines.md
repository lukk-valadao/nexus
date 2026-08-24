# Diretrizes de Engenharia de Software — Nexus

## 1. Arquitetura antes do código
Antes de implementar:
```text
docs/
├── architecture/
├── adr/
├── roadmap/
└── operations/
```
Toda funcionalidade relevante deve nascer primeiro na documentação.
Pergunta obrigatória: *"Como isso se encaixa na arquitetura?"* antes de *"Como eu programo isso?"*.

## 2. Git como ferramenta de engenharia
Git registra a evolução do produto com commits semânticos:
- `feat:` nova funcionalidade
- `fix:` correção de bug
- `refactor:` refatoração sem mudança de comportamento
- `docs:` documentação
- `test:` testes automatizados
- `security:` controles de segurança e hardening
- `ci:` workflows e automação de entrega
- `perf:` otimização de performance
- `chore:` tarefas de manutenção

## 3. Estratégia de Branches
- `production`: branch oficial de publicação em produção
- `master`: branch de desenvolvimento e integração
- `feature/*`, `fix/*`, `docs/*`: branches de trabalho

## 4. ADRs (Architecture Decision Records)
Decisões arquiteturais fundamentais registradas em `docs/adr/` documentando:
- Contexto e problema
- Alternativas avaliadas
- Decisão adotada
- Consequências e impactos

## 5. DevSecOps por Padrão
Toda funcionalidade nova deve avaliar:
- **Segurança:** Dados sensíveis, LGPD, consentimento, tenant isolation.
- **Operação:** Logs estruturados, métricas, observabilidade, rollback.
- **Desenvolvimento:** Módulos impactados, suíte de testes unitários e de integração.

## 6. Definição de Pronto (Definition of Done)
Uma entrega só é considerada pronta quando:
- [x] Código implementado e limpo
- [x] Testes automatizados executados e passando
- [x] Documentação técnica e operacional atualizada
- [x] Commits semânticos realizados
- [x] Pull Request revisado e validado
- [x] Deploy validado em ambiente seguro

## 7. Princípio Fundamental de Engenharia
> **Nenhuma funcionalidade relevante é implementada antes de existir entendimento claro do problema, documentação do requisito, análise arquitetural e planejamento de testes e rollback.**
