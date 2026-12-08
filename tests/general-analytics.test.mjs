import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeGeneralData, prepareGeneralData } from '../general-analytics.mjs';

const exportHeaders = [
  'ID',
  'Contrato',
  'ICJ',
  'Texto ICJ',
  'Fornecedor',
  'Gerência',
  'Gerente Contrato',
  'Data Inicio',
  'Data Fim',
  'Vencimento [dias]',
  'Moeda',
  'Valor Fixado',
  'Saldo Valor Bruto',
  'Saldo do contrato',
  'Status_Contrato',
  'Nível 2',
  'Nível 3',
  'Nível 4',
  'Sigla da Gerência',
  'SITE GERAL',
  'SITE SELEÇÃO',
  'Escopo GERAL',
  'Escopo SELEÇÃO',
  'Publica',
  'Valor * Milhão',
  '+ 20 Milhões'
];
const row = (contract, fields = {}) => {
  const selected = {
    Contrato: contract,
    ICJ: 'ICJ-COMPARTILHADO',
    'Texto ICJ': 'Serviço de manutenção',
    Fornecedor: 'Exemplo S.A.',
    'Data Inicio': '2025-02-03',
    'Data Fim': '2026-12-31',
    Moeda: 'BRL',
    'Valor Fixado': '10,00',
    Status_Contrato: 'Liberado/Aprovado',
    'SITE GERAL': 'UN-BS',
    'Escopo GERAL': 'Manutenção',
    Publica: '2026-08-03',
    ...fields
  };
  return exportHeaders.map((header) => selected[header] ?? '');
};
const prepare = (rows, rules, extras = {}) =>
  prepareGeneralData(
    {
      exportHeaders,
      contracts: rows.map((exportRow, index) => ({
        id: exportRow[1],
        exportRows: [exportRow],
        exportLineNumbers: [index + 2],
        profile: 'Sim'
      })),
      ...extras
    },
    rules
  );
const today = '2026-12-08';
const card = (analysis, key) => analysis.cards.find((item) => item.key === key);

test('consolida pelo número do contrato, preserva linhas e exclui o segmento indefinido da união', () => {
  const data = prepare([
    row('A-01'),
    row('a-01', { 'SITE GERAL': 'REPLAN' }),
    row('B-01', { 'SITE GERAL': 'REPLAN' }),
    row('C-01', { 'SITE GERAL': 'UN-RNCE' }),
    row('D-01', { 'SITE GERAL': '-', 'SITE SELEÇÃO': 'UN-BC' }),
    row('', { 'SITE GERAL': 'UN-BC' })
  ]);
  assert.deepEqual(
    data.records.map(({ segment, sourceRows }) => [segment, sourceRows]),
    [
      ['BOTH', [2, 3]],
      ['ONSHORE', [4]],
      ['OFFSHORE', [5]],
      ['UNCLASSIFIED', [6]]
    ]
  );
  assert.equal(data.quality.processedRows, 6);
  assert.equal(data.quality.uniqueContracts, 4);
  assert.equal(data.quality.duplicateRows, 1);
  assert.equal(data.quality.missingRows, 1);
  assert.deepEqual(
    data.quality.findings.find(({ key }) => key === 'duplicate').examples[0].sourceRows,
    [2, 3]
  );
  const total = analyzeGeneralData(data, {}, today);
  assert.equal(total.market.count, 3);
  assert.equal(total.unclassified, 1);
  assert.equal(total.market.amount, 3000n);
  assert.equal(analyzeGeneralData(data, { segment: 'ONSHORE' }, today).market.count, 2);
  assert.equal(analyzeGeneralData(data, { segment: 'OFFSHORE' }, today).market.count, 2);
  assert.deepEqual(
    analyzeGeneralData(data, { metric: 'unclassified' }, today).records.map(({ key }) => key),
    ['D-01']
  );
  assert.equal(
    total.segments.reduce((sum, { count }) => sum + count, 0),
    4
  );
});

