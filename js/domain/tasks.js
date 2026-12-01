/* ==========================================================================
   Operações sobre tarefas: criação, aceite, agendamento, execução e conclusão.
   Toda alteração passa por commitTask(), que também grava o histórico.
   ========================================================================== */
'use strict';

/** Cria uma notificação para `to` (não notifica o próprio autor da ação). */
async function notify(to, txt) {
  if (!to || to === state.uid) return;
  try {
    await newDoc('notifs').set({ company: state.me?.company || null, to, txt, at: Date.now() });
  } catch (err) {
    console.warn('Falha ao notificar', err);
  }
}

/**
 * Atualiza a tarefa e acrescenta `text` ao histórico.
 * O estado local é atualizado na hora (otimista), para que as regras de agenda
 * executadas logo em seguida já enxerguem a mudança, mesmo antes do onSnapshot.
 */
async function commitTask(id, patch, text) {
  const old = state.tasks[id] || {};
  const full = { ...patch, hist: [...(old.hist || []), { t: Date.now(), x: text }] };
  state.tasks[id] = { ...old, ...full };
  await doc('tasks/' + id).update(full);
}

const quote = (t) => '“' + t.title + '”';

/** Devolve uma tarefa agendada para "pendente" e avisa o solicitante. */
async function requeue(task, reason) {
  await commitTask(task.id, { status: 'pendente', start: null }, 'Reagendamento necessário (' + reason + ')');
  notify(task.req, 'Tarefa ' + quote(task) + ' será reagendada');
}

/** Agendadas do funcionário que colidem com o intervalo [s, e). */
const scheduledOverlapping = (emp, exceptId, s, e) => allTasks().filter((o) =>
  o.emp === emp && o.id !== exceptId && o.status === 'agendada' && o.start < e && taskEnd(o) > s);

/**
 * Encaixa as pendentes do funcionário (mais urgentes primeiro), seguindo a mesma regra do
 * aceite: passam na frente das agendadas de urgência menor (ver placeByPriority).
 */
async function scheduleWaiting(emp) {
  const waiting = allTasks()
    .filter((t) => t.emp === emp && t.status === 'pendente' && t.dur)
    .sort(byPriority((t) => t.created));
  for (const t of waiting) {
    if (state.tasks[t.id]?.status !== 'pendente') continue; // pode ter mudado no meio do laço
    await placeByPriority(state.tasks[t.id], (s) => 'Agendada para ' + fmtDayTime(s),
      (s) => 'Tarefa ' + quote(t) + ' agendada: ' + fmtDayTime(s));
  }
}

/**
 * Cria uma tarefa (status "aguardando") para cada funcionário escolhido.
 * @param {{title, desc, prio, emps: string[], link: object, want?: number}} form
 */
async function createTasks(form) {
  const device = form.link?.dev ? state.devices[form.link.dev] : null;
  // Ninguém escolhido: uma única tarefa "aberta para a equipe" (pool), que o primeiro elegível assume.
  const targets = form.emps.length ? form.emps : [null];
  const ids = [];
  for (const emp of targets) {
    const ref = newDoc('tasks');
    ids.push(ref.id);
    const now = Date.now();
    const pool = emp === null;
    await ref.set({
      id: ref.id,
      company: state.me.company,
      title: form.title,
      desc: form.desc,
      prio: form.prio,
      dur: null,
      ...form.link,
      emp,
      ...(pool ? { pool: true, cat: device ? device.area : (form.cat || null) } : {}),
      ...(form.rec ? { rec: form.rec } : {}),
      ...(form.cargo ? { cargo: form.cargo } : {}),
      ...(form.model ? { model: form.model } : {}),
      kind: form.kind || (form.steps?.length ? 'etapas' : form.rec ? 'periodica' : 'comum'),
      ...(form.steps?.length ? { steps: form.steps.map((n) => ({ n })) } : {}),
      req: state.uid,
      // Periódica com a primeira data depois desta semana: fica programada (entra na agenda na semana da data).
      status: form.rec && form.want >= currentWeek().e ? 'programada' : 'aguardando',
      created: now,
      want: form.want || 0,
      start: null,
      initial: null,
      hist: [{ t: now, x: 'Tarefa criada' },
        { t: now, x: pool ? 'Aberta para a equipe' + (form.cargo ? ' (cargo ' + (companyCargos()[form.cargo]?.n || form.cargo) + ')'
          : device || form.cat ? ' (' + (device ? device.area : form.cat) + ')' : '') : 'Enviada ao funcionário para aceite' },
        ...(form.rec ? [{ t: now, x: (device ? 'Manutenção periódica: ' : 'Tarefa periódica: ') + recurrenceLabel(form.rec)
          + (form.want >= currentWeek().e ? ' — primeira em ' + new Date(form.want).toLocaleDateString('pt-BR') : '') }] : []),
        ...(form.steps?.length ? [{ t: now, x: 'Por etapas: ' + form.steps.map((n, i) => (i + 1) + '. ' + n).join(' · ') }] : [])],
      ...(device ? { devPrev: device.status || 'Operacional' } : {}),
    });
    const kind = 'Nova tarefa ' + PRIORITY_LABEL[form.prio].toLowerCase();
    if (pool) {
      taskAudience({ cargo: form.cargo || null, dev: !!device, area: device ? device.area : form.cat })
        .forEach((p) => notify(p.id, kind + ' aberta para a equipe: ' + quote(form)));
    } else {
      notify(emp, kind + ' para aceitar: ' + quote(form));
    }
  }
  // Manutenção periódica não deixa o aparelho inoperante: o status só muda quando ela é iniciada.
  if (device && !form.rec) {
    // Fica inoperante até o funcionário iniciar (se já houver outra em execução, segue em manutenção).
    const started = allTasks().some((o) => o.dev === device.id && STARTED.includes(o.status));
    await setDeviceStatus(device.id, started ? MAINTENANCE : INOPERATIVE, 'tarefa ' + quote(form) + ' aberta por ' + nameOf(state.uid), ids);
  }
}

