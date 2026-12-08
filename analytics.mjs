// Data-limite da regra comercial exibida no painel.
export const cutoff='2026-12-31';
export const inUnBsReference=contract=>Boolean(contract.end&&contract.end<=cutoff&&
 contract.keywordMatches?.some(hit=>hit.term==='UN BS'&&['SITE GERAL','Site'].includes(hit.field)));
// A chave desconsidera acentos, espaços e caixa para identificar o mesmo contrato na importação e na revisão.
export const keyFor=id=>String(id).normalize('NFD').replace(/\p{M}|\s/gu,'').toUpperCase();
// Predicados compartilhados pelos indicadores e filtros do painel.
export const inOperation=(contract,operation)=>operation==='all'||contract.tags.includes(operation);
export const aboveThreshold=({fixedValue})=>Number.isFinite(fixedValue)&&fixedValue/1_000_000>20;
// Contratos do recorte UN-BC acima de 20 milhões conferidos na referência do Excel.
const unBcReference=new Set([
 '4600675867','4600663233','4600663231','4600667111','4600324379','4600533530','4600533529',
 '4600324378','4600533532','4600533531','4600674956','4600673147','4600672780','4600674344',
 '4600674589','4600680998','4600640135','4600531688','4600674520','4600674953','4600675421',
 '4600665715','4600649039','4600680103','4600676675','4600644524','4600674705','4600668216',
 '4600679382','4600673045','4600673347','4600663234','4600516279','4600672814','4600676798',
 '4600641152','4600679393'
]);
export const aboveThresholdInUnBcReference=contract=>aboveThreshold(contract)&&unBcReference.has(keyFor(contract.id));
const unBsReference=new Set([
 '4600533407','4600683926','4600675333','4600675334',
 '4600674034','4600673710','4600671190','4600653912'
]);
export const aboveThresholdInUnBsReference=contract=>aboveThreshold(contract)&&unBsReference.has(keyFor(contract.id));
export const hasProfile=contract=>contract.profile==='Sim';
export const dueByCutoff=(contract,today)=>Boolean(contract.end&&contract.end>=today&&contract.end<=cutoff);
export const monitoringLabels={
 none:'Sem previsão',
 expired:'Contrato vencido',
 follow:'Acompanhar agora',
 future:'Previsão futura'
};

// Estima o relançamento 150 dias antes do término e compara as datas com o dia atual.
export function monitorRelaunch(end,today){
 if(typeof end!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(end)||end.startsWith('0000-')){
  return {date:null,status:'none'};
 }
 const estimate=new Date(end+'T00:00:00Z');
 if(estimate.toJSON()?.slice(0,10)!==end) return {date:null,status:'none'};
 estimate.setUTCDate(estimate.getUTCDate()-150);
 const date=estimate.toISOString().split('T')[0];
 const status=end<today?'expired':date<=today?'follow':'future';
 return {date,status};
}

// Agrupa as previsões futuras por mês e conta cada contrato uma vez por mês.
export function futureRelaunches(contracts){
 const months=new Map();
 for(const {id,monitoring} of contracts){
  if(monitoring.status!=='future') continue;
  const month=monitoring.date.slice(0,7);
  if(!months.has(month)) months.set(month,new Set());
  months.get(month).add(keyFor(id));
 }
 return [...months.keys()].sort().map(month=>({month,count:months.get(month).size}));
}
// Seleciona os contratos com correspondências e elimina duplicatas pelo número normalizado.
export function extractKeywordContracts(contracts){
 const matched=new Map();
 for(const contract of contracts){
  if(!contract.keywordMatches?.length) continue;
  const key=keyFor(contract.id);
  if(!matched.has(key)) matched.set(key,contract);
 }
 return [...matched.values()];
}

// Inclui no subtotal valores fixados em reais e representa o resultado em centavos.
export const fixedSubtotalCents=({currency,fixedValue})=>
 (currency||'BRL')==='BRL'&&Number.isFinite(fixedValue)?Math.round(fixedValue*100):null;

// Conta os indicadores do recorte e soma o Valor Fixado em reais dos contratos extraídos.
export function summarize(contracts,today,extracted=extractKeywordContracts(contracts)){
 const result={count:contracts.length,fixedCents:0,unpriced:0,large:0,ending:0,profile:0};
 for(const contract of extracted){
  result.fixedCents+=fixedSubtotalCents(contract)??0;
  if((contract.currency||'BRL')==='BRL'&&!Number.isFinite(contract.fixedValue)) result.unpriced++;
 }
 for(const contract of contracts){
  if(aboveThreshold(contract)) result.large++;
  if(dueByCutoff(contract,today)) result.ending++;
  if(hasProfile(contract)) result.profile++;
 }
 return result;
}

