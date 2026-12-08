// Separa palavras e números e preserva a posição de cada ocorrência no texto original.
export const keywordTokens = (value) => [...String(value ?? '').matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)];
// Padroniza espaços e Unicode para comparar as palavras-chave cadastradas.
export const cleanKeyword = (value) =>
  keywordTokens(value)
    .map((token) => token[0])
    .join(' ')
    .normalize('NFC');
