/* ==========================================================================
   Ações disparadas por botões.

   ACTIONS_BY_ID      → botões identificados por id (formulários, modais).
   ACTIONS_BY_DATA    → botões com atributo data-* (listas; o valor vem do atributo).
   O despacho fica em app/events.js.
   ========================================================================== */
'use strict';

/** Atualiza o perfil logado localmente (otimista) e no banco. */
async function patchMyProfile(patch) {
  state.profiles[state.uid] = { ...state.profiles[state.uid], ...patch };
  state.me = state.profiles[state.uid];
  await updateMyProfile(patch);
}

// ---------- Área de Trabalho ----------
async function saveCargo() {
  const cargo = $('#w_c').value;
  if (!cargo) return say('Selecione o seu cargo.');
  await updateWorkstation({ cargo, setup: true });
  ui.wsStep = 'dev';
  if (ui.tab === 'cargo') ui.tab = 'agenda';
  render();
}

async function submitDevice() {
  const res = checkDeviceData({ name: $('#dv_n').value, ip: $('#dv_i').value, area: $('#dv_a').value, mac: $('#dv_m')?.value });
  if (res.error) return say(res.error);
  try {
    await createDevice(res.data);
  } catch (err) {
    return say(err.message || 'Não foi possível cadastrar o aparelho.');
  }
  clearFields('dv_n', 'dv_i', 'dv_m');
  ui.wsStep = 'dev';
  say('Aparelho cadastrado.');
  render();
}

async function submitCategory() {
  const name = $('#wc_n').value.trim();
  const file = $('#wc_f').files[0];
  if (!name) return say('Informe o nome da categoria.');
  if (!file || file.type !== 'image/png') return say('Envie o ícone em PNG.');
  if (companyCategories().some((c) => c.name.toLowerCase() === name.toLowerCase())) return say('Essa categoria já existe.');
  await addCategory(name, await readIcon(file));
  clearFields('wc_n', 'wc_f');
  say('Categoria adicionada.');
  render();
}

async function confirmCategoryDelete() {
  const name = ui.modal.categoryToDelete;
  ui.modal.categoryToDelete = null;
  closeModal();
  if (!name) return;
  if (!canDeleteCategory(name)) return say('Esta categoria tem aparelhos: só o administrador pode excluí-la.');
  await deleteCategory(name);
  say('Categoria excluída.');
  render();
}

/** Excluir pela janela do aparelho (quem cadastrou ou o administrador). */
async function deleteDeviceFromModal(id) {
  const d = state.devices[id];
  if (!d || !canDeleteDevice(d)) return say('Só quem cadastrou o aparelho ou o administrador pode excluí-lo.');
  openDeviceDeleteConfirm(id);
}

async function confirmDeviceDelete(btn) {
  const id = ui.modal.deviceDelete;
  btn.disabled = true;
  closeModal();
  await deleteDevice(id);
  say('Aparelho excluído.');
  render();
}

async function saveDeviceEdit(btn) {
  const id = ui.modal.deviceEdit;
  const res = checkDeviceData({ name: $('#de_n').value, ip: $('#de_i').value, area: $('#de_a').value, mac: $('#de_m')?.value }, state.devices[id]);
  if (res.error) return say(res.error);
  btn.disabled = true;
  let changed;
  try {
    changed = await updateDeviceData(id, res.data);
  } catch (err) {
    btn.disabled = false;
    return say(macTaken(err) ? 'Esse MAC já está cadastrado em outro aparelho da empresa.' : 'Não foi possível salvar.');
  }
  closeModal();
  say(changed ? 'Dados do aparelho salvos.' : 'Nada foi alterado.');
  render();
}

/** Desativar / desmontar (janela de confirmação). */
async function confirmDeviceRetire(btn) {
  const { id, kind } = ui.modal.deviceRetire || {};
  const reason = $('#dr_t')?.value.trim() || '';
  btn.disabled = true;
  try {
    if (kind === 'off') await deactivateDevice(id, reason);
    else await dismantleDevice(id, reason);
  } catch (err) {
    btn.disabled = false;
    return say(err.message || 'Não foi possível.');
  }
  closeModal();
  say(kind === 'off' ? 'Aparelho desativado.' : 'Aparelho desmontado.');
  render();
}

/** Voltar a uso (com nome/IP atualizados, se mudou de posição). */
async function confirmDeviceBack(btn) {
  const d = state.devices[ui.modal.deviceBack];
  if (!d) return closeModal();
  // Aparelho antigo sem MAC (cadastrado antes): não impede voltar a uso — o MAC é pedido ao editar.
  const res = checkDeviceData({ name: $('#db_n').value, ip: $('#db_i').value, area: d.area, mac: d.mac || '' }, d, { requireMac: false });
  if (res.error) return say(res.error);
  btn.disabled = true;
  await reactivateDevice(d.id, { name: res.data.name, ip: res.data.ip });
  closeModal();
  say('Aparelho de volta à Área de Trabalho.');
  render();
}

