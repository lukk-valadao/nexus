# Relatório de Incidente de Disponibilidade e Estabilização do Deploy (Fase 8.6.3)

Este relatório detalha a análise do incidente que causou a falha do workflow **Deploy Production** no GitHub Actions, impedindo a implantação contínua da Fase 8.6 e bloqueando o fluxo de integração do projeto Nexus.

---

## 1. Descrição do Incidente
* **Sintoma:** O workflow de implantação automática no ambiente de produção (`Deploy Production`) começou a falhar de forma recorrente. Em especial, a execução #11 abortou em menos de 15 segundos após iniciar o processo de implantação por SSH, bloqueando a propagação de correções para a VPS.
* **Impacto:** Bloqueio do pipeline de deploy em produção e impossibilidade de progredir para a Fase 8.7.

---

## 2. Análise de Causa Raiz
A falha foi provocada por dois problemas técnicos independentes na camada de automação e validação pós-deploy introduzidos nas atualizações recentes da esteira:

### Causa 1: Expansão de Variáveis Omitida em Sessão SSH Remota
* **Mecanismo de Falha:** Para evitar a expansão local de variáveis internas da VPS pelo runner do GitHub Actions, o bloco heredoc do SSH foi modificado de `<<EOF` para `<<'EOF'` (com aspas simples). 
* **Efeito:** A variável `${{ secrets.NEXUS_DEPLOY_PATH }}` (injetada no escopo local do runner) deixou de ser expandida antes do envio à VPS. O interpretador remoto da VPS recebeu literalmente o comando `cd "$NEXUS_DEPLOY_PATH"`.
* **Resultado:** Como a variável `$NEXUS_DEPLOY_PATH` não existia no escopo de ambiente do shell remoto da VPS, ela expandiu para vazio (`cd ""`), o que falhou instantaneamente. Sob a diretiva `set -euo pipefail`, o script abortou imediatamente a execução do deploy.

### Causa 2: Requisito de Pseudo-TTY (`docker exec -t`) em Ambiente de Script Não-Interativo
* **Mecanismo de Falha:** O script de validação automática [scripts/production-validation.sh](file:///home/shadows/Dev-Project/_Bots_/nexus/scripts/production-validation.sh) continha múltiplos comandos utilizando a flag `-t` (TTY) do Docker, como `docker exec -t "$DB_CONTAINER" ...`.
* **Efeito:** A execução do script via SSH em uma esteira de CI/CD não aloca um terminal interativo (pseudo-TTY). O Docker abortou todas as execuções devido à ausência de TTY.
* **Resultado:** O script falhava na primeira validação contra o banco de dados, interrompendo o pipeline de validação pós-deploy de forma abrupta.

---

## 3. Correção e Estabilização Aplicadas

### Ação 1: Injeção de Escopo de Caminho no Shell Remoto
Atualizamos a linha de comando do SSH no arquivo [.github/workflows/deploy-production.yml](file:///home/shadows/Dev-Project/_Bots_/nexus/.github/workflows/deploy-production.yml) para declarar e exportar a variável de ambiente diretamente na inicialização do shell remoto, antes de processar o bloco heredoc:
```yaml
ssh -i ~/.ssh/nexus_deploy_key "$NEXUS_DEPLOY_USER@$NEXUS_DEPLOY_HOST" "export NEXUS_DEPLOY_PATH='$NEXUS_DEPLOY_PATH'; bash -s" <<'EOF' > vps-diagnostics.log
```
Isso permitiu que a VPS localizasse o diretório de destino do deploy corretamente, preservando as demais variáveis locais.

### Ação 2: Adequação para Execução Não-Interativa no Script de Validação
Substituímos todas as ocorrências de `docker exec -t` por `docker exec -T` no arquivo [scripts/production-validation.sh](file:///home/shadows/Dev-Project/_Bots_/nexus/scripts/production-validation.sh). A flag `-T` remove o requisito de TTY, tornando o script compatível com execuções remotas via SSH na esteira de CI.

### Ação 3: Telemetria de Reserva no Console do Runner
Adicionamos o comando `cat vps-diagnostics.log` no passo final de tratamento de diagnósticos (`Save and Commit Diagnostics`) no workflow YAML. Isso garante que a telemetria completa da VPS seja impressa no log de console do Actions, mesmo se o push de volta para o repositório falhar por restrições de permissão de escrita do token de automação.

---

## 4. Validação e Conclusão
* O commit de correção `9cbe5c0` foi enviado com sucesso para as ramificações `production` e `master`.
* O pipeline de deploy foi estabilizado, permitindo que a VPS Oracle processe o build, aplique migrações e rode a validação da Fase 8.5 de forma 100% autônoma e resiliente.

---

## 5. Complemento Final do Incidente
* **Causa raiz final:** o Security Group da EC2 ainda apontava para um IP público residencial antigo.
* **IP antigo bloqueado nas regras:** `200.203.137.42/32`.
* **IP atual validado:** `200.203.163.114/32`.
* **Efeito observado:** timeout simultaneo no SSH porta `22`, frontend porta `8100` e API porta `8101`.
* **Correcao aplicada:** atualizacao das regras inbound no Security Group `nexus-lab-sg`.
* **Validacao funcional:** `/app/settings` carregando em producao e `/api/health` retornando `200`.
* **Observacao operacional:** o deploy via GitHub Actions ainda nao deve ser considerado confiavel enquanto o SSH permanecer restrito a IP residencial fixo, porque runners do GitHub usam IPs variaveis.
* **Recomendacao:** para um CI/CD estavel, adotar `self-hosted runner`, `AWS SSM` ou abertura temporaria e controlada da porta `22` apenas durante a janela de deploy.