test('mantém cada moeda separada e aplica +20MM estritamente ao BRL validado', () => {
  const data = prepare([
    row('PLUS', { 'Valor Fixado': '20.000.000,01' }),
    row('LIMIT', { 'Valor Fixado': '20000000' }),
    row('USD', { Moeda: 'USD', 'Valor Fixado': '20000000.02', '+ 20 Milhões': 'Sim' }),
    row('UNKNOWN', { Moeda: 'BRL4', 'Valor Fixado': '30000000' }),
    row('NOAMOUNT', { 'Valor Fixado': '#' }),
    row('NOAMOUNT', { 'Valor Fixado': 'inválido' })
  ]);
  const analysis = analyzeGeneralData(data, {}, today);
  const large = card(analysis, 'large');
  assert.equal(large.count, 1);
  assert.equal(large.amount, 2_000_000_001n);
  assert.equal(large.undeterminedCount, 3);
  assert.deepEqual(analysis.market.values, [
    { currency: 'BRL', cents: 4_000_000_001n },
    { currency: 'USD', cents: 2_000_000_002n }
  ]);
  assert.equal(analysis.market.pricedCount, 3);
  const usd = analyzeGeneralData(data, { valueCurrency: 'USD' }, today);
  assert.equal(usd.market.count, analysis.market.count);
  assert.equal(usd.market.amount, 2_000_000_002n);
  assert.equal(card(usd, 'large').amount, null);
  assert.deepEqual(data.quality.findings.find(({ key }) => key === 'currency').examples[0].sourceRows, [5]);
  assert.equal(
    analyzeGeneralData(prepare([row('PLUS', { 'Valor Fixado': 2 })], { thresholdCents: 100n }), {}, today)
      .cards[1].count,
    1
  );
});

test('soma centavos acima da precisão de Number e omite conflitos entre linhas', () => {
  const data = prepare([
    row('BIG', { 'Valor Fixado': '90071992547409,93' }),
    row('CENT', { 'Valor Fixado': '0,01' }),
    row('REPEATED', { 'Valor Fixado': '500,00' }),
    row('REPEATED', { 'Valor Fixado': '600,00' }),
    row('ZERO', { 'Valor Fixado': '0' })
  ]);
  const analysis = analyzeGeneralData(data, {}, today);
  assert.equal(analysis.market.amount, 9_007_199_254_740_994n);
  assert.equal(analysis.market.pricedCount, 3);
  assert.equal(data.records.find(({ key }) => key === 'REPEATED').fixedValueCents, null);
  assert.deepEqual(data.quality.findings.find(({ key }) => key === 'conflicting-fields').examples, [
    { contractNumber: 'REPEATED', sourceRows: [4, 5], field: 'fixedValue' }
  ]);
  assert.equal(analyzeGeneralData(prepare([row('ZERO', { 'Valor Fixado': '0' })])).market.amount, 0n);
});

test('distingue datas encerradas, futuras, inválidas e status inelegíveis', () => {
  const rows = [
    row('ENDED', { 'Data Fim': '30/11/2026' }),
    row('FUTURE'),
    row('LATER', { 'Data Fim': '2027-01-01' }),
    row('INVALID', { 'Data Fim': '31/02/2026' }),
    row('INACTIVE', { 'Data Fim': '2026-10-10', Status_Contrato: 'Liberado/Cancelado' }),
    row('UNKNOWN-STATUS', { Status_Contrato: '#' })
  ];
  const data = prepare(rows, { eligibleStatuses: ['Liberado/Aprovado'] });
  const ending = card(analyzeGeneralData(data, {}, today), 'ending');
  assert.equal(ending.count, 2);
  assert.equal(ending.endedCount, 1);
  assert.equal(ending.upcomingCount, 1);
  assert.equal(ending.ineligibleCount, 2);
  assert.equal(card(analyzeGeneralData(data, { cutoffYear: 2027 }, today), 'ending').count, 3);
  assert.equal(card(analyzeGeneralData(prepare(rows), {}, today), 'ending').count, 4);
  const invalid = analyzeGeneralData(data, { year: 'missing' }, today);
  assert.deepEqual(
    invalid.records.map(({ key }) => key),
    ['INVALID']
  );
  assert.equal(card(invalid, 'ending').count, 0);
  assert.equal(data.quality.findings.find(({ key }) => key === 'invalid-end-date').count, 1);
});

test('converte seriais do Excel segundo o calendário da planilha e preserva o cache de publicação', () => {
  const valid1900 = prepare([row('SERIAL', { 'Data Inicio': 59, 'Data Fim': 61, Publica: 61.5 })]);
  assert.deepEqual(
    valid1900.records.map(({ startDate, endDate, estimatedPublicationDate }) => [
      startDate,
      endDate,
      estimatedPublicationDate
    ]),
    [['1900-02-28', '1900-03-01', '1900-03-01']]
  );
  const leapBug = prepare([row('INVALID', { 'Data Fim': 60 })]);
  assert.equal(leapBug.records[0].endDate, null);
  const valid1904 = prepare(
    [row('SERIAL', { 'Data Inicio': 0, 'Data Fim': 1, Publica: 2 })],
    {},
    { excelDateSystem: 1904 }
  );
  assert.equal(valid1904.records[0].startDate, '1904-01-01');
  assert.equal(valid1904.records[0].estimatedPublicationDate, '1904-01-03');
});