/** Conclui a etapa "Aparelhos da empresa" (precisa de um aparelho ou de "cadastrar depois"). */
async function submitCompanySetup() {
  const later = $('#cs_skip')?.checked;
  if (!Object.keys(state.devices).length && !later) {
    return say('Cadastre ao menos um aparelho ou marque “Cadastrar os aparelhos depois”.');
  }
  await finishCompanySetup();
  ui.tab = Object.keys(state.devices).length ? 'workstation' : 'empresa';
  say('Tudo pronto! Agora convide a equipe na aba Empresa.');
  render();
}

async function armDeviceDelete(id) {
  const d = state.devices[id];
  if (!d || !canDeleteDevice(d)) return say('Só quem cadastrou o aparelho ou o administrador pode excluí-lo.');
  if (ui.deviceDeleteArmed === id) {
    ui.deviceDeleteArmed = null;
    await deleteDevice(id);
    say('Aparelho excluído.');
  } else {
    ui.deviceDeleteArmed = id;
  }
  render();
}

async function addProblem() {
  const area = problemArea();
  const name = $('#pb_n').value.trim();
  const list = problemsOf(area);
  if (!area) return say('Cadastre uma categoria de aparelho antes.');
  if (!name) return say('Informe o problema.');
  if (list.some((x) => x.toLowerCase() === name.toLowerCase())) return say('Esse problema já existe.');
  await saveProblems(area, [...list, name]);
  clearFields('pb_n');
  say('Problema adicionado em ' + area + '.');
  render();
}

async function removeProblem(index) {
  await deleteProblem(problemArea(), +index);
  say('Problema excluído.');
  render();
}

async function submitProblemEdit() {
  const area = ui.modal.category;
  const index = ui.modal.problemIndex;
  const name = $('#pb_en').value.trim();
  if (!name) return say('Informe o nome do problema.');
  if (problemsOf(area).some((x, i) => i !== index && x.toLowerCase() === name.toLowerCase())) return say('Esse problema já existe.');
  const { rec, error } = readRecurrence('pb');
  if (error) return say(error);
  await saveProblem(area, index, name, rec);
  say('Problema salvo.');
  closeModal();
  render();
}

/** Solicitante: anotação no log do aparelho (pela função do banco). */
async function addRequesterNote(id, btn) {
  const text = $('#rl_t').value.trim();
  if (!text) return say('Escreva o que aconteceu.');
  btn.disabled = true;
  try {
    await addDeviceNoteAsMember(id, text);
    say('Registrado no log do aparelho.');
    openDeviceReadOnly(id);
  } catch (err) {
    btn.disabled = false;
    say(err.message);
  }
}

async function addDeviceNote(id) {
  const text = $('#dv_t').value.trim();
  if (!text) return;
  await addDeviceLog(id, 'Anotação: ' + text);
  openDevice(id);
}

async function saveGroupName() {
  const name = $('#gr_n').value.trim();
  if (!name) return say('Informe o nome do grupo.');
  const id = ui.modal.group;
  closeModal();
  await renameGroup(id, name);
  render();
}

// ---------- Empresa: entrar, criar, membros e convites ----------
async function submitCreateCompany() {
  const name = $('#ob_cn').value.trim();
  if (!name) return say('Informe o nome da empresa.');
  if (Object.values(state.companies).some((c) => String(c.name).toLowerCase() === name.toLowerCase())) {
    return say('Já existe uma empresa com esse nome.');
  }
  const { addr, error } = readAddress('ob');
  if (error) return say(error);
  await createCompany(name, addr);
  clearDraft();
  say('Empresa criada! Agora cadastre os aparelhos da empresa.');
}

async function submitJoinRequest() {
  const companyId = $('#ob_company').value;
  if (!companyId) return say('Selecione a empresa.');
  await requestJoin(companyId, 'func');
  clearDraft();
  say('Pedido enviado ao administrador.');
}

async function cancelJoinRequest() {
  await leaveCompany();
  say('Pedido cancelado.');
}

async function saveCompanyAddress(btn) {
  const { addr, error } = readAddress('adm', state.company.addr);
  if (error) return say(error);
  btn.disabled = true;
  try {
    const cityChanged = addr.ibge !== state.company.addr?.ibge;
    await updateCompany({ addr });
    say('Endereço salvo.' + (cityChanged ? ' Buscando os feriados de ' + addr.cidade + '…' : ''));
    if (cityChanged) await refreshHolidays();
  } finally {
    btn.disabled = false;
    render();
  }
}

async function refreshHolidays() {
  try {
    await ensureHolidays(true);
    say('Feriados de ' + state.company.addr.cidade + '/' + state.company.addr.uf + ' atualizados.');
    await requeueHolidayTasks();
  } catch (_) {
    say('Não foi possível buscar os feriados agora. Tente de novo mais tarde.');
  }
  render();
}

