/* ==========================================================================
   Estoque de materiais (aba Estoque — cargo com estoque, ex.: Impressão, e o administrador).

   stock/<id> = {
     company, name, unit, qty (saldo), min (estoque mínimo), by (quem cadastrou), created,
     moves: [{ t, k: 'in' | 'out', q, note, task?, dev?, by }]   entradas (compras) e usos
   }
   O uso pode ficar ligado à tarefa e ao aparelho (ex.: tinta usada no "Reabastecer Tinta" da impressora X).
   ========================================================================== */
'use strict';

/** Materiais em ordem alfabética. */
const materials = () => Object.values(state.stock).sort((a, b) => String(a.name).localeCompare(String(b.name)));

/** Saldo abaixo (ou igual) do mínimo? */
const belowMin = (m) => (m.min || 0) > 0 && (m.qty || 0) <= m.min;

/** "12 L", "3,5 un". */
const fmtQty = (n, unit) => String(Math.round((n || 0) * 100) / 100).replace('.', ',') + (unit ? ' ' + unit : '');

/** Material sugerido para a tarefa: o último usado nesse mesmo problema/aparelho (ex.: tinta no "Reabastecer Tinta"). */
function suggestedMaterial(t) {
  let best = null;
  for (const m of Object.values(state.stock)) {
    for (const x of m.moves || []) {
      const other = x.task && state.tasks[x.task];
      if (x.k === 'out' && other && other.id !== t.id && (other.preset && other.preset === t.preset) && (!best || x.t > best.t)) best = { id: m.id, t: x.t };
    }
  }
  return best?.id || '';
}

/** Quem pode excluir o material: quem cadastrou ou o administrador (RLS: stock_delete). */
const canDeleteMaterial = (m) => isAdmin() || m.by === state.uid;

async function createMaterial({ name, unit, qty, min }) {
  if (materials().some((m) => m.name.toLowerCase() === name.toLowerCase())) throw new Error('Já existe um material com esse nome.');
  const ref = newDoc('stock');
  const now = Date.now();
  const doc_ = { id: ref.id, company: state.me.company, name, unit, qty, min, by: state.uid, created: now,
    moves: qty > 0 ? [{ t: now, k: 'in', q: qty, note: 'Saldo inicial', by: state.uid }] : [] };
  state.stock[ref.id] = doc_;
  await ref.set(doc_);
}

/**
 * Entrada (`k: 'in'`) ou uso (`k: 'out'`) de `q` unidades. O uso não pode passar do saldo.
 * `task`/`dev`: tarefa e aparelho ligados ao uso (opcionais).
 */
async function addStockMove(id, { k, q, note = '', task = null, dev = null }) {
  const m = state.stock[id];
  if (!m) throw new Error('Material não encontrado.');
  if (!(q > 0)) throw new Error('Informe a quantidade.');
  if (k === 'out' && q > (m.qty || 0) + 1e-9) throw new Error('Saldo insuficiente: há ' + fmtQty(m.qty, m.unit) + '.');
  const move = { t: Date.now(), k, q, note, by: state.uid, ...(task ? { task } : {}), ...(dev ? { dev } : {}) };
  const qty = Math.round(((m.qty || 0) + (k === 'in' ? q : -q)) * 100) / 100;
  const moves = [...(m.moves || []), move];
  state.stock[id] = { ...m, qty, moves };
  await doc('stock/' + id).update({ qty, moves });
  if (k === 'out' && belowMin({ ...m, qty })) {
    // Avisa o administrador quando o material chega ao mínimo (o próprio autor já vê na tela).
    notify(state.company?.admin, 'Estoque baixo: ' + m.name + ' — ' + fmtQty(qty, m.unit) + ' (mínimo ' + fmtQty(m.min, m.unit) + ')');
  }
  return state.stock[id];
}

async function updateMaterialMin(id, min) {
  state.stock[id] = { ...state.stock[id], min };
  await doc('stock/' + id).update({ min });
}

async function deleteMaterial(id) {
  delete state.stock[id];
  await doc('stock/' + id).delete();
}
