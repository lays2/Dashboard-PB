import { analyzeGeneralData, prepareGeneralData } from './general-analytics.mjs';

const count = new Intl.NumberFormat('pt-BR');
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
const updated = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo'
});
const calendar = new Intl.DateTimeFormat('fr-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'America/Sao_Paulo'
});
const compare = new Intl.Collator('pt-BR', { numeric: true });
const pageSize = 25;
const missing = 'Não informado';
const labels = {
  segment: 'Segmento',
  cutoffYear: 'Ano de corte',
  site: 'Site',
  scope: 'Escopo',
  supplier: 'Fornecedor',
  profile: 'Perfil Engeman',
  status: 'Status contratual',
  currency: 'Moeda',
  minValue: 'Valor mínimo',
  maxValue: 'Valor máximo',
  year: 'Ano de encerramento',
  metric: 'Indicador',
  query: 'Busca no explorador'
};
const segmentNames = {
  ONSHORE: 'Onshore',
  OFFSHORE: 'Offshore',
  BOTH: 'Onshore + Offshore',
  UNCLASSIFIED: 'Não classificado'
};
const profileNames = {
  adherent: 'Aderente',
  'not-adherent': 'Não aderente',
  pending: 'Não classificado'
};
const chartColors = {
  ONSHORE: '#9e3100',
  OFFSHORE: '#e56c30',
  BOTH: '#82715e',
  UNCLASSIFIED: '#cdc6bf'
};
const dimensions = ['site', 'scope', 'supplier', 'profile', 'status', 'currency'];
const chartNames = ['funnel', 'years', 'sites', 'scopes'];
const columns = [
  ['contractNumber', 'Contrato'],
  ['icj', 'ICJ'],
  ['description', 'Descrição'],
  ['supplier', 'Fornecedor'],
  ['segment', 'Segmento'],
  ['site', 'Site'],
  ['scope', 'Escopo'],
  ['fixedValueCents', 'Valor fixado'],
  ['originalCurrency', 'Moeda original'],
  ['startDate', 'Início'],
  ['endDate', 'Encerramento'],
  ['estimatedPublicationDate', 'Previsão de publicação'],
  ['contractStatus', 'Status contratual'],
  ['profile', 'Perfil Engeman']
];

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(className, text, action) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function money(cents, currency) {
  if (cents == null) return 'Valor indisponível';
  const absolute = cents < 0n ? -cents : cents;
  const sign = cents < 0n ? '−' : '';
  const value = count.format(absolute / 100n) + ',' + String(absolute % 100n).padStart(2, '0');
  const unit = currency === 'BRL' ? 'R$' : currency;
  return unit ? sign + unit + ' ' + value : sign + value + ' · moeda não validada';
}

function groupDetails(group) {
  const values = group.values.map(({ currency, cents }) => money(cents, currency));
  return [
    count.format(group.count) + ' contratos',
    ...values,
    group.share != null && percent.format(group.share) + ' do universo'
  ]
    .filter(Boolean)
    .join(' · ');
}

function display(record, key) {
  const value = record[key];
  if (key === 'fixedValueCents') return money(value, record.currency);
  if (key === 'segment') return segmentNames[value] ?? missing;
  if (key === 'profile') return profileNames[value] ?? missing;
  if (key.endsWith('Date')) return value ? value.split('-').reverse().join('/') : missing;
  if (Array.isArray(value)) return value.join(' / ') || missing;
  return value || missing;
}

function compareRecords(left, right, key, direction) {
  const a = left[key];
  const b = right[key];
  if (a == null || a === '') return b == null || b === '' ? 0 : 1;
  if (b == null || b === '') return -1;
  if (key === 'fixedValueCents') {
    const currency = compare.compare(left.currency ?? '', right.currency ?? '');
    return currency || direction * (a < b ? -1 : a > b ? 1 : 0);
  }
  if (key.endsWith('Date')) return direction * compare.compare(a, b);
  return direction * compare.compare(display(left, key), display(right, key));
}

function empty(text = 'Sem contratos para os filtros aplicados.') {
  return element('p', 'general-chart-empty', text);
}