/** Ao digitar o CEP (8 dígitos), preenche rua, bairro, cidade e UF pelo ViaCEP. */
async function onCepInput(input) {
  const p = input.id.replace(/_cep$/, '');
  input.value = formatCep(input.value);
  const msg = $('#' + p + '_cepm');
  if (onlyDigits(input.value).length !== 8) {
    ui.cepLookup[p] = null;
    return;
  }
  if (msg) msg.textContent = 'Buscando o CEP…';
  let found = null;
  try {
    found = await lookupCep(input.value);
  } catch (_) {
    if (msg) msg.textContent = 'Não foi possível consultar o CEP agora. Verifique a internet.';
    return;
  }
  if (formatCep(input.value) !== found?.cep && found) return; // digitou outro CEP enquanto buscava
  ui.cepLookup[p] = found;
  if (!found) {
    if (msg) msg.textContent = 'CEP não encontrado. Confira o número.';
    ['rua', 'bai', 'cid', 'uf'].forEach((k) => { const el = $('#' + p + '_' + k); if (el) el.value = ''; });
    return;
  }
  const set = (k, v) => { const el = $('#' + p + '_' + k); if (el) el.value = v; };
  set('rua', found.rua);
  set('bai', found.bairro);
  set('cid', found.cidade);
  set('uf', found.uf);
  if (msg) msg.textContent = found.cidade + '/' + found.uf + ' — agora informe o número.';
  $('#' + p + '_num')?.focus();
}

async function saveCompanyName() {
  const name = $('#adm_name').value.trim();
  if (!name) return say('Informe o nome da empresa.');
  await renameCompany(name);
  say('Nome da empresa salvo.');
}

async function acceptJoinRequest(id) {
  const cargo = $('.jr-cargo[data-id="' + id + '"]')?.value || '';
  if (!cargo) return say('Escolha o cargo.');
  await acceptMember(id, 'func', cargo);
  say(nameOf(id) + ' entrou como ' + (companyCargos()[cargo]?.n || 'membro') + '.');
}

async function rejectJoinRequest(id) {
  if (!confirm('Recusar o pedido de entrada?')) return;
  await rejectMember(id);
  say('Pedido recusado.');
}

async function removeCompanyMember(id) {
  if (!confirm('Remover ' + nameOf(id) + ' da empresa?')) return;
  await removeMember(id);
  say('Membro removido.');
}

async function generateInvite() {
  const cargo = $('#adm_ic').value;
  if (!cargo) return say('Escolha o cargo do convite.');
  const code = await createInvite(cargo);
  copyText(inviteLink(code), 'Link de convite (' + (companyCargos()[cargo]?.n || cargo) + ') criado e copiado.');
}

/** Copia para a área de transferência (com aviso; se o navegador bloquear, só avisa). */
async function copyText(text, okMsg = 'Copiado.') {
  try {
    await navigator.clipboard.writeText(text);
    say(okMsg);
  } catch (_) {
    say('Selecione o link e copie manualmente.');
  }
}

async function removeInvite(code) {
  if (!confirm('Excluir este link? Quem ainda não usou não conseguirá mais entrar por ele.')) return;
  await deleteInvite(code);
  say('Link excluído.');
}

async function submitCargo() {
  const name = $('#adm_cg_n').value.trim();
  if (!name) return say('Informe o nome da função.');
  try {
    await addCargo(name);
  } catch (err) {
    return say(err.message);
  }
  clearFields('adm_cg_n');
  say('Função criada. Marque as categorias que ela vê.');
  render();
}

async function removeCargo(key) {
  const users = Object.values(state.profiles).filter((p) => p.ws?.cargo === key).length;
  if (!confirm('Excluir a função?' + (users ? ' ' + users + ' membro(s) precisarão escolher outra.' : ''))) return;
  await deleteCargo(key);
  render();
}

// ---------- Exclusões ----------
async function confirmDeleteAccount(btn) {
  if ($('#xa_t').value.trim().toUpperCase() !== 'EXCLUIR') return say('Digite EXCLUIR para confirmar.');
  btn.disabled = true;
  try {
    await state.auth.verifyPassword($('#xa_p').value);
    await state.db.call('delete_my_account');
  } catch (err) {
    btn.disabled = false;
    return say(err.message);
  }
  const id = state.uid;
  closeModal();
  forgetAccount(id);
  await state.auth.signOut().catch(() => {});
  showLogin();
  say('Sua conta foi excluída.');
}

async function confirmDeleteCompany(btn) {
  if ($('#xc_t').value.trim() !== (state.company?.name || '')) return say('O nome digitado não confere.');
  btn.disabled = true;
  try {
    await state.auth.verifyPassword($('#xc_p').value);
    await state.db.call('delete_company');
  } catch (err) {
    btn.disabled = false;
    return say(err.message);
  }
  closeModal();
  say('Empresa excluída.');
}

