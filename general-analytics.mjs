import { keyFor } from './analytics.mjs';
import { classify, normalize } from './classification.mjs';

export const generalRules = Object.freeze({
  cutoffYear: 2026,
  thresholdCents: 2_000_000_000n,
  eligibleStatuses: null,
  profileFor: null
});

const exportFields = {
  id: ['ID'],
  contractNumber: ['CONTRATO', 'NUMERO DO CONTRATO', 'Nº DO CONTRATO'],
  icj: ['ICJ'],
  description: ['TEXTO ICJ', 'OBJETO OU ESCOPO', 'OBJETO'],
  supplier: ['FORNECEDOR', 'CONTRATADA', 'EMPRESA CONTRATADA'],
  management: ['GERENCIA'],
  contractManager: ['GERENTE CONTRATO'],
  startDate: ['DATA INICIO', 'DATA DE INICIO'],
  endDate: ['DATA FIM', 'DATA DE FIM', 'DATA DE TERMINO'],
  expirationDays: ['VENCIMENTO [DIAS]'],
  originalCurrency: ['MOEDA'],
  fixedValue: ['VALOR FIXADO', 'VALOR FIXADOR'],
  grossBalance: ['SALDO VALOR BRUTO', 'SALDO DE VALOR BRUTO'],
  balancePercentage: ['SALDO DO CONTRATO'],
  contractStatus: ['STATUS CONTRATO'],
  hierarchyLevel2: ['NIVEL 2'],
  hierarchyLevel3: ['NIVEL 3'],
  hierarchyLevel4: ['NIVEL 4'],
  managementCode: ['SIGLA DA GERENCIA'],
  generalSite: ['SITE GERAL'],
  selectedSite: ['SITE SELECAO'],
  generalScope: ['ESCOPO GERAL'],
  selectedScope: ['ESCOPO SELECAO'],
  estimatedPublicationDate: ['PUBLICA'],
  valueInMillions: ['VALOR * MILHAO'],
  aboveTwentyMillion: ['+ 20 MILHOES']
};
const profileLabels = { adherent: 'Aderente', 'not-adherent': 'Não aderente', pending: 'Não classificado' };
const segmentLabels = {
  ONSHORE: 'Onshore',
  OFFSHORE: 'Offshore',
  BOTH: 'Onshore e Offshore',
  UNCLASSIFIED: 'Não classificados'
};
const currencies = new Set(Intl.supportedValuesOf('currency'));
const statusStages = [
  'APROVADO',
  'AGUARDANDO APROVACAO / CONFERENCIA',
  'CANCELADO',
  'DESATIVADO',
  'AGUARDANDO LIBERACAO ADMINISTRATIVA',
  'REJEITADO'
];
const knownStatuses = new Set(
  ['LIBERADO', 'BLOQUEADO SEM LIMITE'].flatMap((state) => statusStages.map((stage) => state + '/' + stage))
);
const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const clean = (value) => {
  const text = String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  return ['', '#', '-'].includes(text) ? null : text;
};
const fieldKey = (value) => normalize(value).replace(/[_\s]+/g, ' ');
const optionKey = (value) => (value == null ? 'missing' : normalize(value));
const validDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !value.startsWith('0000-') &&
  new Date(value).toJSON()?.slice(0, 10) === value;

