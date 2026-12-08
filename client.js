import {
  inOperation,
  aboveThreshold,
  aboveThresholdInUnBcReference,
  aboveThresholdInUnBsReference,
  hasProfile,
  dueByCutoff,
  summarize,
  monitorRelaunch,
  monitoringLabels,
  futureRelaunches,
  inUnBsReference,
  cutoff
} from './analytics.mjs';
import { cleanKeyword } from './keyword-text.mjs';
import { createGeneralDashboard } from './general-dashboard.js';

// Reúne os elementos da página e os controles que alteram o recorte do painel.
const el = Object.fromEntries([...document.querySelectorAll('[id]')].map((node) => [node.id, node]));
const segmentButtons = [...document.querySelectorAll('[data-category]')];
const metricButtons = [...document.querySelectorAll('[data-metric]')];
const generalDashboard = createGeneralDashboard();
// Usa os formatos brasileiros nos números exibidos e uma comparação numérica para ordenar os contratos.
const count = new Intl.NumberFormat('pt-BR');
const fixedNumber = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const collator = new Intl.Collator('pt-BR', { numeric: true });
const normalize = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase();
const normalizeSearch = (value) => normalize(value).replace(/\s*[-–—]\s*/g, '-');
// A virada do dia segue o fuso de São Paulo, mesmo quando o navegador está em outro fuso.
const timeZone = 'America/Sao_Paulo';
const clock = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone });
const dayFormat = new Intl.DateTimeFormat('fr-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone
});
const monthFormat = new Intl.DateTimeFormat('pt-BR', { year: 'numeric', month: 'short', timeZone: 'UTC' });
const monthLabel = (month) => monthFormat.format(new Date(month + '-01T00:00:00Z'));
const notInformed = 'Não informado';
const date = (value) => (value ? value.split('-').reverse().join('/') : notInformed);
// Valida a data digitada e devolve o formato ISO usado nos filtros.
function parseDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match || match[3] === '0000') return '';
  const iso = match[3] + '-' + match[2] + '-' + match[1];
  return new Date(iso).toJSON()?.slice(0, 10) === iso ? iso : '';
}
const today = () => dayFormat.format(new Date());
const pageSize = 25;
const labels = {
  large: 'Acima de 20 milhões',
  ending: 'Vencem até o fim de 2026',
  profile: 'Perfil Engeman · Sim'
};
const segmentLabels = { all: 'Todos os segmentos', ONSHORE: 'Onshore', OFFSHORE: 'Offshore' };
const segmentName = (contract) =>
  contract.review || !contract.tags.length
    ? 'A validar'
    : contract.tags.map((tag) => segmentLabels[tag] ?? tag).join(' + ');
const currencies = new Map();
// Mantém a base carregada e as seleções da interface entre renderizações.
let contracts = [],
  category = 'all',
  selected = '',
  sortBy = 'end',
  ascending = true,
  page = 0,
  reviewOnly = false,
  ready = false,
  draft = null;
let fixedKeywordsLoaded = false;
let forecastMonth = '';

// Exibe o valor convertido em reais quando disponível e recorre à moeda original.
function formatValue(contract) {
  if (contract.brl !== null) return brl.format(contract.brl);
  if (contract.value === null) return notInformed;
  return formatCurrency(contract.value, contract.currency);
}

// Reutiliza um formatador por moeda para evitar recriá-lo em cada linha da tabela.
function formatCurrency(value, currency) {
  if (currency === 'BRL') return brl.format(value);
  if (!/^[A-Z]{3}$/.test(currency)) return count.format(value) + ' ' + currency;
  if (!currencies.has(currency))
    currencies.set(
      currency,
      new Intl.NumberFormat('pt-BR', { style: 'currency', currency, currencyDisplay: 'code' })
    );
  return currencies.get(currency).format(value);
}

function badge(value, className = '') {
  const span = document.createElement('span');
  span.className = 'status ' + className;
  span.textContent = value;
  return span;
}