// ---------- Tutoriais ----------
async function submitTutorialStep() {
  const file = $('#tu_f').files[0];
  const txt = $('#tu_t').value.trim();
  if (!file && !txt) return say('Adicione uma foto ou uma descrição.');
  let img = '';
  try {
    if (file) img = await readPhoto(file);
  } catch (_) {
    return say('Não foi possível ler a imagem.');
  }
  const [cat, prob] = ui.modal.tutorial;
  try {
    await addTutorialStep(cat, prob, img, txt);
  } catch (_) {
    say('Não foi possível salvar (imagem muito grande?).');
  }
  reopenTutorial();
}

async function removeTutorialStep(id) {
  await deleteTutorialStep(id);
  reopenTutorial();
}

async function moveStep(value) {
  const [id, dir] = value.split('|');
  const [cat, prob] = ui.modal.tutorial;
  const done = moveTutorialStep(cat, prob, id, +dir);
  reopenTutorial();
  await done;
}

// ---------- Tarefas ----------
// ---------- Modelos de tarefa (aba "Configurar tarefas") ----------
/** Descarta o rascunho do formulário (o redesenho não restaura os valores antigos ao trocar de modelo). */
const discardModelForm = () => $$('[id^="tm_"]').forEach((el) => el.removeAttribute('id'));
async function saveModelForm() {
  const n = $('#tm_n').value.trim();
  const cargos = $$('.tm_c:checked').map((x) => x.value);
  const kind = $('#tm_k').value;
  if (!n) return say('Informe o nome do modelo.');
  if (!cargos.length) return say('Escolha ao menos um cargo.');
  const model = { n, desc: $('#tm_d').value.trim(), cargo: cargos[0], cargos, kind, prio: $('#tm_p').value };
  if (kind === 'etapas') {
    model.steps = $('#tm_s').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (model.steps.length < 2) return say('Informe ao menos duas etapas (uma por linha).');
  }
  if (kind === 'periodica') {
    const rn = Math.floor(+$('#tm_rn').value);
    if (!(rn >= 1 && rn <= 999)) return say('Informe o intervalo (1 a 999).');
    model.rec = { n: rn, u: $('#tm_ru').value };
  }
  const editing = ui.modelEdit;
  if (taskModels().some((m) => m.id !== editing && m.cargos.some((k) => cargos.includes(k)) && m.n.toLowerCase() === n.toLowerCase())) {
    return say('Um desses cargos já tem um modelo com esse nome.');
  }
  await saveTaskModel(editing || null, model);
  ui.modelEdit = null;
  discardModelForm();
  say(editing ? 'Modelo salvo.' : 'Modelo criado.');
  render();
}

async function armModelDelete(id) {
  if (ui.modelDeleteArmed !== id) {
    ui.modelDeleteArmed = id;
    return render();
  }
  ui.modelDeleteArmed = null;
  if (ui.modelEdit === id) ui.modelEdit = null;
  await deleteTaskModel(id);
  say('Modelo excluído. As tarefas já criadas continuam.');
  render();
}

async function submitNewTask(btn) {
  const { form, error } = readNewTaskForm();
  if (error) {
    $('#f_m').textContent = error;
    return;
  }
  btn.disabled = true;
  await createTasks(form);
  ui.presetEmp = null;
  closeModal();
  say('Tarefa enviada para aceite.');
  render();
}

async function confirmComplete(btn) {
  const id = ui.modal.doneTaskId;
  const summary = $('#dn_t').value.trim();
  // Material usado (opcional): confere o saldo antes de concluir.
  const matId = $('#dn_mat')?.value || '';
  const q = +($('#dn_q')?.value || 0);
  const mat = matId && state.stock[matId];
  if (mat && !(q > 0)) return say('Informe a quantidade de ' + mat.name + ' usada (ou deixe o material em branco).');
  if (mat && q > (mat.qty || 0)) return say('Saldo insuficiente de ' + mat.name + ': há ' + fmtQty(mat.qty, mat.unit) + '.');
  btn.disabled = true;
  closeModal();
  const t = state.tasks[id];
  await taskAction(id, 'concluir', summary);
  if (mat) {
    await addStockMove(matId, { k: 'out', q, task: id, dev: t?.dev || null, note: 'Uso na tarefa ' + (t?.title || '') });
    say('Tarefa concluída. ' + fmtQty(q, mat.unit) + ' de ' + mat.name + ' saíram do estoque.');
  }
}