function readDate(value, dateSystem) {
  const text = clean(value);
  if (text === null) return null;
  if (validDate(text)) return text;
  const brazilian = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (brazilian) {
    const iso = [brazilian[3], brazilian[2], brazilian[1]].join('-');
    return validDate(iso) ? iso : null;
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const serial = Math.floor(Number(text));
  if (serial > 2_957_003 || (dateSystem !== 1904 && (serial < 1 || serial === 60))) return null;
  const offset = dateSystem === 1904 ? 24107 : serial < 60 ? 25568 : 25569;
  const iso = new Date((serial - offset) * 86_400_000).toJSON()?.split('T')[0];
  return iso && validDate(iso) ? iso : null;
}

// Centavos como BigInt mantêm os subtotais exatos, inclusive quando a soma excede a faixa segura de Number.
function readCents(value) {
  let input = clean(value);
  if (input === null) return null;
  input = input.replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (input.includes(',')) {
    if (!/^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(input)) return null;
    input = input.replace(/\./g, '').replace(',', '.');
  }
  const parts = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(input);
  if (!parts) return null;
  const [, sign, integer, fraction = '', exponent = '0'] = parts;
  const shift = Number(exponent) + 2 - fraction.length;
  if (!Number.isInteger(shift) || shift > 60 || shift < -60 || integer.length + fraction.length > 60)
    return null;
  const coefficient = BigInt(integer + fraction);
  if (shift >= 0) return (sign === '-' ? -coefficient : coefficient) * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  const quotient = coefficient / divisor;
  const remainder = coefficient % divisor;
  const rounded = quotient + (2n * remainder >= divisor ? 1n : 0n);
  return sign === '-' ? -rounded : rounded;
}

function optionList(records, field, missingLabel = 'Não informado') {
  const options = new Map();
  for (const record of records) {
    const label = record[field];
    const key = optionKey(label);
    if (!options.has(key)) options.set(key, label ?? missingLabel);
  }
  return Array.from(options, ([key, label]) => ({ key, label })).sort(
    (a, b) => Number(a.key === 'missing') - Number(b.key === 'missing') || collator.compare(a.label, b.label)
  );
}

// A perspectiva operacional usa SITE GERAL e o classificador já adotado para instalações conhecidas.
function siteSegment(sites, cache) {
  const tags = new Set();
  for (const site of sites) {
    const key = normalize(site).replace(/\s*[-–—]\s*/g, '-');
    if (!cache.has(key)) {
      const location = key === 'UN-RNCE' ? 'RNCE' : key;
      cache.set(key, classify({ scopes: [], locations: [location] }).tags);
    }
    for (const tag of cache.get(key)) tags.add(tag);
  }
  return tags.size === 2 ? 'BOTH' : (tags.values().next().value ?? 'UNCLASSIFIED');
}

export function prepareGeneralData(base = {}, overrides = {}) {
  const rules = { ...generalRules, ...overrides };
  const headers = (base.exportHeaders ?? []).map(fieldKey);
  const columns = Object.fromEntries(
    Object.entries(exportFields).map(([field, aliases]) => [
      field,
      headers.findIndex((header) => aliases.includes(header))
    ])
  );
  const available = columns.contractNumber >= 0;
  const findings = new Map();
  const addFinding = (key, label, entry) => {
    if (!findings.has(key)) findings.set(key, { key, label, count: 0, examples: [] });
    const finding = findings.get(key);
    finding.count++;
    if (entry && finding.examples.length < 20) finding.examples.push(entry);
  };
  const missingHeaders = Object.keys(exportFields).filter((field) => columns[field] === -1);
  const get = (row, field) => row[columns[field]];
  const dateSystem = base.excelDateSystem === 1904 ? 1904 : 1900;
  const grouped = new Map();
  const segmentCache = new Map();
  let processedRows = 0;
  let missingRows = 0;
  let duplicateRows = 0;

  if (available) {
    for (const contract of base.contracts ?? []) {
      if (!contract.exportRows?.length) {
        missingRows++;
        addFinding('missing-source', 'Contratos sem linha Export preservada', {
          contractNumber: contract.id,
          sourceRows: []
        });
        continue;
      }
      for (const [index, row] of contract.exportRows.entries()) {
        processedRows++;
        const line = Number(contract.exportLineNumbers?.[index]);
        const sourceRows = Number.isSafeInteger(line) && line > 0 ? [line] : [];
        const contractNumber = clean(get(row, 'contractNumber'));
        if (!contractNumber) {
          missingRows++;
          addFinding('missing-contract', 'Linhas sem número de contrato', {
            contractNumber: null,
            sourceRows
          });
          continue;
        }
        const key = keyFor(contractNumber);
        if (!grouped.has(key)) grouped.set(key, { key, contractNumber, rows: [], sourceRows: [] });
        const group = grouped.get(key);
        group.rows.push(row);
        group.sourceRows.push(...sourceRows);
      }
    }
  }

  const records = [];
  for (const { key, contractNumber, rows, sourceRows } of grouped.values()) {
    const source = { contractNumber, sourceRows };
    if (rows.length > 1) {
      duplicateRows += rows.length - 1;
      addFinding('duplicate', 'Contratos com mais de uma linha de origem', source);
    }
    const values = (field, convert = clean, identity = normalize) => [
      ...new Map(
        rows
          .map((row) => convert(get(row, field)))
          .filter((value) => value !== null)
          .map((value) => [identity(value), value])
      ).values()
    ];
    const single = (field, entries = values(field)) => {
      if (entries.length > 1) {
        addFinding('conflicting-fields', 'Campos conflitantes em linhas do mesmo contrato', {
          ...source,
          field
        });
        return null;
      }
      return entries[0] ?? null;
    };
    const joined = (field) => values(field).join(' / ') || null;
    const readDateField = (field, findingKey, label) => {
      const read = (value) => readDate(value, dateSystem);
      if (rows.some((row) => clean(get(row, field)) && !read(get(row, field)))) {
        addFinding(findingKey, label, source);
        return null;
      }
      return single(field, values(field, read));
    };
    const originalCurrency = joined('originalCurrency');
    const currencyCode = single(
      'originalCurrency',
      values('originalCurrency', (value) => clean(value)?.toUpperCase() ?? null)
    );
    const currency = currencies.has(currencyCode) ? currencyCode : null;
    if (!currency)
      addFinding('currency', 'Moeda ausente, desconhecida ou sem equivalência confirmada', source);
    const readFixedValue = (value) =>
      /^R\$/i.test(clean(value) ?? '') && currencyCode !== 'BRL' ? null : readCents(value);
    const candidateAmounts = values('fixedValue', readFixedValue, String);
    const invalidAmount = rows.some(
      (row) => clean(get(row, 'fixedValue')) && readFixedValue(get(row, 'fixedValue')) === null
    );
    const fixedValueCents = invalidAmount ? null : single('fixedValue', candidateAmounts);
    if (fixedValueCents === null)
      addFinding('fixed-value', 'Valor Fixado ausente, inválido ou conflitante', source);
    const sites = values('generalSite');
    const segment = siteSegment(sites, segmentCache);
    const site = single('generalSite', sites);
    const scope = single('generalScope');
    const supplier = single('supplier');
    if (segment === 'UNCLASSIFIED') addFinding('segment', 'Segmento operacional não identificado', source);
    if (!site || !scope || !supplier)
      addFinding('dimensions', 'Site geral, escopo geral ou fornecedor ausente', source);
    const contractStatus = single('contractStatus');
    if (!contractStatus) addFinding('missing-status', 'Status contratual não informado', source);
    else if (!knownStatuses.has(normalize(contractStatus)))
      addFinding('unrecognized-status', 'Status fora do vocabulário observado na fonte', source);
    const startDate = readDateField('startDate', 'invalid-start-date', 'Data de início inválida');
    const endDate = readDateField('endDate', 'invalid-end-date', 'Data de encerramento inválida');
    if (!endDate) addFinding('missing-end-date', 'Sem data de encerramento utilizável', source);
    const estimatedPublicationDate = readDateField(
      'estimatedPublicationDate',
      'invalid-publication-date',
      'Previsão de publicação inválida'
    );
    const record = {
      key,
      contractNumber,
      sourceRows,
      site,
      scope,
      supplier,
      segment,
      id: single('id'),
      icj: joined('icj'),
      description: joined('description'),
      management: single('management'),
      contractManager: single('contractManager'),
      startDate,
      endDate,
      estimatedPublicationDate,
      expirationDays: single('expirationDays'),
      currency,
      originalCurrency,
      fixedValueCents,
      grossBalanceCents: single('grossBalance', values('grossBalance', readCents, String)),
      balancePercentage: single('balancePercentage'),
      contractStatus,
      hierarchyLevel2: single('hierarchyLevel2'),
      hierarchyLevel3: single('hierarchyLevel3'),
      hierarchyLevel4: single('hierarchyLevel4'),
      managementCode: single('managementCode'),
      selectedSite: single('selectedSite'),
      selectedScope: single('selectedScope'),
      sourceValueInMillions: single('valueInMillions'),
      sourceAboveTwentyMillion: single('aboveTwentyMillion')
    };
    const profile = rules.profileFor?.(record);
    record.profile = profile === 'adherent' || profile === 'not-adherent' ? profile : 'pending';
    record.search = normalize(
      [record.contractNumber, record.icj, record.description, supplier, site, scope].join(' ')
    );
    records.push(record);
  }
  return {
    available,
    records,
    rules,
    updatedAt: base.updatedAt ?? null,
    quality: {
      processedRows,
      uniqueContracts: records.length,
      duplicateRows,
      missingRows,
      missingHeaders,
      findings: [...findings.values()]
    },
    options: {
      site: optionList(records, 'site'),
      scope: optionList(records, 'scope'),
      supplier: optionList(records, 'supplier'),
      status: optionList(records, 'contractStatus'),
      currency: optionList(records, 'currency', 'Não validada'),
      profile: Object.entries(profileLabels).map(([key, label]) => ({ key, label }))
    }
  };
}

const makeSummary = () => ({ count: 0, pricedCount: 0, amounts: new Map() });

function add(summary, record) {
  summary.count++;
  if (record.currency !== null && record.fixedValueCents !== null) {
    summary.pricedCount++;
    summary.amounts.set(
      record.currency,
      (summary.amounts.get(record.currency) ?? 0n) + record.fixedValueCents
    );
  }
}

const share = (part, total) =>
  part === null || total === null || !total ? null : Number(part) / Number(total);
function describe(key, label, summary, total, currency) {
  const amount = summary.amounts.get(currency) ?? null;
  return {
    key,
    label,
    amount,
    count: summary.count,
    pricedCount: summary.pricedCount,
    values: Array.from(summary.amounts, ([currency, cents]) => ({ currency, cents })).sort((a, b) =>
      a.currency.localeCompare(b.currency)
    ),
    share: share(summary.count, total.count),
    valueShare: share(amount, total.amounts.get(currency) ?? null)
  };
}

function groupBy(records, metric, currency, total) {
  const groups = new Map();
  for (const record of records) {
    const { key, label } = metric(record);
    if (!groups.has(key)) groups.set(key, { label, summary: makeSummary() });
    add(groups.get(key).summary, record);
  }
  return Array.from(groups, ([key, { label, summary }]) => describe(key, label, summary, total, currency));
}

export function analyzeGeneralData(prepared, filters = {}, today = new Date().toISOString().slice(0, 10)) {
  const { rules } = prepared;
  const selectedYear = Number(filters.cutoffYear);
  const cutoffYear =
    Number.isInteger(selectedYear) && selectedYear >= 1900 && selectedYear <= 9999
      ? selectedYear
      : rules.cutoffYear;
  const cutoff = cutoffYear + '-12-31';
  const selectedCurrency = currencies.has(filters.currency) ? filters.currency : null;
  const valueCurrency = currencies.has(filters.valueCurrency)
    ? filters.valueCurrency
    : (selectedCurrency ?? 'BRL');
  const hasMin = clean(filters.minValue) !== null;
  const hasMax = clean(filters.maxValue) !== null;
  const min = readCents(filters.minValue);
  const max = readCents(filters.maxValue);
  const rangeIssue =
    (hasMin || hasMax) && !selectedCurrency
      ? 'currency'
      : (hasMin && min === null) || (hasMax && max === null)
        ? 'invalid'
        : min !== null && max !== null && min > max
          ? 'order'
          : null;
  const optionFilters = [
    ['site', 'site'],
    ['scope', 'scope'],
    ['supplier', 'supplier'],
    ['status', 'contractStatus'],
    ['currency', 'currency']
  ];
  const activeOptions = optionFilters.filter(([filter]) => filters[filter]);
  const comparison = prepared.records.filter(
    (record) =>
      activeOptions.every(([filter, field]) => optionKey(record[field]) === filters[filter]) &&
      (!filters.profile || record.profile === filters.profile) &&
      (!filters.year || (record.endDate?.slice(0, 4) ?? 'missing') === String(filters.year)) &&
      (rangeIssue ||
        (!hasMin && !hasMax) ||
        (record.fixedValueCents !== null &&
          (!hasMin || record.fixedValueCents >= min) &&
          (!hasMax || record.fixedValueCents <= max)))
  );
  const perspective = ['ONSHORE', 'OFFSHORE'].includes(filters.segment) ? filters.segment : 'all';
  const marketRecords = comparison.filter((record) =>
    perspective === 'all'
      ? record.segment !== 'UNCLASSIFIED'
      : record.segment === perspective || record.segment === 'BOTH'
  );
  const unclassifiedRows = comparison.filter((record) => record.segment === 'UNCLASSIFIED');
  const unclassified = unclassifiedRows.length;
  const eligible = rules.eligibleStatuses === null ? null : new Set(rules.eligibleStatuses.map(optionKey));
  const isLarge = (record) =>
    record.currency === 'BRL' &&
    record.fixedValueCents !== null &&
    record.fixedValueCents > rules.thresholdCents;
  const isEnding = (record) =>
    Boolean(
      record.endDate &&
        record.endDate <= cutoff &&
        (!eligible || eligible.has(optionKey(record.contractStatus)))
    );
  const metricRows = {
    market: marketRecords,
    large: marketRecords.filter(isLarge),
    profile: marketRecords.filter((record) => record.profile === 'adherent'),
    ending: marketRecords.filter(isEnding)
  };
  const summaries = Object.fromEntries(
    Object.entries(metricRows).map(([key, rows]) => {
      const summary = makeSummary();
      for (const record of rows) add(summary, record);
      return [key, summary];
    })
  );
  const total = summaries.market;
  const card = (key, label) => describe(key, label, summaries[key], total, valueCurrency);
  const market = { ...card('market', 'Mercado geral'), unclassifiedCount: unclassified };
  const large = {
    ...card('large', 'Contratos +20MM'),
    undeterminedCount: marketRecords.filter(
      (record) => record.currency !== 'BRL' || record.fixedValueCents === null
    ).length
  };
  const pending = (key, label) => ({
    key,
    label,
    pending: true,
    count: null,
    amount: null,
    pricedCount: 0,
    share: null,
    valueShare: null,
    values: []
  });
  const pendingProfileRows = marketRecords.filter((record) => record.profile === 'pending');
  const profilePending =
    !rules.profileFor || (marketRecords.length > 0 && pendingProfileRows.length === marketRecords.length);
  const profile = {
    ...(profilePending ? pending('profile', 'Perfil Engeman') : card('profile', 'Perfil Engeman')),
    unclassifiedCount: pendingProfileRows.length
  };
  const endedCount = metricRows.ending.filter((record) => record.endDate < today).length;
  const ending = {
    ...card('ending', 'Encerramentos até ' + cutoffYear),
    endedCount,
    upcomingCount: summaries.ending.count - endedCount,
    ineligibleCount: marketRecords.filter(
      (record) => record.endDate && record.endDate <= cutoff && !isEnding(record)
    ).length
  };
  const explorerRows =
    filters.metric === 'unclassified'
      ? unclassifiedRows
      : filters.metric === 'profile' && profile.pending
        ? pendingProfileRows
        : ['large', 'profile', 'ending'].includes(filters.metric)
          ? metricRows[filters.metric]
          : marketRecords;
  const query = normalize(filters.query);
  const records = query ? explorerRows.filter((record) => record.search.includes(query)) : explorerRows;
  const comparisonTotal = makeSummary();
  for (const record of comparison) add(comparisonTotal, record);
  const segmentGroups = new Map(
    groupBy(
      comparison,
      (record) => ({
        key: record.segment,
        label: segmentLabels[record.segment]
      }),
      valueCurrency,
      comparisonTotal
    ).map((group) => [group.key, group])
  );
  const segments = Object.entries(segmentLabels).flatMap(([key, label]) => {
    if (segmentGroups.has(key)) return [segmentGroups.get(key)];
    return key === 'BOTH' ? [] : [describe(key, label, makeSummary(), comparisonTotal, valueCurrency)];
  });
  const yearGroups = groupBy(
    marketRecords,
    (record) => {
      const year = record.endDate?.slice(0, 4);
      return { key: year ?? 'missing', label: year ?? 'Sem data válida' };
    },
    valueCurrency,
    total
  ).sort((a, b) => collator.compare(a.key, b.key));
  const ranking = (field) =>
    groupBy(
      marketRecords,
      (record) => ({
        key: optionKey(record[field]),
        label: record[field] ?? 'Não informado'
      }),
      valueCurrency,
      total
    ).sort((a, b) => b.count - a.count || collator.compare(a.label, b.label));
  return {
    market,
    records,
    cards: [market, large, profile, ending],
    valueCurrency,
    cutoffYear,
    unclassified,
    rangeIssue,
    rangeRequiresCurrency: rangeIssue === 'currency',
    years: yearGroups,
    segments,
    sites: ranking('site'),
    scopes: ranking('scope'),
    funnel: [
      { ...market, retention: null, valueRetention: null },
      { ...large, retention: large.share, valueRetention: large.valueShare },
      { ...pending('strategic', 'Áreas e escopos estratégicos'), retention: null, valueRetention: null },
      {
        ...pending('strategicEnding', 'Estratégicos com encerramento até ' + cutoffYear),
        retention: null,
        valueRetention: null
      }
    ]
  };
}