// Preenche e abre a janela de detalhes do contrato selecionado.
function openContract(contract) {
  const fields = {
    title: contract.id,
    segment: segmentName(contract),
    profile: contract.profileReason ? contract.profile + ' · ' + contract.profileReason : contract.profile,
    value: formatValue(contract),
    end: date(contract.end),
    scope: contract.scope || notInformed,
    unit: contract.unit || notInformed
  };
  for (const [field, value] of Object.entries(fields)) el['detail-' + field].textContent = value;
  const pending = fields.segment === 'A validar';
  el['detail-review'].hidden = !pending;
  el['detail-review'].textContent = pending
    ? 'A validar — ' + (contract.review ?? 'Sem evidência suficiente de segmento')
    : '';
  const evidence = contract.keywordMatches ?? [];
  el['detail-evidence'].replaceChildren(
    ...evidence.map((hit) => {
      const item = document.createElement('li');
      const { field, term } = hit;
      item.append(badge(field + ' · ' + (hit.original ?? term)));
      if (hit.snippet) item.append(document.createTextNode(' “' + hit.snippet + '”'));
      if (hit.cell) item.append(document.createTextNode(' · ' + hit.cell));
      if (hit.site) item.append(document.createTextNode(' · ' + hit.site + ' (cadastro da palavra-chave)'));
      return item;
    })
  );
  el['no-evidence'].hidden = Boolean(evidence.length);
  const sites = (contract.evidence ?? []).filter((hit) => hit.field === 'Local').map((hit) => hit.term);
  el['detail-identified-sites'].textContent = sites.length
    ? 'Sites reconhecidos no contrato · ' + [...new Set(sites)].join(', ')
    : '';
  el['detail-identified-sites'].hidden = !sites.length;
  el['contract-detail'].showModal();
  el['contract-detail'].querySelector('.drawer-content').scrollTop = 0;
}

// Monta a página atual da tabela a partir dos contratos filtrados.
function renderTable(filtered, start) {
  // O valor em reais garante uma ordenação comparável entre moedas.
  const key = sortBy === 'value' ? 'brl' : 'end';
  filtered.sort((a, b) => {
    if (a[key] === b[key]) return collator.compare(a.id, b.id);
    if (a[key] == null) return 1;
    if (b[key] == null) return -1;
    return (a[key] < b[key] ? -1 : 1) * (ascending ? 1 : -1);
  });
  for (const column of ['value', 'end']) {
    const head = el[column + '-head'];
    if (column === sortBy) head.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
    else head.removeAttribute('aria-sort');
    el[column + '-arrow'].textContent = column === sortBy ? (ascending ? '↑' : '↓') : '↕';
  }
  const max = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.min(page, max - 1);
  el.page.textContent = page + 1 + ' de ' + max;
  el.prev.disabled = page === 0;
  el.next.disabled = page + 1 >= max;
  el.rows.replaceChildren();
  if (!filtered.length) {
    const cell = el.rows.insertRow().insertCell();
    cell.colSpan = 10;
    cell.className = 'empty';
    cell.textContent = contracts.length
      ? 'Nenhum contrato corresponde aos filtros aplicados.'
      : 'Aguardando a primeira importação.';
    return;
  }
  const due = new Date(start + 'T00:00:00Z');
  due.setUTCDate(due.getUTCDate() + 30);
  const limit = due.toISOString().slice(0, 10);
  for (const contract of filtered.slice(page * pageSize, (page + 1) * pageSize)) {
    const row = el.rows.insertRow();
    const detailButton = document.createElement('button');
    detailButton.type = 'button';
    detailButton.className = 'contract-link';
    detailButton.textContent = contract.id;
    detailButton.setAttribute('aria-label', 'Abrir contrato ' + contract.id);
    row.insertCell().append(detailButton);
    row.onclick = () => {
      detailButton.focus();
      openContract(contract);
    };
    const scope = document.createElement('span');
    scope.className = 'scope-preview';
    scope.textContent = contract.scope || notInformed;
    row.insertCell().append(scope);
    row.insertCell().textContent = contract.unit || notInformed;
    const segment = segmentName(contract);
    row.insertCell().append(badge(segment, segment === 'A validar' ? 'pending' : ''));
    row.insertCell().textContent = formatValue(contract);
    const expiry = row.insertCell();
    const { monitoring } = contract;
    if (monitoring.date && contract.end >= start && contract.end <= limit)
      expiry.append(badge(date(contract.end), 'urgent'));
    else expiry.textContent = monitoring.date ? date(contract.end) : notInformed;
    row.insertCell().textContent = date(monitoring.date);
    row
      .insertCell()
      .append(badge(monitoringLabels[monitoring.status], monitoring.status === 'follow' ? 'urgent' : ''));
    row.insertCell().append(badge(contract.profile));
    const keywords = (contract.keywordMatches ?? [])
      .map((hit) => cleanKeyword(hit.label ?? hit.term))
      .filter(Boolean);
    row.insertCell().textContent = [...new Set(keywords)].join(', ');
  }
}