// ---------- Status do aparelho vinculado ----------
// Aberta (aguardando/pendente/agendada) → Inoperante; iniciada (andamento/pausada) → Em manutenção;
// concluída → Operacional; cancelada/recusada → os registros dela saem do log e o aparelho volta a Operacional.
const INOPERATIVE = 'Inoperante';
const MAINTENANCE = 'Em manutenção';
/** Status que o sistema muda sozinho; os demais só mudam à mão ou ao abrir/iniciar uma tarefa. */
const AUTO_DEVICE_STATUSES = [INOPERATIVE, MAINTENANCE];
const STARTED = ['andamento', 'pausada'];

/** Status pedido pelas tarefas ainda abertas do aparelho (null se não houver nenhuma). */
function statusFromOpenTasks(devId) {
  // Periódicas só contam depois de iniciadas (antes disso o aparelho funciona normalmente).
  const open = allTasks().filter((o) => o.dev === devId && !FINISHED.includes(o.status)
    && !(o.rec && !STARTED.includes(o.status)));
  if (!open.length) return null;
  return open.some((o) => STARTED.includes(o.status)) ? MAINTENANCE : INOPERATIVE;
}

/** Funcionário iniciou a tarefa: o aparelho passa a "Em manutenção". */
async function markDeviceStarted(t) {
  if (!t.dev) return;
  const d = state.devices[t.dev];
  // Periódica: o "status anterior" é o do momento em que ela começa (para voltar a ele se for cancelada).
  if (t.rec && d && !AUTO_DEVICE_STATUSES.includes(d.status)) {
    state.tasks[t.id] = { ...state.tasks[t.id], devPrev: d.status || 'Operacional' };
    await doc('tasks/' + t.id).update({ devPrev: d.status || 'Operacional' });
  }
  await setDeviceStatus(t.dev, MAINTENANCE, 'tarefa ' + quote(t) + ' iniciada por ' + nameOf(t.emp), [t.id]);
}

/** Muda o status do aparelho (se for diferente) e registra no log. */
async function setDeviceStatus(id, status, reason, taskIds = null) {
  const d = state.devices[id];
  if (!d || d.status === status || isRetired(d)) return;
  await addDeviceLog(id, 'Status: ' + (d.status || 'Operacional') + ' → ' + status + ' (' + reason + ')', { status }, taskIds);
}

/**
 * Ao encerrar uma tarefa de manutenção (se o status ainda for automático):
 * - com outras tarefas abertas para o aparelho, segue o que elas pedem;
 * - sem nenhuma, volta para Operacional.
 * Cancelada/recusada: além disso, os registros que ela gerou saem do log (ver forgetTaskOnDevice).
 * Um status mudado manualmente (ex.: "Fora de uso") é respeitado.
 */
async function releaseDevice(t, action) {
  if (action !== 'concluir') return forgetTaskOnDevice(t);
  const d = state.devices[t.dev];
  if (!d || !AUTO_DEVICE_STATUSES.includes(d.status)) return;
  const pending = statusFromOpenTasks(t.dev);
  if (pending) return setDeviceStatus(t.dev, pending, 'outra tarefa aberta para o aparelho');
  await setDeviceStatus(t.dev, 'Operacional', 'manutenção concluída');
}

/**
 * Tarefa cancelada/recusada: apaga do log do aparelho os registros que ela gerou (marcados com `tasks`; nos antigos,
 * as linhas de status que citam a tarefa) e o aparelho volta a Operacional — ou ao que as outras tarefas abertas pedem.
 * Registro de várias tarefas (pedido enviado a mais de uma pessoa) só sai quando nenhuma delas segue aberta.
 */
async function forgetTaskOnDevice(t) {
  const d = state.devices[t.dev];
  if (!d) return;
  const stillOpen = (id) => id !== t.id && state.tasks[id] && !FINISHED.includes(state.tasks[id].status);
  const legacy = (h) => /^Status: /.test(h.x || '') && (h.x || '').includes('tarefa ' + quote(t)) && h.t >= (t.created || 0) - 1000;
  const fromTask = (h) => (h.tasks ? h.tasks.includes(t.id) && !h.tasks.some(stillOpen) : legacy(h));
  const old = d.log || [];
  const log = old.filter((h) => !fromTask(h));
  const patch = log.length !== old.length ? { log } : {};
  if (!isRetired(d) && AUTO_DEVICE_STATUSES.includes(d.status)) {
    const next = statusFromOpenTasks(t.dev) || 'Operacional';
    if (next !== d.status) patch.status = next;
  }
  if (!Object.keys(patch).length) return;
  const updated = { ...d, ...patch };
  state.devices[t.dev] = updated;
  if (state.myDevices[t.dev]) state.myDevices[t.dev] = updated;
  await doc('devices/' + t.dev).update(patch);
}

// ---------- Tarefas abertas para a equipe ----------
/** Tarefa aberta que o usuário logado pode assumir. */
const canTakeTask = (t) => !!t.pool && !t.emp && t.status === 'aguardando' && canReceive(state.me, taskAudienceSpec(t));

/** Abertas visíveis ao usuário logado. */
const openTasksForMe = () => allTasks().filter(canTakeTask);

/** Esperando o aceite do usuário logado: as enviadas para ele + as abertas que ele pode assumir (contador da aba Tarefas). */
const tasksToAccept = () => (executes(state.me)
  ? allTasks().filter((t) => (t.emp === state.uid && t.status === 'aguardando') || canTakeTask(t)) : []);

/**
 * Assume a tarefa aberta (o banco garante que só um consegue) e já agenda com a duração escolhida.
 */
