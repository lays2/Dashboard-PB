// Padroniza acentos e caixa para comparar os textos da planilha com as regras.
export const normalize = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .toUpperCase();
const segments = ['ONSHORE', 'OFFSHORE'];

// Códigos e termos usados para inferir o segmento a partir do local e do objeto.
const onshoreSites = [
  'RECAP',
  'LUBNOR',
  'RNEST',
  'RPBC',
  'REPLAN',
  'REPAR',
  'REGAP',
  'REVAP',
  'REFAP',
  'REDUC',
  'UTE-CANOAS',
  'UTE-JF',
  'UTE-CBT',
  'UTE-IBT',
  'UTE-TBA',
  'UTE-TCA',
  'UTE-TMA',
  'UTE-TRI',
  'UTE-JSP',
  'UTE-SRP',
  'UTE-TLG',
  'UTE-VLA',
  'UTE-NPI',
  'UTE-BRT',
  'UTE-GLB',
  'UTE-TCE',
  'UTGC',
  'UTGCA',
  'UTGITABORAI',
  'APCAB/UTGCAB',
  'UTGSUL',
  'BOAVENTURA'
];
const offshoreSites = ['UN-BC', 'UN-BS', 'UN-ES', 'UN-BZ', 'RNCE'];
const otherSites = ['PBIO', 'SEAL', 'RN', 'EQUATORIAL'];
const objectTerms = [
  'MANUTENÇÃO',
  'INDUSTRIA',
  'PREDIAL',
  'OPERA',
  'LIMPEZA',
  'INTEGRADA',
  'PREVENTIVA',
  'CORRETIVA',
  'PRESERV',
  'MECÂNICA',
  'ELÉTRICA',
  'SOLDAGEM',
  'ROTATIVO',
  'DINÂMICO',
  'PARADA',
  'OFFSHORE',
  'ONSHORE',
  'PLATAFORMA',
  'FPSO',
  'EQUIPAMENTO',
  'TURB',
  'TBM',
  'COMPRESSOR',
  'SOPRADOR',
  'MOTOR',
  'CALDEIRA',
  'PONTE',
  'GUIND',
  'CARGA',
  'SOBRESSALENTE',
  'PEÇA',
  'MOVIMENT',
  'COQUE',
  'MARINHA',
  'RADIO',
  'FACILITIES.',
  'PARADA.',
  'RECUPERAÇÃO',
  'PROJETO',
  'CONST &   MONT'
];
export const keywordTerms = [
  ...onshoreSites.slice(0, 10),
  'PBIO',
  ...onshoreSites.slice(10, -1),
  ...offshoreSites,
  'SEAL',
  'RN',
  'EQUATORIAL',
  'BOAVENTURA',
  ...objectTerms
];
// Mantém a regra de perfil aplicada às bases antigas pelo worker.
const approvedTerms = new Set(keywordTerms);
export const profileFromEvidence = (evidence) =>
  evidence?.some((hit) => approvedTerms.has(hit.term)) ? 'Sim' : 'Não';
// Alguns termos da planilha representam o início de uma palavra, como OPERA em OPERAÇÃO.
const prefixes = new Set(['OPERA', 'PRESERV', 'TURB', 'GUIND', 'MOVIMENT', 'CONST &   MONT']);
const normalizedText = (value) =>
  normalize(value)
    .replace(/[–—]/g, '-')
    .replace(/\s*([-\/&])\s*/g, '$1')
    .replace(/\s+/g, ' ');