// ---------- Estoque ----------
async function submitMaterial() {
  const name = $('#st_n').value.trim();
  const qty = +($('#st_q').value || 0);
  const min = +($('#st_m').value || 0);
  if (!name) return say('Informe o nome do material.');
  if (qty < 0 || min < 0) return say('Quantidades não podem ser negativas.');
  try {
    await createMaterial({ name, unit: $('#st_u').value, qty, min });
  } catch (err) {
    return say(err.message);
  }
  clearFields('st_n', 'st_q', 'st_m');
  say('Material cadastrado.');
  render();
}

async function confirmStockMove(btn) {
  const { id, k } = ui.modal.stockMove || {};
  const q = +($('#sm_q').value || 0);
  btn.disabled = true;
  try {
    const m = await addStockMove(id, { k, q, note: $('#sm_note').value.trim(), task: $('#sm_task')?.value || null, dev: $('#sm_dev')?.value || null });
    closeModal();
    say((k === 'in' ? 'Entrada registrada' : 'Uso registrado') + '. Saldo: ' + fmtQty(m.qty, m.unit) + '.');
    render();
  } catch (err) {
    btn.disabled = false;
    say(err.message);
  }
}

/** Salva o estoque mínimo (janela de detalhes do material). */
async function saveMaterialMin() {
  const id = ui.modal.stockHist;
  const min = +($('#sh_min')?.value || 0);
  if (!state.stock[id] || !(min >= 0)) return say('Informe um mínimo válido.');
  await updateMaterialMin(id, min);
  say('Mínimo salvo.');
  openStockHistory(id);
  render();
}

async function removeMaterial(id) {
  const m = state.stock[id];
  if (!m) return;
  if (!confirm('Excluir o material "' + m.name + '" e todo o histórico dele?')) return;
  await deleteMaterial(id);
  say('Material excluído.');
  render();
}

/** Cria a tarefa periódica padrão do cargo (ex.: Reabastecer Tinta) para os aparelhos que ainda não têm. */
async function submitCargoPeriodic(key) {
  const n = Math.floor(+$('#cp_n_' + key).value);
  const u = $('#cp_u_' + key).value;
  const dur = +$('#cp_d_' + key).value;
  const emp = $('#cp_e_' + key).value;
  if (!(n >= 1 && n <= 999)) return say('Informe o intervalo (1 a 999).');
  if (!emp) return say('Ninguém tem este cargo ainda: aceite ou mude um funcionário para ele na lista de membros.');
  const created = await createCargoPeriodic(key, { n, u, dur, emp });
  say(created ? plural(created, 'tarefa periódica criada', 'tarefas periódicas criadas') + ' para ' + nameOf(emp) + '.'
    : 'Todos os aparelhos já têm essa tarefa periódica.');
  render();
}

function moveAgendaDay(delta) {
  shiftAgenda(delta);
  render();
}

/** Abre a agenda de um dia (visão Dia). */
function openAgendaDay(ms) {
  ui.agendaDay = startOfDay(ms);
  ui.agendaView = 'dia';
  render();
}

// ---------- Conta e folgas ----------
async function saveProfile() {
  const patch = { name: $('#p_n').value.trim() || state.me.name };
  const username = normalizeUsername($('#p_u')?.value);
  if (username !== normalizeUsername(state.me.username)) {
    if (!isValidUsername(username)) return say(USERNAME_RULE);
    if (!(await usernameAvailable(username, state.uid))) return say('Este nome de usuário já está em uso.');
    patch.username = username;
  }
  try {
    await patchMyProfile(patch);
  } catch (err) {
    return say(/duplicate|unique|username/i.test(err.message) ? 'Este nome de usuário já está em uso.' : 'Não foi possível salvar.');
  }
  say('Dados salvos.');
}

/** Valida a jornada: entrada < almoço início < almoço fim < saída. Retorna a mensagem de erro ou ''. */
function workHoursError({ start, end, bs, be, noBreak }) {
  if (!start || !end) return 'Preencha a entrada e a saída.';
  if (start >= end) return 'A saída precisa ser depois da entrada.';
  if (noBreak) return '';
  if (!bs || !be) return 'Preencha o intervalo de almoço (ou marque "Não tenho horário fixo de almoço").';
  if (bs >= be) return 'O fim do almoço precisa ser depois do início.';
  if (bs <= start || be >= end) return 'O almoço precisa ficar dentro do horário de trabalho.';
  return '';
}

/** A tarefa agendada cai fora da jornada ou dentro do almoço? */
function outsideWorkHours(t, p) {
  const day = startOfDay(t.start);
  const lunch = breakOf(p, day);
  const end = taskEnd(t);
  return !insideWorkWindows(p, t.start, end) || (t.start < lunch.e && end > lunch.s);
}

