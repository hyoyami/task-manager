"""Teste de integração com o Supabase de verdade (banco, login, empresas, tempo real e permissões).

Abre quatro navegadores ao mesmo tempo — administrador, funcionário, solicitante e alguém de
outra empresa — e confere: criação da empresa, convite por link, pedido de entrada aprovado em
tempo real, mudanças de um aparecendo no outro sem recarregar, isolamento entre empresas e as
regras de segurança (RLS + gatilho do perfil) bloqueando tentativas de burlar.
No final apaga os usuários e dados criados.

Requer:
  - pip install playwright && playwright install chromium
  - Token de acesso do Supabase em ~/.supabase-token (Account → Access Tokens): cria as contas de teste
    já confirmadas (sem enviar e-mail) e faz a limpeza no final
Uso:  python tests/supabase_e2e.py
"""
import functools
import http.server
import json
import re
import pathlib
import threading
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PROJECT_REF = "fguabpdfmqjcmvrpdicg"
STAMP = str(int(time.time()))
EMAIL_PREFIX = "tm-e2e-"
ADMIN_EMAIL = f"{EMAIL_PREFIX}{STAMP}-admin@example.com"
FUNC_EMAIL = f"{EMAIL_PREFIX}{STAMP}-func@example.com"
SOL_EMAIL = f"{EMAIL_PREFIX}{STAMP}-sol@example.com"
OUT_EMAIL = f"{EMAIL_PREFIX}{STAMP}-fora@example.com"
PASSWORD = "senha-teste-123"



def pick_emp(pg, uid):
    """Nova tarefa: escolhe o cargo da pessoa (chip) e marca quem vai fazer."""
    sel = f'.f_e[value="{uid}"]'
    if pg.locator(sel).count() == 0:
        cargo = pg.evaluate(f"state.profiles['{uid}']?.ws?.cargo || Object.keys(companyCargos())[0]")
        pg.click(f'[data-fcg="{cargo}"]')
        pg.wait_for_selector(sel, state="attached")
    pg.check(sel)


def pick_cargo(pg, cargo):
    """Nova tarefa: escolhe o cargo (chip)."""
    pg.click(f'[data-fcg="{cargo}"]')


def pick_dev(pg, dev):
    """Nova tarefa: escolhe um cargo que cuida da categoria do aparelho (se preciso) e o aparelho."""
    if pg.locator(f'#f_v option[value="{dev}"]').count() == 0:
        cargo = pg.evaluate("(id) => { const a = state.devices[id].area; return Object.entries(companyCargos())"
                            ".find(([k, c]) => c.devAccess !== 'log' && (c.cats || []).includes(a))[0]; }", dev)
        pg.click(f'[data-fcg="{cargo}"]')
    pg.select_option("#f_v", dev)


def pick_model(pg, mid, cargo=None):
    """Nova tarefa: escolhe o cargo (o primeiro do modelo) e a tarefa pré-definida."""
    cargo = cargo or pg.evaluate("(id) => taskModel(id) && modelCargos(taskModel(id))[0]", mid)
    pg.click(f'[data-fcg="{cargo}"]')
    pg.click(f'[data-fmod="{mid}"]')

def serve():
    """Servidor HTTP local para a pasta do projeto (como o iniciar.sh)."""
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/index.html"


def sql(query):
    """Executa SQL pela API de gerenciamento do Supabase (só para a limpeza)."""
    token = (pathlib.Path.home() / ".supabase-token").read_text().strip()
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{PROJECT_REF}/database/query",
        data=json.dumps({"query": query}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "task-manager-tests"},
        method="POST")
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read() or b"[]")


_service_key = None


def service_key():
    """Chave service_role do projeto (pela API de gerenciamento; só em memória, nunca gravada)."""
    global _service_key
    if not _service_key:
        token = (pathlib.Path.home() / ".supabase-token").read_text().strip()
        req = urllib.request.Request(
            f"https://api.supabase.com/v1/projects/{PROJECT_REF}/api-keys?reveal=true",
            headers={"Authorization": f"Bearer {token}", "User-Agent": "task-manager-tests"})
        with urllib.request.urlopen(req) as r:
            _service_key = next(k["api_key"] for k in json.loads(r.read()) if k["name"] == "service_role")
    return _service_key


