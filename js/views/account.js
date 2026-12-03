/* ==========================================================================
   Minha conta (perfil, tema, horário de trabalho, folgas, segurança) e tela de login.
   ========================================================================== */
'use strict';

// ---------- Tema ----------
const THEME_KEY = 'theme';
const currentTheme = () => document.documentElement.dataset.theme || 'light';

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  storage.set(THEME_KEY, theme);
}

function themeControl() {
  const t = currentTheme();
  return '<div class="segmented" role="group" aria-label="Tema">'
    + '<button class="seg' + when(t === 'light', ' on') + '" data-th="light">Claro</button>'
    + '<button class="seg' + when(t === 'dark', ' on') + '" data-th="dark">Escuro</button></div>';
}

/** O usuário logado é o administrador (dono) de uma empresa? */
const ownsCompany = () => Object.values(state.companies).some((c) => c.admin === state.uid);

const timeField = (id, label, value) =>
  '<div><label for="' + id + '">' + label + '</label><input type="time" id="' + id + '" value="' + esc(value) + '"></div>';

// ---------- Minha conta (perfil, aparência, jornada, folgas, segurança) ----------
function viewAccount() {
  const me = state.me;
  const works = isActiveMember() && isEmployee();
  const p = works ? profileOf(state.uid) : null;
  const who = isActiveMember() ? esc(cargoName(me)) + ' · ' + esc(state.company.name) : 'Sem empresa';
  return settingsPage('Minha conta', 'Seus dados, aparência, horário de trabalho, folgas e segurança.', [
    { id: 'acc-perfil', nav: 'Perfil', title: 'Perfil', desc: 'Como você aparece para a equipe.',
      body: '<div class="set-identity">' + avatar(me.id, me.name, 44) + '<div><b>' + esc(me.name) + '</b>'
        + '<div class="muted">' + who + '</div></div></div>'
        + '<div class="grid-2"><div><label for="p_n">Nome</label><input type="text" id="p_n" value="' + esc(me.name) + '"></div>'
        + '<div><label for="p_u">Nome de usuário</label><input type="text" id="p_u" maxlength="30" autocapitalize="none" spellcheck="false" value="' + esc(me.username || '') + '"></div></div>',
      foot: '<button class="primary" id="p_go">Salvar perfil</button>' },
    { id: 'acc-tema', nav: 'Aparência', title: 'Aparência', desc: 'Vale só para este aparelho.',
      body: settingsItem('<b>Tema</b>', 'Claro para o dia; escuro para ambientes com pouca luz.', themeControl()) },
    works && workHoursSection(p),
    works && timeOffSection(p),
    works && overtimeSection(p),
    { id: 'acc-seg', nav: 'Segurança', title: 'Segurança', desc: 'E-mail de acesso e senha. As duas mudanças pedem a senha atual.',
      body: settingsGroup('E-mail', '<p class="muted">Atual: <b>' + esc(me.email || '—') + '</b></p>'
          + '<div class="grid-2"><div><label for="em_n">Novo e-mail</label><input type="text" id="em_n" inputmode="email" autocomplete="email"></div>'
          + '<div><label for="em_p">Senha atual</label><input type="password" id="em_p" autocomplete="current-password"></div></div>'
          + '<div class="set-actions"><button class="primary" id="em_go">Alterar e-mail</button></div>')
        + settingsGroup('Senha', '<div class="grid-2"><div><label for="pw_c">Senha atual</label><input type="password" id="pw_c" autocomplete="current-password"></div>'
          + '<div><label for="pw_n">Nova senha</label><input type="password" id="pw_n" autocomplete="new-password"></div></div>'
          + '<div class="set-actions"><button class="primary" id="pw_go">Alterar senha</button></div>') },
    { id: 'acc-excluir', nav: 'Excluir conta', title: 'Excluir conta', danger: true,
      desc: ownsCompany()
        ? 'Você é o administrador de <b>' + esc(state.company?.name || 'uma empresa') + '</b>. Para excluir a sua conta, exclua a empresa antes (aba Empresa).'
        : 'Apaga a sua conta e o seu acesso. Tarefas abertas que você pediu são canceladas; as que você executaria voltam a ficar abertas para a equipe. Não dá para desfazer.',
      body: '', foot: when(!ownsCompany(), '<button class="danger" id="xa_open">Excluir minha conta</button>') },
  ]);
}

