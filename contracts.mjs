import { unzipSync, strFromU8 } from 'fflate';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { cleanKeyword, keywordTokens } from './keyword-text.mjs';
import { keyFor } from './analytics.mjs';
import { normalize, classify, keywordTerms } from './classification.mjs';

// O parser XML representa elementos repetidos como listas e elementos únicos como objetos.
const list = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  trimValues: false,
  processEntities: true
});
const text = (value) => (typeof value === 'object' && value ? (value['#text'] ?? '') : (value ?? ''));
const rich = (item) =>
  item?.t !== undefined
    ? text(item.t)
    : list(item?.r)
        .map((run) => text(run.t))
        .join('');
// Cada campo aceita os nomes de coluna usados em diferentes versões da planilha.
const aliases = {
  id: ['NÚMERO DO CONTRATO', 'Nº DO CONTRATO', 'CONTRATO'],
  company: ['CONTRATADA', 'EMPRESA CONTRATADA', 'FORNECEDOR'],
  scope: ['OBJETO OU ESCOPO', 'ESCOPO GERAL', 'ESCOPO', 'OBJETO', 'TEXTO ICJ'],
  textoIcj: ['TEXTO ICJ'],
  site: ['SITE GERAL', 'SITE', 'LOCAL'],
  geralScope: ['ESCOPO GERAL', 'OBJETO OU ESCOPO', 'ESCOPO', 'OBJETO'],
  unit: ['UNIDADE', 'SITE GERAL', 'SITE', 'LOCAL'],
  category: ['TIPO DE OPERAÇÃO', 'CLASSIFICAÇÃO'],
  value: ['VALOR', 'VALOR FIXADO'],
  fixedValue: ['VALOR FIXADO'],
  currency: ['MOEDA'],
  brl: ['VALOR EM BRL', 'VALOR EM REAIS', 'VALOR BRL'],
  grossBalance: ['SALDO VALOR BRUTO', 'SALDO DE VALOR BRUTO'],
  start: ['DATA DE INÍCIO', 'DATA INICIO'],
  end: ['DATA DE TÉRMINO', 'DATA FIM', 'DATA DE FIM']
};
// Padroniza termos do catálogo e define os campos em que serão procurados.
const keywordText = (value) => normalize(cleanKeyword(value));
const engemanTerms = new Set(keywordTerms.flatMap((term) => term.split('/').map(keywordText)));
const keywordHeaders = new Set([
  'PAL CHAVE',
  'PAL CHAVES',
  'PALAVRA CHAVE',
  'PALAVRAS CHAVE',
  'SIGLA',
  'SIGLAS',
  'SIGLA PALAVRA CHAVE',
  'SIGLAS PALAVRAS CHAVE',
  'SIGLA OU PALAVRA CHAVE',
  'SIGLAS OU PALAVRAS CHAVE',
  'SIGLA E PALAVRA CHAVE',
  'SIGLAS E PALAVRAS CHAVE',
  'PALAVRAS CHAVES PARA BUSCAR PETRONECT'
]);
const keywordFields = {
  textoIcj: 'Texto ICJ',
  site: 'SITE GERAL',
  siteSelected: 'SITE SELEÇÃO',
  geralScope: 'Escopo GERAL',
  scopeSelected: 'Escopo SELEÇÃO'
};
// Aceita datas ISO, datas brasileiras e números de série do Excel. O deslocamento depende do calendário da pasta.
function date(value, offset) {
  if (!value) return null;
  if (/^\d{4}-\d\d-\d\d$/.test(value) && new Date(value).toJSON()?.slice(0, 10) === value) return value;
  const parts = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(value);
  if (parts) return date(parts[3] + '-' + parts[2] + '-' + parts[1], offset);
  if (/^\d+(\.\d+)?$/.test(value) && Number(value) > 0 && Number(value) < 2957004)
    return new Date((Math.floor(Number(value)) - offset) * 86400000).toISOString().slice(0, 10);
  throw Error('Data inválida');
}
// Converte valores com vírgula decimal ou ponto decimal e arredonda para centavos.
function money(value) {
  if (!value) return null;
  const cleaned = value.replace(/^R\$\s*/, '').replace(/\s/g, '');
  const number = Number(cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned);
  if (!cleaned || !Number.isFinite(number) || !Number.isSafeInteger(Math.round(number * 100)))
    throw Error('Valor inválido');
  return Math.round(number * 100) / 100;
}
// Lê o conteúdo do XLSX e retorna os contratos consolidados junto com as inconsistências encontradas.
export function importWorkbook(bytes) {
  // Extrai primeiro os metadados do arquivo, com limite de tamanho descompactado por entrada.
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (
        !/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(
          f.name
        )
      )
        return false;
      if (f.originalSize > 30_000_000) throw Error('A planilha excede o tamanho de leitura.');
      return !f.name.includes('worksheets/');
    }
  });
  const read = (source, path) => {
    if (!source[path]) throw Error('Estrutura da planilha inválida.');
    const xml = strFromU8(source[path]);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('XML inválido.');
    return parser.parse(xml);
  };
  // Prefere a aba Export. Usa a única aba disponível ou procura Contratos quando houver várias.
  // Localiza o catálogo Pal.chave e a aba de contratos no índice da pasta de trabalho.
  const workbook = read(files, 'xl/workbook.xml').workbook;
  const sheets = list(workbook.sheets?.sheet);
  const keywordSheet = sheets.find((s) => normalize(s['@_name']).replace(/\s+/gu, '') === 'PAL.CHAVE');
  if (!keywordSheet) {
    const names = sheets
      .map((s) => s['@_name'])
      .filter(Boolean)
      .join(', ');
    throw Error('A aba “Pal.chave” está ausente.' + (names ? ' Abas encontradas: ' + names + '.' : ''));
  }
  const dataSheets = sheets.filter((s) => s !== keywordSheet);
  const sheet =
    dataSheets.find((s) => normalize(s['@_name']) === 'EXPORT') ??
    (dataSheets.length === 1
      ? dataSheets[0]
      : dataSheets.find((s) => normalize(s['@_name']) === 'CONTRATOS'));
  if (!sheet) throw Error('Inclua uma aba Export ou Contratos.');
  // Resolve os caminhos internos das abas selecionadas pelos relacionamentos do XLSX.
  const links = list(read(files, 'xl/_rels/workbook.xml.rels').Relationships.Relationship);
  const sheetPath = (selected) => {
    const target = links.find((link) => link['@_Id'] === selected?.['@_r:id'])?.['@_Target'];
    return target?.startsWith('/') ? target.slice(1) : target && 'xl/' + target;
  };
  const path = sheetPath(sheet);
  const keywordPath = sheetPath(keywordSheet);
  const sheetFiles = unzipSync(bytes, {
    filter: (f) => {
      if (f.name !== path && f.name !== keywordPath) return false;
      if (f.name === keywordPath && f.originalSize > 30_000_000)
        throw Error('A aba “Pal.chave” excede o tamanho de leitura.');
      if (f.originalSize > 30_000_000) throw Error('A aba excede o tamanho de leitura.');
      return true;
    }
  });
  // Textos podem ficar em uma tabela compartilhada. Datas numéricas podem usar os calendários de 1900 ou 1904.
  const shared = files['xl/sharedStrings.xml']
    ? list(read(files, 'xl/sharedStrings.xml').sst.si).map(rich)
    : [];
  const excelDateSystem = ['1', 'true'].includes(workbook.workbookPr?.['@_date1904']) ? 1904 : 1900;
  const offset = excelDateSystem === 1904 ? 24107 : 25569;
  if (!sheetFiles[path]) throw Error('Não foi possível localizar a aba de contratos.');
  const sheetXml = strFromU8(sheetFiles[path]);
  if (/<!DOCTYPE|<!ENTITY/i.test(sheetXml)) throw Error('XML inválido.');
  // Percorre o XML por linha e resolve os tipos de célula usados na planilha.
  const rows = sheetXml.matchAll(/<row(?=[\s>])[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g);
  // Indexa as células pela coluna e resolve textos compartilhados e valores embutidos.
  const cells = (row, typed = false) =>
    Object.fromEntries(
      list(row?.c).map((cell) => {
        const type = cell['@_t'];
        const value =
          type === 's'
            ? shared[Number(text(cell.v))]
            : type === 'inlineStr'
              ? rich(cell.is)
              : type === 'e'
                ? ''
                : text(cell.v);
        const numeric =
          (type === undefined || type === 'n') && value !== '' && Number.isFinite(Number(value));
        return [
          cell['@_r']?.match(/^[A-Z]+/)?.[0],
          typed ? (numeric ? Number(value) : String(value ?? '')) : String(value ?? '').trim()
        ];
      })
    );
  let keywordRows;
  try {
    const xml = strFromU8(sheetFiles[keywordPath]);
    if (XMLValidator.validate(xml) !== true) throw Error('XML inválido.');
    const keywordData = read(sheetFiles, keywordPath).worksheet?.sheetData;
    if (keywordData === undefined) throw Error('Estrutura inválida.');
    keywordRows = list(keywordData.row);
  } catch {
    throw Error('Não foi possível ler a aba “Pal.chave”.');
  }
  // Monta o catálogo de termos com a célula de origem e o site associado, quando disponível.
  const catalog = new Map();
  const termColumns = new Set(),
    siteColumns = new Set();
  for (const row of keywordRows)
    for (const [column, value] of Object.entries(cells(row))) {
      const heading = keywordText(value);
      if (
        keywordHeaders.has(heading) ||
        /^(?:PALAVRAS? CHAVES?|TERMOS? DE BUSCA|SIGLAS?)(?: |$)/u.test(heading)
      )
        termColumns.add(column);
      if (/^(?:SITE|UNIDADE|LOCAL)(?: ASSOCIADO| GERAL| SELECAO)?$/u.test(heading)) siteColumns.add(column);
    }
  if (!termColumns.size) termColumns.add('A');
  for (const row of keywordRows) {
    const values = cells(row, true);
    for (const column of termColumns) {
      const value = String(values[column] ?? '');
      const heading = keywordText(value);
      if (
        keywordHeaders.has(heading) ||
        /^(?:PALAVRAS? CHAVES?|TERMOS? DE BUSCA|SIGLAS?)(?: |$)/u.test(heading)
      )
        continue;
      // Uma célula com siglas separadas por barras fornece alternativas.
      const parts = /^\p{L}[\p{L}\p{N}]*(?:\s*\/\s*\p{L}[\p{L}\p{N}]*)+$/u.test(normalize(value))
        ? value.split('/')
        : [value];
      for (const part of parts) {
        const term = keywordText(part);
        if (!term) continue;
        if (!catalog.has(term)) catalog.set(term, []);
        const sites = [
          ...new Set([...siteColumns].map((site) => values[site]).filter((site) => keywordText(site)))
        ];
        for (const site of sites.length ? sites : ['']) {
          catalog
            .get(term)
            .push({ original: value, label: cleanKeyword(part), cell: column + row['@_r'], site });
        }
      }
    }
  }
  if (!catalog.size) throw Error('A aba “Pal.chave” está vazia.');
  const fixedKeywords = [...catalog.keys()].sort();
  // Indexa os termos pelo primeiro token para reduzir as comparações durante a busca.
  const byStart = new Map();
  for (const term of new Set([...fixedKeywords, ...engemanTerms])) {
    const words = term.split(' ');
    if (!byStart.has(words[0])) byStart.set(words[0], []);
    byStart.get(words[0]).push({ term, words });
  }
  // Lê o cabeçalho e associa as colunas da planilha aos campos esperados.
  const first = rows.next().value?.[0];
  const headers = cells(first ? parser.parse(first).row : null);
  if (!['VALOR FIXADO', 'VALOR FIXADOR'].includes(keywordText(headers.L))) {
    throw Error('A coluna L da aba de contratos deve ter o cabeçalho “Valor Fixado”.');
  }
  const exportColumns = Object.keys(headers).filter((column) => headers[column]);
  const columns = Object.fromEntries(
    Object.entries(aliases).map(([key, names]) => [
      key,
      ['site', 'geralScope'].includes(key)
        ? names
            .map(normalize)
            .map((name) => Object.keys(headers).find((col) => normalize(headers[col]) === name))
            .find(Boolean)
        : Object.keys(headers).find((col) => names.map(normalize).includes(normalize(headers[col])))
    ])
  );
  columns.fixedValue = 'L';
  columns.siteSelected = Object.keys(headers).find((col) => keywordText(headers[col]) === 'SITE SELECAO');
  columns.scopeSelected = Object.keys(headers).find((col) => keywordText(headers[col]) === 'ESCOPO SELECAO');
  const missing = ['id', 'company', 'scope', 'unit', 'value', 'start', 'end'].filter((key) => !columns[key]);
  if (missing.length)
    throw Error('Colunas obrigatórias ausentes: ' + missing.map((key) => aliases[key][0]).join(', ') + '.');
  // Consolida as linhas pelo número do contrato e guarda os problemas encontrados na leitura.
  const contracts = new Map(),
    issues = [];
  for (const [rawRow] of rows) {
    const opening = rawRow.match(/^<row[^>]*>/)?.[0];
    if (!opening || opening.endsWith('/>')) continue;
    // Analisa apenas as células de interesse e ignora fórmulas SUBTOTAL.
    const row = parser.parse(rawRow).row;
    const data = cells(row);
    const subtotalColumns = new Set(
      list(row.c)
        .filter((cell) => /SUBTOTAL\(/i.test(text(cell.f)))
        .map((cell) => cell['@_r']?.match(/^[A-Z]+/)?.[0])
    );
    const get = (key) => (subtotalColumns.has(columns[key]) ? '' : (data[columns[key]] ?? ''));
    const id = get('id');
    // Ignora linhas vazias e registra linhas que contêm dados sem identificar o contrato.
    if (!id || id === '#' || id === '-') {
      if (
        !id &&
        !get('company') &&
        !get('scope') &&
        !get('textoIcj') &&
        !get('value') &&
        !get('grossBalance')
      )
        continue;
      issues.push('Linha ' + row['@_r'] + ' sem número de contrato.');
      continue;
    }
    try {
      // Padroniza os códigos de moeda e usa o valor original como valor em reais quando a moeda é BRL.
      const originalCurrency = normalize(get('currency')) || 'BRL';
      const currency =
        originalCurrency === 'BRL4' ? 'BRL' : originalCurrency === 'USD4' ? 'USD' : originalCurrency;
      const value = money(get('value'));
      const fixedValue = money(get('fixedValue'));
      const brl = money(get('brl')) ?? (currency === 'BRL' ? value : null);
      const grossBalance = money(get('grossBalance'));
      const grossBalanceCents = grossBalance === null ? null : Math.round(grossBalance * 100);
      const explicit = normalize(get('category'));
      const locations = [get('unit'), get('site'), get('siteSelected')].filter(
        (value) => value && value !== '-' && value !== '#'
      );
      const unit = [...new Set(locations)].join(' / ');
      const current = {
        id,
        company: get('company'),
        scope: get('scope'),
        unit,
        value,
        fixedValue,
        currency,
        brl,
        grossBalanceCents,
        start: date(get('start'), offset),
        end: date(get('end'), offset)
      };
      // Agrupa linhas do mesmo contrato pela chave normalizada.
      const key = keyFor(id);
      const previous = contracts.get(key);
      const original = cells(row, true);
      const exportRow = exportColumns.map((column) => original[column] ?? null);
      const source =
        previous?.source ?? Object.fromEntries(Object.keys(keywordFields).map((field) => [field, new Set()]));
      for (const field of Object.keys(keywordFields))
        if (get(field)) source[field].add(String(original[columns[field]]));
      if (!previous) {
        const texts = Object.fromEntries(
          ['company', 'scope', 'unit'].map((field) => [field, new Set([current[field]].filter(Boolean))])
        );
        contracts.set(key, {
          current,
          locations: new Set(locations),
          declared: new Set([explicit]),
          line: row['@_r'],
          texts,
          source,
          exportRows: [exportRow],
          exportLineNumbers: [Number(row['@_r']) || null]
        });
        continue;
      }
      previous.exportRows.push(exportRow);
      previous.exportLineNumbers.push(Number(row['@_r']) || null);
      // Registra conflitos em campos escalares e reúne operações e textos distintos das linhas repetidas.
      const fields = {
        value: 'valor',
        currency: 'moeda',
        brl: 'valor em reais',
        start: 'início',
        end: 'término'
      };
      if (previous.current.fixedValue !== null && fixedValue !== null) fields.fixedValue = 'valor fixado';
      const differences = Object.keys(fields)
        .filter((field) => previous.current[field] !== current[field])
        .map((field) => fields[field]);
      if (differences.length)
        issues.push(id + ' · linhas ' + previous.line + ' e ' + row['@_r'] + ' · ' + differences.join(', '));
      previous.current.fixedValue ??= fixedValue;
      if (grossBalanceCents !== null)
        previous.current.grossBalanceCents = (previous.current.grossBalanceCents ?? 0) + grossBalanceCents;
      for (const location of locations) previous.locations.add(location);
      previous.declared.add(explicit);
      for (const field of Object.keys(previous.texts))
        if (current[field]) previous.texts[field].add(current[field]);
    } catch (error) {
      issues.push(id + ' · linha ' + row['@_r'] + ' · ' + error.message);
    }
  }
  if (!contracts.size && !issues.length) throw Error('A planilha não contém contratos.');
  // Ordena e combina os textos acumulados para produzir um único registro por contrato.
  return {
    contracts: [...contracts.values()].map(
      ({ current, texts, locations, declared, source, exportRows, exportLineNumbers }) => {
        // Guarda o trecho original e a origem de cada ocorrência para o painel de detalhes.
        const keywordMatches = [];
        let keyword = false;
        for (const [field, values] of Object.entries(source)) {
          for (const value of values) {
            const matches = keywordTokens(value);
            const normalized = matches.map((match) => normalize(match[0]));
            for (const [index, word] of normalized.entries())
              for (const { term, words } of byStart.get(word) ?? []) {
                if (!words.every((part, offset) => normalized[index + offset] === part)) continue;
                const last = matches[index + words.length - 1];
                const snippet = value.slice(matches[index].index, last.index + last[0].length);
                if (engemanTerms.has(term)) keyword = true;
                for (const entry of catalog.get(term) ?? [])
                  keywordMatches.push({ term, field: keywordFields[field], snippet, ...entry });
              }
          }
        }
        const classification = classify({
          scopes: [...texts.scope],
          locations: [...locations],
          declared: [...declared]
        });
        const site = classification.evidence.some((hit) => hit.field === 'Local');
        const hasPlaceholder = Object.values(source).some((values) =>
          [...values].some((value) => ['-', '#'].includes(value.trim()))
        );
        // Um termo do perfil só conta quando os campos analisados não contêm marcadores de preenchimento.
        const inProfile = keyword && !hasPlaceholder;
        return {
          ...current,
          ...classification,
          ...Object.fromEntries(
            Object.entries(texts).map(([field, values]) => [field, [...values].sort().join(' / ')])
          ),
          ...Object.fromEntries(Object.entries(source).map(([field, values]) => [field, [...values].sort()])),
          keywordMatches,
          exportRows,
          exportLineNumbers,
          profile: inProfile ? 'Sim' : 'Não',
          profileReason: inProfile ? (site ? 'Ambos' : 'Somente palavra-chave') : ''
        };
      }
    ),
    issues,
    fixedKeywords,
    keywordCatalog: Object.fromEntries(catalog),
    exportSheet: sheet['@_name'],
    excelDateSystem,
    exportHeaders: exportColumns.map((column) => headers[column])
  };
}
