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

// ============================ Nova tarefa ============================
// Uma tela só, em blocos: 1) cargo (chips) → 2) tarefa (as pré-definidas do cargo ou "Outra tarefa") → Enviar.
// O resto já vem com padrão: aparelho (opcional, só os das categorias do cargo), quem faz (ninguém = aberta para
// o cargo) e prioridade (Neutra). Periódica não se escolhe aqui: vem do modelo (Configurar tarefas) ou do aviso
// padrão do problema do aparelho (Empresa → Categorias). Estado em campos ocultos: #f_cg, #f_mod, #f_p, #f_k.

/** Aparelhos ativos das categorias do cargo, por categoria e nome. */
function devicesForCargo(key) {
  const cats = companyCargos()[key]?.cats || [];
  const s = (v) => String(v || '');
  return activeDevices().filter((d) => cats.includes(d.area))
    .sort((a, b) => s(a.area).localeCompare(s(b.area)) || s(a.name).localeCompare(s(b.name)));
}

/** Modelos (tarefas pré-definidas) que o cargo pode receber. */
const modelsForCargo = (key) => taskModels().filter((m) => modelCargos(m).includes(key));

/** O que o formulário escolheu até agora: cargo, modelo, aparelho e quem pode receber. */
function newTaskSpec() {
  const cargo = $('#f_cg')?.value || null;
  const model = cargo ? taskModel($('#f_mod')?.value || '') : null;
  const device = cargo ? state.devices[$('#f_v')?.value || ''] || null : null;
  return { cargo, model, device, spec: { cargo, dev: !!device, area: device?.area || null } };
}

/** Recorrência que a tarefa terá (sem escolha aqui): a do modelo periódico ou o aviso padrão do problema. */
function newTaskRecurrence() {
  const { model, device } = newTaskSpec();
  if (model) return model.kind === 'periodica' && model.rec ? { rec: model.rec, from: 'model' } : null;
  const problem = $('#f_k')?.value || '';
  const rec = device && problem ? problemRecurrence(device.area, problem) : null;
  return rec ? { rec, from: 'problem' } : null;
}

/** Cargo já escolhido quando a Nova tarefa abre para uma pessoa ("+" da Equipe); com um cargo só, ele. */
function presetCargo() {
  const keys = Object.keys(companyCargos());
  const p = ui.presetEmp && state.profiles[ui.presetEmp];
  if (p && cargoOf(p)) return p.ws.cargo;
  if (p && p.role === 'admin') return keys[0] || '';
  return keys.length === 1 ? keys[0] : '';
}

const ntSection = (n, title, body, extra = '') =>
  '<section class="nt-sec"' + extra + '><div class="nt-head"><span class="nt-n">' + n + '</span>' + title + '</div>' + body + '</section>';

/** Chips dos cargos. */
function cargoChips(current) {
  return '<div class="chips" role="radiogroup" aria-label="Cargo">'
    + each(Object.entries(companyCargos()), ([k, c]) => '<button type="button" class="chip' + when(k === current, ' on') + '" data-fcg="' + esc(k)
      + '" role="radio" aria-checked="' + (k === current) + '">' + esc(c.n) + '</button>') + '</div>';
}

/** Chips das tarefas pré-definidas do cargo + "Outra tarefa". */
function modelChips(cargo, current) {
  if (!cargo) return '<p class="muted nt-hint">Escolha o cargo para ver as tarefas pré-definidas dele.</p>';
  const list = modelsForCargo(cargo);
  const info = (m) => (m.kind === 'etapas' ? (m.steps || []).length + ' etapas' : m.kind === 'periodica' && m.rec ? '⟳ ' + recurrenceLabel(m.rec) : '');
  return '<div class="chips">'
    + each(list, (m) => '<button type="button" class="chip' + when(m.id === current, ' on') + '" data-fmod="' + esc(m.id) + '">'
      + esc(m.n) + (info(m) ? ' <span class="chip-sub">' + esc(info(m)) + '</span>' : '') + '</button>')
    + '<button type="button" class="chip' + when(!current, ' on') + '" data-fmod="">✎ Outra tarefa</button></div>'
    + (list.length ? '' : '<p class="muted nt-hint">Este cargo não tem tarefas pré-definidas (menu → Configurar tarefas).</p>');
}

/** Resumo da tarefa pré-definida escolhida (etapas / repetição e primeira data). */
function modelSummary(model) {
  if (!model) return '';
  const today = isoDate(Date.now());
  return '<div class="nt-model">' + '<b>' + esc(model.n) + '</b> ' + tag(TASK_KINDS[model.kind])
    + when(model.desc, '<div class="muted">' + esc(model.desc || '') + '</div>')
    + (model.kind === 'etapas' ? '<ol class="steps">' + each(model.steps || [], (n) => '<li>' + esc(n) + '</li>') + '</ol>' : '')
    + (model.kind === 'periodica' && model.rec
      ? '<div class="nt-inline"><span class="muted">⟳ Repete ' + recurrenceLabel(model.rec) + ' · primeira vez em</span>'
        + '<input type="date" id="f_rd" min="' + today + '" value="' + today + '" aria-label="Primeira vez em"></div>' : '')
    + '</div>';
}