async function claimTask(id, minutes) {
  const t = state.tasks[id];
  if (!t || !canTakeTask(t)) return say('Esta tarefa não está mais disponível.');
  if (!minutes) return say('Defina a duração antes.');
  try {
    await state.db.call('claim_task', { task_id: id });
  } catch (err) {
    return say(/já pegou|already/i.test(err.message) ? 'Outro funcionário já pegou esta tarefa.' : err.message);
  }
  state.tasks[id] = { ...t, emp: state.uid, hist: [...(t.hist || []), { t: Date.now(), x: 'Assumida por ' + nameOf(state.uid) }] };
  await commitTask(id, { dur: minutes }, 'Duração definida pelo funcionário: ' + minutes + ' min');
  notify(t.req, 'Tarefa ' + quote(t) + ' assumida por ' + nameOf(state.uid));
  await acceptTask(state.tasks[id]);
}

const hasRunningTask = (task) =>
  allTasks().some((o) => o.emp === task.emp && o.id !== task.id && o.status === 'andamento');

/** Aceite com agendamento automático no primeiro horário livre. */
/**
 * Aceite com agendamento automático, respeitando a urgência:
 * a tarefa ocupa o primeiro horário livre considerando só as tarefas iniciadas e as
 * agendadas de urgência igual ou maior; as agendadas de urgência menor que ficarem
 * no caminho são empurradas para depois (ver pushBackLowerPriority).
 */
async function acceptTask(t) {
  if (!t.dur) return say('Defina a duração antes.');
  const placed = await placeByPriority(t, (s) => 'Aceita e agendada para ' + fmtDayTime(s),
    (s) => 'Tarefa ' + quote(t) + ' aceita e agendada: ' + fmtDayTime(s));
  if (!placed) {
    await commitTask(t.id, { status: 'pendente' }, 'Aceita, sem horário livre nesta semana');
    notify(t.req, 'Tarefa ' + quote(t) + ' aceita, mas sem horário livre nesta semana — pendente');
  }
}

/**
 * Agenda `t` no primeiro horário livre considerando só as tarefas iniciadas e as agendadas de
 * urgência igual ou maior; as agendadas de urgência menor que ficarem no caminho são empurradas
 * para depois. Devolve false se não houver horário na semana.
 * `status`: 'agendada' (padrão) ou 'pausada' (reserva do tempo que falta). `histText`/`noteText` null:
 * sem histórico/aviso (reajuste silencioso da reserva de uma pausada).
 */
async function placeByPriority(t, histText, noteText, status = 'agendada') {
  const rank = PRIORITY_ORDER[t.prio];
  const isLower = (o) => o.status === 'agendada' && PRIORITY_ORDER[o.prio] > rank;
  const fixed = allTasks()
    .filter((o) => o.emp === t.emp && o.id !== t.id && o.start && OCCUPYING.includes(o.status) && !isLower(o))
    .map((o) => ({ s: o.start, e: taskEnd(o) }));
  const s = nextSlotFor(t, fixed);
  if (!s) return false;
  const patch = { status, start: s, initial: t.initial || s };
  if (histText) await commitTask(t.id, patch, histText(s));
  else await silentTaskUpdate(t.id, patch);
  if (noteText) notify(t.req, noteText(s));
  const displaced = allTasks().filter((o) => o.emp === t.emp && o.id !== t.id && isLower(o) && taskEnd(o) > s);
  await pushBackLowerPriority(t, displaced, [...fixed, { s, e: s + remainingMin(t) * MIN }]);
  return true;
}

/** Atualiza a tarefa sem entrada no histórico (reajustes automáticos repetidos). */
async function silentTaskUpdate(id, patch) {
  state.tasks[id] = { ...state.tasks[id], ...patch };
  await doc('tasks/' + id).update(patch);
}

/**
 * Reencaixa as tarefas de urgência menor que estão depois de `urgent`, na ordem em que estavam:
 * cada uma fica no primeiro horário livre a partir do seu horário atual (as que não colidem não mudam).
 */
async function pushBackLowerPriority(urgent, displaced, busy) {
  for (const o of displaced.sort((a, b) => a.start - b.start)) {
    if (!busy.some((b) => o.start < b.e && taskEnd(o) > b.s)) {
      busy.push({ s: o.start, e: taskEnd(o) }); // não colide: fica onde está
      continue;
    }
    const s = findSlot(profileOf(o.emp), busy, remainingMin(o), Math.max(Date.now(), o.want || 0, o.start));
    if (s) {
      busy.push({ s, e: s + remainingMin(o) * MIN });
      await commitTask(o.id, { status: 'agendada', start: s, initial: o.initial || o.start },
        'Reorganizada por prioridade (' + quote(urgent) + ' é mais urgente): ' + fmtDayTime(s));
      notify(o.req, 'Tarefa ' + quote(o) + ' reagendada por prioridade: ' + fmtDayTime(s));
    } else {
      await requeue(o, 'tarefa mais urgente ocupou o horário');
    }
  }
}

/** Iniciar antes do horário: puxa a tarefa para agora e desloca as que colidirem. */
async function startEarly(t) {
  const now = Date.now();
  const end = now + remainingMin(t) * MIN;
  for (const o of scheduledOverlapping(t.emp, t.id, now, end)) await requeue(o, 'outra tarefa foi iniciada antes');
  await commitTask(t.id, { status: 'andamento', start: now, startedAt: now, initial: t.initial || t.start },
    'Iniciada antes do previsto (' + fmtTime(now) + '; previsto ' + fmtTime(t.start) + ')');
  await markDeviceStarted(t);
  notify(t.req, 'Tarefa ' + quote(t) + ' iniciada');
  await reflowPausedTasks(); // a pausada que estava reservada aqui vai para depois
  await scheduleWaiting(t.emp);
}

// ---------- Pausar / retomar ----------
// Ao pausar, `worked` guarda os minutos já feitos e a tarefa reserva na agenda só o que falta, no
// próximo horário livre (pela urgência). Outra tarefa pode ser iniciada no lugar; a pausada só volta
// a andar com "Retomar" e, enquanto isso, a reserva é sempre reajustada (ver reflowPausedTasks).

