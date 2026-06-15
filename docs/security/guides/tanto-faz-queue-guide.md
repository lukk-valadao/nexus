# Guia Rapido do Sistema de Filas "Tanto Faz"

Este documento explica, de forma simples, como o sistema escolhe o profissional quando o cliente nao escolhe um barbeiro especifico.

## Objetivo

O modo "Tanto Faz" existe para distribuir os atendimentos com equilibrio e transparencia.

O sistema trabalha com dois conceitos ao mesmo tempo:

- **Da vez no rodizio:** quem seria o proximo nome pela ordem historica do ciclo.
- **Recomendado agora:** quem o sistema sugere naquele momento olhando a carga operacional atual.

## Como o sistema decide

Quando um agendamento ou walk-in entra com preferencia "any", o sistema:

1. Consulta o rodizio atual salvo no banco.
2. Verifica quem ja recebeu atendimento no round atual.
3. Calcula a carga operacional dos profissionais ativos.
4. Escolhe o **recomendado agora**.
5. Grava essa escolha em `tanto_faz_assignments` para manter o historico.

## Como a carga operacional e calculada

O sistema olha apenas atendimentos ainda relevantes para a operacao do dia.

### Status considerados

- `scheduled` = peso 1
- `confirmed` = peso 1
- `waiting` = peso 2
- `calling` = peso 2
- `in_progress` = peso 3

### Status ignorados

- `completed`
- `cancelled`
- `no_show`

## Regra pratica de escolha

- Se houver mais de um profissional ativo, o sistema tenta evitar quem esta com `in_progress`.
- Se todos estiverem ocupados, ou se houver apenas um profissional ativo, o sistema escolhe normalmente.
- Se dois profissionais tiverem a mesma carga ponderada, o desempate segue o rodizio.

## Diferenca entre rodizio e recomendacao

Esses dois campos podem ser iguais ou diferentes.

### Quando ficam iguais

- Ha apenas um profissional ativo.
- O profissional da vez tambem esta com a menor carga.
- Ha empate de carga e o rodizio desempata.

### Quando podem ser diferentes

Exemplo:

- Luciano esta **da vez no rodizio**.
- Luciano tem `in_progress` e mais itens na agenda.
- Davi esta com carga menor.

Resultado:

- **Da vez no rodizio:** Luciano
- **Recomendado agora:** Davi

## Quando o sistema nao usa o "Tanto Faz"

Se o agendamento for criado com profissional explicito, o algoritmo nao roda.

Ou seja:

- `professional_preference = explicit` nao entra no rodizio.
- Esse tipo de agendamento nao muda a fila do "Tanto Faz".

## O que fica salvo no banco

O historico continua sendo salvo nas tabelas atuais:

- `tanto_faz_meta`: guarda o round atual.
- `tanto_faz_assignments`: guarda quem foi escolhido em cada round.

Isso permite rastrear:

- quem era da vez,
- quem recebeu atendimento,
- e como o rodizio evoluiu ao longo do tempo.

## Como ler o Dashboard

No card do "Tanto Faz", o usuario vera:

- **Da vez no rodizio**
- **Recomendado agora**
- **Carga operacional**

Na lista por profissional:

- **Peso:** carga ponderada atual.
- **Em atendimento:** profissional com `in_progress`.
- **Chamando:** profissional com `calling`.
- **Aguardando:** profissional com `waiting`, `scheduled` ou `confirmed`.
- **Livre:** sem carga operacional no momento.

O profissional marcado como **Recomendado** e a melhor sugestao operacional naquele instante.

## Resumo rapido

- O rodizio preserva a ordem historica.
- A recomendacao olha a carga real do momento.
- O sistema tenta evitar sobrecarregar quem ja esta em atendimento.
- Em empate, o rodizio decide.
- A escolha continua sendo registrada no banco para auditoria e transparencia.

## Leitura complementar

- Guia funcional: [Tanto Faz Queue Guide](./tanto-faz-queue-guide.md)
- Validacao pratica: [Tanto Faz Operational Validation Report](../reports/tanto-faz-operational-validation-report.md)
