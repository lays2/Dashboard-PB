# Contratos PB | Engeman

Painel para consultar a carteira de contratos, acompanhar vencimentos e identificar oportunidades de relançamento. A base do painel é atualizada a partir de uma planilha Excel.

## Funcionalidades

- Busca por número do contrato, objeto ou local de execução.
- Filtros por segmento (Onshore ou Offshore), palavra-chave, período de encerramento e situação do monitoramento.
- Indicadores de quantidade de contratos, valor fixado, contratos acima de 20 milhões, vencimentos até o fim de 2026 e aderência ao perfil Engeman.
- Previsão mensal de relançamentos com uma data de referência calculada 150 dias antes do término de cada contrato.
- Consulta dos detalhes de cada contrato e revisão de classificações pendentes.
- Importação de Excel com prévia dos contratos incluídos, alterados e removidos antes de publicar a atualização.

## Executar localmente

Com Node.js 24 e npm instalados, execute na raiz do repositório:

```bash
npm ci
node build.mjs
node .local-preview.mjs
```

No PowerShell, use `npm.cmd ci` se a execução de `npm.ps1` estiver bloqueada.

Abra o [painel local](http://127.0.0.1:8794). A base começa vazia na primeira execução. Depois que você importar e publicar a planilha, o painel salva a base em `.local-data/contracts.json` e a carrega ao iniciar. A pasta `.local-data/` fica fora do Git.

## Importar a base de contratos

Use um arquivo `.xlsx` de até 12 MB que contenha:

- Uma aba `Pal.chave` com o catálogo de palavras-chave.
- Uma aba `Export` ou `Contratos` com os dados. Se houver apenas uma aba de dados além de `Pal.chave`, ela também será aceita.
- Cabeçalhos na primeira linha da aba de dados para número do contrato, contratada, objeto ou escopo, unidade ou local, valor, data de início e data de término. O cabeçalho da coluna L deve ser `Valor Fixado` (o importador também aceita `Valor Fixador`).

No painel, selecione **Importar Excel**, escolha a planilha e revise as diferenças em relação à base atual. Depois, selecione **Publicar atualização** para aplicar as alterações. Na hospedagem, esse fluxo está disponível para os editores autorizados.

## Estrutura do projeto

| Arquivo | Responsabilidade |
| --- | --- |
| `index.html`, `style.css` e `client.js` | Interface, filtros, indicadores e navegação do painel. |
| `contracts.mjs` | Leitura e validação da planilha e consolidação dos contratos. |
| `classification.mjs` e `analytics.mjs` | Classificação dos contratos e cálculo dos indicadores de monitoramento. |
| `review.mjs` | Comparação entre a planilha importada e a base publicada. |
| `worker.mjs` | Entrega do painel e API de consulta, prévia e publicação da base. |
| `build.mjs` e `.local-preview.mjs` | Compilação e execução local. |

O painel usa HTML, CSS e JavaScript. O esbuild gera o pacote em `dist/server/index.js`. A leitura do Excel usa `fflate` e `fast-xml-parser`.

## Hospedagem

A aplicação usa um worker para servir a interface e a API. O ambiente de hospedagem fornece a identidade do usuário e o armazenamento da base por meio do vínculo `BUCKET`. A variável `CONTRACT_EDITORS` permite configurar editores adicionais.
