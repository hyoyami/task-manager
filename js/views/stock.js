/* ==========================================================================
   Aba Estoque: materiais com saldo e mínimo, entradas, usos (ligados à tarefa/aparelho) e histórico.
   ========================================================================== */
'use strict';

const STOCK_UNITS = ['un', 'L', 'ml', 'kg', 'g', 'cx', 'rolo', 'cartucho', 'folha'];

const fmtNum = (n) => String(Math.round((n || 0) * 100) / 100).replace('.', ',');
/** "~12 dias", "< 1 dia", "—" (sem consumo). */
const fmtDays = (d) => (!isFinite(d) ? '—' : d < 1 ? '< 1 dia' : '~' + Math.floor(d) + (Math.floor(d) === 1 ? ' dia' : ' dias'));

/** Selo da faixa de risco: ícone + texto (nunca só a cor). */
const levelChip = (lvl) => '<span class="lvl-chip lvl-' + lvl + '"><span aria-hidden="true">' + STOCK_LEVELS[lvl].icon + '</span>'
  + STOCK_LEVELS[lvl].label + '</span>';

/** Barra do saldo com a marca do mínimo (escala: maior saldo dos últimos 30 dias, ou 2× o mínimo). */
function stockGauge(m, st, lvl) {
  const scale = Math.max(st.peak, (m.min || 0) * 2, m.qty || 0, 1);
  const pct = Math.max(0, Math.min(100, ((m.qty || 0) / scale) * 100));
  const minPct = Math.min(100, ((m.min || 0) / scale) * 100);
  return '<div class="gauge" role="img" aria-label="Saldo ' + esc(fmtQty(m.qty, m.unit)) + (m.min ? ', mínimo ' + esc(fmtQty(m.min, m.unit)) : '') + '">'
    + '<span class="gauge-fill lvl-' + lvl + '" style="width:' + pct.toFixed(1) + '%"></span>'
    + when(m.min, '<span class="gauge-min" style="left:' + minPct.toFixed(1) + '%" title="Mínimo: ' + esc(fmtQty(m.min, m.unit)) + '"></span>')
    + '</div>'
    + '<div class="gauge-scale muted"><span>0</span>' + when(m.min, '<span>mín. ' + esc(fmtQty(m.min, m.unit)) + '</span>')
    + '<span>' + esc(fmtQty(scale, m.unit)) + '</span></div>';
}

/** Uso por dia nos últimos 30 dias (uma série; o valor aparece ao passar o mouse/tocar). */
function usageBars(m, st, tall = false) {
  const max = Math.max(...st.daily.map((d) => d.q), 0);
  if (!max) return '<div class="usage-empty muted">Sem uso nos últimos 30 dias.</div>';
  return '<div class="usage-bars' + when(tall, ' tall') + '" role="img" aria-label="Uso por dia nos últimos 30 dias">'
    + each(st.daily, (d) => {
      const label = new Date(d.day).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ': '
        + (d.q ? fmtQty(d.q, m.unit) : 'sem uso');
      return '<span class="ub" title="' + esc(label) + '"><i style="height:' + (d.q ? Math.max(8, (d.q / max) * 100).toFixed(0) : 0) + '%"></i></span>';
    })
    + '</div><div class="gauge-scale muted"><span>há 30 dias</span><span>hoje</span></div>';
}

/** Mini indicadores do material: consumo/dia, quanto tempo dura e quando chega ao mínimo. */
function stockFacts(m, st) {
  const reach = isFinite(st.toMin) ? (st.toMin < 1 ? 'hoje' : new Date(Date.now() + st.toMin * DAY).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })) : '—';
  const fact = (label, value) => '<div class="fact"><span class="muted">' + label + '</span><b>' + value + '</b></div>';
  return '<div class="facts">'
    + fact('Consumo/dia', st.perDay ? esc(fmtQty(st.perDay, m.unit)) : '—')
    + fact('Dura', esc(fmtDays(st.cover)))
    + fact(belowMin(m) ? 'No mínimo' : 'Chega ao mín.', belowMin(m) ? 'agora' : esc(reach))
    + '</div>';
}

