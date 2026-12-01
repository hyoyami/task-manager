/* ==========================================================================
   Aba Estoque: materiais com saldo e mínimo, entradas, usos (ligados à tarefa/aparelho) e histórico.
   ========================================================================== */
'use strict';

const STOCK_UNITS = ['un', 'L', 'ml', 'kg', 'g', 'cx', 'rolo', 'cartucho', 'folha'];

function materialCard(m) {
  const low = belowMin(m);
  const last = (m.moves || []).slice(-1)[0];
  return '<div class="card material' + when(low, ' low') + '">'
    + '<div class="row between nowrap"><b>' + esc(m.name) + '</b>'
    + (low ? '<span class="tag tag-warn">Abaixo do mínimo</span>' : '') + '</div>'
    + '<div class="material-qty"><b>' + esc(fmtQty(m.qty, m.unit)) + '</b>'
    + '<span class="muted"> em estoque' + when(m.min, ' · mínimo ' + esc(fmtQty(m.min, m.unit))) + '</span></div>'
    + when(last, '<div class="muted">Último movimento: ' + (last?.k === 'in' ? 'entrada' : 'uso') + ' de '
      + esc(fmtQty(last?.q, m.unit)) + ' · ' + (last ? timeAgo(last.t) : '') + ' · ' + esc(nameOf(last?.by)) + '</div>')
    + '<div class="row actions">'
    + '<button class="small primary" data-stout="' + m.id + '">Registrar uso</button>'
    + '<button class="small" data-stin="' + m.id + '">Entrada</button>'
    + '<button class="small" data-sthist="' + m.id + '">Histórico</button>'
    + when(canDeleteMaterial(m), '<button class="small danger" data-stdel="' + m.id + '">Excluir</button>')
    + '</div></div>';
}

function viewStock() {
  const list = materials();
  const low = list.filter(belowMin);
  return '<h1>Estoque</h1>'
    + '<p class="muted">Materiais usados nas tarefas (ex.: tinta das impressoras). Registre as <b>entradas</b> (compras) e cada '
    + '<b>uso</b> — ligado à impressora e à tarefa — para acompanhar o saldo.</p>'
    + when(low.length, '<div class="card stock-alert"><b>Abaixo do mínimo:</b> '
      + esc(low.map((m) => m.name + ' (' + fmtQty(m.qty, m.unit) + ')').join(', ')) + '</div>')
    + (each(list, materialCard) || emptyCard('Nenhum material cadastrado ainda.'))
    + '<h2>Novo material</h2><div class="card">'
    + '<label for="st_n">Nome</label><input type="text" id="st_n" maxlength="60" placeholder="Ex.: Tinta preta">'
    + '<div class="grid-2"><div><label for="st_q">Quantidade atual</label><input type="number" id="st_q" min="0" step="any" inputmode="decimal" placeholder="0"></div>'
    + '<div><label for="st_u">Unidade</label><select id="st_u">' + each(STOCK_UNITS, (u) => '<option>' + u + '</option>') + '</select></div></div>'
    + '<label for="st_m">Estoque mínimo (avisa quando chegar nele)</label><input type="number" id="st_m" min="0" step="any" inputmode="decimal" placeholder="0">'
    + '<p class="mb-0"><button class="primary" id="st_add">Cadastrar material</button></p></div>';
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
  const devs = Object.values(state.devices).sort((a, b) => String(a.area + a.name).localeCompare(String(b.area + b.name)));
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
        + each(Object.values(state.devices).sort((a, b) => String(a.area + a.name).localeCompare(String(b.area + b.name))),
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

/** Histórico completo de um material. */
function openStockHistory(id) {
  const m = state.stock[id];
  if (!m) return;
  const rows = (m.moves || []).slice().reverse();
  const devName = (dId) => state.devices[dId]?.name || '';
  const taskName = (tId) => state.tasks[tId]?.title || '';
  openModal('<h2>' + esc(m.name) + '</h2><p class="muted">Saldo ' + esc(fmtQty(m.qty, m.unit))
    + when(m.min, ' · mínimo ' + esc(fmtQty(m.min, m.unit))) + ' · ' + plural(rows.length, 'movimento', 'movimentos') + '</p>'
    + (each(rows, (x) => '<div class="log-row"><div class="log-when"><b>' + new Date(x.t).toLocaleDateString('pt-BR') + '</b><span>'
      + fmtTime(x.t) + '</span></div><div class="log-body">' + tag(x.k === 'in' ? 'Entrada' : 'Uso') + ' <b>'
      + (x.k === 'in' ? '+' : '−') + esc(fmtQty(x.q, m.unit)) + '</b> · ' + esc(nameOf(x.by))
      + when(x.dev, ' · ' + esc(devName(x.dev))) + when(x.task, ' · ' + esc(taskName(x.task)))
      + when(x.note, '<div class="pre-wrap muted">' + esc(x.note) + '</div>') + '</div></div>') || emptyCard('Sem movimentos.'))
    + closeButton(), { wide: true });
}
