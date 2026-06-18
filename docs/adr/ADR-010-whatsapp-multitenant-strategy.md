# ADR-010 - Estrategia WhatsApp multi-tenant

## Status

Aceita

## Contexto

O bot atual e um componente central e potencial SPOF. Em SaaS, multiplas sessoes locais de navegador tendem a aumentar fragilidade operacional.

## Decisao

O alvo estrategico preferencial para o Nexus SaaS e migrar para gateway externo de WhatsApp quando a operacao multi-tenant for autorizada.

## Consequencias

* evita assumir desde cedo um parque de navegadores isolados por tenant
* reduz risco de RAM, QR, sessao e disponibilidade em VPS unica
* ate la, o modelo atual permanece sem expansao operacional multi-tenant