function materialCard(m) {
  const st = stockStats(m);
  const lvl = stockLevel(m, st);
  const last = (m.moves || []).slice(-1)[0];
  const term = (ui.stockQuery || '').trim().toLowerCase();
  return '<div class="card material lvl-' + lvl + when(belowMin(m), ' low') + '" data-mname="' + esc(String(m.name).toLowerCase()) + '"'
    + when(term && !String(m.name).toLowerCase().includes(term), ' hidden') + '>'
    + '<div class="row between nowrap"><b class="material-name">' + esc(m.name) + '</b>' + levelChip(lvl) + '</div>'
    + '<div class="material-qty"><b>' + esc(fmtNum(m.qty)) + '</b> <span>' + esc(m.unit || '') + '</span>'
    + '<span class="muted"> em estoque</span></div>'
    + stockGauge(m, st, lvl)
    + stockFacts(m, st)
    + usageBars(m, st)
    + when(last, '<div class="muted material-last">' + (last?.k === 'in' ? '↓ Entrada' : '↑ Uso') + ' de '
      + esc(fmtQty(last?.q, m.unit)) + ' · ' + (last ? timeAgo(last.t) : '') + ' · ' + esc(nameOf(last?.by)) + '</div>')
    + '<div class="row actions">'
    + '<button class="small primary" data-stout="' + m.id + '">Registrar uso</button>'
    + '<button class="small" data-stin="' + m.id + '">Entrada</button>'
    + '<button class="small" data-sthist="' + m.id + '">Detalhes</button>'
    + when(canDeleteMaterial(m), '<button class="small danger" data-stdel="' + m.id + '">Excluir</button>')
    + '</div></div>';
}

/** Números do topo: materiais, quantos repor, atenção e usos no mês. */
function stockKpis(list) {
  const levels = list.map((m) => stockLevel(m));
  const count = (k) => levels.filter((x) => x === k).length;
  const outs30 = list.reduce((n, m) => n + stockStats(m).outs, 0);
  const tile = (value, label, cls = '') => '<div class="kpi-tile' + (cls ? ' ' + cls : '') + '"><b>' + value + '</b><span>' + label + '</span></div>';
  return '<div class="kpi-grid">'
    + tile(list.length, plural(list.length, 'material', 'materiais').replace(/^\d+ /, ''))
    + tile(count('zero') + count('urgent'), 'para repor', count('zero') + count('urgent') ? 'lvl-urgent' : '')
    + tile(count('watch'), 'em atenção', count('watch') ? 'lvl-watch' : '')
    + tile(outs30, 'usos em 30 dias')
    + '</div>';
}

/** Últimas movimentações de todos os materiais (registro em ordem, como um razão de estoque). */
function stockLedger(limit = 8) {
  const rows = Object.values(state.stock).flatMap((m) => (m.moves || []).map((x) => ({ ...x, m })))
    .sort((a, b) => b.t - a.t).slice(0, limit);
  if (!rows.length) return '';
  return '<h2>Movimentações recentes</h2><div class="card ledger">'
    + each(rows, (x) => '<div class="ledger-row"><span class="mv mv-' + x.k + '" aria-hidden="true">' + (x.k === 'in' ? '↓' : '↑') + '</span>'
      + '<div class="ledger-main"><b>' + esc(x.m.name) + '</b> <span class="muted">' + (x.k === 'in' ? 'entrada' : 'uso')
      + when(x.dev, ' · ' + esc(state.devices[x.dev]?.name || '')) + when(x.task, ' · ' + esc(state.tasks[x.task]?.title || ''))
      + '</span><div class="muted">' + esc(nameOf(x.by)) + ' · ' + timeAgo(x.t) + when(x.note, ' · ' + esc(x.note)) + '</div></div>'
      + '<b class="ledger-q mv-' + x.k + '">' + (x.k === 'in' ? '+' : '−') + esc(fmtQty(x.q, x.m.unit)) + '</b></div>')
    + '</div>';
}

const STOCK_FILTERS = { all: 'Todos', need: 'Repor', watch: 'Atenção', ok: 'Saudáveis' };

