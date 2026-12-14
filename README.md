# Observatório Público de Águas Lindas de Goiás

Versão 46.0.0. Ferramenta para entender a cidade, encontrar serviços e acompanhar o dinheiro público, com linguagem acessível, período, unidade e fonte em cada indicador.

A entrada oferece seis necessidades: cidade, serviços, orçamento, transporte, saúde e saneamento, consultar dados. O resumo reúne quatro referências municipais. O histórico distingue Censo e estimativas; o orçamento autorizado não é apresentado como despesa paga.

## Como interpretar os dados

- Confira o ano ou período antes de comparar dois indicadores. A data de atualização da base não torna todos os dados atuais.
- Diferencie Censo, estimativa, meta, valor autorizado e valor pago. Compare medidas com unidades e períodos compatíveis.
- Use Fontes e método para consultar a origem e as limitações. O Observatório é uma iniciativa independente; atendimento, solicitação de serviços e decisões oficiais pertencem aos órgãos responsáveis.

## Aprenda a usar os dados

Quatro modos de leitura: Resumo, Explicado, Guiado e Detalhado. A trilha tem sete passos: identificar indicador, conferir período, entender significado, comparar medidas compatíveis, encontrar serviço, conferir fonte e praticar.

O quiz tem 200 perguntas municipais, cinco fases de 40: Começar, Entender, Comparar, Conferir e Aplicar. Cada pergunta tem quatro alternativas, uma resposta correta, explicação e fonte registrada. A versão 46 inicia o aprendizado sem reaproveitar o progresso anterior e preserva os dados antigos no navegador para recuperação, além das preferências de tema, contraste e leitura.

## Desenvolvimento e validação

Vite, React, TypeScript strict, Tailwind, Recharts, Lucide e PWA/Workbox. Node 24.

```sh
npm ci
npm run dev
npm run build
npm run quality:check
npm run validate:observatorio
npm run audit:quiz
npm run test:audit-guards
npm run test:pwa
npm run test:browser
```

API estática gerada no build: dataset, fontes, saúde e OpenAPI em /observatorio/api/v2/. Consulte [migração da API](docs/api-v2-migracao.md), [metodologia](docs/metodologia.md), [confiabilidade](docs/arquitetura-confiabilidade.md) e [checklist](docs/release-checklist.md).

O site usa GitHub Pages no subcaminho /observatorio/. Publicação depende de CI, sete perfis de navegador e CodeQL para o mesmo commit. A versão 46 foi integrada pela [PR #356](https://github.com/Pabloguilherme01/observatorio/pull/356). A integração do código não comprova a publicação da revisão atual; confira os workflows de Pages e o commit do artefato.