test('separa Perfil Engeman da heurística anterior e das etapas estratégicas pendentes', () => {
  const rows = [row('FIT'), row('OUT'), row('UNKNOWN')];
  const unverified = analyzeGeneralData(prepare(rows), { metric: 'profile' }, today);
  assert.equal(card(unverified, 'profile').count, null);
  assert.equal(card(unverified, 'profile').pending, true);
  assert.deepEqual(
    unverified.records.map(({ profile }) => profile),
    ['pending', 'pending', 'pending']
  );
  const rules = {
    profileFor: ({ contractNumber }) => ({ FIT: 'adherent', OUT: 'not-adherent' })[contractNumber]
  };
  const verified = analyzeGeneralData(prepare(rows, rules), { metric: 'profile' }, today);
  assert.equal(card(verified, 'profile').count, 1);
  assert.equal(card(verified, 'profile').unclassifiedCount, 1);
  assert.deepEqual(
    verified.records.map(({ key }) => key),
    ['FIT']
  );
  assert.equal(verified.funnel[2].pending, true);
  assert.equal(verified.funnel[3].retention, null);
});

test('compartilha os filtros analíticos, mantendo apenas o segmento fora da comparação da rosca', () => {
  const data = prepare([
    row('ONE', { 'SITE GERAL': 'REPLAN', 'Valor Fixado': '20100000', Fornecedor: 'Órbita S.A.' }),
    row('TWO', { 'SITE GERAL': 'UN-BS', 'Valor Fixado': '21000000', Fornecedor: 'Orbita S.A.' }),
    row('THREE', { 'SITE GERAL': 'REPLAN', 'Valor Fixado': '22000000', 'Escopo GERAL': 'Consultoria' }),
    row('FOUR', {
      'SITE GERAL': 'REPLAN',
      'Valor Fixado': '25000000',
      Moeda: 'USD',
      Fornecedor: 'Orbita S.A.'
    }),
    row('FIVE', {
      'SITE GERAL': 'REPLAN',
      'Valor Fixado': '23000000',
      'Data Fim': '2027-01-01',
      Fornecedor: 'Orbita S.A.'
    })
  ]);
  const options = {
    segment: 'ONSHORE',
    currency: 'BRL',
    scope: 'MANUTENCAO',
    supplier: 'ORBITA S.A.',
    year: '2026',
    minValue: '20000000',
    metric: 'large'
  };
  assert.equal(data.options.supplier.filter(({ key }) => key === 'ORBITA S.A.').length, 1);
  const result = analyzeGeneralData(data, options, today);
  assert.equal(result.market.count, 1);
  assert.equal(card(result, 'large').count, result.records.length);
  assert.deepEqual(
    result.records.map(({ key }) => key),
    ['ONE']
  );
  assert.deepEqual(
    result.years.map(({ key, count }) => [key, count]),
    [['2026', 1]]
  );
  assert.deepEqual(
    result.segments.map(({ key, count }) => [key, count]),
    [
      ['ONSHORE', 1],
      ['OFFSHORE', 1],
      ['UNCLASSIFIED', 0]
    ]
  );
  const siteFilter = analyzeGeneralData(data, { ...options, site: 'UN-BS' }, today);
  assert.equal(siteFilter.market.count, 0);
  assert.equal(siteFilter.segments.find(({ key }) => key === 'OFFSHORE').count, 1);
  assert.equal(analyzeGeneralData(data, { minValue: '20' }, today).rangeIssue, 'currency');
  assert.equal(analyzeGeneralData(data, { currency: 'BRL', minValue: 'xx' }, today).rangeIssue, 'invalid');
  assert.equal(
    analyzeGeneralData(data, { currency: 'BRL', minValue: '2', maxValue: '1' }, today).rangeIssue,
    'order'
  );
  const search = analyzeGeneralData(data, { ...options, query: 'sem correspondência' });
  assert.equal(search.market.count, 1);
  assert.equal(search.records.length, 0);
});

test('mantém estado vazio e separa ausência da fonte, ausência de valor e zero confirmado', () => {
  const empty = prepareGeneralData({ contracts: [{ id: 'legado', fixedValue: 200, currency: 'BRL' }] });
  assert.equal(empty.available, false);
  assert.deepEqual(empty.records, []);
  const data = prepare([row('MISSING', { 'SITE GERAL': '#', Moeda: '-', 'Valor Fixado': '#' })]);
  const result = analyzeGeneralData(data, {}, today);
  assert.equal(result.market.count, 0);
  assert.equal(result.market.amount, null);
  assert.equal(result.market.share, null);
  assert.deepEqual(result.market.values, []);
  assert.equal(result.unclassified, 1);
  assert.deepEqual(result.years, []);
});