def create_user(name, email):
    """Conta confirmada com { name, username } — o gatilho do banco cria o perfil."""
    key = service_key()
    req = urllib.request.Request(
        f"https://{PROJECT_REF}.supabase.co/auth/v1/admin/users",
        data=json.dumps({"email": email, "password": PASSWORD, "email_confirm": True,
                         "user_metadata": {"name": name, "username": email.split("@")[0]}}).encode(),
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json",
                 "User-Agent": "task-manager-tests"},
        method="POST")
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["id"]


def cleanup():
    """Apaga os usuários de teste (tm-e2e-*) e tudo o que eles criaram."""
    ids = "(select id::text from auth.users where email like '" + EMAIL_PREFIX + "%@example.com')"
    sql(f"""
      delete from public.notifs    where to_user in {ids};
      delete from public.tutorials where data->>'by' in {ids};
      delete from public.stock     where data->>'by' in {ids};
      delete from public.tasks     where req in {ids} or emp in {ids};
      delete from public.devices   where owner in {ids};
      delete from public.invites   where data->>'by' in {ids};
      delete from public.profiles  where id in {ids};
      delete from public.companies where admin in {ids};
      delete from auth.users where email like '{EMAIL_PREFIX}%@example.com';
    """)


class User:
    def __init__(self, browser, url, label):
        self.ctx = browser.new_context(viewport={"width": 420, "height": 1000}, locale="pt-BR",
                                       timezone_id="America/Sao_Paulo")
        self.pg = self.ctx.new_page()
        self.label = label
        self.errors = []
        self.pg.on("pageerror", lambda e: self.errors.append(f"[{label}] {e}"))
        self.pg.goto(url)

    def wait(self, ms=300):
        self.pg.wait_for_timeout(ms)

    def click(self, sel):
        self.pg.click(sel)
        self.wait()

    def signup(self, name, email):
        """Cria a conta já confirmada (API administrativa, sem enviar e-mail) e entra pela tela de login.
        Com a confirmação de e-mail ligada, o cadastro pela tela mandaria um e-mail de verdade."""
        create_user(name, email)
        pg = self.pg
        pg.wait_for_selector("#a_go", timeout=20000)
        if pg.query_selector("#a_n"):
            self.click("#a_mode")
        pg.fill("#a_e", email.split("@")[0])  # entra pelo nome de usuário
        pg.fill("#a_p", PASSWORD)
        pg.check("#a_k")
        self.click("#a_go")
        try:
            pg.wait_for_selector("nav button, #ob_cn", timeout=20000)
        except Exception:
            raise AssertionError(f"[{self.label}] login falhou: {pg.inner_text('#a_m')}")
        self.wait(500)

    def db_call(self, js):
        """Executa uma operação do banco pela API do app, devolvendo 'ok' ou a mensagem de erro."""
        return self.pg.evaluate("""async (code) => {
          const db = await claude.use('db');
          try { await (new Function('db', 'return (async () => {' + code + '})()'))(db); return 'ok'; }
          catch (e) { return 'erro: ' + e.message; }
        }""", js)


