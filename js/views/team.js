/* ==========================================================================
   Aba Equipe (todos): um cartão por pessoa — cargo, disponibilidade agora, progresso da tarefa em
   andamento, quantas estão na fila / pausadas / concluídas (7 dias), barra empilhada e listas por
   situação (abrem e fecham; ui.teamOpen). "+" cria uma tarefa já vinculada à pessoa (data-send).
   ========================================================================== */
'use strict';

const AVAILABILITY_ORDER = ['free', 'busy', 'off'];
const TEAM_DONE_DAYS = 7;

/** Grupos de tarefas do cartão, na ordem da barra (cor sempre acompanhada de texto). */
const TEAM_GROUPS = [
  { k: 'run', label: 'Em andamento', icon: '▶', cls: 'tg-run' },
  { k: 'paused', label: 'Pausadas', icon: '❚❚', cls: 'tg-paused' },
  { k: 'queue', label: 'Na fila', icon: '☰', cls: 'tg-queue' },
  { k: 'done', label: 'Concluídas (' + TEAM_DONE_DAYS + ' dias)', icon: '✓', cls: 'tg-done' },
];

const TEAM_PRIO_VAR = { alta: 'danger', neutra: 'warning', baixa: 'success' };

const minLabel = (m) => (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min');

/** Tarefas da pessoa separadas por grupo. */
function memberTasks(id) {
  const since = Date.now() - TEAM_DONE_DAYS * DAY;
  const mine = allTasks().filter((t) => t.emp === id);
  const byStart = (a, b) => (a.start || a.created || 0) - (b.start || b.created || 0);
  return {
    run: mine.filter((t) => t.status === 'andamento'),
    paused: mine.filter((t) => t.status === 'pausada').sort(byStart),
    queue: mine.filter((t) => ['aguardando', 'pendente', 'agendada'].includes(t.status))
      .sort(byPriority((t) => t.start || t.initial || t.created)),
    done: mine.filter((t) => t.status === 'concluida' && finishedAt(t) >= since)
      .sort((a, b) => finishedAt(b) - finishedAt(a)),
  };
}

/** Progresso (0–100) da tarefa: etapas concluídas, ou tempo trabalhado / duração. */
function taskProgress(t) {
  if (t.steps?.length) return Math.round((t.steps.filter((s) => s.done).length / t.steps.length) * 100);
  return t.dur ? Math.min(100, Math.round((workedMin(t) / t.dur) * 100)) : 0;
}

/** Anel de progresso (SVG) com o % no meio. */
function progressRing(pct, label) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const txt = pct == null ? '—' : pct + '%';
  const tip = esc(label) + (pct == null ? '' : ': ' + txt);
  return '<div class="ring" role="img" aria-label="' + tip + '" title="' + tip + '">'
    + '<svg viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="' + r + '" class="ring-bg"/>'
    + (pct > 0 ? '<circle cx="32" cy="32" r="' + r + '" class="ring-fg" stroke-dasharray="' + (c * pct / 100).toFixed(1) + ' ' + c.toFixed(1) + '"/>' : '')
    + '</svg><b>' + txt + '</b></div>';
}

/** Bloco "Executando agora": anel + título + tempo/etapa. */
function currentWork(g) {
  const t = g.run[0];
  if (!t) {
    const p = g.paused[0];
    return '<div class="member-now idle">' + progressRing(null, 'Sem tarefa em andamento')
      + '<div><div class="muted small-caps">Executando agora</div><b>Nenhuma tarefa em andamento</b>'
      + (p ? '<div class="muted">Pausada: ' + esc(p.title) + ' (' + taskProgress(p) + '%)</div>' : '') + '</div></div>';
  }
  const pct = taskProgress(t);
  const i = currentStep(t);
  const detail = t.steps?.length
    ? 'Etapa ' + (i < 0 ? t.steps.length : i + 1) + ' de ' + t.steps.length + (i >= 0 ? ': ' + esc(t.steps[i].n) : '')
    : t.dur ? minLabel(workedMin(t)) + ' de ' + minLabel(t.dur) + ' · previsão ' + fmtTime(taskEnd(t)) : 'Sem duração definida';
  return '<div class="member-now" data-open="' + esc(t.id) + '">' + progressRing(pct, 'Progresso de ' + t.title)
    + '<div class="grow"><div class="muted small-caps">Executando agora</div><b>' + esc(t.title) + '</b>'
    + '<div class="muted">' + detail + '</div></div></div>';
}

/** Barra empilhada com a quantidade de cada grupo. */
function memberBar(g) {
  const total = TEAM_GROUPS.reduce((n, x) => n + g[x.k].length, 0);
  if (!total) return '<div class="member-bar is-empty" title="Nenhuma tarefa"></div>';
  return '<div class="member-bar" role="img" aria-label="' + esc(TEAM_GROUPS.map((x) => x.label + ': ' + g[x.k].length).join(', ')) + '">'
    + each(TEAM_GROUPS.filter((x) => g[x.k].length), (x) => '<span class="' + x.cls + '" style="flex:' + g[x.k].length
      + '" title="' + esc(x.label + ': ' + g[x.k].length) + '"></span>') + '</div>';
}