async function saveWorkHours() {
  const hours = { start: $('#p_s').value, end: $('#p_e').value, bs: $('#p_bs').value, be: $('#p_be').value, noBreak: $('#p_nb').checked };
  const error = workHoursError(hours);
  if (error) return say(error);
  await patchMyProfile(hours);
  say('Horário de trabalho salvo.');
  // Tarefas que ficaram fora da nova jornada voltam a pendente e são reencaixadas.
  const p = profileOf(state.uid);
  await requeueForTimeOff((t) => outsideWorkHours(t, p), 'horário de trabalho alterado');
}

// ---------- Intervalo sob demanda ----------
async function confirmOvertime(btn) {
  const r = readOvertime();
  if (r.error) return say(r.error);
  btn.disabled = true;
  closeModal();
  const before = allTasks().filter((t) => t.emp === state.uid && t.status === 'pendente').length;
  await addOvertime(r.s, r.e, r.note);
  const after = allTasks().filter((t) => t.emp === state.uid && t.status === 'pendente').length;
  say('Hora extra programada: ' + fmtDay(r.s) + ' ' + fmtTime(r.s) + '–' + fmtTime(r.e) + '.'
    + (before > after ? ' ' + plural(before - after, 'tarefa pendente encaixada', 'tarefas pendentes encaixadas') + ' nela.' : ''));
  render();
}

async function confirmPartialAbsence(btn) {
  const r = readPartialAbsence();
  if (r.error) return say(r.error);
  const note = r.note || 'Ausência';
  btn.disabled = true;
  closeModal();
  const { paused, moved, pending } = await blockPeriod(r.s, r.e, note, 'part');
  say('Ausência registrada: ' + fmtDay(r.s) + ' ' + fmtTime(r.s) + '–' + fmtTime(r.e) + '.'
    + (paused ? ' A tarefa em andamento foi pausada.' : '')
    + (moved ? ' ' + plural(moved, 'tarefa reajustada', 'tarefas reajustadas') + '.' : '')
    + (pending ? ' ' + plural(pending, 'ficou pendente', 'ficaram pendentes') + '.' : ''));
  render();
}

async function confirmStartBreak(btn) {
  const note = $('#br_n').value.trim();
  const minutes = +$('#br_m').value;
  if (!note) return say('Dê um nome ao intervalo (ex.: Almoço).');
  if (!(minutes >= 5 && minutes <= 240)) return say('Escolha a duração do intervalo.');
  btn.disabled = true;
  closeModal();
  const { paused, moved, pending } = await startBreak(note, minutes);
  say('Intervalo "' + note + '" iniciado (' + minutes + ' min).'
    + (paused ? ' A tarefa em andamento foi pausada e continua depois do intervalo.' : '')
    + (moved ? ' ' + plural(moved, 'tarefa reajustada', 'tarefas reajustadas') + '.' : '')
    + (pending ? ' ' + plural(pending, 'ficou pendente', 'ficaram pendentes') + '.' : ''));
  render();
}

async function saveWeeklyOff() {
  const wk = $$('.wk:checked').map((x) => +x.value);
  await patchMyProfile({ wk });
  say('Folga semanal salva.');
  await requeueForTimeOff((t) => wk.includes(new Date(t.start).getDay()), 'folga semanal');
}

async function addTimeOff() {
  const from = $('#o_s').value;
  const to = $('#o_e').value;
  if (!from || !to) return say('Informe as datas de início e fim.');
  const s = parseDateInput(from);
  const e = addDays(parseDateInput(to), 1); // "até" inclui o dia inteiro
  if (e <= s) return say('A data final precisa ser igual ou posterior à inicial.');
  const off = [...(profileOf(state.uid).off || []), { s, e, note: $('#o_n').value.trim() }];
  await patchMyProfile({ off });
  clearFields('o_s', 'o_e', 'o_n');
  say('Folga adicionada.');
  await requeueForTimeOff((t) => off.some((x) => t.start < x.e && taskEnd(t) > x.s), 'indisponibilidade');
}

async function confirmAbsentToday(btn) {
  btn.disabled = true;
  closeModal();
  const { moved, pending, already } = await markAbsentToday();
  if (already) say('Você já está marcado como ausente hoje.');
  else if (!moved && !pending) say('Hoje marcado como ausente.');
  else say('Hoje marcado como ausente. ' + plural(moved, 'tarefa reagendada', 'tarefas reagendadas') + ' para o dia seguinte'
    + (pending ? '; ' + plural(pending, 'ficou pendente', 'ficaram pendentes') + ' (sem horário livre nesta semana)' : '') + '.');
  render();
}

async function removeTimeOff(index) {
  const off = [...(profileOf(state.uid).off || [])];
  off.splice(+index, 1);
  await patchMyProfile({ off });
  await scheduleWaiting(state.uid);
}

async function chooseTheme(theme) {
  applyTheme(theme);
  updateMyProfile({ theme }).catch(() => {});
  render();
}