/** Minutos do trecho em andamento (desde que iniciou ou foi retomada). */
const runningSegmentMin = (t, now = Date.now()) =>
  (t.status === 'andamento' ? Math.max(0, Math.round((now - (t.resumedAt || t.startedAt || t.start || now)) / MIN)) : 0);

/** Minutos já trabalhados na tarefa (trechos anteriores + o atual). */
const workedMin = (t, now = Date.now()) => (t.worked || 0) + runningSegmentMin(t, now);

// ---------- Hora extra registrada ----------
/**
 * Hora extra do trecho em andamento (desde que iniciou/retomou até `now`): os minutos fora do expediente
 * normal (inclui horas extras programadas). Soma em `task.ot` e devolve o texto para o histórico.
 */
function overtimePatch(t, now = Date.now()) {
  if (t.status !== 'andamento') return { patch: {}, note: '' };
  const from = t.resumedAt || t.startedAt || t.start;
  const m = from ? overtimeMin(profileOf(t.emp), from, now) : 0;
  return m > 0 ? { patch: { ot: (t.ot || 0) + m }, note: ' · hora extra: ' + m + ' min' } : { patch: {}, note: '' };
}

async function pauseTask(t) {
  const now = Date.now();
  const worked = Math.min(t.dur, workedMin(t, now));
  const left = Math.max(SLOT_ROUND, t.dur - worked);
  const ot = overtimePatch(t, now);
  await commitTask(t.id, { status: 'pausada', worked, pausedAt: now, start: now, ...ot.patch },
    'Pausada (' + worked + ' de ' + t.dur + ' min feitos; faltam ' + left + ' min)' + ot.note);
  notify(t.req, 'Tarefa ' + quote(t) + ' pausada');
  await placePaused(state.tasks[t.id], true);
}

/** Reserva o tempo que falta da pausada no próximo horário livre. `announce`: registra no histórico. */
async function placePaused(t, announce = false) {
  const ok = await placeByPriority({ ...t, want: 0 }, announce ? (s) => 'Restante reservado para ' + fmtDayTime(s) : null, null, 'pausada');
  if (!ok && t.start !== null) {
    if (announce) await commitTask(t.id, { start: null }, 'Sem horário livre nesta semana para o restante');
    else await silentTaskUpdate(t.id, { start: null });
  }
}

async function resumeTask(t) {
  const now = Date.now();
  const left = remainingMin(t);
  for (const o of scheduledOverlapping(t.emp, t.id, now, now + left * MIN)) await requeue(o, 'tarefa pausada foi retomada');
  await commitTask(t.id, { status: 'andamento', start: now, resumedAt: now }, 'Retomada (faltam ' + left + ' min)');
  notify(t.req, 'Tarefa ' + quote(t) + ' retomada');
  await reflowPausedTasks();
  await scheduleWaiting(t.emp);
}

/**
 * Reajusta a reserva das pausadas do usuário logado:
 * - não vale mais (o horário passou sem retomar, outra tarefa ocupou o lugar, virou folga/feriado/fora do
 *   expediente, ou ainda sem horário) → vai para o próximo horário livre, pela urgência;
 * - abriu um horário livre antes dela (ex.: outra tarefa foi puxada para agora ou concluída antes) → adianta.
 */
let reflowingPaused = false;
async function reflowPausedTasks() {
  if (reflowingPaused || !state.uid) return;
  const paused = allTasks().filter((t) => t.emp === state.uid && t.status === 'pausada' && t.dur);
  if (!paused.length) return;
  reflowingPaused = true;
  try {
    for (const p of paused.sort(byPriority((x) => x.pausedAt || x.created))) {
      const t = state.tasks[p.id];
      if (!t.start || !fitsAt(t, t.start)) {
        await placePaused(t);
        continue;
      }
      const earlier = findSlot(profileOf(t.emp), busyIntervals(t.emp, t.id), remainingMin(t), Date.now());
      if (earlier && earlier < t.start) await silentTaskUpdate(t.id, { start: earlier });
    }
  } finally {
    reflowingPaused = false;
  }
}

/** Transições simples: ação → [novo status, texto do histórico]. */
const TRANSITIONS = {
  recusar: ['cancelada', 'Recusada'],
  iniciar: ['andamento', 'Iniciada'],
  pausar: ['pausada', 'Pausada'],
  retomar: ['andamento', 'Retomada'],
  concluir: ['concluida', 'Concluída'],
  cancelar: ['cancelada', 'Cancelada'],
};

/**
 * Executa uma ação de botão sobre a tarefa.
 * @param {string} id
 * @param {'aceitar'|'recusar'|'iniciar'|'pausar'|'retomar'|'concluir'|'cancelar'} action
 * @param {string} [summary] relato ao concluir
 */