// ---------- Horário de trabalho e folgas (seções de Minha conta) ----------
function workHoursSection(p) {
  return { id: 'acc-jornada', nav: 'Horário', title: 'Horário de trabalho',
    desc: 'Sua jornada diária e o intervalo de almoço. A agenda só encaixa tarefas dentro dela.',
    body: '<div class="grid-2">' + timeField('p_s', 'Entrada', p.start) + timeField('p_e', 'Saída', p.end) + '</div>'
      + '<div class="grid-2 lunch-fields"' + when(p.noBreak, ' hidden') + '>' + timeField('p_bs', 'Almoço — início', p.bs) + timeField('p_be', 'Almoço — fim', p.be) + '</div>'
      + '<label class="check set-check"><input type="checkbox" id="p_nb"' + when(p.noBreak, ' checked') + '>'
      + '<span>Não tenho horário fixo de almoço<span class="muted">A agenda não reserva o almoço; use <b>Iniciar intervalo</b> na Agenda quando parar.</span></span></label>',
    foot: '<button class="primary" id="wh_go">Salvar horário</button>' };
}

/** Folga semanal, ausente hoje, ausência parcial e folgas pontuais. */
function timeOffSection(p) {
  const day = startOfDay(Date.now());
  const today = new Date(day).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
  const absent = isAbsentOn(p, day);
  const n = absent ? 0 : scheduledOnDay(day).length;
  const offs = (p.off || []).map((o, i) => ({ ...o, i })).filter((o) => !o.brk);
  return { id: 'acc-folgas', nav: 'Folgas e ausências', title: 'Folgas e ausências',
    desc: 'Dias e horários em que você não trabalha. As tarefas que caírem neles são reagendadas.',
    body: settingsGroup('Folga semanal', '<div class="chips">'
        + each(WEEKDAYS_SHORT, (d, i) => '<label class="chip check-chip"><input type="checkbox" class="wk" value="' + i + '"'
          + when((p.wk || []).includes(i), ' checked') + '>' + d + '</label>') + '</div>'
        + '<div class="set-actions"><button class="primary" id="wk_go">Salvar folga semanal</button></div>')
      + settingsGroup('Hoje e por algumas horas',
        settingsItem('<b>Ausente hoje</b>', absent
          ? 'Você está marcado como ausente hoje (' + esc(today) + '). Para desfazer, remova a folga "Ausente" abaixo.'
          : 'Vale só para hoje (' + esc(today) + '); ' + (n ? plural(n, 'tarefa agendada vai', 'tarefas agendadas vão') : 'as tarefas agendadas iriam')
            + ' para o dia seguinte.',
          when(!absent, '<button class="danger" id="ab_open">Marcar hoje como ausente</button>'))
        + settingsItem('<b>Ausência parcial</b>', 'Saída por algumas horas (médico, banco). As tarefas do período vão para depois, na mesma ordem.',
          '<button id="pa_open">Registrar</button>'))
      + settingsGroup('Folgas pontuais', '<div class="grid-3"><div><label for="o_s">De</label><input type="date" id="o_s"></div>'
        + '<div><label for="o_e">Até</label><input type="date" id="o_e"></div>'
        + '<div><label for="o_n">Motivo</label><input type="text" id="o_n" placeholder="Ex.: Férias"></div></div>'
        + '<div class="set-actions"><button class="primary" id="o_go">Adicionar folga</button></div>'
        + '<div class="set-list">' + (each(offs, (o) => settingsItem(
          '<b>' + (o.part ? 'Ausência parcial' : esc(o.note || 'Folga')) + '</b>',
          o.part ? fmtDay(o.s) + ' · ' + fmtTime(o.s) + '–' + fmtTime(o.e) + when(o.note, ' · ' + esc(o.note))
            : fmtDay(o.s) + (o.e - 1 > o.s + 86400000 ? ' a ' + fmtDay(o.e - 1) : ''),
          '<button class="small danger" data-rm="' + o.i + '">Remover</button>')) || settingsEmpty('Nenhuma folga registrada.')) + '</div>') };
}