// ---------- Tabelas de despacho ----------
const ACTIONS_BY_ID = {
  // Login
  a_go: async (btn) => {
    btn.disabled = true;
    btn.classList.add('loading');
    btn.setAttribute('aria-busy', 'true');
    try { await submitAuth(); } finally {
      btn.disabled = false;
      btn.classList.remove('loading');
      btn.removeAttribute('aria-busy');
    }
  },
  a_resend: resendConfirmation,
  a_back: () => { ui.authMode = 'in'; ui.authMsg = ''; render(); setTimeout(() => { const e = $('#a_e'); if (e) e.value = ui.pendingEmail; }, 0); },
  a_mode: () => { ui.authMode = ui.authMode === 'in' ? 'up' : 'in'; ui.authMsg = ''; render(); },
  a_out: () => logout(),
  // Cabeçalho, menu e notificações
  bell: () => openNotifications(true),
  pnx: () => openNotifications(false),
  nclr: () => clearNotifications(),
  mnb: () => openMenu(true),
  av: () => openMenu(true),
  mnx: () => openMenu(false),
  // Tarefas
  nfab: () => { ui.presetEmp = null; openNewTask(); },
  f_go: submitNewTask,
  tm_save: saveModelForm,
  tm_cancel: () => { ui.modelEdit = null; discardModelForm(); render(); },
  dn_ok: confirmComplete,
  dn_no: () => closeModal(),
  // Área de Trabalho
  w_save: saveCargo,
  dv_add: submitDevice,
  wc_add: submitCategory,
  cd_ok: confirmCategoryDelete,
  gr_ok: saveGroupName,
  pb_add: addProblem,
  pb_save: submitProblemEdit,
  tu_add: submitTutorialStep,
  // Exclusões
  xa_open: () => openDeleteAccount(),
  xa_ok: confirmDeleteAccount,
  xc_open: () => openDeleteCompany(),
  xc_ok: confirmDeleteCompany,
  // Empresa
  cs_done: submitCompanySetup,
  ob_create: submitCreateCompany,
  ob_join: submitJoinRequest,
  ob_cancel: cancelJoinRequest,
  adm_save: saveCompanyName,
  adm_addr: saveCompanyAddress,
  adm_hol: refreshHolidays,
  adm_inv: generateInvite,
  adm_cg_add: submitCargo,
  // Conta e folgas
  p_go: saveProfile,
  wh_go: saveWorkHours,
  em_go: () => changeEmail(),
  pw_go: () => changePassword(),
  wk_go: saveWeeklyOff,
  o_go: addTimeOff,
  ab_open: openAbsentConfirm,
  br_open: () => openBreakDialog(),
  pa_open: () => openPartialAbsence(),
  he_open: () => openOvertime(),
  st_add: submitMaterial,
  sm_ok: confirmStockMove,
  sh_min_ok: saveMaterialMin,
  nd_ok: async (btn) => {
    btn.disabled = true;
    const id = ui.modal.nextDayTask;
    closeModal();
    const at = await moveToNextDayFirst(id);
    say(at ? 'Tarefa enviada para ' + fmtDayTime(at) + ' (primeira do dia). Tempo feito salvo.' : 'Não há outro dia de trabalho nesta semana.');
    render();
  },
  he_ok: confirmOvertime,
  pa_ok: confirmPartialAbsence,
  br_ok: confirmStartBreak,
  br_end: async () => { await endBreak(); say('Intervalo encerrado. Bom trabalho!'); render(); },
  de_ok: saveDeviceEdit,
  dx_ok: confirmDeviceDelete,
  dr_ok: confirmDeviceRetire,
  db_ok: confirmDeviceBack,
  so_ok: async (btn) => {
    btn.disabled = true;
    const { startTaskId: id, startAction: action } = ui.modal;
    closeModal();
    await taskAction(id, action || 'iniciar');
    render();
  },
  ab_ok: confirmAbsentToday,
};