// Relaciona os nomes de instalações usados na planilha aos códigos reconhecidos pelas regras.
const siteNames = [
  ['RECAP', 'CAPUAVA (MAUÁ - SP)'],
  ['LUBNOR', 'LUBRIFICANTES E DERIVADOS DE PETRÓLEO DO NORDESTE (FORTALEZA - CE)'],
  ['RNEST', 'ABREU E LIMA (IPOJUCA - PE)'],
  ['RPBC', 'PRESIDENTE BERNARDES (CUBATÃO - SP)'],
  ['REPLAN', 'PAULÍNIA (PAULÍNIA - SP)'],
  ['REPAR', 'PRESIDENTE GETÚLIO VARGAS (ARAUCÁRIA - PR)'],
  ['REGAP', 'GABRIEL PASSOS (BETIM - MG)'],
  ['REVAP', 'HENRIQUE LAGE (SÃO JOSÉ DOS CAMPOS - SP)'],
  ['REFAP', 'ALBERTO PASQUALINI (CANOAS - RS)'],
  ['REDUC', 'DUQUE DE CAXIAS (DUQUE DE CAXIAS - RJ)'],
  ['PBIO', 'PETROBRAS BIOCOMBUSTÍVEL (SUBSIDIÁRIA FOCADA EM BIODIESEL)'],
  ['UTE-CANOAS', 'SEPÉ TIARAJU (RS)'],
  ['UTE-JF', 'JUIZ DE FORA (MG)'],
  ['UTE-CBT', 'CELSO FURTADO (CAMAÇARI - BA)'],
  ['UTE-IBT', 'IBIRITÉ (MG)'],
  ['UTE-TBA', 'BARBOSA LIMA SOBRINHO (SEROPÉDICA - RJ)'],
  ['UTE-TCA', 'CAMAÇARI (BA)'],
  ['UTE-TMA', 'MARIO LAGO (MACAÉ - RJ)'],
  ['UTE-TRI', 'TRÊS LAGOAS (MS)'],
  ['UTE-JSP', 'JORGE DE MORAES JARDIM (CUIABÁ - MT)'],
  ['UTE-SRP', 'SEROPÉDICA (RJ)'],
  ['UTE-TLG', 'TRÊS LAGOAS (LUIS CARLOS PRESTES - MS)'],
  ['UTE-VLA', 'VALE DO AÇU (RN)'],
  ['UTE-NPI', 'NOVA PIRATININGA (SP)'],
  ['UTE-BRT', 'BAIXADA FLUMINENSE (SEROPÉDICA - RJ)'],
  ['UTE-GLB', 'GOVERNADOR LEONEL BRIZOLA (RJ)'],
  ['UTE-TCE', 'TERMOCEARÁ (CE)'],
  ['UTGC', 'GÁS DE CABIÚNAS (MACAÉ - RJ)'],
  ['UTGCA', 'GÁS DE CARAGUATATUBA (SP)'],
  ['UTGITABORAI', 'POLO GASLUB ITABORAÍ (ANTIGO COMPERJ - RJ)'],
  ['APCAB/UTGCAB', 'ATIVO DE PROCESSAMENTO DE CABIÚNAS (RJ)'],
  ['UTGSUL', 'GÁS SUL (ANCHIETA - ES)'],
  ['UN-BC', 'BACIA DE CAMPOS (RJ)'],
  ['UN-BS', 'BACIA DE SANTOS (SP/RJ)'],
  ['UN-ES', 'ESPÍRITO SANTO'],
  ['UN-BZ', 'BÚZIOS (CAMPO DE BÚZIOS - RJ)'],
  ['RNCE', 'RIO GRANDE DO NORTE E CEARÁ'],
  ['SEAL', 'SERGIPE E ALAGOAS'],
  ['RN', 'RIO GRANDE DO NORTE'],
  ['EQUATORIAL', 'MARGEM EQUATORIAL (ABRANGE DESDE O AMAPÁ ATÉ O RN)'],
  ['BOAVENTURA', 'COMPLEXO BOAVENTURA/COMPERJ (ITABORAÍ - RJ)']
];
const siteCodes = new Map();
const shortSiteCodes = new Map();
for (const [code, name] of siteNames) {
  const full = normalizedText(name);
  const short = full.split(' (')[0];
  siteCodes.set(full, code);
  // Nomes compartilhados exigem o complemento para identificar o site.
  shortSiteCodes.set(short, shortSiteCodes.has(short) ? null : code);
}

// Cria padrões de busca por campo, com tratamento para os termos cadastrados como prefixos.
function makeRules(field, terms, segmentFor) {
  return terms.map((term) => {
    const key = normalizedText(term).replace(/\./g, '\\.');
    const ending = prefixes.has(term) ? '' : '(?![\\p{L}\\p{N}])';
    return {
      field,
      term,
      segment: segmentFor(term),
      pattern: new RegExp('(?<![\\p{L}\\p{N}])' + key + ending, 'u')
    };
  });
}

const rules = [
  ...makeRules('Local', onshoreSites, () => 'ONSHORE'),
  ...makeRules('Local', offshoreSites, () => 'OFFSHORE'),
  ...makeRules('Local', otherSites, () => null),
  ...makeRules('Objeto', objectTerms, (term) =>
    segments.includes(term) ? term : term === 'FPSO' ? 'OFFSHORE' : null
  )
];

// Combina o escopo, o local e os segmentos declarados e sinaliza conflitos para revisão.
export function classify({ scopes, locations, declared = [] }) {
  const source = {
    Objeto: scopes.map(normalizedText),
    Local: locations.map((location) => {
      const text = normalizedText(location);
      const site = text.replace(/\(\s+|\s+\)/g, (match) => match.trim());
      return siteCodes.get(site) ?? shortSiteCodes.get(site) ?? text;
    })
  };
  const evidence = rules
    .filter(({ field, pattern }) => source[field].some((value) => pattern.test(value)))
    .map(({ field, term, segment }) => ({ field, term, segment }));
  const groups = ['Local', 'Objeto'].map((field) =>
    segments.filter((segment) => evidence.some((hit) => hit.field === field && hit.segment === segment))
  );
  const inferred = segments.filter((segment) => groups.some((group) => group.includes(segment)));
  const common = groups[0].some((segment) => groups[1].includes(segment));
  const explicit = segments.filter((segment) =>
    declared.some((value) => value.split(/[^A-Z]+/).includes(segment))
  );
  const conflict =
    (groups.every((group) => group.length) && !common) ||
    (explicit.length && inferred.length && inferred.some((segment) => !explicit.includes(segment)));
  const tags = conflict
    ? []
    : segments.filter((segment) => inferred.includes(segment) || explicit.includes(segment));
  const review = conflict
    ? 'Conflito entre evidências de segmento'
    : !tags.length
      ? 'Sem evidência suficiente de segmento'
      : null;
  return { tags, evidence, review, profile: profileFromEvidence(evidence) };
}
