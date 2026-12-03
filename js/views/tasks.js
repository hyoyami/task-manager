/* ==========================================================================
   Aba Tarefas (ativas / histórico) e formulário "Nova tarefa" (solicitante e administrador).
   ========================================================================== */
'use strict';

const UNLINKED = '__none'; // filtro "Vinculada a: sem usuário vinculado"

function viewTasks() {
  const history = ui.taskFilter === 'hist';
  // Todos: as que executa e as que pediu.
  const mine = (t) => t.emp === state.uid || t.req === state.uid;
  const toolbar = '<div class="row toolbar">'
    + '<button class="small' + when(!history, ' primary') + '" data-tf="ativas">Ativas</button>'
    + '<button class="small' + when(history, ' primary') + '" data-tf="hist">Histórico</button></div>';

  if (history) {
    const done = allTasks().filter((t) => mine(t) && FINISHED.includes(t.status)).sort((a, b) => finishedAt(b) - finishedAt(a));
    return toolbar + (each(done, finishedRow) || emptyCard('Nenhuma tarefa concluída ou cancelada.'));
  }

  // Ativas: as minhas + as abertas para a equipe que posso assumir. Sem usuário vinculado ficam no final.
  const active = ['aguardando', 'pendente', 'agendada', 'programada'];
  const byId = {};
  allTasks().filter((t) => mine(t) && active.includes(t.status)).forEach((t) => { byId[t.id] = t; });
  openTasksForMe().forEach((t) => { byId[t.id] = t; });
  const all = Object.values(byId);

  // Filtros: quem criou (solicitante) e a quem está vinculada (responsável).
  const byName = (a, b) => (a === state.uid ? -1 : b === state.uid ? 1 : String(nameOf(a)).localeCompare(String(nameOf(b))));
  const creators = [...new Set(all.map((t) => t.req).filter(Boolean))].sort(byName);
  const assignees = [...new Set(all.map((t) => t.emp).filter(Boolean))].sort(byName);
  if (ui.taskReq && !creators.includes(ui.taskReq)) ui.taskReq = '';
  if (ui.taskEmp && ui.taskEmp !== UNLINKED && !assignees.includes(ui.taskEmp)) ui.taskEmp = '';
  const { taskReq: req, taskEmp: emp } = ui;
  const pass = (t) => (!req || t.req === req) && (!emp || (emp === UNLINKED ? !t.emp : t.emp === emp));
  const order = (a, b) => (a.status === 'programada') - (b.status === 'programada') || b.created - a.created;
  const linked = all.filter((t) => t.emp && pass(t)).sort(order);
  const unlinked = all.filter((t) => !t.emp && pass(t)).sort(order);

  const person = (id) => esc(nameOf(id)) + when(id === state.uid, ' (você)');
  const select = (id, label, value, people, extra = '') => '<div><label for="' + id + '">' + label + '</label>'
    + '<select id="' + id + '" data-live><option value="">Todos</option>'
    + each(people, (p) => '<option value="' + esc(p) + '"' + when(p === value, ' selected') + '>' + person(p) + '</option>') + extra
    + '</select></div>';
  const hasUnlinked = all.some((t) => !t.emp);
  const filters = all.length ? '<div class="task-filter"><div class="grid-2">'
    + select('tf_r', 'Criada por', req, creators)
    + select('tf_e', 'Vinculada a', emp, assignees,
      when(hasUnlinked || emp === UNLINKED, '<option value="' + UNLINKED + '"' + when(emp === UNLINKED, ' selected') + '>Sem usuário vinculado</option>'))
    + '</div>' + when(req || emp, '<p class="muted">' + plural(linked.length + unlinked.length, 'tarefa', 'tarefas')
      + ' no filtro · <button class="link" data-tfclear="1">limpar filtros</button></p>') + '</div>' : '';

  // Abertas que a pessoa pode assumir mostram "Aceitar"; o próprio pedido continua com "Cancelar"
  // (para assumi-lo, há a faixa "Tarefas para agendar" da Agenda).
  const card = (t) => (canTakeTask(t) && t.req !== state.uid ? openTaskCard(t) : taskCard(t, { canControl: t.emp === state.uid }));
  return toolbar + filters
    + each(linked, card)
    + when(unlinked.length, '<h2 class="unlinked-head">Sem usuário vinculado</h2>'
      + '<p class="muted">Abertas para a equipe: ainda ninguém assumiu. O primeiro que aceitar fica com ela.</p>'
      + each(unlinked, card))
    + (linked.length || unlinked.length ? ''
      : emptyCard(req || emp ? 'Nenhuma tarefa ativa com esses filtros.' : 'Nenhuma tarefa ativa.'));
}

