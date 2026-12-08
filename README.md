# Contratos PB | Engeman

Painel para consultar a carteira de contratos, acompanhar vencimentos e identificar oportunidades de relançamento. A base do painel é atualizada a partir de uma planilha Excel.

## Funcionalidades

- Busca por número do contrato, objeto ou local de execução.
- Filtros por segmento (Onshore ou Offshore), palavra-chave, período de encerramento e situação do monitoramento.
- Indicadores de quantidade de contratos, valor fixado, contratos acima de 20 milhões, vencimentos até o fim de 2026 e aderência ao perfil Engeman.
- Previsão mensal de relançamentos com uma data de referência calculada 150 dias antes do término de cada contrato.
- Consulta dos detalhes de cada contrato e revisão de classificações pendentes.
- Importação de Excel com prévia dos contratos incluídos, alterados e removidos antes de publicar a atualização.
- Visão **Informações Gerais** com indicadores, filtros cruzados, gráficos e explorador de contratos, na mesma base publicada.

## Executar localmente

Com Node.js 24 e npm instalados, execute na raiz do repositório:

```bash
npm ci
npm run dev
```

No PowerShell, use `npm.cmd ci` e `npm.cmd run dev` se a execução de `npm.ps1` estiver bloqueada. Se o terminal não reconhecer `npm` nem `npm.cmd`, confirme que a pasta do Node.js está no `PATH` e reabra o terminal.

Abra o [painel local](http://127.0.0.1:8794). A base começa vazia, e os dados importados ficam em memória até o servidor ser encerrado.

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

## General Information dashboard

The `Informações Gerais` view shares the existing authenticated snapshot and editor-only preview and publication workflow. The worker still reads only the workbook's contract sheet and keyword catalog during import. It persists the original row values, source worksheet name, Excel date system, and source line numbers. The analytical view prepares that snapshot in memory and reapplies filters to the prepared records. The original portfolio view, forecast, and review remain available. Legacy snapshots with original rows can be read without migration; reimport to recover exact source line numbers or any missing source columns.

### Source dictionary

The reference workbook, `CONTRATOS PB_DIN_Lq 1.xlsx`, stays outside the repository. Its `Export` sheet is the only source of contractual records. `FUNIL`, `SERV`, `PAL. CHAVE`, `LOCAL`, and `Planilha1` provide context and reference material. Pivot and example sheets do not contribute records or KPI constants.

| Export columns | Meaning in the dashboard |
| --- | --- |
| A `ID`, B `Contrato`, C `ICJ` | Source identifier, contract counting key, and ICJ reference. |
| D `Texto ICJ`, E `Fornecedor` | Description and supplier for filtering and exploration. |
| F `Gerência`, G `Gerente Contrato`, P–R `Nível 2–4`, S `Sigla da Gerência` | Management and hierarchy. Retained with the source row. |
| H `Data Inicio`, I `Data Fim`, J `Vencimento [dias]` | Contract dates and source expiration-day calculation. Year analysis uses I. |
| K `Moeda`, L `Valor Fixado`, M `Saldo Valor Bruto`, N `Saldo do contrato` | Original currency and fixed value drive the financial KPIs. Balance fields are retained with the source row. |
| O `Status_Contrato` | Original status, with missing or unresolved statuses identified separately. |
| T `SITE GERAL`, U `SITE SELEÇÃO` | Site classification, filter, and ranking use T. U remains available in the source. |
| V `Escopo GERAL`, W `Escopo SELEÇÃO` | Scope filter and distribution use V. W remains available in the source. |
| X `Publica` | Estimated publication date, subject to confirmation of an actual tender. |
| Y `Valor * Milhão`, Z `+ 20 Milhões` | Nominal spreadsheet formulas kept for audit. They do not drive the BRL threshold. |

### Metrics, filters, and business rules

- **Market:** distinct normalized contract numbers in the active segment. The consolidated view is the union of the classified segments. Unclassified records have a separate count and remain inspectable. The segment distribution is exclusive for counting and retains the complementary filters while ignoring the main segment selector.
- **Fixed value and +20MM:** validated amounts are shown by original currency with cent-level aggregation. Only confirmed BRL values strictly over R$20,000,000 qualify for the BRL threshold. No exchange-rate or currency-alias assumption is applied. Financial series use one currency at a time. The KPI percent denominator is the visible market recut.
- **Expiration:** valid end dates through December 31 of the selected year count, including past dates. The default year is 2026. Past and upcoming expirations can be distinguished. The exploratory default accepts all statuses, including unavailable ones. A narrower set requires commercial confirmation and can be configured; the status filter can also be applied interactively.
- **Segment and scope:** the module reuses existing location classification evidence against the general site only. The result is provisional. An unidentified site or conflicting evidence warrants review. General site and scope are ranked separately; missing or placeholder values are never treated as verified names. A horizontal scope chart follows the project's dependency-free approach.
- **Profile and strategic stages:** no commercially approved rule was found in the source. The profile can represent adherent, non-adherent and pending. Current records remain pending. The chart compares computable stages independently and marks unverified stages and retention as pending.
- **Cross-filtering:** control selections, removable chips, site/scope bars and expiration years share one analytical context. Card and stage selections use the same calculated contract set in the explorer. The explorer offers local search, sorting, pagination, and a contract detail dialog. Export is unavailable without an explicit export permission.

### Workbook reconciliation and pending decisions

| Check | Observed result |
| --- | --- |
| Record count and key | 11,160 records, 26 headers, 11,160 distinct contract numbers and 9,583 distinct ICJs. The existing importer reports zero blocking errors. The sheet has 81 blank/formatting rows and one subtotal after the header, all excluded. |
| Financial values | The mixed nominal total of 902,155.27 million rounds to the historical FUNIL label 902,155. The workbook contains BRL, USD, EUR and other codes. This match does not establish BRL conversion. `BRL4` and `USD4` require confirmation. |
| Above R$20 million | FUNIL reports 877. The Export nominal formula marks 3,624 across currencies. 2,910 confirmed BRL values exceed the limit, and two equal it. These source-wide audit figures precede the dashboard segment filter. |
| Expiration through 2026 | FUNIL reports 85. Unrestricted Export yields 3,738 before segment selection, including 644 Liberado/Aprovado, 1,538 with `#`, 526 Cancelado and 471 Desativado. Commercial status eligibility and funnel eligibility remain open. |
| Operational classification | The five-site hypothesis yields 1,846 Offshore records from SITE GERAL versus 1,844 in FUNIL. Recognized Onshore sites account for 1,135 more. The classified union has 2,981 contracts; 8,179 remain unclassified. The historical Onshore total does not validate classifying the remainder as Onshore. |
| Publication estimate | The shared Excel formula subtracts 150 days from column I; all 11,160 cached dates match. |
| Profile and strategic areas | SERV, PAL. CHAVE, FUNIL and the selection fields provide candidate evidence. They do not define complete eligibility, cumulative funnel, or negative profile rules. |

Run `npm test` to build the application and verify analytical rules, source provenance, subtotals and the existing permissions and publication flow with anonymized synthetic fixtures. Run `npm run build` to verify the standalone build. No separate lint or type-checking tools are configured in this JavaScript project.

## Hospedagem

A aplicação usa um worker para servir a interface e a API. O ambiente de hospedagem fornece a identidade do usuário e o armazenamento da base por meio do vínculo `BUCKET`. A variável `CONTRACT_EDITORS` permite configurar editores adicionais.