/** Linha de uma tarefa nas listas do cartão (toque abre os detalhes). */
function memberTaskRow(t, k) {
  const info = k === 'done' ? 'Concluída ' + fmtDay(finishedAt(t))
    : k === 'paused' ? taskProgress(t) + '% feito'
    : k === 'run' ? taskProgress(t) + '%'
    : t.status === 'agendada' && t.start ? fmtDay(t.start) + ' ' + fmtTime(t.start) : STATUS_LABEL[t.status];
  return '<li data-open="' + esc(t.id) + '"><span class="prio-dot" style="background:var(--' + TEAM_PRIO_VAR[t.prio || 'neutra'] + ')" title="Prioridade '
    + esc(PRIORITY_LABEL[t.prio || 'neutra']) + '"></span><span class="grow">' + esc(t.title) + '</span><span class="muted nowrap-text">' + esc(info) + '</span></li>';
}

/** Lista recolhível de um grupo. */
function memberSection(p, g, x) {
  const list = g[x.k];
  const key = p.id + ':' + x.k;
  const open = !!ui.teamOpen?.[key] && list.length > 0;
  return '<div class="member-sec">'
    + '<button class="member-sec-head" data-tsec="' + esc(key) + '" aria-expanded="' + open + '"' + when(!list.length, ' disabled') + '>'
    + '<span class="caret">' + (open ? '▾' : '▸') + '</span><span class="tg-chip ' + x.cls + '">' + x.icon + '</span>'
    + '<span class="grow">' + x.label + '</span><b class="count">' + list.length + '</b></button>'
    + (open ? '<ul class="member-tasks">' + each(list, (t) => memberTaskRow(t, x.k)) + '</ul>' : '')
    + '</div>';
}

function employeeCard({ p, status }) {
  const av = AVAILABILITY[status.k];
  const g = memberTasks(p.id);
  const cats = isMember(p) ? companyCategories().filter((c) => canSeeCategory(p, c.name)) : [];
  const stat = (n, label, cls, tip) => '<div class="member-stat"' + (tip ? ' title="' + esc(tip) + '"' : '') + '><b class="' + cls + '">' + n + '</b><span class="muted">' + label + '</span></div>';
  return '<div class="card member-card">'
    + '<div class="row between nowrap member-head">'
    + '<div class="row nowrap">' + avatar(p.id, p.name, 42)
    + '<div><b class="member-name">' + esc(p.name) + '</b>' + when(p.id === state.uid, ' <span class="muted">(você)</span>')
    + '<div><span class="tag cargo-tag">' + esc(cargoName(p)) + '</span></div></div></div>'
    + '<button class="primary add-task" data-send="' + esc(p.id) + '" title="Criar tarefa para ' + esc(p.name) + '" aria-label="Criar tarefa para ' + esc(p.name) + '">+</button></div>'
    + '<div class="member-avail"><span class="dot" style="background:' + av.color + '"></span><b>' + av.label + '</b> · <span class="muted">' + esc(status.x) + '</span></div>'
    + currentWork(g)
    + '<div class="member-stats">' + stat(g.queue.length, 'na fila', 'tg-t-queue') + stat(g.paused.length, g.paused.length === 1 ? 'pausada' : 'pausadas', 'tg-t-paused')
    + stat(g.done.length, 'concluídas', 'tg-t-done', 'Concluídas nos últimos ' + TEAM_DONE_DAYS + ' dias') + '</div>'
    + memberBar(g)
    + each(TEAM_GROUPS, (x) => memberSection(p, g, x))
    + when(cats.length, '<div class="row gap-sm mt-6">' + each(cats, (c) => tag(esc(c.name))) + '</div>')
    + '<div class="row actions"><button class="small" data-ag="' + esc(p.id) + '">Ver agenda</button></div></div>';
}

function viewTeam() {
  const list = employees()
    .map((p) => ({ p, status: employeeStatus(p.id) }))
    .sort((a, b) => AVAILABILITY_ORDER.indexOf(a.status.k) - AVAILABILITY_ORDER.indexOf(b.status.k)
      || String(a.p.name).localeCompare(String(b.p.name)));
  const legend = '<div class="row gap-lg muted toolbar">'
    + each(AVAILABILITY_ORDER, (k) => '<span><span class="dot" style="background:' + AVAILABILITY[k].color + '"></span>' + AVAILABILITY[k].label + '</span>')
    + '</div>';
  return '<h1>Equipe</h1>' + legend
    + (list.length ? '<div class="team-grid">' + each(list, employeeCard) + '</div>' : emptyCard('Ninguém na empresa ainda.'));
}