/** Aparelhos da empresa ordenados por categoria e nome (para o seletor). */
function devicesForSelect() {
  const s = (v) => String(v || '');
  return activeDevices().sort((a, b) => s(a.area).localeCompare(s(b.area)) || s(a.name).localeCompare(s(b.name)));
}

/** O que o formulário "Nova tarefa" escolheu até agora: modelo, aparelho e quem pode receber. */
function newTaskSpec() {
  const model = taskModel($('#f_mod')?.value || '');
  const device = state.devices[$('#f_v')?.value || ''] || null;
  // Modelo: o cargo dele (mesmo com aparelho — ex.: Reabastecer Tinta é da Impressão);
  // aparelho sem modelo: pedido de manutenção (cargos que cuidam dos aparelhos); senão, o cargo escolhido.
  const cargo = model?.cargo || (device ? null : $('#f_cg')?.value || null);
  return { model, device, spec: { cargo, dev: !!device, area: device?.area || null } };
}

/** Quem pode receber a tarefa (conforme o cargo/aparelho). Um único possível já vem marcado. */
function employeePicker(spec = {}) {
  if (!spec.cargo && !spec.dev) {
    return '<label>Quem vai fazer</label><p class="muted">Escolha acima o cargo que vai receber a tarefa.</p>';
  }
  const list = taskAudience(spec);
  const group = spec.cargo ? 'do cargo ' + (companyCargos()[spec.cargo]?.n || '') : 'que cuidam dos aparelhos de ' + spec.area;
  const only = list.length === 1 ? list[0].id : null;
  return '<label>Quem vai fazer (um ou mais) <span class="muted">— pessoas ' + esc(group) + ' e o administrador</span></label>'
    + (each(list, (e) => '<label class="check"><input type="checkbox" class="f_e" value="' + e.id + '"'
      + when(e.id === ui.presetEmp || e.id === only, ' checked') + '>' + esc(e.name) + when(e.id === state.uid, ' (você)')
      + when(e.role === 'admin', ' <span class="muted">· administrador</span>') + '</label>')
      || '<span class="muted">Ninguém pode receber esta tarefa ainda.</span>')
    + '<p class="muted">Sem ninguém marcado, a tarefa fica <b>aberta para a equipe</b>: aparece para todos ' + esc(group)
    + ' e o administrador; o primeiro que aceitar fica com ela.</p>';
}

/**
 * Cargo já escolhido quando a Nova tarefa abre para uma pessoa ("+" da Equipe): o cargo dela; o administrador
 * (sem cargo, recebe de qualquer um) entra no primeiro cargo da lista, para já aparecer marcado.
 */
function presetCargo() {
  const p = ui.presetEmp && state.profiles[ui.presetEmp];
  if (!p) return '';
  if (cargoOf(p)) return p.ws.cargo;
  return p.role === 'admin' ? Object.keys(companyCargos())[0] || '' : '';
}

/** Cargo de destino (tarefa escrita na hora, sem modelo nem aparelho). */
function cargoPicker(current = '') {
  const value = current || presetCargo();
  return '<label for="f_cg">Para qual cargo</label><select id="f_cg"><option value="">Selecione…</option>'
    + each(Object.entries(companyCargos()), ([k, c]) => '<option value="' + esc(k) + '"' + when(k === value, ' selected') + '>' + esc(c.n) + '</option>')
    + '</select><p class="muted">Só as pessoas desse cargo (e o administrador) podem receber.</p>';
}