async function taskAction(id, action, summary) {
  const t = state.tasks[id];
  if (!t) return;
  if ((action === 'iniciar' || action === 'retomar') && hasRunningTask(t)) {
    return say('Já há uma tarefa em andamento. Pause ou conclua antes de iniciar outra.');
  }
  if (action === 'iniciar' && t.start && t.start > Date.now() + MIN) return startEarly(t);
  if (action === 'aceitar') return acceptTask(t);
  if (action === 'pausar') return pauseTask(t);
  if (action === 'etapa') return completeStep(t);
  if (action === 'retomar') return resumeTask(t);

  const tr = TRANSITIONS[action];
  if (!tr) return;
  const [status, label] = tr;
  const patch = { status };
  let note = '';

  if (action === 'iniciar') patch.startedAt = Date.now();
  if (action === 'cancelar' && t.status === 'pausada') patch.start = t.pausedAt || t.start; // libera a reserva
  if (action === 'concluir') {
    // Concluir antes do previsto encurta a duração e libera o horário.
    if (t.worked || (t.status === 'pausada' && t.start)) {
      // Teve pausa: vira um bloco só com o tempo trabalhado, terminando agora (libera a reserva).
      const now = Date.now();
      const elapsed = Math.max(1, workedMin(t, now));
      Object.assign(patch, { dur: elapsed, worked: 0, start: now - elapsed * MIN, ...(elapsed < t.dur ? { planDur: t.dur } : {}) });
      note = ' (' + elapsed + ' de ' + t.dur + ' min trabalhados)';
    } else if (t.status === 'andamento' && t.start) {
      const elapsed = Math.max(1, Math.ceil((Date.now() - (t.startedAt || t.start)) / MIN));
      if (elapsed < t.dur) {
        Object.assign(patch, { dur: elapsed, planDur: t.dur });
        note = ' antes do previsto (' + elapsed + ' de ' + t.dur + ' min)';
      }
    }
    // Por etapas: concluir a tarefa conclui a última etapa.
    if (t.steps?.length) patch.steps = t.steps.map((s) => (s.done ? s : { ...s, done: Date.now(), by: state.uid }));
    const ot = overtimePatch(t);
    Object.assign(patch, ot.patch);
    note += ot.note;
    if (summary) {
      patch.summary = summary;
      note += ' — resumo: ' + summary;
    }
  }
  await commitTask(id, patch, label + note);

  if (action === 'concluir' && t.dev) {
    await addDeviceLog(t.dev, 'Manutenção concluída: ' + quote(t) + ' (pedida por ' + nameOf(t.req) + ')'
      + (summary ? ' — Relato: ' + summary : ' — sem relato'));
  }
  if (t.dev && ['concluir', 'cancelar', 'recusar'].includes(action)) await releaseDevice(t, action);
  if (action === 'concluir' && t.rec) await scheduleNextOccurrence(state.tasks[id]);
  if (['concluir', 'cancelar', 'recusar'].includes(action)) {
    const extra = action === 'concluir' && summary ? ' — ' + summary.slice(0, 120) : '';
    notify(t.req, 'Tarefa ' + quote(t) + ': ' + label.toLowerCase() + extra);
    // Reencaixar a agenda mexe em tarefas de outros solicitantes: só o próprio funcionário faz.
    if (t.emp === state.uid) {
      await scheduleWaiting(t.emp);
      await reflowPausedTasks();
    }
  } else if (action === 'iniciar') {
    await markDeviceStarted(t);
    notify(t.req, 'Tarefa ' + quote(t) + ' iniciada');
    await reflowPausedTasks();
  }
}

/** Define a duração de uma tarefa ainda sem horário (ou ajusta, se já agendada). */
async function setDuration(id, minutes) {
  const t = state.tasks[id];
  if (!t) return;
  if (t.dur && t.start) return changeDuration(id, minutes - t.dur);
  await commitTask(id, { dur: minutes }, 'Duração definida pelo funcionário: ' + minutes + ' min');
  notify(t.req, 'Duração de ' + quote(t) + ': ' + minutes + ' min');
}

/** Soma `delta` minutos à duração (mín. 15) e reagenda o que colidir. */
async function changeDuration(id, delta) {
  const t = state.tasks[id];
  const dur = Math.max(SLOT_ROUND, t.dur + delta);
  if (dur === t.dur) return;
  await commitTask(id, { dur }, 'Duração: ' + t.dur + ' → ' + dur + ' min');
  if (!t.start) return;
  const end = t.start + remainingMin({ ...t, dur }) * MIN;
  const clashes = allTasks().filter((o) =>
    o.emp === t.emp && o.id !== id && o.status === 'agendada' && o.start >= t.start && o.start < end);
  for (const o of clashes) await requeue(o, 'duração de outra tarefa mudou');
  await reflowPausedTasks();
  await scheduleWaiting(t.emp);
}

/** Agenda (ou move) a tarefa para começar em `start` — arrastar ou tocar no horário. */
async function scheduleAt(id, start) {
  const t = state.tasks[id];
  if (!t) return;
  if (!t.dur) return say('Defina a duração antes de arrastar.');
  if (!fitsAt(t, start)) return say('Não cabe nesse horário.');
  const first = t.status !== 'agendada';
  await commitTask(id, { status: 'agendada', start, initial: t.initial || start },
    (first ? 'Agendada' : 'Movida') + ' para ' + fmtDayTime(start));
  notify(t.req, 'Tarefa ' + quote(t) + ' ' + (first ? 'agendada' : 'reagendada') + ': ' + fmtDayTime(start));
  say('Agendada: ' + fmtTime(start) + ' · ' + t.dur + ' min');
}

/** Aplica a sugestão de reorganização aprovada. */
async function applyProposal() {
  for (const { task: t, start } of ui.proposal || []) {
    if (start === t.start) continue;
    if (start) {
      await commitTask(t.id, { status: 'agendada', start, initial: t.initial || start }, 'Reagendada para ' + fmtDayTime(start));
      notify(t.req, 'Tarefa ' + quote(t) + ' reagendada: ' + fmtDayTime(start));
    } else {
      await commitTask(t.id, { status: 'pendente', start: null }, 'Sem horário após reorganização');
      notify(t.req, 'Tarefa ' + quote(t) + ' voltou a pendente');
    }
  }
  ui.proposal = null;
}

// ---------- Intervalo sob demanda (funcionário sem almoço fixo) ----------
// Fica em `off` como { s, e, note, brk: 1 }: a agenda já respeita folgas (findSlot/fitsAt/dayTimeline).

/** Intervalo em curso do usuário (ou null). */
const currentBreak = (profile = profileOf(state.uid), now = Date.now()) =>
  (profile.off || []).find((o) => o.brk && now >= o.s && now < o.e) || null;

