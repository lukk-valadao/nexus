# Guia Oficial de Fluxo Git, Revisão e Deploy do Nexus

## Objetivo

Garantir que nenhuma alteração chegue à produção sem validação explícita.

O fluxo do Nexus separa claramente:

* Desenvolvimento
* Integração
* Homologação
* Produção

Dessa forma, colaboradores podem trabalhar com segurança sem risco de impactar a infraestrutura da AWS ou usuários finais.

---

# Estrutura de Branches

```text
feature/*     → desenvolvimento individual
master        → integração e validação
production    → ambiente de produção
```

## Responsabilidade de cada branch

### feature/*

Branches temporárias para desenvolvimento.

Exemplos:

```text
feature/onboarding-flow
feature/appointment-engine
feature/ai-router
feature/aws-deploy
```

Nenhuma feature deve ser desenvolvida diretamente em master ou production.

---

### master

Branch principal de integração.

Todo código aprovado entra primeiro em master.

Objetivos:

* revisão técnica
* validação funcional
* testes locais
* homologação

Master representa:

> Código aceito no projeto, mas ainda não autorizado para produção.

---

### production

Branch exclusiva para deploy.

Qualquer alteração nesta branch é considerada autorizada para publicação.

Production representa:

> Código aprovado para execução na VPS da AWS.

---

# Fluxo de Desenvolvimento

## 1. Atualizar ambiente local

```bash
git checkout master
git pull origin master
```

---

## 2. Criar branch da etapa

```bash
git checkout -b feature/nome-da-etapa
```

Exemplo:

```bash
git checkout -b feature/onboarding-flow
```

---

## 3. Desenvolver

Realizar alterações normalmente.

---

## 4. Commit

```bash
git add .
git commit -m "feat: implement onboarding flow"
```

---

## 5. Publicar branch

```bash
git push origin feature/onboarding-flow
```

---

# Fluxo de Revisão

## 6. Abrir Pull Request

```text
feature/* → master
```

Objetivo:

* revisão de código
* revisão arquitetural
* validação funcional

Após aprovação:

```text
feature/*
    ↓
master
```

---

# Fluxo de Homologação

Toda validação deve ocorrer a partir de master.

Itens recomendados:

* build do projeto
* testes automatizados
* validação de fluxos
* validação de banco de dados
* validação de APIs
* validação dos fluxos conversacionais

Somente após homologação concluída o código poderá seguir para produção.

---

# Fluxo de Produção

## 7. Autorizar deploy

Somente o responsável pelo projeto realiza esta etapa.

```bash
git checkout production
git pull origin production

git merge master

git push origin production
```

Resultado:

```text
master
    ↓
production
```

---

## 8. Deploy Automático

Push em production dispara:

```text
GitHub Actions
        ↓
AWS EC2 Nexus Lab
        ↓
Docker Compose
        ↓
Atualização da aplicação
```

Nenhum deploy deve ocorrer a partir de master.

Somente production possui autorização para publicar.

---

# Fluxo Visual

```text
feature/*
    ↓
Pull Request

master
    ↓
Validação
    ↓
Autorização Manual

production
    ↓
GitHub Actions
    ↓
AWS EC2
    ↓
Nexus
```

---

# Regra Mental

```text
Merge em master
=
Código aprovado para o projeto
```

```text
Merge em production
=
Deploy autorizado
```

---

# Proteção de Branches

## Branch master

Recomendado:

* bloquear push direto
* exigir Pull Request
* exigir revisão

---

## Branch production

Obrigatório:

* bloquear push direto
* exigir Pull Request
* exigir aprovação do responsável
* exigir status checks aprovados
* impedir force push
* impedir exclusão da branch

---

# Política de Deploy

É proibido:

* alterar produção diretamente na VPS
* realizar hotfix sem registro no Git
* editar arquivos manualmente em containers

Toda alteração deve seguir:

```text
Git
    ↓
Pull Request
    ↓
Production
    ↓
GitHub Actions
    ↓
AWS
```

---

# Infraestrutura Atual do Nexus

Ambiente atual:

* AWS EC2
* Ubuntu 24.04 LTS
* Docker
* Docker Compose
* Fail2Ban
* Elastic IP fixo
* GitHub como origem única do código

Toda configuração da VPS deve ser reproduzível através de documentação e versionamento.
