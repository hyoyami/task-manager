/* ==========================================================================
   Tipos de tarefa, modelos (pré-definidos pelo administrador) e quem pode receber cada tarefa.

   companies/<id>.taskModels = { <id>: {
     n (nome), desc, cargos: [chave…] (cargos que recebem; `cargo` = o primeiro, como nos antigos), kind: 'comum' | 'etapas' | 'periodica',
     steps: [nome…] (etapas), rec: {n, u} (periódica), prio
   } }

   Tarefa (tasks/<id>): cargo (cargo de destino), model (id do modelo), kind,
   steps: [{ n, done?, by? }] (por etapas: conclui uma de cada vez; a última conclui a tarefa).

   Quem pode receber (canReceive):
   - tarefa de um cargo (modelo, cargo escolhido, "Reabastecer Tinta"…) → as pessoas desse cargo e o administrador;
   - tarefa com aparelho (pedido de manutenção) → cargos que cuidam dos aparelhos da categoria e o administrador;
   - tarefas antigas, sem cargo → regra antiga (categoria da função).
   ========================================================================== */
'use strict';

const TASK_KINDS = { comum: 'Comum', etapas: 'Por etapas', periodica: 'Periódica' };

/** Cargos do modelo (um modelo pode servir a vários cargos: `cargos`; os antigos só têm `cargo`). */
const modelCargos = (m) => (Array.isArray(m?.cargos) && m.cargos.length ? m.cargos : m?.cargo ? [m.cargo] : []);

/** Modelos da empresa (com o id) que têm ao menos um cargo existente, por nome. */
function taskModels() {
  const cargos = companyCargos();
  return Object.entries(state.company?.taskModels || {}).map(([id, m]) => ({ id, ...m }))
    .map((m) => ({ ...m, cargos: modelCargos(m).filter((k) => cargos[k]) }))
    .filter((m) => m.cargos.length)
    .sort((a, b) => String(a.n).localeCompare(String(b.n)));
}
const taskModel = (id) => (id && state.company?.taskModels?.[id] ? { id, ...state.company.taskModels[id] } : null);

/** Tipo da tarefa: o gravado, ou deduzido (etapas / periódica / comum). */
const taskKind = (t) => t.kind || (t.steps?.length ? 'etapas' : t.rec ? 'periodica' : 'comum');

/** Cargo dono da tarefa: o gravado ou, nas antigas, o do "periódico padrão" do cargo (ex.: Reabastecer Tinta). */
function taskCargo(t) {
  if (t.cargo) return t.cargo;
  for (const [key, c] of Object.entries(companyCargos())) {
    if (c.periodic && t.preset === c.periodic.prob && (t.devArea || t.cat) === c.periodic.cat) return key;
  }
  return null;
}

/** O que define quem recebe: { cargo, dev, area }. */
const taskAudienceSpec = (t) => ({ cargo: taskCargo(t), dev: !!t.dev, area: t.devArea || t.cat || null });

/** A pessoa pode receber/assumir uma tarefa com essa especificação? */
function canReceive(profile, { cargo = null, dev = false, area = null } = {}) {
  if (!profile || !executes(profile)) return false;
  if (profile.role === 'admin') return true;
  const c = cargoOf(profile);
  if (!c) return false;
  if (cargo) return profile.ws.cargo === cargo;
  if (dev) return c.devAccess !== 'log' && canSeeCategory(profile, area);
  return !area || canSeeCategory(profile, area);
}

/** Pessoas que podem receber. */
const taskAudience = (spec) => employees().filter((p) => canReceive(p, spec));

// ---------- Modelos (administrador, aba "Configurar tarefas") ----------
async function saveTaskModel(id, model) {
  const all = { ...(state.company.taskModels || {}) };
  const key = id || 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  all[key] = model;
  await updateCompany({ taskModels: all });
  return key;
}

async function deleteTaskModel(id) {
  const all = { ...(state.company.taskModels || {}) };
  delete all[id];
  await updateCompany({ taskModels: all });
}

// ---------- Tarefa por etapas ----------
/** Índice da etapa atual (a primeira não concluída); -1 sem etapas ou todas concluídas. */
const currentStep = (t) => (t.steps || []).findIndex((s) => !s.done);
/** Está na última etapa (concluir a etapa = concluir a tarefa)? */
const onLastStep = (t) => !t.steps?.length || currentStep(t) === t.steps.length - 1;

/** Conclui a etapa atual e passa para a próxima (a tarefa segue em andamento). */
async function completeStep(t) {
  const i = currentStep(t);
  if (i < 0 || onLastStep(t)) return;
  const now = Date.now();
  const steps = t.steps.map((s, j) => (j === i ? { ...s, done: now, by: state.uid } : s));
  await commitTask(t.id, { steps }, 'Etapa ' + (i + 1) + ' de ' + steps.length + ' concluída: ' + t.steps[i].n
    + ' → próxima: ' + steps[i + 1].n);
  notify(t.req, 'Tarefa ' + quote(t) + ': etapa ' + (i + 1) + ' de ' + steps.length + ' concluída (' + t.steps[i].n + ')');
}