/** O horário [s, s + min) cabe para o perfil, dado `busy` (jornada, almoço, folgas, feriado e as já marcadas)? */
function slotFree(profile, s, min, busy) {
  const day = startOfDay(s);
  const e = s + min * MIN;
  if (!insideWorkWindows(profile, s, e)) return false;
  return ![...busy, ...(profile.off || []), breakOf(profile, day)].some((b) => s < b.e && e > b.s);
}

/**
 * Começa um intervalo agora (`minutes`, nome `note`). A tarefa em andamento é pausada e o que falta dela vai para
 * logo depois do intervalo; as agendadas que colidirem são empurradas para depois, na mesma ordem.
 * Devolve { paused, moved, pending }.
 */
async function startBreak(note, minutes) {
  const now = Date.now();
  return blockPeriod(now, now + minutes * MIN, note, 'brk');
}

/** Rótulos por tipo de bloqueio: intervalo (brk) ou ausência parcial (part). */
const BLOCK_KIND = {
  brk: { what: 'intervalo', status: 'em intervalo', after: 'depois do intervalo' },
  part: { what: 'ausência', status: 'ausente', after: 'depois da ausência' },
};

/**
 * Bloqueia [s, e) na agenda do usuário logado (grava em `off` com `brk:1` ou `part:1`). Se o período já começou,
 * a tarefa em andamento é pausada e o que falta vai para logo depois; as agendadas que colidirem são empurradas
 * para depois, na mesma ordem (sem vaga na semana → pendentes). Devolve { paused, moved, pending }.
 */
async function blockPeriod(s, e, note, kind) {
  const now = Date.now();
  const k = BLOCK_KIND[kind];
  const p = profileOf(state.uid);
  // Guarda só os intervalos de hoje em diante (os antigos não servem mais para nada).
  const off = (p.off || []).filter((o) => !o.brk || o.e > startOfDay(now));
  await patchMyProfile({ off: [...off, { s, e, note, [kind]: 1 }] });
  const label = '"' + note + '" (' + (startOfDay(s) === startOfDay(now) ? '' : fmtDay(s) + ' ') + fmtTime(s) + '–' + fmtTime(e) + ')';

  const running = s <= now && now < e && allTasks().find((t) => t.emp === state.uid && t.status === 'andamento');
  let paused = null;
  if (running) {
    const worked = Math.min(running.dur, workedMin(running, now));
    const ot = overtimePatch(running, now);
    await commitTask(running.id, { status: 'pausada', worked, pausedAt: now, start: null, ...ot.patch },
      'Pausada automaticamente: ' + k.what + ' ' + label + ' (' + worked + ' de ' + running.dur + ' min feitos)' + ot.note);
    notify(running.req, 'Tarefa ' + quote(running) + ' pausada: ' + nameOf(state.uid) + ' está ' + k.status);
    paused = state.tasks[running.id];
  }

  // Ordem: a que estava em andamento (continua logo depois) e as agendadas, na ordem em que estavam.
  const queue = allTasks().filter((t) => t.emp === state.uid && t.status === 'agendada' && taskEnd(t) > now)
    .sort((a, b) => a.start - b.start);
  const movingIds = new Set([paused?.id, ...queue.map((t) => t.id)]);
  const busy = allTasks().filter((t) => t.emp === state.uid && !movingIds.has(t.id) && t.start && OCCUPYING.includes(t.status))
    .map((t) => ({ s: t.start, e: taskEnd(t) }));
  const prof = profileOf(state.uid);
  let moved = 0;
  let pending = 0;
  if (paused) {
    const at = findSlot(prof, busy, remainingMin(paused), now); // o período (em `off`) já bloqueia até o fim
    if (at) {
      busy.push({ s: at, e: at + remainingMin(paused) * MIN });
      await commitTask(paused.id, { start: at }, 'Restante reservado para ' + fmtDayTime(at) + ' (' + k.after + ')');
    }
  }
  for (const t of queue) {
    if (slotFree(prof, t.start, remainingMin(t), busy)) { busy.push({ s: t.start, e: taskEnd(t) }); continue; }
    const at = findSlot(prof, busy, remainingMin(t), Math.max(now, t.start));
    if (at) {
      busy.push({ s: at, e: at + remainingMin(t) * MIN });
      await commitTask(t.id, { start: at, initial: t.initial || t.start }, (kind === 'brk' ? 'Reajustada pelo intervalo ' : 'Reajustada pela ausência ') + label + ': ' + fmtDayTime(at));
      notify(t.req, 'Tarefa ' + quote(t) + ' reagendada para ' + fmtDayTime(at) + ' (' + nameOf(state.uid) + ' ' + k.status + ')');
      moved++;
    } else {
      await requeue(t, k.what + ' ' + label);
      pending++;
    }
  }
  return { paused: !!paused, moved, pending };
}

/** Agendadas do usuário logado que caem em [s, e) (para avisar antes de registrar a ausência). */
const scheduledInPeriod = (s, e) => allTasks().filter((t) => t.emp === state.uid && t.status === 'agendada' && t.start < e && taskEnd(t) > s)
  .sort((a, b) => a.start - b.start);

/** Encerra agora o intervalo em curso (a reserva da pausada pode ser adiantada). */
async function endBreak() {
  const now = Date.now();
  const off = (profileOf(state.uid).off || []).map((o) => (o.brk && now >= o.s && now < o.e ? { ...o, e: now } : o));
  await patchMyProfile({ off });
  await reflowPausedTasks();
}

// ---------- Pausar depois do expediente: levar para o próximo dia ----------
/** Já passou do fim do expediente de hoje (e não está numa hora extra)? */
function shiftEnded(profile = profileOf(state.uid), now = Date.now()) {
  return now >= atTime(startOfDay(now), profile.end) && isOutsideWorkHours(profile, now);
}

/**
 * Primeiro horário do próximo dia de trabalho para o restante da pausada `t`, ignorando as agendadas
 * (elas vão para depois dela). null se não houver dia de trabalho até o fim da semana da agenda.
 */