// Desenha a previsão mensal de relançamentos.
function renderForecast(months) {
  el['forecast-empty'].hidden = Boolean(months.length);
  const peak = Math.max(1, ...months.map((month) => month.count));
  el['forecast-months'].replaceChildren(
    ...months.map(({ month, count: total }) => {
      const button = document.createElement('button');
      const label = monthLabel(month);
      button.type = 'button';
      button.className = 'forecast-month';
      button.setAttribute('aria-pressed', String(month === forecastMonth));
      button.setAttribute(
        'aria-label',
        label + ' · ' + count.format(total) + (total === 1 ? ' contrato' : ' contratos')
      );
      const value = document.createElement('strong');
      value.textContent = count.format(total);
      const bar = document.createElement('span');
      bar.className = 'forecast-bar';
      bar.style.height = (total / peak) * 100 + '%';
      bar.setAttribute('aria-hidden', 'true');
      const track = document.createElement('span');
      track.className = 'forecast-track';
      track.append(bar);
      button.append(value, track, label);
      button.onclick = () => {
        forecastMonth = forecastMonth === month ? '' : month;
        refresh();
        el['list-title'].focus();
      };
      return button;
    })
  );
}

// Aplica os filtros e atualiza os indicadores e a tabela do painel.
function render() {
  if (!ready) return;
  const start = today();
  const search = el.search.value.trim();
  const selectedTerms = new Set([...el['keyword-terms'].selectedOptions].map((option) => option.value));
  const unBsSelected = selectedTerms.has('UN BS');
  const fromInput = el['end-from'].value;
  const toInput = el['end-to'].value;
  const from = parseDate(fromInput);
  const to = parseDate(toInput);
  const invalidFrom = Boolean(fromInput && !from);
  const invalidTo = Boolean(toInput && !to);
  const invalidDate = invalidFrom || invalidTo;
  const query = normalizeSearch(search);
  const invalidRange = from && to && from > to;
  const status = el['monitoring-status'].value;
  const matches = contracts
    .filter(
      (c) =>
        !invalidDate &&
        !invalidRange &&
        c.search.includes(query) &&
        (unBsSelected
          ? inUnBsReference(c)
          : !selectedTerms.size ||
            c.keywordMatches?.some(
              (hit) =>
                selectedTerms.has(hit.term) &&
                (hit.term !== 'UN BC' || hit.field === 'SITE GERAL' || hit.field === 'Site')
            )) &&
        (!from || (c.end && c.end >= from)) &&
        (!to || (c.end && c.end <= to))
    )
    .map((c) => ({ ...c, monitoring: monitorRelaunch(c.end, start) }))
    .filter((c) => !status || c.monitoring.status === status);
  const pending = matches.filter((c) => c.review || !c.tags.length);
  const segment = reviewOnly ? pending : matches.filter((c) => inOperation(c, category));
  const largeTest = unBsSelected
    ? aboveThresholdInUnBsReference
    : selectedTerms.has('UN BC')
      ? aboveThresholdInUnBcReference
      : aboveThreshold;
  const tests = { large: largeTest, ending: (c) => dueByCutoff(c, start), profile: hasProfile };
  const monitored = selected ? segment.filter(tests[selected]) : segment;
  const months = futureRelaunches(monitored);
  if (!months.some(({ month }) => month === forecastMonth)) forecastMonth = '';
  renderForecast(months);
  const filtered = forecastMonth
    ? monitored.filter(
        ({ monitoring }) => monitoring.status === 'future' && monitoring.date.startsWith(forecastMonth)
      )
    : [...monitored];
  const fixedCents = filtered.reduce(
    (total, { fixedValue }) => (Number.isFinite(fixedValue) ? total + Math.round(fixedValue * 100) : total),
    0
  );
  const stats = summarize(filtered, start, largeTest);
  const metrics = {
    count: count.format(stats.count),
    total: fixedKeywordsLoaded ? fixedNumber.format(fixedCents / 100) : notInformed,
    large: count.format(stats.large),
    ending: count.format(stats.ending),
    profile: count.format(stats.profile)
  };
  for (const [key, value] of Object.entries(metrics)) el[key].textContent = value;
  el['reference-date'].textContent = 'Referência ' + date(start);
  const filters = [
    reviewOnly ? 'Classificação · A validar' : segmentLabels[category],
    search && 'Busca · ' + search,
    selectedTerms.size &&
      'Palavras-chave · ' + [...el['keyword-terms'].selectedOptions].map((option) => option.text).join(', '),
    unBsSelected && 'UN-BS · Encerramento até ' + date(cutoff),
    from && 'A partir de ' + date(from),
    to && 'Até ' + date(to),
    selected && labels[selected],
    status && monitoringLabels[status],
    forecastMonth && 'Relançamento · ' + monthLabel(forecastMonth)
  ];
  el['active-label'].replaceChildren(
    ...filters.filter(Boolean).map((label) => {
      const chip = document.createElement('span');
      chip.className = 'filter-chip';
      chip.textContent = label;
      return chip;
    })
  );
  el.clear.disabled = !(
    reviewOnly ||
    category !== 'all' ||
    search ||
    selectedTerms.size ||
    fromInput ||
    toInput ||
    selected ||
    status ||
    forecastMonth
  );
  el['end-from'].setAttribute('aria-invalid', String(invalidFrom));
  el['end-to'].setAttribute('aria-invalid', String(invalidTo || Boolean(invalidRange)));
  el['review-filter'].textContent = 'Revisar classificação (' + count.format(pending.length) + ')';
  el['review-filter'].disabled = !pending.length && !reviewOnly;
  el['review-filter'].setAttribute('aria-pressed', reviewOnly);
  for (const button of segmentButtons)
    button.setAttribute('aria-pressed', !reviewOnly && button.dataset.category === category);
  for (const button of metricButtons) button.setAttribute('aria-pressed', button.dataset.metric === selected);
  el.result.textContent = invalidDate
    ? 'Informe uma data válida no formato dd/mm/aaaa.'
    : invalidRange
      ? 'A data inicial deve ser anterior ou igual à data final.'
      : count.format(filtered.length) + (filtered.length === 1 ? ' contrato' : ' contratos');
  renderTable(filtered, start);
}