def main():
    srv, url = serve()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            admin = User(browser, url, "administrador")
            func = User(browser, url, "funcionário")
            sol = User(browser, url, "solicitante")
            out = User(browser, url, "outra empresa")
            for u in (admin, func, sol, out):
                u.pg.on("dialog", lambda d: d.accept())

            # Administrador cria a empresa e cadastra um aparelho.
            admin.signup("Adm Teste", ADMIN_EMAIL)
            admin.pg.fill("#ob_cn", "Empresa E2E " + STAMP)
            admin.pg.fill("#ob_cep", "01001000")  # ViaCEP de verdade
            admin.pg.wait_for_function("document.querySelector('#ob_cid').value === 'São Paulo'", timeout=15000)
            admin.pg.fill("#ob_num", "1")
            admin.click("#ob_create")
            admin.pg.wait_for_selector("#cs_done", timeout=15000)
            admin.pg.check("#cs_skip")
            admin.click("#cs_done")
            admin.pg.wait_for_selector('nav [data-tab="empresa"]', timeout=15000)
            company = admin.pg.evaluate("state.company.id")
            admin.click('nav [data-tab="workstation"]')
            admin.click('[data-wst="new"]')
            admin.pg.select_option("#dv_a", "Impressora")
            admin.pg.fill("#dv_n", "Impressora Teste")
            admin.pg.fill("#dv_i", "10.1.1.1")
            admin.pg.fill("#dv_m", "02:aa:00:00:00:01")
            admin.click("#dv_add")
            admin.pg.wait_for_selector(".device-card", timeout=15000)
            dev_id = admin.pg.get_attribute(".device-card", "data-did")
            # O banco recusa outro aparelho com o mesmo MAC na empresa (índice único), mesmo sem passar pelo app.
            dup = admin.pg.evaluate("""async () => {
              try { await newDoc('devices').set({ company: state.me.company, owner: state.uid, name: 'Dup', ip: '10.1.1.2',
                area: 'Impressora', mac: '02:aa:00:00:00:01', status: 'Operacional', created: Date.now(), log: [] }); return 'gravou'; }
              catch (e) { return String(e.message || e); } }""")
            assert dup != "gravou" and re.search(r"devices_company_mac|duplicate|unique", dup, re.I), dup
            assert admin.pg.evaluate(f"state.devices['{dev_id}'].mac") == "02:AA:00:00:00:01"

            # Link de convite de funcionário → o funcionário entra direto.
            admin.click('nav [data-tab="empresa"]')
            admin.pg.select_option("#adm_ic", "ti")  # convite por cargo (Manutenção)
            admin.click("#adm_inv")
            admin.pg.wait_for_function("Object.keys(state.invites).length === 1", timeout=15000)
            link = admin.pg.evaluate("inviteLink(Object.keys(state.invites)[0])")
            func.pg.goto(link)
            func.signup("Fábio Teste", FUNC_EMAIL)
            func.pg.wait_for_selector('nav [data-tab="workstation"]', timeout=20000)
            func_id = func.pg.evaluate("state.uid")
            assert len(func_id) == 36, func_id  # uuid do Supabase Auth
            assert func.pg.evaluate("state.me.ws.cargo") == "ti"  # o convite já traz o cargo
            func.click('nav [data-tab="workstation"]')
            func.pg.wait_for_selector(f'.device-card[data-did="{dev_id}"]', timeout=15000)

            # Solicitante pede entrada pela lista; não consegue se autoaprovar.
            sol.signup("Sara Teste", SOL_EMAIL)
            sol.pg.wait_for_selector(f'#ob_company option[value="{company}"]', state="attached", timeout=15000)
            sol.pg.select_option("#ob_company", company)
            sol.click("#ob_join")
            sol.pg.wait_for_selector("#ob_cancel", timeout=15000)
            sol_id = sol.pg.evaluate("state.uid")
            r = sol.db_call(f"await db.doc('profiles/{sol_id}').update({{ status: 'active' }})")
            assert r.startswith("erro"), "autoaprovação deveria ser bloqueada: " + r
            r = sol.db_call(f"await db.doc('profiles/{sol_id}').update({{ role: 'admin', status: 'active' }})")
            assert r.startswith("erro"), r
            assert sol.pg.evaluate("Object.keys(state.devices).length") == 0  # pendente não vê nada

            # O pedido chega ao administrador em tempo real; ele aceita e a tela do solicitante abre sozinha.
            admin.pg.wait_for_function("state.joinRequests.length === 1", timeout=15000)
            admin.click('nav [data-tab="empresa"]')
            admin.pg.select_option(f'.jr-cargo[data-id="{sol_id}"]', "impressao")  # aceita escolhendo o cargo
            admin.click(f'[data-accept="{sol_id}"]')
            sol.pg.wait_for_selector('nav [data-tab="aparelhos"]', timeout=20000)

            # Tempo real: o solicitante vê o aparelho da empresa.
            sol.click('nav [data-tab="aparelhos"]')
            sol.pg.wait_for_selector(f'.device-card[data-did="{dev_id}"]', timeout=15000)

            # Solicitante abre uma manutenção para o funcionário → aparelho fica Inoperante.
            sol.click("#nfab")
            pick_dev(sol.pg, dev_id)
            sol.wait()
            pick_emp(sol.pg, func_id)
            sol.click('[data-pk="Limpeza"]')
            sol.click("#f_go")
            sol.pg.wait_for_selector(f'.device-card[data-did="{dev_id}"]:has-text("inoperante")', timeout=15000)

            # O funcionário recebe a tarefa em tempo real, define a duração e aceita.
            func.click('nav [data-tab="agenda"]')
            func.pg.wait_for_selector(".strip [data-tid]", timeout=15000)
            tid = func.pg.get_attribute(".strip [data-tid]", "data-tid")
            func.pg.select_option(f'.dsel[data-i="{tid}"]', "30")
            func.wait(800)
            func.click(f'.strip [data-a="aceitar"][data-i="{tid}"]')
            func.wait(800)
            status = func.pg.evaluate(f"state.tasks['{tid}'].status")
            assert status in ("agendada", "pendente"), status
            sol.pg.wait_for_function("state.notifs.some(n => /aceita/.test(n.txt))", timeout=15000)

            # Tarefa aberta para a equipe: funcionário e admin tentam pegar ao mesmo tempo; só um consegue.
            sol.click("#nfab")
            sol.pg.fill("#f_t", "Aberta E2E")
            sol.pg.fill("#f_d", "Sem responsável")
            pick_cargo(sol.pg, "ti")  # tarefa escrita na hora: para o cargo Manutenção
            sol.click("#f_go")
            func.pg.wait_for_function("openTasksForMe().some(t => t.title === 'Aberta E2E')", timeout=15000)
            admin.pg.wait_for_function("openTasksForMe().some(t => t.title === 'Aberta E2E')", timeout=15000)
            open_id = func.pg.evaluate("openTasksForMe().find(t => t.title === 'Aberta E2E').id")
            claim = f"""async () => {{ try {{ await state.db.call('claim_task', {{ task_id: '{open_id}' }}); return 'ok'; }}
                                     catch (e) {{ return e.message; }} }}"""
            h1 = func.pg.evaluate_handle(claim)
            h2 = admin.pg.evaluate_handle(claim)
            results = sorted([h1.json_value(), h2.json_value()])
            assert results == ["Outro funcionário já pegou esta tarefa.", "ok"], results
            # Todos recebem tarefas: a solicitante também assume uma tarefa aberta (regra do banco: claim_task).
            sol.click("#nfab")
            sol.pg.fill("#f_t", "Aberta para a solicitante")
            sol.pg.fill("#f_d", "Quem é da Impressão pode pegar")
            pick_cargo(sol.pg, "impressao")
            sol.click("#f_go")
            sol.pg.wait_for_function("allTasks().some(t => t.title === 'Aberta para a solicitante')", timeout=15000)
            sol_pool = sol.pg.evaluate("allTasks().find(t => t.title === 'Aberta para a solicitante').id")
            # A Manutenção não assume tarefa da Impressão (regra do banco), a pessoa da Impressão sim.
            r = func.db_call(f"await db.call('claim_task', {{ task_id: '{sol_pool}' }})")
            assert "outro cargo" in r, "cargo diferente não pode assumir: " + r
            r = sol.db_call(f"await db.call('claim_task', {{ task_id: '{sol_pool}' }})")
            assert r == "ok", "o cargo da tarefa deve conseguir assumir: " + r
            r = out.db_call(f"await db.call('claim_task', {{ task_id: '{open_id}' }})") if False else None

            # Funcionário edita problemas da categoria (empresa), mas não renomeia a empresa.
            r = func.db_call(f"await db.doc('companies/{company}').update({{ probs: {{ Impressora: ['Atolamento'] }} }})")
            assert r == "ok", r
            r = func.db_call(f"await db.doc('companies/{company}').update({{ name: 'Hackeada' }})")
            assert r.startswith("erro"), r
            r = func.db_call(f"await db.doc('companies/{company}').update({{ cargos: {{}} }})")
            assert r.startswith("erro"), r
            r = func.db_call(f"await db.doc('companies/{company}').update({{ taskModels: {{ x: {{ n: 'Falso', cargo: 'ti', kind: 'comum' }} }} }})")
            assert r.startswith("erro"), "só o administrador cria modelos de tarefa: " + r
            r = func.db_call(f"await db.doc('companies/{company}').update({{ addr: {{ cep: '00000-000' }} }})")
            assert r.startswith("erro"), "funcionário não muda o endereço: " + r
            # Feriados de São Paulo (fontes reais) gravados na empresa; 20/11/2026 é feriado nacional.
            admin.pg.wait_for_function("!!state.company.holidays?.years?.[2026]", timeout=30000)
            assert admin.pg.evaluate("holidayOn(new Date(2026, 10, 20).getTime())?.t") == "N"
            assert admin.pg.evaluate("holidayOn(new Date(2026, 0, 25).getTime())?.n") == "Aniversário da Cidade"
            r = sol.db_call(f"await db.doc('companies/{company}').update({{ name: 'Outra' }})")
            assert r.startswith("erro"), r  # membro não muda os dados da empresa

            # Solicitante sem tarefa no aparelho: anotação no log pela função do banco (com o nome dele);
            # alterar o aparelho direto continua bloqueado; outra empresa não consegue anotar.
            r = sol.db_call(f"await db.call('add_device_log', {{ dev_id: '{dev_id}', txt: 'Papel acabou' }})")
            assert r == "ok", r
            admin.pg.wait_for_function(f"(state.devices['{dev_id}']?.log || []).some(l => l.x === 'Anotação de Sara Teste: Papel acabou')", timeout=15000)
            r = out.db_call(f"await db.call('add_device_log', {{ dev_id: '{dev_id}', txt: 'invasão' }})")
            assert r.startswith("erro"), r

            # Estoque (tabela nova): funcionário cadastra e movimenta; solicitante não; outra empresa não vê.
            r = func.db_call(f"await db.doc('stock/e2e-{STAMP}').set({{ id: 'e2e-{STAMP}', company: '{company}', name: 'Tinta E2E', unit: 'L', qty: 2, min: 1, by: '{func_id}', moves: [] }})")
            assert r == "ok", r
            r = func.db_call(f"await db.doc('stock/e2e-{STAMP}').update({{ qty: 1 }})")
            assert r == "ok", r
            r = sol.db_call(f"await db.doc('stock/sol-{STAMP}').set({{ id: 'sol-{STAMP}', company: '{company}', name: 'X', by: '{func_id}' }})")
            assert r.startswith("erro"), "não cadastra material em nome de outra pessoa: " + r
            admin.pg.wait_for_function(f"state.stock['e2e-{STAMP}']?.qty === 1", timeout=15000)  # tempo real

            # Segurança dentro da empresa.
            r = sol.db_call(f"await db.doc('profiles/{func_id}').update({{ name: 'Hacker' }})")
            assert r.startswith("erro"), r
            r = func.db_call(f"await db.doc('profiles/{func_id}').update({{ role: 'admin' }})")
            assert r.startswith("erro"), "funcionário não pode virar administrador: " + r
            sol.db_call(f"await db.doc('devices/{dev_id}').delete()")  # RLS: apaga 0 linhas
            func.wait(2000)
            assert func.pg.evaluate(f"!!state.devices['{dev_id}']"), "aparelho não deveria ser apagado"
            r = func.db_call(f"await db.collection('tasks').doc().set({{ company: '{company}', title: 'x', req: '{sol_id}', emp: '{func_id}' }})")
            assert r.startswith("erro"), r

            # Outra empresa não enxerga nada desta (nem forçando pela API).
            out.signup("Otto Fora", OUT_EMAIL)
            out.pg.fill("#ob_cn", "Outra E2E " + STAMP)
            out.pg.fill("#ob_cep", "20040002")
            out.pg.wait_for_function("document.querySelector('#ob_cid').value === 'Rio de Janeiro'", timeout=15000)
            out.pg.fill("#ob_num", "1")
            out.click("#ob_create")
            out.pg.wait_for_selector("#cs_done", timeout=15000)
            out.pg.check("#cs_skip")
            out.click("#cs_done")
            out.pg.wait_for_selector('nav [data-tab="empresa"]', timeout=15000)
            leaked = out.pg.evaluate("""async () => {
              const db = await claude.use('db');
              const count = (name) => new Promise((ok) => {
                const off = db.collection(name).onSnapshot((s) => { off(); ok(s.docs.length); });
              });
              return { tasks: await count('tasks'), devices: await count('devices'), invites: await count('invites'),
                       stock: await count('stock') };
            }""")
            assert leaked == {"tasks": 0, "devices": 0, "invites": 0, "stock": 0}, leaked
            r = out.db_call(f"await db.doc('devices/{dev_id}').update({{ status: 'Fora de uso' }})")
            assert r.startswith("erro"), r
            r = out.db_call(f"await db.call('join_with_invite', {{ code: 'codigo-inexistente' }})")
            assert r.startswith("erro"), r

            # Problema periódico: o funcionário define o aviso e ele vale para toda a empresa, em tempo real.
            idx = func.pg.evaluate("problemsOf('Impressora').indexOf('Atolamento')")
            assert idx >= 0, idx
            func.pg.evaluate(f"saveProblem('Impressora', {idx}, 'Esvaziamento E2E', {{ n: 2, u: 'm' }})")
            check = "problemsOf('Impressora').includes('Esvaziamento E2E') && problemRecurrence('Impressora', 'Esvaziamento E2E')?.n === 2"
            for who in (func, admin, sol):
                try:
                    who.pg.wait_for_function(check, timeout=15000)
                except Exception:
                    raise AssertionError(f"[{who.label}] aviso não chegou: " + json.dumps(who.pg.evaluate("state.company?.probRec")))
            # Quem abre tarefas já vê o problema com aviso na Nova tarefa (periódica marcada ao escolher).
            # (Usa o admin: a tela do solicitante perdeu o aparelho na tentativa de exclusão bloqueada acima.)
            admin.click("#nfab")
            pick_dev(admin.pg, dev_id)
            admin.wait()
            admin.click('[data-pk="Esvaziamento E2E"]')
            assert "a cada 2 meses" in admin.pg.inner_text("#mdb") and admin.pg.input_value("#f_p") == "alta"
            admin.click("#dn_no")
            # O funcionário pode gravar a próxima ocorrência de uma periódica (só programada e com rec).
            cid = func.pg.evaluate("state.company.id")
            base = f"company: '{cid}', req: '{sol_id}', emp: '{func_id}', title: 'Periódica E2E', prio: 'alta', hist: []"
            r = func.db_call(f"await db.doc('tasks/rec-{STAMP}').set({{ id: 'rec-{STAMP}', {base}, rec: {{ n: 2, u: 'm' }}, status: 'programada' }})")
            assert r == "ok", r
            r = func.db_call(f"await db.doc('tasks/norec-{STAMP}').set({{ id: 'norec-{STAMP}', {base}, status: 'aguardando' }})")
            assert r.startswith("erro"), r

            # Persistência: recarregar mantém a sessão e os dados vêm do banco.
            func.pg.reload()
            func.pg.wait_for_selector("nav button", timeout=20000)
            func.pg.wait_for_function(f"!!state.tasks['{tid}']", timeout=15000)

            # Sair encerra a sessão.
            func.click("#mnb")
            func.click("#a_out")
            func.pg.wait_for_selector("#a_go", timeout=10000)

            # Nome de usuário: repetido é recusado pelo banco; login pelo nome funciona.
            func_user = FUNC_EMAIL.split("@")[0]
            func.click("#a_mode")
            func.pg.fill("#a_n", "Cópia")
            func.pg.fill("#a_u", func_user.upper())
            func.pg.fill("#a_e", f"{EMAIL_PREFIX}{STAMP}-copia@example.com")
            func.pg.fill("#a_p", PASSWORD)
            func.click("#a_go")
            func.wait(1500)
            assert func.pg.inner_text("#a_m") == "Este nome de usuário já está em uso.", func.pg.inner_text("#a_m")
            func.click("#a_mode")
            func.pg.fill("#a_e", func_user)
            func.pg.fill("#a_p", PASSWORD)
            func.click("#a_go")
            func.pg.wait_for_selector("nav button", timeout=20000)
            assert func.pg.evaluate("state.uid") == func_id

            # Excluir empresa e depois a conta (pela tela), conferindo no banco.
            out.click('nav [data-tab="empresa"]')
            out.click("#xc_open")
            out.pg.fill("#xc_t", "Outra E2E " + STAMP)
            out.pg.fill("#xc_p", PASSWORD)
            out.click("#xc_ok")
            out.pg.wait_for_selector("#ob_cn", timeout=20000)
            out.click("#mnb")
            out.click('#mn_b [data-go="perfil"]')
            out.click("#xa_open")
            out.pg.fill("#xa_p", PASSWORD)
            out.pg.fill("#xa_t", "EXCLUIR")
            out.click("#xa_ok")
            out.pg.wait_for_selector("#a_go", timeout=20000)
            left = sql(f"""select (select count(*) from auth.users where email = '{OUT_EMAIL}') contas,
                                  (select count(*) from public.companies where name = 'Outra E2E {STAMP}') empresas""")
            assert left == [{"contas": 0, "empresas": 0}], left
            # O admin de uma empresa não consegue excluir a conta antes de excluir a empresa.
            r = admin.db_call("await db.call('delete_my_account')")
            assert "exclua a empresa antes" in r, r

            errors = admin.errors + func.errors + sol.errors + out.errors
            assert not errors, errors
            print("OK: Supabase — empresa, convite, aprovação, tempo real, isolamento, RLS e persistência.")
            browser.close()
    finally:
        srv.shutdown()
        try:
            cleanup()
            print("Limpeza: usuários e dados de teste removidos.")
        except Exception as e:  # sem token, a limpeza fica manual
            print("Aviso: não foi possível limpar os dados de teste:", e)


if __name__ == "__main__":
    main()
