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

// ---------- Indicadores (padrão dos sistemas de estoque: consumo, cobertura em dias e faixa de risco) ----------
const STOCK_WINDOW = 30; // dias usados para o consumo médio

/**
 * Consumo dos últimos 30 dias: total usado, média por dia, quantos dias o saldo ainda dura (cobertura),
 * em quantos dias chega ao mínimo, uso por dia (para o gráfico) e o maior saldo do período (escala da barra).
 */
function stockStats(m, now = Date.now()) {
  const today = startOfDay(now);
  const since = today - (STOCK_WINDOW - 1) * DAY;
  const moves = m.moves || [];
  const daily = Array.from({ length: STOCK_WINDOW }, (_, i) => ({ day: since + i * DAY, q: 0 }));
  let used = 0;
  for (const x of moves) {
    if (x.k !== 'out' || x.t < since) continue;
    used += x.q;
    const i = Math.floor((startOfDay(x.t) - since) / DAY);
    if (daily[i]) daily[i].q += x.q;
  }
  // Material novo: a média conta só os dias desde o cadastro (senão subestima o consumo).
  const days = Math.max(1, Math.min(STOCK_WINDOW, Math.ceil((now - (m.created || now)) / DAY)));
  const perDay = used / days;
  const qty = m.qty || 0;
  const cover = perDay > 0 ? qty / perDay : Infinity;
  const toMin = (m.min || 0) > 0 && perDay > 0 ? Math.max(0, (qty - m.min) / perDay) : Infinity;
  // Saldo ao longo do tempo (do fim para o começo) para achar o maior saldo recente.
  let bal = qty;
  let peak = qty;
  for (const x of moves.slice().reverse()) {
    if (x.t < since) break;
    bal += x.k === 'in' ? -x.q : x.q;
    peak = Math.max(peak, bal);
  }
  return { used, perDay, cover, toMin, daily, peak, outs: moves.filter((x) => x.k === 'out' && x.t >= since).length };
}

/** Faixa de risco: zerado, urgente (no mínimo ou dura ≤ 7 dias), atenção (perto do mínimo ou ≤ 15 dias), saudável. */
const STOCK_LEVELS = {
  zero: { label: 'Zerado', icon: '✕', rank: 0 },
  urgent: { label: 'Repor já', icon: '!', rank: 1 },
  watch: { label: 'Atenção', icon: '◐', rank: 2 },
  ok: { label: 'Saudável', icon: '✓', rank: 3 },
};
function stockLevel(m, st = stockStats(m)) {
  const qty = m.qty || 0;
  if (qty <= 0) return 'zero';
  if (belowMin(m) || st.cover <= 7) return 'urgent';
  if (((m.min || 0) > 0 && qty <= m.min * 1.5) || st.cover <= 15) return 'watch';
  return 'ok';
}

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
