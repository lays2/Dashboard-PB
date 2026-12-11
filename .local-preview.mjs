import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import worker from './dist/server/index.js';

// O servidor local simula a hospedagem e mantém a base em memória até ser encerrado.
const host = '127.0.0.1:8794';
const origin = 'http://' + host;
const editor = 'local@example.invalid';
const publishedKey = 'contracts.json';
const dataDirectory = new URL('./.local-data/', import.meta.url);
const publishedFile = new URL(publishedKey, dataDirectory);
const objects = new Map();

try {
  objects.set(publishedKey, JSON.parse(readFileSync(publishedFile, 'utf8')));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

// Reproduz a gravação condicional do armazenamento usando a versão de cada objeto.
const BUCKET = {
  async get(key) {
    const object = objects.get(key);
    return object && { etag: object.etag, json: async () => JSON.parse(object.body) };
  },
  async put(key, body, { onlyIf } = {}) {
    const current = objects.get(key);
    if (onlyIf?.etagMatches && current?.etag !== onlyIf.etagMatches) return null;
    if (onlyIf?.etagDoesNotMatch === '*' && current) return null;
    const etag = randomUUID();
    const object = { body, etag };
    if (key === publishedKey) {
      mkdirSync(dataDirectory, { recursive: true });
      const pendingFile = new URL(publishedKey + '.' + etag + '.tmp', dataDirectory);
      try {
        writeFileSync(pendingFile, JSON.stringify(object), { flag: 'wx' });
        renameSync(pendingFile, publishedFile);
      } catch (error) {
        rmSync(pendingFile, { force: true });
        throw error;
      }
    }
    objects.set(key, object);
    return { etag };
  }
};

http
  .createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url, origin);
      if (incoming.headers.host !== host || url.origin !== origin) {
        outgoing.writeHead(403).end();
        return;
      }
      // Injeta a identidade local e adapta a requisição HTTP para o formato usado pelo worker.
      const headers = new Headers(incoming.headers);
      headers.set('oai-authenticated-user-email', editor);
      headers.delete('oai-authenticated-user-id');
      const method = incoming.method;
      const body = ['GET', 'HEAD'].includes(method) ? undefined : Readable.toWeb(incoming);
      const response = await worker.fetch(new Request(url, { method, headers, body, duplex: 'half' }), {
        BUCKET,
        CONTRACT_EDITORS: editor
      });
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      outgoing.writeHead(500).end();
    }
  })
  .listen(Number(host.split(':')[1]), '127.0.0.1', () => console.log(origin));