// Atualiza o estado local com a base recebida do servidor.
function apply(data) {
  fixedKeywordsLoaded =
    Array.isArray(data.fixedKeywords) &&
    data.fixedKeywords.length > 0 &&
    data.contracts.every((contract) => Array.isArray(contract.keywordMatches));
  const oldTerms = new Set([...el['keyword-terms'].selectedOptions].map((option) => option.value));
  const options = fixedKeywordsLoaded
    ? data.fixedKeywords.flatMap((term) => {
        const entry = data.keywordCatalog?.[term]?.[0];
        const label = cleanKeyword(entry?.label ?? entry?.original ?? term);
        return label ? [new Option(label, term, false, oldTerms.has(term))] : [];
      })
    : [];
  el['keyword-terms'].replaceChildren(...options);
  if (!options.some((option) => oldTerms.has(option.value))) el['keyword-terms'].selectedIndex = -1;
  contracts = data.contracts.map((c) => ({
    ...c,
    search: normalizeSearch([c.id, c.scope, c.unit].join(' '))
  }));
  el.updated.textContent = data.updatedAt
    ? 'Base atualizada em ' + clock.format(new Date(data.updatedAt))
    : 'Base sem atualização';
  el.import.hidden = !data.editor;
  ready = true;
  refresh();
  generalDashboard.apply(data);
}

// Lê a resposta da API e transforma falhas em mensagens para a interface.
async function read(response) {
  const data = await response.json().catch(() => ({ error: 'Serviço indisponível. Recarregue a página.' }));
  if (!response.ok) throw Error(data.error);
  return data;
}

// Reinicia a paginação quando o recorte ou a ordenação muda.
function refresh() {
  page = 0;
  render();
  el.rows.closest('.table-scroll').scrollTop = 0;
}
function select(filter, focusTable = false) {
  selected = filter;
  refresh();
  if (focusTable) el['list-title'].focus();
}
for (const button of segmentButtons)
  button.onclick = () => {
    category = button.dataset.category;
    reviewOnly = false;
    refresh();
  };
for (const button of metricButtons)
  button.onclick = () => select(selected === button.dataset.metric ? '' : button.dataset.metric, true);
el['review-filter'].onclick = () => {
  reviewOnly = !reviewOnly;
  select('');
};
// Liga a busca e os filtros da tabela à atualização do painel.
el.search.oninput = refresh;
for (const id of ['keyword-terms', 'end-from', 'end-to', 'monitoring-status']) el[id].onchange = refresh;
// Sincroniza a máscara de digitação com o seletor nativo de datas.
for (const id of ['end-from', 'end-to']) {
  const input = el[id];
  const calendar = el[id + '-calendar'];
  input.oninput = () => {
    const digits = input.value.replace(/\D/g, '');
    const formatted = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean).join('/');
    if (input.value !== formatted) input.value = formatted;
    calendar.value = parseDate(input.value);
  };
  calendar.onchange = () => {
    input.value = calendar.value ? date(calendar.value) : '';
    refresh();
  };
}
el['monitoring-status'].append(
  ...Object.entries(monitoringLabels).map(([value, label]) => new Option(label, value))
);
// Restaura os filtros iniciais e direciona o foco de volta à busca.
el.clear.onclick = () => {
  el['keyword-terms'].selectedIndex = -1;
  category = 'all';
  reviewOnly = false;
  forecastMonth = '';
  for (const id of [
    'search',
    'end-from',
    'end-to',
    'end-from-calendar',
    'end-to-calendar',
    'monitoring-status'
  ])
    el[id].value = '';
  select('');
  el.search.focus();
};
for (const column of ['value', 'end'])
  el['sort-' + column].onclick = () => {
    ascending = sortBy === column ? !ascending : column === 'end';
    sortBy = column;
    refresh();
  };