function viewStock() {
  const list = materials();
  const level = Object.fromEntries(list.map((m) => [m.id, stockLevel(m)]));
  const low = list.filter(belowMin);
  const f = ui.stockFilter || 'all';
  const pass = (m) => f === 'all' || (f === 'need' ? ['zero', 'urgent'].includes(level[m.id]) : level[m.id] === f);
  const counts = { all: list.length, need: list.filter((m) => ['zero', 'urgent'].includes(level[m.id])).length,
    watch: list.filter((m) => level[m.id] === 'watch').length, ok: list.filter((m) => level[m.id] === 'ok').length };
  const sort = ui.stockSort || 'risk';
  const shown = list.filter(pass).sort(sort === 'name' ? () => 0
    : sort === 'qty' ? (a, b) => (a.qty || 0) - (b.qty || 0)
      : (a, b) => STOCK_LEVELS[level[a.id]].rank - STOCK_LEVELS[level[b.id]].rank || stockStats(a).cover - stockStats(b).cover);
  return '<h1>Estoque</h1>'
    + '<p class="muted">Saldo, consumo e quanto tempo cada material ainda dura (pela média dos últimos 30 dias). '
    + 'Registre as <b>entradas</b> (compras) e cada <b>uso</b> — ligado à impressora e à tarefa.</p>'
    + (list.length ? stockKpis(list) : '')
    + when(low.length, '<div class="card stock-alert"><b>Abaixo do mínimo:</b> '
      + esc(low.map((m) => m.name + ' (' + fmtQty(m.qty, m.unit) + ')').join(', ')) + '</div>')
    + (list.length
      ? '<div class="stock-toolbar"><input type="search" id="stf_q" class="grow" placeholder="Buscar material…" aria-label="Buscar material" value="'
        + esc(ui.stockQuery || '') + '">'
        + '<select id="stf_s" class="inline" aria-label="Ordenar">'
        + each([['risk', 'Mais urgentes'], ['name', 'Nome'], ['qty', 'Menor saldo']], ([k, l]) => '<option value="' + k + '"' + when(sort === k, ' selected') + '>' + l + '</option>')
        + '</select></div>'
        + '<div class="row chips" role="group" aria-label="Filtrar por situação">'
        + each(Object.entries(STOCK_FILTERS), ([k, l]) => '<button class="small chip' + when(f === k, ' on') + '" data-stf="' + k + '">' + l
          + ' <span class="muted">' + counts[k] + '</span></button>') + '</div>'
      : '')
    + (list.length ? '<div class="material-grid">' + (each(shown, materialCard) || emptyCard('Nenhum material nesta situação.')) + '</div>'
      : emptyCard('Nenhum material cadastrado ainda.'))
    + stockLedger()
    + '<h2>Novo material</h2><div class="card">'
    + '<label for="st_n">Nome</label><input type="text" id="st_n" maxlength="60" placeholder="Ex.: Tinta preta">'
    + '<div class="grid-2"><div><label for="st_q">Quantidade atual</label><input type="number" id="st_q" min="0" step="any" inputmode="decimal" placeholder="0"></div>'
    + '<div><label for="st_u">Unidade</label><select id="st_u">' + each(STOCK_UNITS, (u) => '<option>' + u + '</option>') + '</select></div></div>'
    + '<label for="st_m">Estoque mínimo (avisa quando chegar nele)</label><input type="number" id="st_m" min="0" step="any" inputmode="decimal" placeholder="0">'
    + '<p class="mb-0"><button class="primary" id="st_add">Cadastrar material</button></p></div>';
}

/** Busca: esconde os cartões sem redesenhar (o campo segue com o foco). */
function applyStockSearch(q) {
  ui.stockQuery = q;
  const term = q.trim().toLowerCase();
  $$('.material[data-mname]').forEach((el) => { el.hidden = !!term && !el.dataset.mname.includes(term); });
}

/** Tarefas que o usuário executa (abertas ou concluídas nos últimos 7 dias), para ligar ao uso. */
function myRecentTasks() {
  const since = Date.now() - 7 * 24 * 60 * MIN;
  return allTasks().filter((t) => t.emp === state.uid
    && (STARTED.includes(t.status) || OCCUPYING.includes(t.status) || (t.status === 'concluida' && finishedAt(t) >= since)))
    .sort((a, b) => (b.start || b.created) - (a.start || a.created));
}

/** Campos de uso (material, quantidade e, opcionalmente, o aparelho). Reaproveitado na janela de concluir tarefa. */
function stockUseFields(prefix, { material = '', dev = '', withDev = true } = {}) {
  const list = materials();
  const devs = activeDevices().sort((a, b) => String(a.area + a.name).localeCompare(String(b.area + b.name)));
  return '<div class="grid-2"><div><label for="' + prefix + '_mat">Material</label><select id="' + prefix + '_mat">'
    + '<option value="">— nenhum —</option>'
    + each(list, (m) => '<option value="' + m.id + '"' + when(m.id === material, ' selected') + '>' + esc(m.name) + ' (' + esc(fmtQty(m.qty, m.unit)) + ')</option>')
    + '</select></div><div><label for="' + prefix + '_q">Quantidade usada</label>'
    + '<input type="number" id="' + prefix + '_q" min="0" step="any" inputmode="decimal" placeholder="0"></div></div>'
    + (withDev ? '<label for="' + prefix + '_dev">Aparelho (opcional)</label><select id="' + prefix + '_dev"><option value="">— nenhum —</option>'
      + each(devs, (d) => '<option value="' + d.id + '"' + when(d.id === dev, ' selected') + '>' + esc(d.name) + ' · ' + esc(d.area) + '</option>')
      + '</select>' : '');
}