const ACTIONS_BY_DATA = {
  // Navegação
  tab: (v) => goTo(v),
  go: (v) => { openMenu(false); ui.wsStep = 'dev'; const [tab, sec] = v.split('#'); if (sec) ui.jumpTo = sec; goTo(tab); },
  sjump: (v) => jumpToSection(v),
  ag: (v) => { ui.agendaEmp = v; goTo('agenda'); },
  tf: (v) => { ui.taskFilter = v; render(); },
  stin: (v) => openStockMove(v, 'in'),
  stout: (v) => openStockMove(v, 'out'),
  sthist: (v) => openStockHistory(v),
  stf: (v) => { ui.stockFilter = v; render(); },
  stdel: removeMaterial,
  cgper: submitCargoPeriodic,
  tfclear: () => { ui.taskReq = ''; ui.taskEmp = ''; render(); },
  herm: async (v) => { await removeOvertime(v); say('Hora extra removida.'); render(); },
  pan: (v) => { const n = $('#pa_n'); if (n) n.value = v; },
  brn: (v) => { const n = $('#br_n'); if (n) n.value = v; const m = $('#br_m'); if (m && BREAK_PRESETS[v]) m.value = BREAK_PRESETS[v]; },
  day: (v) => moveAgendaDay(+v),
  av: (v) => { ui.agendaView = v; render(); },
  agday: (v) => openAgendaDay(+v),
  agtoday: () => openAgendaDay(Date.now()),
  seeall: () => { ui.showAllWaiting = !ui.showAllWaiting; render(); },
  wst: (v) => { ui.wsStep = v; render(); },
  th: chooseTheme,
  // Contas
  sw: () => { ui.accountSwitcher = !ui.accountSwitcher; render(); },
  acc: (v) => switchAccount(v),
  accx: (v) => { forgetAccount(v); render(); },
  newacc: () => { openMenu(false); return addAnotherAccount(); },
  // Tarefas
  a: (v, btn) => {
    if (v === 'concluir') return openCompleteTask(btn.dataset.i);
    // Iniciar fora do expediente só com confirmação (senão a tarefa entraria hoje, depois do horário).
    const t = state.tasks[btn.dataset.i];
    if ((v === 'iniciar' || v === 'retomar') && t && isOutsideWorkHours(profileOf(t.emp), Date.now())) return openStartOutsideHours(t.id, v);
    // Pausou depois do fim do expediente: pergunta se leva a tarefa para o início do próximo dia.
    if (v === 'pausar' && t && t.emp === state.uid && shiftEnded()) {
      return taskAction(t.id, v).then(() => { render(); openEndOfDayPause(t.id); });
    }
    return taskAction(btn.dataset.i, v);
  },
  d: (v, btn) => changeDuration(btn.dataset.i, +v),
  h: (v) => { ui.openHistory[v] = !ui.openHistory[v]; render(); },
  prop: () => { ui.proposal = buildProposal(ui.agendaEmp); render(); },
  ok: async () => { await applyProposal(); render(); },
  no: () => { ui.proposal = null; render(); },
  send: (v) => { ui.presetEmp = v; openNewTask(); },
  tsec: (v) => { ui.teamOpen = { ...(ui.teamOpen || {}), [v]: !ui.teamOpen?.[v] }; render(); },
  pk: (v) => toggleProblem(v),
  fcg: (v) => pickNewTaskCargo(v),
  fmod: (v) => pickNewTaskModel(v),
  fp: (v) => pickNewTaskPriority(v),
  // Aparelhos e categorias
  dev: (v) => openDevice(v),
  rodev: (v) => openDeviceReadOnly(v),
  fulllog: (v) => openDeviceLog(v),
  lg: addDeviceNote,
  rlg: addRequesterNote,
  ddel: armDeviceDelete,
  devdel: deleteDeviceFromModal,
  devedit: (v) => openDeviceEdit(v),
  devoff: (v) => openDeviceRetire(v, 'off'),
  devdism: (v) => openDeviceRetire(v, 'dism'),
  devback: (v) => openDeviceBack(v),
  csdel: async (v) => { await deleteDevice(v); say('Aparelho removido.'); render(); },
  // Problemas dos aparelhos (Configurar tarefas): "Problemas" de uma categoria abre a seção já nela.
  cat: (v) => { ui.tcfgCat = v; ui.jumpTo = 'tc-problemas'; goTo('tmodels'); },
  tcat: (v) => { ui.tcfgCat = v; render(); },
  pkedit: (v) => { const [area, i] = splitTutorialKey(v); openProblemEdit(area, +i); },
  cdel: (v) => openCategoryDelete(v),
  grename: (v) => openGroupRename(v),
  gungroup: async (v) => { await ungroup(v); say('Grupo desfeito.'); render(); },
  pdel: removeProblem,
  pedit: (v) => openProblemEdit(problemArea(), +v),
  // Tutoriais
  tut: (v) => openTutorial(...splitTutorialKey(v)),
  tdel: removeTutorialStep,
  tmv: moveStep,
  claim: async (v) => { await claimTask(v, ui.poolDur[v] || 0); render(); },
  // Empresa (administrador)
  accept: acceptJoinRequest,
  reject: rejectJoinRequest,
  mremove: removeCompanyMember,
  invcopy: (v) => copyText(inviteLink(v), 'Link copiado.'),
  invdel: removeInvite,
  cgdel: removeCargo,
  tmedit: (v) => { ui.modelEdit = v; ui.modelDeleteArmed = null; discardModelForm(); ui.jumpTo = 'tc-form'; render(); },
  tmcg: (v) => { ui.tmCargo = v; render(); },
  tmdel: armModelDelete,
  // Folgas
  rm: removeTimeOff,
};

/** "categoria||problema" → [categoria, problema]. */
const splitTutorialKey = (key) => {
  const [cat, ...rest] = key.split('||');
  return [cat, rest.join('||')];
};