function svg(name, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function createGeneralDashboard() {
  const panel = document.getElementById('informacoes-gerais');
  const legacy = document.getElementById('carteira');
  const nav = document.querySelector('.dashboard-nav');
  const field = (name) => document.getElementById('general-' + name);
  const segmentButtons = [...panel.querySelectorAll('[data-general-segment]')];
  let base;
  let prepared;
  let filters = {};
  let result;
  let page = 0;
  let order = { key: 'contractNumber', direction: 1 };
  let orderedRecords = [];
  let searchTimer;

  function state(message) {
    field('state').textContent = message;
    field('state').hidden = !message;
    field('content').hidden = Boolean(message);
    field('quality-open').hidden = Boolean(message);
  }

  function syncNavigation() {
    const showGeneral = location.hash === '#informacoes-gerais';
    panel.hidden = !showGeneral;
    legacy.hidden = showGeneral;
    for (const link of nav.querySelectorAll('a')) {
      if (link.hash === (showGeneral ? '#informacoes-gerais' : '#carteira'))
        link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (showGeneral && !prepared && base) load();
  }

  nav.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    syncNavigation();
  });
  window.addEventListener('hashchange', syncNavigation);
  syncNavigation();

  function setFilter(key, value, focus) {
    if (!prepared?.available) return;
    if (value === '' || value == null) delete filters[key];
    else filters[key] = value;
    if (key === 'currency') {
      delete filters.minValue;
      delete filters.maxValue;
      delete filters.valueCurrency;
    }
    if (key === 'query' && !value) field('query').value = '';
    page = 0;
    refresh();
    if (focus === 'explorer') field('explorer-title').focus();
    if (focus === 'chip') {
      const chip = [...field('chips').querySelectorAll('button')].find((node) => node.dataset.remove === key);
      (chip ?? field('clear')).focus({ preventScroll: true });
    }
  }

  function toggleFilter(key, value, focus = 'chip') {
    setFilter(key, filters[key] === value ? '' : value, focus);
  }

  for (const control of segmentButtons) {
    control.addEventListener('click', () =>
      setFilter('segment', control.dataset.generalSegment === 'all' ? '' : control.dataset.generalSegment)
    );
  }
  for (const key of dimensions) {
    field(key).addEventListener('change', () => setFilter(key, field(key).value));
  }
  for (const key of ['minValue', 'maxValue']) {
    field(key).addEventListener('change', () => setFilter(key, field(key).value.trim()));
  }
  field('cutoff').addEventListener('change', () => {
    const input = field('cutoff');
    if (!input.validity.valid || !input.value) {
      input.value = filters.cutoffYear ?? prepared.rules.cutoffYear;
      return;
    }
    const value = Number(input.value);
    setFilter('cutoffYear', value === prepared.rules.cutoffYear ? '' : value);
  });
  field('value-currency').addEventListener('change', () => {
    filters.valueCurrency = field('value-currency').value;
    refresh();
  });
  field('query').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    const value = event.target.value;
    searchTimer = setTimeout(() => setFilter('query', value.trim()), 180);
  });
  field('clear').addEventListener('click', () => {
    clearTimeout(searchTimer);
    filters = {};
    field('query').value = '';
    page = 0;
    refresh();
  });
  for (const key of chartNames) field(key + '-mode').addEventListener('change', () => renderChart(key));
  field('segments-mode').addEventListener('change', renderSegments);
  field('quality-open').addEventListener('click', () => {
    field('quality').open = true;
    field('quality-summary').focus();
  });
  field('prev').addEventListener('click', () => {
    page--;
    renderPage();
  });
  field('next').addEventListener('click', () => {
    page++;
    renderPage();
  });

  function load() {
    try {
      loadBase();
    } catch {
      prepared = null;
      state('Não foi possível preparar os indicadores da base publicada.');
    }
  }

  function loadBase() {
    prepared = prepareGeneralData(base);
    const timestamp = Date.parse(prepared.updatedAt);
    field('updated').textContent = Number.isFinite(timestamp)
      ? 'Atualizada em ' + updated.format(timestamp)
      : '';
    field('processed').textContent = prepared.available
      ? count.format(prepared.quality.processedRows) + ' registros processados'
      : '';
    if (!prepared.available) {
      state(
        base.contracts.length
          ? 'Importe novamente a planilha para disponibilizar os dados do Export.'
          : 'Aguardando a primeira importação da base de contratos.'
      );
      return;
    }
    for (const key of dimensions) {
      const options = prepared.options[key];
      field(key).replaceChildren(
        new Option('Todos', ''),
        ...options.map(({ key, label }) => new Option(label, key))
      );
      if (filters[key] && !options.some((option) => option.key === filters[key])) {
        delete filters[key];
        if (key === 'currency') {
          delete filters.minValue;
          delete filters.maxValue;
        }
      }
    }
    const currencies = prepared.options.currency.filter(({ key }) => /^[A-Z]{3}$/.test(key));
    field('value-currency').replaceChildren(...currencies.map(({ key }) => new Option(key, key)));
    field('value-currency').disabled = !currencies.length;
    if (!currencies.some(({ key }) => key === filters.valueCurrency)) delete filters.valueCurrency;
    page = 0;
    state('');
    renderQuality();
    refresh();
  }

  function renderQuality() {
    const { quality } = prepared;
    const findings = quality.findings.filter(({ count }) => count > 0);
    field('quality-summary').textContent = findings.length
      ? 'Qualidade dos dados · ' + count.format(findings.length) + ' pontos de atenção'
      : 'Qualidade dos dados · nenhuma inconsistência detectada';
    field('quality-open').textContent =
      'Qualidade dos dados · ' +
      (findings.length || quality.missingHeaders.length ? 'ver pendências' : 'ver relatório');
    const items = findings.map((finding) => {
      const item = element('li', '', finding.label + ' · ' + count.format(finding.count));
      const rows = [...new Set(finding.examples.flatMap((example) => example.sourceRows))];
      if (rows.length) item.append(element('small', '', 'Exemplos de linhas do Export: ' + rows.join(', ')));
      return item;
    });
    const summary = element(
      'li',
      '',
      count.format(quality.uniqueContracts) + ' contratos únicos após validação.'
    );
    field('quality-list').replaceChildren(summary, ...items);
  }

  function renderFilters() {
    for (const control of segmentButtons) {
      control.setAttribute('aria-pressed', control.dataset.generalSegment === (filters.segment ?? 'all'));
    }
    for (const key of [...dimensions, 'minValue', 'maxValue', 'query']) {
      if (key === 'query' && document.activeElement === field('query')) continue;
      field(key).value = filters[key] ?? '';
    }
    field('cutoff').value = result.cutoffYear;
    const currencySelected = /^[A-Z]{3}$/.test(filters.currency ?? '');
    for (const key of ['minValue', 'maxValue']) {
      field(key).disabled = !currencySelected;
      field(key).setAttribute('aria-invalid', Boolean(result.rangeIssue));
    }
    field('range-help').textContent = currencySelected
      ? 'Intervalo em ' + filters.currency + '. Exemplo: 20000000,50.'
      : 'Selecione uma moeda para informar o intervalo de valores.';
    field('value-currency').value = result.valueCurrency;
    field('filter-error').textContent =
      {
        invalid: 'Informe valores válidos com até duas casas decimais. O intervalo não foi aplicado.',
        order: 'O valor mínimo deve ser menor ou igual ao máximo. O intervalo não foi aplicado.',
        currency: 'Selecione uma moeda válida para aplicar o intervalo de valores.'
      }[result.rangeIssue] ?? '';
    const chipLabel = (key, value) => {
      if (key === 'segment') return segmentNames[value];
      if (key === 'metric' && value === 'unclassified') return 'Contratos com segmento não classificado';
      if (key === 'metric') return result.cards.find((card) => card.key === value)?.label ?? value;
      if (key === 'year' && value === 'missing') return 'Sem data válida';
      return prepared.options[key]?.find((option) => option.key === value)?.label ?? value;
    };
    const chips = Object.entries(filters)
      .filter(([key]) => key in labels)
      .map(([key, value]) => {
        const label = labels[key] + ': ' + chipLabel(key, value);
        const chip = button('filter-chip general-chip', label + ' ×', () => setFilter(key, '', 'chip'));
        chip.setAttribute('aria-label', 'Remover filtro ' + label);
        chip.dataset.remove = key;
        return chip;
      });
    field('chips').replaceChildren(...chips);
    field('clear').disabled = !chips.length && !filters.valueCurrency;
  }

  function renderCards() {
    const cards = result.cards.map((card) => {
      const control = button('metric general-card', null, () => toggleFilter('metric', card.key, 'explorer'));
      control.setAttribute('aria-pressed', filters.metric === card.key);
      control.setAttribute('aria-controls', 'general-explorer');
      const title = card.key === 'ending' ? 'Encerramentos até ' + result.cutoffYear : card.label;
      control.append(element('span', 'general-card-label', title));
      control.append(
        element(
          'strong',
          'general-card-count',
          card.pending ? 'Classificação pendente' : count.format(card.count)
        )
      );
      if (!card.pending) {
        const values = card.values.length
          ? card.values.map(({ currency, cents }) =>
              element('span', 'general-card-value', money(cents, currency))
            )
          : [element('span', 'general-card-value', 'Valor indisponível')];
        control.append(element('span', 'general-card-values'));
        control.lastChild.append(...values);
        if (card.share != null && card.key !== 'market') {
          control.append(element('small', '', percent.format(card.share) + ' do universo analisado'));
        }
        if (card.pricedCount < card.count) {
          control.append(
            element(
              'small',
              '',
              count.format(card.count - card.pricedCount) + ' sem valor com moeda validada'
            )
          );
        }
      }
      if (card.key === 'market') {
        control.append(
          element('small', '', count.format(result.unclassified) + ' não classificados, fora do consolidado')
        );
      } else if (card.key === 'large' && card.undeterminedCount > 0) {
        control.append(
          element('small', '', count.format(card.undeterminedCount) + ' sem comparação válida com o limite')
        );
      } else if (card.key === 'ending' && card.count > 0) {
        control.append(
          element(
            'small',
            '',
            count.format(card.endedCount) +
              ' com data passada · ' +
              count.format(card.upcomingCount) +
              ' de hoje em diante'
          )
        );
      } else if (card.key === 'profile' && card.unclassifiedCount > 0) {
        control.append(element('small', '', count.format(card.unclassifiedCount) + ' não classificados'));
      }
      return control;
    });
    field('cards').replaceChildren(...cards);
  }

  function renderChart(name) {
    const parent = field(name);
    const previousScroll = parent.querySelector('.general-year-bars')?.scrollLeft ?? 0;
    const valued = field(name + '-mode').value === 'value';
    const measure = (group) => (valued ? group.amount : group.count);
    const sortByMeasure = (a, b) => {
      const x = measure(a);
      const y = measure(b);
      if (x == null) return y == null ? compare.compare(a.label, b.label) : 1;
      if (y == null) return -1;
      return x > y ? -1 : x < y ? 1 : compare.compare(a.label, b.label);
    };
    let groups = result[name];
    if (name === 'sites' || name === 'scopes') {
      groups = groups.filter(({ key }) => name !== 'sites' || key !== 'missing').sort(sortByMeasure);
      if (name === 'sites') groups = groups.slice(0, 10);
    }
    parent.replaceChildren();
    if (!groups.length) {
      parent.append(empty());
      return;
    }
    if (valued) parent.append(element('p', 'general-chart-note', 'Valores em ' + result.valueCurrency));
    if (valued && !groups.some((group) => group.amount != null) && name !== 'funnel') {
      parent.append(empty('Sem valores validados na moeda selecionada.'));
      return;
    }
    const list = element('div', name === 'years' ? 'general-year-bars' : 'general-bars');
    if (name === 'years' && !valued)
      parent.append(element('p', 'general-chart-note', 'Quantidade de contratos'));
    const peak = groups.reduce((max, group) => Math.max(max, Math.abs(Number(measure(group) ?? 0))), 0);
    const target = { funnel: 'metric', sites: 'site', scopes: 'scope', years: 'year' }[name];
    for (const group of groups) {
      const amount = measure(group);
      const shown = group.pending
        ? 'Pendente'
        : valued && group.key === 'large' && result.valueCurrency !== 'BRL'
          ? 'Limite avaliado em BRL'
          : valued
            ? money(amount, result.valueCurrency)
            : count.format(group.count);
      const item = group.pending
        ? element('div', 'general-bar-row general-bar-pending')
        : button('general-bar-row', null, () =>
            toggleFilter(target, group.key, name === 'funnel' ? 'explorer' : 'chip')
          );
      const bar = element('span', 'general-bar-track');
      const fill = element('span', 'general-bar-fill');
      fill.style.setProperty('--proportion', (peak ? (Math.abs(Number(amount ?? 0)) / peak) * 100 : 0) + '%');
      bar.setAttribute('aria-hidden', 'true');
      bar.append(fill);
      const isCutoff = name === 'years' && String(group.key) === String(result.cutoffYear);
      if (isCutoff) item.classList.add('general-bar-cutoff');
      if (!group.pending) {
        item.setAttribute('aria-pressed', filters[target] === group.key);
        item.title = group.label + ' · ' + groupDetails(group);
        if (isCutoff) item.title += ' · Ano de corte';
        item.setAttribute('aria-label', item.title);
      }
      const share = valued ? group.valueShare : group.share;
      const retention = valued ? group.valueRetention : group.retention;
      const shownShare = share == null ? '' : ' · ' + percent.format(share);
      item.append(element('span', 'general-bar-name', group.label));
      item.append(element('span', 'general-bar-value', shown + (name === 'years' ? '' : shownShare)));
      item.append(bar);
      if (name === 'funnel' && retention != null) {
        item.append(element('small', 'general-retention', percent.format(retention) + ' da etapa anterior'));
      }
      list.append(item);
    }
    parent.append(list);
    if (previousScroll) list.scrollLeft = previousScroll;
  }

  function renderSegments() {
    const parent = field('segments');
    const valued = field('segments-mode').value === 'value';
    const summed = result.segments.reduce((sum, group) => sum + group.count, 0);
    const measure = (group) => (valued ? group.amount : group.count);
    const total = result.segments.reduce((sum, group) => sum + Number(measure(group) ?? 0), 0);
    if (total <= 0 || result.segments.some((group) => (measure(group) ?? 0) < 0)) {
      parent.replaceChildren(
        empty(valued ? 'Sem distribuição monetária válida para a moeda selecionada.' : undefined)
      );
      return;
    }
    const ring = svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true', class: 'general-ring' });
    const legend = element('ul', 'general-segment-legend');
    let offset = 0;
    for (const group of result.segments) {
      const ratio = Number(measure(group) ?? 0) / total;
      const arc = ratio * 100;
      const label =
        group.key === 'BOTH' || group.key === 'UNCLASSIFIED'
          ? segmentNames[group.key]
          : segmentNames[group.key] + ' exclusivo';
      const color = chartColors[group.key];
      if (arc > 0) {
        ring.append(
          svg('circle', {
            cx: 50,
            cy: 50,
            r: 38,
            pathLength: 100,
            fill: 'none',
            stroke: color,
            'stroke-width': 14,
            'stroke-dasharray': arc + ' ' + (100 - arc),
            'stroke-dashoffset': -offset,
            transform: 'rotate(-90 50 50)'
          })
        );
        offset += arc;
      }
      const item = element('li');
      const swatch = element('span', 'general-legend-swatch');
      swatch.style.backgroundColor = color;
      const amount = valued ? money(group.amount, result.valueCurrency) : count.format(group.count);
      const displayedShare = measure(group) == null ? '' : ' · ' + percent.format(ratio);
      let choice = element('span', '', label);
      if (group.key === 'ONSHORE' || group.key === 'OFFSHORE') {
        choice = button('general-legend-link', label, () => toggleFilter('segment', group.key));
        choice.title = 'A perspectiva inclui contratos compartilhados pelos dois segmentos.';
        choice.setAttribute('aria-label', 'Filtrar perspectiva ' + segmentNames[group.key]);
        choice.setAttribute('aria-pressed', filters.segment === group.key);
      } else if (group.key === 'UNCLASSIFIED' && group.count > 0) {
        choice = button('general-legend-link', label, () =>
          toggleFilter('metric', 'unclassified', 'explorer')
        );
        choice.setAttribute('aria-label', 'Explorar contratos com segmento não classificado');
        choice.setAttribute('aria-pressed', filters.metric === 'unclassified');
      }
      item.append(swatch, choice, element('strong', '', amount + displayedShare));
      legend.append(item);
    }
    const ringTotal = svg('text', { x: 50, y: 54, 'text-anchor': 'middle', class: 'general-ring-total' });
    ringTotal.textContent = valued ? result.valueCurrency : count.format(summed);
    ring.append(ringTotal);
    parent.replaceChildren(ring, legend);
    if (valued)
      parent.append(
        element(
          'p',
          'general-chart-note',
          'Participação nos valores em ' +
            result.valueCurrency +
            '. As demais moedas não entram na comparação.'
        )
      );
  }

  function openDetail(record) {
    const fields = columns.slice(1).map(([key, label]) => detailField(label, display(record, key)));
    const rows = record.sourceRows;
    if (rows.length) fields.push(detailField('Linhas de origem no Export', rows.join(', ')));
    field('detail-title').textContent = record.contractNumber;
    field('detail-fields').replaceChildren(...fields);
    field('detail').showModal();
    field('detail').querySelector('.drawer-content').scrollTop = 0;
  }

  function detailField(label, value) {
    const wrapper = element('div');
    wrapper.append(element('dt', '', label), element('dd', '', value));
    return wrapper;
  }

  function sortExplorer() {
    orderedRecords = [...result.records].sort(
      (left, right) =>
        compareRecords(left, right, order.key, order.direction) ||
        compare.compare(left.contractNumber, right.contractNumber)
    );
    renderPage();
  }

  function renderTableHead() {
    const row = element('tr');
    for (const [key, name] of columns) {
      const cell = element('th');
      cell.scope = 'col';
      const control = button('', name, () => {
        order = { key, direction: order.key === key ? -order.direction : 1 };
        page = 0;
        updateSort();
        sortExplorer();
      });
      if (key === 'fixedValueCents') control.title = 'Ordena por moeda e depois pelo valor original';
      control.dataset.sort = key;
      cell.append(control);
      row.append(cell);
    }
    field('table-head').replaceChildren(row);
    updateSort();
  }

  function updateSort() {
    for (const control of field('table-head').querySelectorAll('button')) {
      const active = control.dataset.sort === order.key;
      const name = columns.find(([key]) => key === control.dataset.sort)[1];
      control.textContent = name + (active ? (order.direction === 1 ? ' ↑' : ' ↓') : '');
      if (active)
        control.parentElement.setAttribute('aria-sort', order.direction === 1 ? 'ascending' : 'descending');
      else control.parentElement.removeAttribute('aria-sort');
    }
  }

  function renderPage() {
    const total = orderedRecords.length;
    const maxPage = Math.max(0, Math.ceil(total / pageSize) - 1);
    page = Math.min(maxPage, Math.max(0, page));
    const start = page * pageSize;
    const rows = orderedRecords.slice(start, start + pageSize).map((record) => {
      const row = element('tr');
      for (const [key] of columns) {
        const cell = element('td');
        const value = display(record, key);
        if (key === 'contractNumber') {
          const control = button('contract-link', value, () => openDetail(record));
          control.setAttribute('aria-label', 'Abrir contrato ' + value);
          cell.append(control);
        } else {
          cell.append(element('span', key === 'description' ? 'scope-preview' : '', value));
        }
        row.append(cell);
      }
      return row;
    });
    if (!rows.length) {
      const row = element('tr');
      const cell = element('td', 'empty', 'Nenhum contrato no recorte selecionado.');
      cell.colSpan = columns.length;
      row.append(cell);
      rows.push(row);
    }
    const activeMetric = result.cards.find(({ key }) => key === filters.metric);
    field('explorer-summary').textContent = [
      filters.metric === 'unclassified'
        ? 'Contratos com segmento não classificado'
        : activeMetric?.pending
          ? 'Contratos com classificação de perfil pendente'
          : activeMetric?.label,
      count.format(total) + (total === 1 ? ' contrato' : ' contratos')
    ]
      .filter(Boolean)
      .join(' · ');
    field('table-body').replaceChildren(...rows);
    field('page-summary').textContent = total
      ? count.format(start + 1) +
        '–' +
        count.format(Math.min(start + pageSize, total)) +
        ' de ' +
        count.format(total)
      : 'Nenhum registro';
    field('prev').disabled = page === 0;
    field('next').disabled = page === maxPage;
  }

  function refresh() {
    const currencies = prepared.options.currency
      .map(({ key }) => key)
      .filter((key) => /^[A-Z]{3}$/.test(key));
    const activeCurrency = /^[A-Z]{3}$/.test(filters.currency ?? '') ? filters.currency : null;
    const valueCurrency =
      filters.valueCurrency ?? activeCurrency ?? (currencies.includes('BRL') ? 'BRL' : currencies[0]);
    result = analyzeGeneralData(prepared, { ...filters, valueCurrency }, calendar.format(new Date()));
    renderFilters();
    renderCards();
    for (const key of chartNames) renderChart(key);
    renderSegments();
    sortExplorer();
  }

  renderTableHead();
  return {
    apply(data) {
      clearTimeout(searchTimer);
      base = data;
      prepared = null;
      if (!panel.hidden) load();
    },
    fail() {
      clearTimeout(searchTimer);
      state('Não foi possível carregar as informações gerais. Recarregue a página para tentar novamente.');
    }
  };
}
