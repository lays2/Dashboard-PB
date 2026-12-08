import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import worker from '../dist/server/index.js';
import { importWorkbook } from '../contracts.mjs';

const row = (number, fields) => {
  const cells = Object.entries(fields).map(
    ([column, value]) => '<c r="' + column + number + '" t="inlineStr"><is><t>' + value + '</t></is></c>'
  );
  return '<row r="' + number + '">' + cells.join('') + '</row>';
};
const sheet = (...rows) => '<worksheet><sheetData>' + rows.join('') + '</sheetData></worksheet>';

function workbook(status = 'Liberado', id = 'TESTE-1') {
  const rowData = {
    A: '1',
    B: id,
    C: 'ICJ-T',
    D: 'Manutenção de teste',
    E: 'Fornecedor de teste',
    H: '2026-01-01',
    I: '2026-12-31',
    K: 'BRL',
    L: '25000000',
    O: status,
    T: 'UN-BC',
    V: 'Manutenção',
    X: '2026-08-03'
  };
  return zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="urn:rels"><workbookPr date1904="1"/><sheets><sheet name="Pal.chave" r:id="r1"/>' +
        '<sheet name="Export" r:id="r2"/><sheet name="FUNIL" r:id="r3"/></sheets></workbook>'
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="r2" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="r3" Target="worksheets/sheet3.xml"/></Relationships>'
    ),
    'xl/worksheets/sheet1.xml': strToU8(sheet(row(1, { A: 'Palavra chave' }), row(2, { A: 'Manutenção' }))),
    'xl/worksheets/sheet2.xml': strToU8(
      sheet(
        row(1, {
          A: 'ID',
          B: 'Contrato',
          C: 'ICJ',
          D: 'Texto ICJ',
          E: 'Fornecedor',
          H: 'Data Inicio',
          I: 'Data Fim',
          K: 'Moeda',
          L: 'Valor Fixado',
          O: 'Status_Contrato',
          T: 'SITE GERAL',
          V: 'Escopo GERAL',
          X: 'Publica'
        }),
        row(2, rowData),
        row(4, rowData),
        '<row r="5"><c r="L5"><f>SUBTOTAL(9,L2:L4)</f><v>50000000</v></c></row>'
      )
    ),
    'xl/worksheets/sheet3.xml': strToU8(sheet(row(1, { A: 'Referência' }), row(2, { A: '99999' })))
  });
}

test('import keeps Export provenance and skips totals and reference sheets', () => {
  const { contracts, issues, exportSheet, excelDateSystem, exportHeaders } = importWorkbook(workbook());
  assert.equal(contracts.length, 1);
  assert.deepEqual(issues, []);
  assert.equal(exportSheet, 'Export');
  assert.equal(excelDateSystem, 1904);
  assert.equal(contracts[0].id, 'TESTE-1');
  assert.deepEqual(contracts[0].exportLineNumbers, [2, 4]);
  assert.equal(contracts[0].exportRows[0][exportHeaders.indexOf('ICJ')], 'ICJ-T');
  assert.equal(contracts[0].fixedValue, 25000000);
  assert.ok(contracts[0].keywordMatches.length);
  const invalid = importWorkbook(workbook('Liberado', '#'));
  assert.equal(invalid.contracts.length, 0);
  assert.equal(invalid.issues.length, 2);
});

const origin = 'http://dashboard.example.test';
const editor = 'editor@example.test';
const viewer = 'viewer@example.test';
function request(path, { user, body, method = 'GET', requestOrigin = origin } = {}) {
  const headers = new Headers({ origin: requestOrigin });
  if (user) headers.set('oai-authenticated-user-email', user);
  if (body instanceof Uint8Array) headers.set('content-length', body.byteLength);
  return new Request(origin + path, { method, headers, body });
}

function bucket() {
  const items = new Map();
  return {
    async get(key) {
      const item = items.get(key);
      return item && { etag: item.etag, json: async () => JSON.parse(item.body) };
    },
    async put(key, body, { onlyIf } = {}) {
      const previous = items.get(key);
      if (onlyIf?.etagDoesNotMatch === '*' && previous) return null;
      if (onlyIf?.etagMatches && previous?.etag !== onlyIf.etagMatches) return null;
      const etag = crypto.randomUUID();
      items.set(key, { body, etag });
      return { etag };
    }
  };
}

test('existing authorization, preview, publication and snapshot comparison cover analytical metadata', async () => {
  const env = { BUCKET: bucket(), CONTRACT_EDITORS: editor };
  const call = (path, options) => worker.fetch(request(path, options), env);
  assert.equal((await call('/')).status, 401);
  assert.equal((await call('/api/base')).status, 401);
  const initial = await (await call('/api/base', { user: viewer })).json();
  assert.deepEqual(initial.contracts, []);
  assert.equal(initial.editor, false);
  const previewRequest = {
    user: editor,
    method: 'POST',
    body: workbook()
  };
  assert.equal((await call('/api/base/preview', { ...previewRequest, user: viewer })).status, 403);
  assert.equal(
    (await call('/api/base/preview', { ...previewRequest, requestOrigin: 'http://other.test' })).status,
    403
  );
  const preview = await (await call('/api/base/preview', previewRequest)).json();
  assert.deepEqual(preview.issues, []);
  assert.equal(preview.added.length, 1);
  assert.equal(typeof preview.token, 'string');

  const publishRequest = { method: 'POST', body: JSON.stringify({ token: preview.token }) };
  assert.equal((await call('/api/base/publish', { ...publishRequest, user: viewer })).status, 403);
  const publishedResponse = await call('/api/base/publish', { ...publishRequest, user: editor });
  assert.equal(publishedResponse.status, 200);
  const published = await publishedResponse.json();
  assert.equal(published.excelDateSystem, 1904);
  assert.equal(published.exportSheet, 'Export');
  assert.deepEqual(published.contracts[0].exportLineNumbers, [2, 4]);
  assert.equal((await call('/api/base/publish', { ...publishRequest, user: editor })).status, 409);
  const snapshot = await (await call('/api/base', { user: viewer })).json();
  assert.deepEqual(snapshot.contracts, published.contracts);
  assert.equal(snapshot.editor, false);

  const next = await (
    await call('/api/base/preview', { ...previewRequest, body: workbook('Cancelado') })
  ).json();
  assert.deepEqual(
    next.edited.map(({ fields }) => fields),
    [['Status contratual']]
  );
});