function nextDayFirstSlot(t) {
  const p = profileOf(t.emp);
  const tomorrow = addDays(startOfDay(Date.now()), 1);
  const fixed = allTasks().filter((o) => o.emp === t.emp && o.id !== t.id && o.start && STARTED.includes(o.status))
    .map((o) => ({ s: o.start, e: taskEnd(o) }));
  return findSlot(p, fixed, remainingMin(t), tomorrow);
}

/**
 * Leva a pausada para ser a primeira do próximo dia de trabalho (continua pausada: tempo feito, hora extra e
 * histórico ficam). As agendadas que colidirem vão para depois dela, na mesma ordem.
 */
async function moveToNextDayFirst(id) {
  const t = state.tasks[id];
  if (!t || t.status !== 'pausada') return null;
  const at = nextDayFirstSlot(t);
  if (!at) return null;
  // Primeiro abre espaço: as agendadas que colidirem vão para depois, na mesma ordem (antes de mover a pausada,
  // para o reajuste automático das pausadas não ver o horário ainda ocupado).
  const prof = profileOf(state.uid);
  const busy = [{ s: at, e: at + remainingMin(t) * MIN },
    ...allTasks().filter((o) => o.emp === state.uid && o.id !== t.id && o.start && STARTED.includes(o.status)).map((o) => ({ s: o.start, e: taskEnd(o) }))];
  const queue = allTasks().filter((o) => o.emp === state.uid && o.status === 'agendada' && taskEnd(o) > at).sort((a, b) => a.start - b.start);
  for (const o of queue) {
    if (slotFree(prof, o.start, remainingMin(o), busy)) { busy.push({ s: o.start, e: taskEnd(o) }); continue; }
    const s = findSlot(prof, busy, remainingMin(o), Math.max(at, o.start));
    if (s) {
      busy.push({ s, e: s + remainingMin(o) * MIN });
      await commitTask(o.id, { start: s, initial: o.initial || o.start }, 'Reajustada: ' + quote(t) + ' foi para o início do dia (' + fmtDayTime(s) + ')');
      notify(o.req, 'Tarefa ' + quote(o) + ' reagendada para ' + fmtDayTime(s));
    } else {
      await requeue(o, quote(t) + ' foi para o início do dia');
    }
  }
  await commitTask(t.id, { start: at },
    'Fim do expediente: enviada para ser a primeira do próximo dia (' + fmtDayTime(at) + '), com ' + (t.worked || 0) + ' de ' + t.dur + ' min feitos');
  notify(t.req, 'Tarefa ' + quote(t) + ' continua ' + fmtDayTime(at) + ' (fim do expediente de ' + nameOf(state.uid) + ')');
  return at;
}

// ---------- Hora extra programada ----------
/** Programa hora extra [s, e) (profiles.extra) e já encaixa ali as pendentes / adianta a pausada. */
async function addOvertime(s, e, note) {
  const p = profileOf(state.uid);
  const today = startOfDay(Date.now());
  const extra = [...(p.extra || []).filter((x) => x.e > today), { s, e, note }].sort((a, b) => a.s - b.s);
  await patchMyProfile({ extra });
  await reflowPausedTasks();
  await scheduleWaiting(state.uid);
}

/** Remove a hora extra; o que estava marcado nela volta a pendente e é reencaixado. */
async function removeOvertime(index) {
  const extra = [...(profileOf(state.uid).extra || [])];
  extra.splice(+index, 1);
  await patchMyProfile({ extra });
  const p = profileOf(state.uid);
  await requeueForTimeOff((t) => !insideWorkWindows(p, t.start, taskEnd(t)), 'hora extra removida');
}

// ---------- Ausência no dia ----------
/** O funcionário está marcado como ausente (folga cobrindo o dia todo) no dia `day`? */
const isAbsentOn = (profile, day) => (profile.off || []).some((o) => o.s <= day && o.e >= addDays(day, 1));

/** Agendadas do usuário logado no dia `day`. */
const scheduledOnDay = (day) => allTasks().filter((t) => t.emp === state.uid && t.status === 'agendada'
  && t.start >= day && t.start < addDays(day, 1));

/**
 * Marca o dia de hoje como ausente (folga só desse dia) e leva as tarefas agendadas para hoje
 * para o dia seguinte (o primeiro horário livre a partir dele, pela urgência; pula folgas e feriados).
 * Devolve { moved, pending }: quantas foram reagendadas e quantas ficaram pendentes (sem vaga na semana).
 */
async function markAbsentToday() {
  const day = startOfDay(Date.now());
  const next = addDays(day, 1);
  const label = new Date(day).toLocaleDateString('pt-BR');
  const p = profileOf(state.uid);
  if (isAbsentOn(p, day)) return { moved: 0, pending: 0, already: true };
  const hit = scheduledOnDay(day).sort(byPriority((t) => t.start));
  await patchMyProfile({ off: [...(p.off || []), { s: day, e: next, note: 'Ausente' }] });
  for (const t of hit) {
    await commitTask(t.id, { status: 'pendente', start: null, want: next }, 'Funcionário ausente em ' + label + ': vai para o dia seguinte');
  }
  let moved = 0;
  for (const t of hit) {
    const placed = await placeByPriority(state.tasks[t.id], (s) => 'Reagendada (ausência em ' + label + '): ' + fmtDayTime(s),
      (s) => 'Tarefa ' + quote(t) + ' reagendada para ' + fmtDayTime(s) + ' (' + nameOf(state.uid) + ' ausente em ' + label + ')');
    if (placed) moved++;
    else notify(t.req, 'Tarefa ' + quote(t) + ' ficou pendente: ' + nameOf(state.uid) + ' está ausente e não há horário livre nesta semana');
  }
  return { moved, pending: hit.length - moved };
}

