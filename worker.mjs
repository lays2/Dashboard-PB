import html from './index.html';
import css from './style.css';
import js from './client.js';
import logo from './engeman.webp';
import { importWorkbook } from './contracts.mjs';
import { compareSnapshots } from './review.mjs';
import { profileFromEvidence } from './classification.mjs';

// Define o responsável padrão, a chave da base publicada e os limites da importação.
const owner = 'santoslays67@gmail.com';
const fileKey = 'contracts.json';
const maxUpload = 12_000_000;
const draftLifetime = 60 * 60 * 1000;
const empty = { contracts: [], updatedAt: null };
// As respostas da API evitam cache para sempre refletir a base publicada.
const response = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const failure = (error, status) => response({ error }, status);
// Associa cada rota estática ao conteúdo empacotado e ao tipo de mídia da resposta.
const assets = new Map([
  ['/', [html, 'text/html; charset=utf-8']],
  ['/style.css', [css, 'text/css; charset=utf-8']],
  ['/client.js', [js, 'text/javascript; charset=utf-8']],
  ['/engeman.webp', [logo, 'image/webp']]
]);
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // A identidade vem do cabeçalho preenchido pela hospedagem. A edição exige autorização explícita.
    const email = (request.headers.get('oai-authenticated-user-email') ?? '').trim().toLowerCase();
    if (!email) return failure('Acesso restrito.', 401);
    const editor =
      email === owner ||
      (env.CONTRACT_EDITORS ?? '')
        .toLowerCase()
        .split(/[\s,;]+/)
        .includes(email);
    const path = url.pathname;
    try {
      // Entrega a base publicada ou uma base vazia antes da primeira importação.
      if (path === '/api/base' && request.method === 'GET') {
        const object = await env.BUCKET.get(fileKey);
        const base = object ? await object.json() : empty;
        // Recalcula o perfil das bases antigas com as evidências armazenadas.
        const contracts = base.exportHeaders
          ? base.contracts
          : base.contracts.map((contract) => ({
              ...contract,
              profile: profileFromEvidence(contract.evidence)
            }));
        return response({ ...base, contracts, editor });
      }
      // As duas etapas de escrita exigem POST, permissão de edição e origem igual à do painel.
      if (path === '/api/base/preview' || path === '/api/base/publish') {
        if (request.method !== 'POST') return failure('Método inválido.', 405);
        if (!editor) return failure('Importação restrita aos responsáveis pela base.', 403);
        if (request.headers.get('origin') !== url.origin) return failure('Origem inválida.', 403);
        // Cada usuário tem seu próprio rascunho, identificado pelo ID ou pelo e-mail.
        const draftKey =
          'drafts/' +
          (request.headers.get('oai-authenticated-user-id') || encodeURIComponent(email)) +
          '.json';
        // Valida o tamanho, importa o Excel e compara o resultado com a base atual.
        if (path.endsWith('/preview')) {
          const size = Number(request.headers.get('content-length'));
          if (!size || size > maxUpload) return failure('Envie um arquivo .xlsx de até 12 MB.', 413);
          const bytes = new Uint8Array(await request.arrayBuffer());
          if (bytes.length > maxUpload) return failure('Envie um arquivo .xlsx de até 12 MB.', 413);
          let result;
          try {
            result = importWorkbook(bytes);
          } catch (error) {
            return failure('Não foi possível ler o Excel. ' + error.message, 422);
          }
          const current = await env.BUCKET.get(fileKey);
          const previous = current ? await current.json() : empty;
          const preview = compareSnapshots(previous.contracts, result.contracts, {
            previousHeaders: previous.exportHeaders,
            nextHeaders: result.exportHeaders
          });
          if (result.issues.length) return response({ ...preview, issues: result.issues, token: null });
          // Guarda o token, a data de criação e a versão da base usada para gerar a prévia.
          const token = crypto.randomUUID();
          await env.BUCKET.put(
            draftKey,
            JSON.stringify({ ...result, token, createdAt: Date.now(), baseEtag: current?.etag ?? null })
          );
          return response({ ...preview, issues: [], token });
        }
        // Confere o token do usuário e a validade do rascunho antes de tentar publicar.
        let token;
        try {
          ({ token } = await request.json());
        } catch {
          return failure('Confirmação inválida.', 400);
        }
        if (typeof token !== 'string') return failure('Confirmação inválida.', 400);
        const object = await env.BUCKET.get(draftKey);
        const draft = object ? await object.json() : null;
        if (!draft || draft.token !== token || Date.now() - draft.createdAt > draftLifetime) {
          return failure('A prévia expirou ou foi substituída. Importe a planilha novamente.', 409);
        }
        const updatedAt = new Date().toISOString();
        // A gravação condicional evita sobrescrever uma base modificada desde a prévia.
        const base = {
          contracts: draft.contracts,
          fixedKeywords: draft.fixedKeywords,
          keywordCatalog: draft.keywordCatalog,
          exportSheet: draft.exportSheet,
          excelDateSystem: draft.excelDateSystem,
          exportHeaders: draft.exportHeaders,
          updatedAt
        };
        const stored = await env.BUCKET.put(fileKey, JSON.stringify(base), {
          onlyIf: draft.baseEtag ? { etagMatches: draft.baseEtag } : { etagDoesNotMatch: '*' }
        });
        if (!stored)
          return failure(
            'A base mudou desde a prévia. Importe a planilha novamente para revisar as diferenças.',
            409
          );
        return response({ ...base, editor });
      }
      // Serve os arquivos do painel com os cabeçalhos de cache e segurança.
      const asset = assets.get(path);
      if (!asset) return new Response('Página indisponível', { status: 404 });
      return new Response(asset[0], {
        headers: {
          'Content-Type': asset[1],
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy':
            "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
        }
      });
    } catch (error) {
      console.error(error);
      return failure('Não foi possível acessar a base. Tente novamente.', 500);
    }
  }
};