el.prev.onclick = () => {
  page--;
  render();
  el.rows.closest('.table-scroll').scrollTop = 0;
};
el.next.onclick = () => {
  page++;
  render();
  el.rows.closest('.table-scroll').scrollTop = 0;
};
// Exibe cada grupo da revisão em lotes de 50 registros para limitar a renderização inicial.
function group(title, records, describe) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = title + ' · ' + count.format(records.length);
  details.append(summary);
  if (!records.length) return details;
  const list = document.createElement('ul');
  const more = document.createElement('button');
  more.type = 'button';
  more.textContent = 'Mostrar mais';
  let offset = 0;
  const append = () => {
    for (const record of records.slice(offset, offset + 50)) {
      const item = document.createElement('li');
      item.textContent = describe(record);
      list.append(item);
    }
    offset += 50;
    more.hidden = offset >= records.length;
  };
  more.onclick = append;
  append();
  details.append(list, more);
  return details;
}
const describe = (row) => [row.id, row.company, row.fields?.join(', ')].filter(Boolean).join(' · ');
// Mostra as diferenças e só habilita o caminho de publicação quando a API devolve um token.
function openReview(data) {
  draft = data.token;
  el['review-summary'].textContent = data.issues.length
    ? 'Corrija as inconsistências e importe o Excel novamente. A base publicada continua disponível.'
    : 'Confira as diferenças antes de publicar. A nova planilha substituirá a base atual.';
  el['review-details'].replaceChildren(
    group('Contratos novos', data.added, describe),
    group('Contratos alterados', data.edited, describe),
    group('Contratos removidos', data.removed, describe),
    group('Inconsistências', data.issues, (issue) => issue)
  );
  if (data.issues.length) el['review-details'].lastElementChild.open = true;
  el.publish.hidden = !draft;
  el.dismiss.textContent = draft ? 'Cancelar' : 'Fechar';
  el.review.showModal();
}
// Envia o Excel para validação e revisão antes da confirmação.
el.import.onclick = () => el.file.click();
el.file.onchange = async () => {
  const file = el.file.files[0];
  el.file.value = '';
  if (!file) return;
  el.import.disabled = true;
  el.message.textContent = 'Verificando ' + file.name + '…';
  try {
    if (!/\.xlsx$/i.test(file.name)) throw Error('Selecione um arquivo .xlsx.');
    const data = await read(await fetch('/api/base/preview', { method: 'POST', body: file }));
    el.message.textContent = '';
    openReview(data);
  } catch (error) {
    el.message.textContent = error.message;
  } finally {
    el.import.disabled = false;
  }
};
// Confirma a publicação pelo token e reaplica a base devolvida pelo servidor.
el.publish.onclick = async () => {
  if (!draft) return;
  el.publish.disabled = true;
  el.dismiss.disabled = true;
  el['review-summary'].textContent = 'Publicando atualização…';
  try {
    const response = await fetch('/api/base/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: draft })
    });
    apply(await read(response));
    draft = null;
    el.review.close();
    el.message.textContent = 'Base atualizada com sucesso.';
  } catch (error) {
    el['review-summary'].textContent = error.message;
  } finally {
    el.publish.disabled = false;
    el.dismiss.disabled = false;
  }
};
// Evita fechar durante a publicação e limpa o token quando a janela é fechada.
el.review.addEventListener('cancel', (event) => {
  if (el.publish.disabled) event.preventDefault();
});
el.review.addEventListener('close', () => {
  draft = null;
});
// Carrega a base publicada ao abrir o painel.
fetch('/api/base')
  .then(read)
  .then(apply)
  .catch((error) => {
    el.updated.textContent = 'Atualização indisponível';
    el.result.textContent = 'Não foi possível carregar a base. ' + error.message;
    generalDashboard.fail();
  });
// Recalcula os vencimentos se a página continuar aberta após a mudança de dia em São Paulo.
let currentDay = today();
setInterval(() => {
  const next = today();
  if (next !== currentDay) {
    currentDay = next;
    render();
  }
}, 60000);