/**
 * Pendentes do usuário que chegaram de fora (ex.: periódicas criadas pelo administrador, ativadas no navegador de
 * quem pediu) entram na agenda dele assim que a tarefa chega — só no navegador do próprio responsável.
 */
let schedulingOwnPending = false;
async function scheduleOwnPending() {
  if (schedulingOwnPending || !state.uid || !executes(state.me)) return;
  if (!allTasks().some((t) => t.emp === state.uid && t.status === 'pendente' && t.dur && nextSlotFor(t, busyIntervals(state.uid, t.id)))) return;
  schedulingOwnPending = true;
  try {
    await scheduleWaiting(state.uid);
  } finally {
    schedulingOwnPending = false;
  }
}

/** Na virada da semana (e ao abrir o sistema), as pendentes do funcionário entram na agenda nova. */
let lastWeekScheduled = null;
async function scheduleNewWeek() {
  const key = currentWeek().s;
  if (!state.uid || lastWeekScheduled === key || !executes(state.me)) return;
  lastWeekScheduled = key;
  if (allTasks().some((t) => t.emp === state.uid && t.status === 'pendente' && t.dur)) await scheduleWaiting(state.uid);
}

/** Devolve para "pendente" as agendadas que caíram em folga e reagenda. */
async function requeueForTimeOff(isBlocked, reason) {
  const hit = allTasks().filter((t) => t.emp === state.uid && t.status === 'agendada' && isBlocked(t));
  for (const t of hit) await requeue(t, reason);
  await reflowPausedTasks();
  await scheduleWaiting(state.uid);
}

/** Momento em que a tarefa foi concluída/cancelada (pelo histórico). */
const finishedAt = (t) =>
  (t.hist || []).slice().reverse().find((h) => /Conclu|Cancel|Recus/.test(h.x))?.t || t.created;

// ---------- Manutenção periódica ----------
// Tarefa com `rec: {n, u}` (u = 'd' | 'm' | 'y'). Ao ser concluída, nasce a próxima ocorrência
// (mesmo aparelho, responsável e duração, prioridade alta) com status "programada" e `want` = data.
// Na semana dessa data ela vira pendente (ou aguardando, sem duração/responsável) e entra na agenda.

/** "a cada 3 meses". */
const recurrenceLabel = (rec) => 'a cada ' + plural(rec.n, ...RECURRENCE_UNITS[rec.u]);

/** Data (início do dia) `rec` depois de `from`. */
function addRecurrence(from, rec) {
  const d = new Date(startOfDay(from));
  if (rec.u === 'd') d.setDate(d.getDate() + rec.n);
  if (rec.u === 'm') {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + rec.n);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); // 31/01 + 1 mês = 28/02
  }
  if (rec.u === 'y') {
    const month = d.getMonth();
    d.setFullYear(d.getFullYear() + rec.n);
    if (d.getMonth() !== month) d.setDate(0); // 29/02 → 28/02
  }
  return d.getTime();
}

/** Cria a próxima ocorrência da periódica concluída `t`. */
async function scheduleNextOccurrence(t) {
  const now = Date.now();
  const due = addRecurrence(now, t.rec);
  const ref = newDoc('tasks');
  const keep = ['company', 'title', 'desc', 'dev', 'devName', 'devArea', 'devIp', 'tipo', 'preset', 'pool', 'cat', 'req', 'emp', 'rec',
    'cargo', 'model', 'kind'];
  const next = Object.fromEntries(keep.filter((k) => t[k] !== undefined).map((k) => [k, t[k]]));
  if (t.steps?.length) next.steps = t.steps.map((s) => ({ n: s.n })); // etapas recomeçam
  await ref.set({
    ...next,
    id: ref.id,
    prio: 'alta',
    dur: t.planDur || t.dur || null,
    status: 'programada',
    created: now,
    want: due,
    start: null,
    initial: null,
    series: t.series || t.id,
    hist: [{ t: now, x: 'Manutenção periódica (' + recurrenceLabel(t.rec) + '): próxima ocorrência programada para '
      + new Date(due).toLocaleDateString('pt-BR') }],
  });
  if (t.dev) await addDeviceLog(t.dev, 'Manutenção periódica ' + quote(t) + ': próxima em ' + new Date(due).toLocaleDateString('pt-BR'), {}, [ref.id]);
  notify(t.req, (t.dev ? 'Manutenção' : 'Tarefa') + ' periódica ' + quote(t) + ' concluída; próxima em ' + new Date(due).toLocaleDateString('pt-BR'));
  await activateDueTasks();
}

let activatingDue = false;

/**
 * Periódicas programadas cuja data cai na semana atual (ou já passou) entram na agenda.
 * Roda no navegador do responsável (que também as encaixa) e do solicitante.
 */
async function activateDueTasks() {
  if (activatingDue || !state.uid) return;
  const limit = currentWeek().e;
  const due = allTasks().filter((t) => t.status === 'programada' && (t.want || 0) < limit
    && (t.emp === state.uid || t.req === state.uid));
  if (!due.length) return;
  activatingDue = true;
  try {
    for (const t of due) {
      if (t.dev && isRetired(state.devices[t.dev])) {
        await commitTask(t.id, { status: 'cancelada' }, 'Aparelho ' + state.devices[t.dev].status.toLowerCase() + ': manutenção periódica encerrada');
        continue;
      }
      const ready = t.emp && t.dur;
      await commitTask(t.id, { status: ready ? 'pendente' : 'aguardando' },
        'Chegou a semana da ' + (t.dev ? 'manutenção' : 'tarefa') + ' periódica (' + new Date(t.want).toLocaleDateString('pt-BR') + ')');
      notify(t.emp, (t.dev ? 'Manutenção' : 'Tarefa') + ' periódica ' + quote(t) + ' entrou na agenda desta semana');
    }
    if (due.some((t) => t.emp === state.uid)) await scheduleWaiting(state.uid);
  } finally {
    activatingDue = false;
  }
}