/** Opções do "Tipo de tarefa": comum (escrever) ou um modelo, agrupados por cargo. */
function modelOptions() {
  const cargos = companyCargos();
  const byCargo = {};
  taskModels().forEach((m) => (byCargo[m.cargo] = byCargo[m.cargo] || []).push(m));
  return '<option value="">Comum — escrever a tarefa</option>'
    + each(Object.entries(byCargo), ([k, list]) => '<optgroup label="' + esc(cargos[k].n) + '">'
      + each(list, (m) => '<option value="' + esc(m.id) + '">' + esc(m.n) + ' · ' + TASK_KINDS[m.kind] + '</option>') + '</optgroup>');
}

/** Resumo do modelo escolhido (tipo, cargo e etapas). */
function modelSummary(model) {
  if (!model) return '';
  return '<div class="card flush model-summary">' + tag(TASK_KINDS[model.kind]) + ' ' + tag(esc(companyCargos()[model.cargo]?.n || ''))
    + (model.kind === 'etapas' ? '<ol class="steps">' + each(model.steps || [], (n) => '<li>' + esc(n) + '</li>') + '</ol>'
      + '<p class="muted mb-0">Quem receber conclui uma etapa de cada vez; a última conclui a tarefa.</p>' : '')
    + (model.kind === 'periodica' && model.rec ? '<p class="muted mb-0">Repete ' + recurrenceLabel(model.rec) + '.</p>' : '')
    + '</div>';
}

/** Redesenha as partes da Nova tarefa que dependem do modelo/aparelho/cargo. */
function refreshNewTaskForm(changed) {
  const { model, device } = newTaskSpec();
  if (changed === 'f_mod' && model) {
    $('#f_t').value = model.n;
    if (!$('#f_d').value.trim() || $('#f_d').dataset.auto) { $('#f_d').value = model.desc || model.n; $('#f_d').dataset.auto = '1'; }
    if (model.prio) $('#f_p').value = model.prio;
  }
  $('#f_mbox').innerHTML = modelSummary(model);
  $('#f_cgbox').innerHTML = model || device ? '' : cargoPicker($('#f_cg')?.value || '');
  $('#f_ebox').innerHTML = employeePicker(newTaskSpec().spec);
  if (changed !== 'f_cg') {
    $('#f_kbox').innerHTML = model ? '' : problemPicker(device?.id || '');
    $('#f_rbox').innerHTML = recurrencePicker(device, model);
    $('#f_p').disabled = false;
    if (model?.kind === 'periodica' || (model && model.rec)) setRecurrenceOn(true);
  }
}

/** Botões de problemas pré-definidos da categoria do aparelho escolhido. */
function problemPicker(deviceId) {
  const d = state.devices[deviceId];
  if (!d) {
    return '<label>Problema do aparelho</label><p class="muted">Selecione um aparelho acima para ver os problemas da categoria.</p>';
  }
  const list = problemsOf(d.area);
  if (!list.length) {
    return '<label>Problema do aparelho</label><p class="muted">A categoria ' + esc(d.area)
      + ' ainda não tem problemas pré-definidos. Descreva o problema normalmente.</p>';
  }
  return '<label>Problema da categoria ' + esc(d.area) + '</label><input type="hidden" id="f_k" value="">'
    + '<div class="row">' + each(list, (n) => {
      const rec = problemRecurrence(d.area, n);
      return '<button type="button" class="small" data-pk="' + esc(n) + '"'
        + (rec ? ' title="Periódico: ' + recurrenceLabel(rec) + '">' + esc(n) + ' ⟳' : '>' + esc(n)) + '</button>';
    }) + '</div>'
    + '<p class="muted">Toque no problema, ou deixe sem selecionar para descrever outro problema.</p>';
}