/** Hora extra programada: a agenda passa a usar esse horário (e um dia de folga, se for o caso). */
function overtimeSection(p) {
  const now = Date.now();
  const list = (p.extra || []).map((x, i) => ({ ...x, i })).filter((x) => x.e > now);
  return { id: 'acc-extra', nav: 'Hora extra', title: 'Hora extra',
    desc: 'Vai trabalhar além do horário ou num dia de folga? Programe: a agenda usa esse tempo e o trabalhado fora do expediente fica registrado em cada tarefa.',
    body: '<div class="set-list">' + (each(list, (x) => settingsItem('<b>' + fmtDay(x.s) + ' · ' + fmtTime(x.s) + '–' + fmtTime(x.e) + '</b>',
      esc(x.note || ''), '<button class="small danger" data-herm="' + x.i + '">Remover</button>')) || settingsEmpty('Nenhuma hora extra programada.')) + '</div>',
    foot: '<button class="primary" id="he_open">Programar hora extra</button>' };
}

// ---------- Login / cadastro ----------
/** Cadastro feito: falta confirmar o e-mail pelo link enviado. */
function viewConfirmEmail() {
  return '<section class="auth">'
    + '<h1 class="brand-login">TASK MANAGER</h1>'
    + '<div class="auth-card">'
    + '<h2 class="auth-title">Confirme seu e-mail</h2>'
    + '<p class="auth-lead">Enviamos um link de confirmação para <b>' + esc(ui.pendingEmail) + '</b>.</p>'
    + '<p class="muted">Abra o e-mail e toque em <b>Confirmar e-mail</b>. Depois volte aqui e entre com seu e-mail '
    + '(ou nome de usuário) e senha. Não chegou? Veja a caixa de spam ou reenvie.</p>'
    + '<button class="primary btn-lg block" id="a_back">Já confirmei — entrar</button>'
    + '<button class="btn-lg block" id="a_resend">Reenviar e-mail</button>'
    + '</div></section>';
}

function viewLogin() {
  if (ui.authMode === 'check') return viewConfirmEmail();
  const signup = ui.authMode === 'up';
  return '<section class="auth">'
    + '<h1 class="brand-login">TASK MANAGER</h1>'
    + when(pendingInvite(), '<div class="auth-note"><b>Você recebeu um convite!</b>'
      + '<p class="muted mb-0">Crie sua conta (ou entre) e você já entra na empresa que te convidou.</p></div>')
    + '<div class="auth-card">'
    + '<h2 class="auth-title">' + (signup ? 'Criar conta' : 'Entrar') + '</h2>'
    + when(signup, '<label for="a_n">Nome</label><input type="text" id="a_n" autocomplete="name">'
      + '<label for="a_u">Nome de usuário</label><input type="text" id="a_u" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30" placeholder="ex.: ana.souza">')
    + '<label for="a_e">' + (signup ? 'E-mail' : 'E-mail ou nome de usuário') + '</label>'
    + '<input type="text" id="a_e" ' + (signup ? 'inputmode="email" autocomplete="email"' : 'autocomplete="username"') + ' autocapitalize="none" spellcheck="false">'
    + '<label for="a_p">Senha</label><input type="password" id="a_p" autocomplete="' + (signup ? 'new-password' : 'current-password') + '">'
    + when(signup && !pendingInvite(), '<p class="muted auth-hint">Depois do cadastro você escolhe a empresa (ou cadastra a sua).</p>')
    + '<label class="check auth-keep"><input type="checkbox" id="a_k">Manter conectado</label>'
    + '<p class="auth-error" id="a_m" role="alert">' + esc(ui.authMsg) + '</p>'
    + '<button class="primary btn-lg block" id="a_go">' + (signup ? 'Criar conta' : 'Entrar') + '</button>'
    + '<p class="auth-switch">' + (signup ? 'Já tem conta?' : 'Ainda não tem conta?')
    + ' <button class="link" id="a_mode">' + (signup ? 'Entrar' : 'Criar conta') + '</button></p>'
    + '</div></section>';
}
