import { keyFor } from './analytics.mjs';
// Nomes exibidos na prévia quando um campo muda.
const labels = {
  company: 'Contratada',
  scope: 'Escopo',
  textoIcj: 'Texto ICJ',
  site: 'Site',
  geralScope: 'Escopo Geral',
  unit: 'Unidade',
  tags: 'Tipo de operação',
  value: 'Valor',
  fixedValue: 'Valor Fixado',
  keywordMatches: 'Correspondências na Pal.chave',
  currency: 'Moeda',
  brl: 'Valor em reais',
  grossBalanceCents: 'Saldo Valor Bruto',
  start: 'Início',
  end: 'Término',
  profile: 'Perfil ENGEMAN',
  evidence: 'Palavras-chave',
  review: 'Validação de segmento'
};
// Compara listas sem depender da ordem, preservando os dados originais.
// Trata campos ausentes e nulos da mesma forma ao identificar alterações.
const canonical = (value) =>
  Array.isArray(value)
    ? value
        .map((item) => JSON.stringify(item))
        .sort()
        .join('|')
    : (value ?? null);

// Compara as bases pelo número normalizado do contrato. Os registros da base anterior que sobrarem foram removidos.
export function compareSnapshots(previous, next) {
  const remaining = new Map(previous.map((contract) => [keyFor(contract.id), contract]));
  const added = [],
    edited = [];
  for (const contract of next) {
    const key = keyFor(contract.id),
      old = remaining.get(key);
    const row = { id: contract.id, company: contract.company };
    if (!old) {
      added.push(row);
      continue;
    }
    remaining.delete(key);
    const fields = Object.keys(labels)
      .filter((field) => canonical(old[field]) !== canonical(contract[field]))
      .map((field) => labels[field]);
    if (fields.length) edited.push({ ...row, fields });
  }
  const removed = [...remaining.values()].map(({ id, company }) => ({ id, company }));
  return { added, edited, removed };
}