function newTaskForm() {
  return '<h1>Nova tarefa</h1><div class="card">'
    + '<label for="f_mod">Tipo de tarefa</label><select id="f_mod">' + modelOptions() + '</select>'
    + '<div id="f_mbox"></div>'
    + '<label>Título</label><input type="text" id="f_t">'
    + '<label>Descrição breve</label><textarea id="f_d" rows="2"></textarea>'
    + '<label>Vincular aparelho (opcional)</label><select id="f_v"><option value="">Sem aparelho</option>'
    + each(devicesForSelect(), (d) => '<option value="' + d.id + '">' + esc(d.name) + ' · ' + esc(d.area)
      + when(d.ip, ' · ' + esc(d.ip)) + when(d.mac, ' · ' + esc(d.mac)) + '</option>')
    + '</select><p class="muted">Com aparelho (e sem modelo), a tarefa vira pedido de manutenção: só os cargos que cuidam dos aparelhos '
    + 'da categoria e o administrador podem recebê-la.</p>'
    + '<div id="f_cgbox">' + cargoPicker() + '</div>'
    + '<div id="f_ebox">' + employeePicker(presetCargo() ? { cargo: presetCargo() } : {}) + '</div>'
    + '<div id="f_kbox">' + problemPicker('') + '</div>'
    + '<div id="f_rbox">' + recurrencePicker(null, null) + '</div>'
    + '<label>Prioridade</label><select id="f_p"><option value="neutra">Neutra</option><option value="alta">Alta</option><option value="baixa">Baixa</option></select>'
    + '<p class="muted">A duração será definida por quem receber, ao agendar.</p>'
    + '<p class="muted error" id="f_m"></p><button class="primary" id="f_go">Enviar tarefa</button></div>';
}

/** Lê o formulário "Nova tarefa". Retorna o objeto para createTasks() ou uma mensagem de erro. */
function readNewTaskForm() {
  const { model, device, spec } = newTaskSpec();
  const form = {
    title: $('#f_t').value.trim(),
    desc: $('#f_d').value.trim(),
    prio: $('#f_p').value,
    emps: $$('.f_e:checked').map((x) => x.value),
    link: {},
    cat: null,
  };
  if (!spec.cargo && !spec.dev) return { error: 'Escolha o cargo que vai receber a tarefa.' };
  // Só quem pode receber (pelo cargo / aparelho).
  const eligible = new Set(taskAudience(spec).map((p) => p.id));
  form.emps = form.emps.filter((id) => eligible.has(id));
  if (spec.cargo) form.cargo = spec.cargo;
  if (model) {
    form.model = model.id;
    form.kind = model.kind;
    if (model.kind === 'etapas') form.steps = [...(model.steps || [])];
  }
  if (device) {
    form.link = { dev: device.id, devName: device.name, devArea: device.area, devIp: device.ip || '', tipo: 'manutencao' };
    const problem = $('#f_k')?.value || '';
    if (problem) {
      form.link.preset = problem;
      if (!form.title) form.title = problem;
      if (!form.desc) form.desc = problem + ' — ' + device.name;
    }
    if (!model && form.title && !/^Manuten/.test(form.title)) form.title = 'Manutenção: ' + form.title;
  }
  const { rec, want, error } = readRecurrence('f');
  if (error) return { error };
  if (rec) {
    form.rec = rec;
    form.want = want;
    if (form.kind !== 'etapas') form.kind = 'periodica';
    if (device && !model) form.prio = 'alta';
  }
  if (!form.title || !form.desc) return { error: 'Informe título e descrição.' };
  return { form };
}

/** Campos do aviso periódico (ids <prefixo>_rc / _rn / _ru), já preenchidos com `rec` se houver. */
function recurrenceFields(prefix, rec = null) {
  const unit = rec?.u || 'm';
  return '<label class="check"><input type="checkbox" id="' + prefix + '_rc"' + when(rec, ' checked') + '>Definir aviso (manutenção periódica)</label>'
    + '<div class="row nowrap recurrence"><span>A cada</span>'
    + '<input type="number" id="' + prefix + '_rn" min="1" max="999" value="' + (rec?.n || 1) + '" inputmode="numeric" aria-label="Intervalo">'
    + '<select id="' + prefix + '_ru" aria-label="Unidade">'
    + each(Object.entries(RECURRENCE_UNITS), ([u, [, many]]) => '<option value="' + u + '"' + when(u === unit, ' selected') + '>' + many + '</option>')
    + '</select></div>';
}

