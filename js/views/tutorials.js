/* ==========================================================================
   Tutoriais (Menu ☰ → Tutoriais): lista por categoria/problema.
   O passo a passo abre em modal (ver views/modals.js → openTutorial).
   ========================================================================== */
'use strict';

function viewTutorials() {
  const slug = (cat) => 'tut-' + String(cat).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-');
  return settingsPage('Tutoriais', 'Passo a passo, com fotos, de como resolver cada problema de manutenção. Toque em um problema para abrir.',
    allCategories().map((cat) => {
      const problems = allProblems(cat);
      const done = problems.filter((prob) => tutorialSteps(cat, prob).length).length;
      return { id: slug(cat), nav: cat, title: esc(cat),
        desc: problems.length ? done + ' de ' + plural(problems.length, 'problema tem', 'problemas têm') + ' tutorial.' : '',
        body: '<div class="set-list">' + (each(problems, (prob) => {
          const n = tutorialSteps(cat, prob).length;
          return '<button class="set-item set-link" data-tut="' + esc(cat + '||' + prob) + '"><span class="set-item-main"><b>' + esc(prob) + '</b></span>'
            + '<span class="set-item-actions">' + (n ? tag(plural(n, 'passo', 'passos')) : '<span class="muted">Sem tutorial ainda</span>') + '</span></button>';
        }) || settingsEmpty('Nenhum problema cadastrado nesta categoria.')) + '</div>' };
    }));
}