/** Data local AAAA-MM-DD. */
function isoDate(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/** Aparelho (opcional) + problemas da categoria. */
function devicePicker(cargo, model, deviceId) {
  const list = cargo ? devicesForCargo(cargo) : [];
  if (!list.length) return '';
  const d = state.devices[deviceId];
  const problems = d && !model ? problemsOf(d.area) : [];
  const chosen = $('#f_k')?.value || '';
  const rec = newTaskRecurrence();
  return '<div class="nt-field"><label for="f_v">Aparelho <span class="muted">(opcional)</span></label><select id="f_v"><option value="">Sem aparelho</option>'
    + each(list, (x) => '<option value="' + x.id + '"' + when(x.id === deviceId, ' selected') + '>' + esc(x.name) + ' · ' + esc(x.area)
      + when(x.ip, ' · ' + esc(x.ip)) + when(x.mac, ' · ' + esc(x.mac)) + '</option>') + '</select></div>'
    + (problems.length ? '<div class="nt-field"><label>Problema</label><div class="chips">'
      + each(problems, (n) => {
        const r = problemRecurrence(d.area, n);
        return '<button type="button" class="chip' + when(n === chosen, ' on') + '" data-pk="' + esc(n) + '"'
          + (r ? ' title="Periódico: ' + recurrenceLabel(r) + '">' + esc(n) + ' <span class="chip-sub">⟳</span>' : '>' + esc(n)) + '</button>';
      }) + '</div></div>' : '')
    + (rec?.from === 'problem' ? '<p class="nt-note">⟳ Manutenção periódica (' + recurrenceLabel(rec.rec) + ', padrão do problema): prioridade alta, '
      + 'não deixa o aparelho inoperante e, ao concluir, a próxima já fica marcada.</p>' : '');
}

/** Quem vai fazer: chips com caixa; nenhum marcado = aberta para o cargo. Um único possível já vem marcado. */
function employeePicker(spec = {}) {
  if (!spec.cargo) return '';
  const list = taskAudience(spec);
  const only = list.length === 1 ? list[0].id : null;
  return '<div class="nt-field"><label>Quem vai fazer <span class="muted">(opcional)</span></label><div class="chips">'
    + (each(list, (e) => '<label class="chip check-chip"><input type="checkbox" class="f_e" value="' + e.id + '"'
      + when(e.id === ui.presetEmp || e.id === only, ' checked') + '>' + esc(e.name) + when(e.id === state.uid, ' (você)')
      + when(e.role === 'admin', ' <span class="chip-sub">adm</span>') + '</label>')
      || '<span class="muted">Ninguém pode receber ainda.</span>')
    + '</div><p class="muted nt-hint">Sem ninguém marcado, fica <b>aberta para o cargo</b>: o primeiro que aceitar fica com ela.</p></div>';
}

/** Prioridade: controle segmentado (o valor fica em #f_p). */
function priorityPicker(value = 'neutra', locked = false) {
  return '<div class="nt-field"><label>Prioridade</label><div class="segmented" role="radiogroup" aria-label="Prioridade">'
    + each(['baixa', 'neutra', 'alta'], (p) => '<button type="button" class="seg prio-' + p + '-seg' + when(p === value, ' on') + '" data-fp="' + p + '"'
      + when(locked, ' disabled') + ' role="radio" aria-checked="' + (p === value) + '">' + PRIORITY_LABEL[p] + '</button>') + '</div></div>';
}

/** Redesenha as partes que dependem do cargo/modelo/aparelho/problema. */
function refreshNewTaskForm(changed) {
  const { cargo, model, device } = newTaskSpec();
  if (changed === 'f_cg' || changed === 'f_v') $('#f_k').value = '';
  if (changed === 'f_mod') {
    $('#f_t').value = model ? model.n : ($('#f_t').dataset.auto ? '' : $('#f_t').value);
    if (model) $('#f_t').dataset.auto = '1'; else delete $('#f_t').dataset.auto;
    if (model?.prio) $('#f_p').value = model.prio;
  }
  $('#f_cgbox').innerHTML = cargoChips(cargo);
  $('#f_mbox').innerHTML = modelChips(cargo, model?.id || '');
  $('#f_sbox').innerHTML = modelSummary(model);
  $('#f_tbox').hidden = !!model;
  $('#f_vbox').innerHTML = devicePicker(cargo, model, device?.id || '');
  const marked = new Set($$('.f_e:checked').map((x) => x.value)); // quem já estava marcado continua (se ainda puder)
  $('#f_ebox').innerHTML = employeePicker(newTaskSpec().spec);
  if (marked.size) $$('.f_e').forEach((x) => { x.checked = marked.has(x.value); });
  const forced = newTaskRecurrence()?.from === 'problem';
  if (forced) $('#f_p').value = 'alta';
  $('#f_pbox').innerHTML = priorityPicker($('#f_p').value, forced);
}

/** Escolhe o cargo (e descarta o modelo que não é dele). */
function pickNewTaskCargo(key) {
  $('#f_cg').value = key;
  if ($('#f_mod').value && !modelsForCargo(key).some((m) => m.id === $('#f_mod').value)) $('#f_mod').value = '';
  refreshNewTaskForm('f_cg');
  if (!$('#f_mod').value && !$('#f_t').value) $('#f_t').focus();
}

function pickNewTaskModel(id) {
  $('#f_mod').value = id;
  refreshNewTaskForm('f_mod');
  if (!id) $('#f_t').focus();
}

function pickNewTaskPriority(p) {
  $('#f_p').value = p;
  $$('[data-fp]').forEach((b) => { b.classList.toggle('on', b.dataset.fp === p); b.setAttribute('aria-checked', b.dataset.fp === p); });
}

/** Seleciona/deseleciona um problema do aparelho e preenche o título. */
function toggleProblem(name) {
  const hidden = $('#f_k');
  const title = $('#f_t');
  const area = state.devices[$('#f_v')?.value || '']?.area;
  const wasOn = hidden.value === name;
  if (hidden.value && problemRecurrence(area, hidden.value)) $('#f_p').value = 'neutra'; // deixa de ser periódica
  hidden.value = wasOn ? '' : name;
  if (!wasOn) title.value = name;
  else if (title.value === name) title.value = '';
  refreshNewTaskForm('f_k');
}

function newTaskForm() {
  const cargo = presetCargo();
  return '<div class="nt"><h1>Nova tarefa</h1>'
    + '<input type="hidden" id="f_cg" value="' + esc(cargo) + '"><input type="hidden" id="f_mod" value="">'
    + '<input type="hidden" id="f_p" value="neutra"><input type="hidden" id="f_k" value="">'
    + ntSection(1, 'Para qual cargo', '<div id="f_cgbox">' + cargoChips(cargo) + '</div>')
    + ntSection(2, 'Qual tarefa', '<div id="f_mbox">' + modelChips(cargo, '') + '</div><div id="f_sbox"></div>'
      + '<div id="f_tbox" class="nt-field"><input type="text" id="f_t" maxlength="120" placeholder="O que precisa ser feito?" aria-label="Título"></div>'
      + '<textarea id="f_d" rows="2" placeholder="Descrição (opcional)" aria-label="Descrição (opcional)"></textarea>')
    + ntSection(3, 'Detalhes', '<div id="f_vbox">' + devicePicker(cargo, null, '') + '</div>'
      + '<div id="f_ebox">' + employeePicker(cargo ? { cargo } : {}) + '</div>'
      + '<div id="f_pbox">' + priorityPicker() + '</div>'
      + '<p class="muted nt-hint">A duração é definida por quem receber, ao agendar.</p>')
    + '<p class="muted error" id="f_m"></p>'
    + '<div class="nt-foot"><button type="button" id="dn_no">Cancelar</button><button class="primary" id="f_go">Enviar tarefa</button></div></div>';
}

/** Lê o formulário "Nova tarefa". Retorna o objeto para createTasks() ou uma mensagem de erro. */
function readNewTaskForm() {
  const { model, device, spec } = newTaskSpec();
  const form = {
    title: $('#f_t').value.trim(),
    desc: $('#f_d').value.trim(),
    prio: $('#f_p').value || 'neutra',
    emps: $$('.f_e:checked').map((x) => x.value),
    link: {},
    cat: null,
  };
  if (!spec.cargo) return { error: 'Escolha o cargo que vai receber a tarefa.' };
  const eligible = new Set(taskAudience(spec).map((p) => p.id));
  form.emps = form.emps.filter((id) => eligible.has(id));
  form.cargo = spec.cargo;
  if (model) {
    form.model = model.id;
    form.kind = model.kind;
    form.title = model.n;
    if (!form.desc) form.desc = model.desc || '';
    if (model.kind === 'etapas') form.steps = [...(model.steps || [])];
  }
  if (device) {
    form.link = { dev: device.id, devName: device.name, devArea: device.area, devIp: device.ip || '', tipo: 'manutencao' };
    const problem = model ? '' : $('#f_k')?.value || '';
    if (problem) {
      form.link.preset = problem;
      if (!form.title) form.title = problem;
    }
    if (!model && form.title && !/^Manuten/.test(form.title)) form.title = 'Manutenção: ' + form.title;
  }
  if (!form.title) return { error: 'Diga o que precisa ser feito (ou escolha uma tarefa pré-definida).' };
  const r = newTaskRecurrence();
  if (r) {
    form.rec = r.rec;
    if (form.kind !== 'etapas') form.kind = 'periodica';
    if (r.from === 'problem') form.prio = 'alta';
    form.want = 0;
    const date = $('#f_rd')?.value || '';
    if (r.from === 'model' && date) {
      const [y, m, d] = date.split('-').map(Number);
      const want = new Date(y, m - 1, d).getTime();
      if (want < startOfDay(Date.now())) return { error: 'A primeira data não pode ser no passado.' };
      form.want = want > startOfDay(Date.now()) ? want : 0;
    }
  }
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