/** Lê os campos do aviso: { rec, want } (rec null se desmarcado) ou { error }. `want` = primeira data (campo _rd, se houver). */
function readRecurrence(prefix) {
  if (!$('#' + prefix + '_rc')?.checked) return { rec: null };
  const n = Math.floor(+$('#' + prefix + '_rn').value);
  if (!(n >= 1 && n <= 999)) return { error: 'Informe o intervalo do aviso (1 a 999).' };
  const rec = { n, u: $('#' + prefix + '_ru').value };
  const date = $('#' + prefix + '_rd')?.value || '';
  if (!date) return { rec, want: 0 };
  const [y, m, d] = date.split('-').map(Number);
  const want = new Date(y, m - 1, d).getTime();
  if (want < startOfDay(Date.now())) return { error: 'A primeira data não pode ser no passado.' };
  return { rec, want: want <= startOfDay(Date.now()) ? 0 : want };
}

/** Liga/desliga a periódica na Nova tarefa (manutenção periódica de aparelho é sempre de prioridade alta). */
function setRecurrenceOn(on) {
  const box = $('#f_rc');
  if (!box) return;
  box.checked = on;
  const forced = on && !!state.devices[$('#f_v')?.value || ''] && !$('#f_mod')?.value;
  if (forced) $('#f_p').value = 'alta';
  $('#f_p').disabled = forced;
  const date = $('#f_rdbox');
  if (date) date.hidden = !on;
}

/** Tarefa periódica: intervalo e primeira data (definidos por quem cria). Tarefa por etapas não repete. */
function recurrencePicker(device, model) {
  if (model?.kind === 'etapas') return '';
  const rec = model?.kind === 'periodica' ? model.rec : null;
  const today = new Date();
  const iso = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
  return recurrenceFields('f', rec).replace('Definir aviso (manutenção periódica)', device ? 'Definir aviso (manutenção periódica)' : 'Tarefa periódica (repete sozinha)')
    + '<div id="f_rdbox"' + when(!rec, ' hidden') + '><label for="f_rd">Primeira vez em</label><input type="date" id="f_rd" min="' + iso + '" value="' + iso + '"></div>'
    + (device && !model
      ? '<p class="muted">Cria a tarefa com prioridade <b>alta</b>; ao ser concluída, a próxima já fica marcada para a data seguinte. '
        + 'Ela não deixa o aparelho inoperante: o status só muda para "Em manutenção" quando for iniciada.</p>'
      : '<p class="muted">Ao ser concluída, o sistema já marca a próxima para a data seguinte. Se a primeira data for depois desta semana, '
        + 'ela fica programada até lá.</p>');
}

/** Seleciona/deseleciona um problema pré-definido e preenche o título. */
function toggleProblem(name) {
  const hidden = $('#f_k');
  const title = $('#f_t');
  const wasOn = hidden.value === name;
  hidden.value = wasOn ? '' : name;
  $$('[data-pk]').forEach((b) => b.classList.toggle('primary', hidden.value !== '' && b.dataset.pk === hidden.value));
  if (!wasOn) title.value = name;
  else if (title.value === name) title.value = '';
  // Problema com aviso periódico padrão: preenche (ou desfaz) a manutenção periódica.
  const device = state.devices[$('#f_v')?.value || ''];
  const rec = device && hidden.value ? problemRecurrence(device.area, hidden.value) : null;
  const box = $('#f_rc');
  if (!box) return;
  if (rec) {
    $('#f_rn').value = rec.n;
    $('#f_ru').value = rec.u;
    setRecurrenceOn(true);
    box.dataset.auto = '1';
  } else if (box.dataset.auto) {
    setRecurrenceOn(false);
    delete box.dataset.auto;
  }
}