/** Entrada ou uso de um material. */
function openStockMove(id, k) {
  const m = state.stock[id];
  if (!m) return;
  ui.modal.stockMove = { id, k };
  const tasks = myRecentTasks();
  openModal('<h2>' + (k === 'in' ? 'Entrada de material' : 'Registrar uso') + '</h2>'
    + '<p><b>' + esc(m.name) + '</b> · saldo ' + esc(fmtQty(m.qty, m.unit)) + '</p>'
    + '<label for="sm_q">Quantidade (' + esc(m.unit || 'un') + ')</label><input type="number" id="sm_q" min="0" step="any" inputmode="decimal">'
    + (k === 'out'
      ? '<label for="sm_dev">Aparelho (opcional)</label><select id="sm_dev"><option value="">— nenhum —</option>'
        + each(activeDevices().sort((a, b) => String(a.area + a.name).localeCompare(String(b.area + b.name))),
          (d) => '<option value="' + d.id + '">' + esc(d.name) + ' · ' + esc(d.area) + '</option>') + '</select>'
        + '<label for="sm_task">Tarefa (opcional)</label><select id="sm_task"><option value="">— nenhuma —</option>'
        + each(tasks, (t) => '<option value="' + t.id + '">' + esc(t.title) + when(t.start, ' · ' + fmtDay(t.start)) + '</option>') + '</select>'
      : '')
    + '<label for="sm_note">Observação (opcional)</label><input type="text" id="sm_note" maxlength="120" placeholder="'
    + (k === 'in' ? 'Ex.: compra do fornecedor X' : 'Ex.: cartucho trocado') + '">'
    + '<div class="row between mt-12"><button id="dn_no">Cancelar</button><button class="primary" id="sm_ok">'
    + (k === 'in' ? 'Registrar entrada' : 'Registrar uso') + '</button></div>');
  setTimeout(() => $('#sm_q')?.focus(), 50);
}

/** Detalhes do material: indicadores, uso nos 30 dias, mínimo editável e o histórico com o saldo após cada movimento. */
function openStockHistory(id) {
  const m = state.stock[id];
  if (!m) return;
  ui.modal.stockHist = id;
  const st = stockStats(m);
  const lvl = stockLevel(m, st);
  const moves = m.moves || [];
  // Saldo depois de cada movimento (do atual para trás).
  let bal = m.qty || 0;
  const rows = moves.slice().reverse().map((x) => { const after = bal; bal += x.k === 'in' ? -x.q : x.q; return { ...x, after }; });
  const devName = (dId) => state.devices[dId]?.name || '';
  const taskName = (tId) => state.tasks[tId]?.title || '';
  const tile = (value, label) => '<div class="kpi-tile"><b>' + value + '</b><span>' + label + '</span></div>';
  openModal('<div class="row between nowrap"><h2>' + esc(m.name) + '</h2>' + levelChip(lvl) + '</div>'
    + '<div class="kpi-grid">' + tile(esc(fmtQty(m.qty, m.unit)), 'saldo') + tile(m.min ? esc(fmtQty(m.min, m.unit)) : '—', 'mínimo')
    + tile(st.perDay ? esc(fmtQty(st.perDay, m.unit)) : '—', 'consumo/dia') + tile(esc(fmtDays(st.cover)), 'dura') + '</div>'
    + stockGauge(m, st, lvl)
    + '<label>Uso por dia — últimos 30 dias <span class="muted">(' + esc(fmtQty(st.used, m.unit)) + ' no total)</span></label>'
    + usageBars(m, st, true)
    + '<label for="sh_min">Estoque mínimo</label><div class="row nowrap"><input type="number" id="sh_min" class="grow" min="0" step="any" inputmode="decimal" value="'
    + (m.min || 0) + '"><button class="small" id="sh_min_ok">Salvar mínimo</button></div>'
    + '<label>Movimentações <span class="muted">(' + plural(rows.length, 'registro', 'registros') + ')</span></label>'
    + '<div class="ledger">' + (each(rows, (x) => '<div class="ledger-row"><span class="mv mv-' + x.k + '" aria-hidden="true">' + (x.k === 'in' ? '↓' : '↑') + '</span>'
      + '<div class="ledger-main"><b>' + (x.k === 'in' ? 'Entrada' : 'Uso') + '</b> <span class="muted">· ' + new Date(x.t).toLocaleDateString('pt-BR') + ' ' + fmtTime(x.t)
      + ' · ' + esc(nameOf(x.by)) + when(x.dev, ' · ' + esc(devName(x.dev))) + when(x.task, ' · ' + esc(taskName(x.task))) + '</span>'
      + when(x.note, '<div class="muted pre-wrap">' + esc(x.note) + '</div>') + '</div>'
      + '<div class="ledger-q"><b class="mv-' + x.k + '">' + (x.k === 'in' ? '+' : '−') + esc(fmtQty(x.q, m.unit)) + '</b>'
      + '<span class="muted">saldo ' + esc(fmtQty(x.after, m.unit)) + '</span></div></div>') || emptyCard('Sem movimentos.')) + '</div>'
    + '<div class="row between mt-12"><button class="small primary" data-stout="' + m.id + '">Registrar uso</button>'
    + '<button class="small" data-stin="' + m.id + '">Entrada</button><button id="dn_no">Fechar</button></div>', { wide: true });
}
