(() => {
  const rail = document.getElementById('showcaseRail');
  if (!rail) return;
  const cards = [...rail.querySelectorAll('.showcase-card')];
  const prev = document.getElementById('showcasePrev');
  const next = document.getElementById('showcaseNext');
  const count = document.getElementById('showcaseCount');
  let current = 0;
  let expanded = null;
  let backdrop = null;
  let pending = false;
  let previousOverflow = '';

  function update() {
    if (expanded) return;
    const left = rail.getBoundingClientRect().left;
    const distances = cards.map(card => Math.abs(card.getBoundingClientRect().left - left));
    current = distances.indexOf(Math.min(...distances));
    if (rail.scrollLeft >= rail.scrollWidth - rail.clientWidth - 3) current = cards.length - 1;
    if (rail.scrollLeft <= 3) current = 0;
    count.textContent = 'Project ' + (current + 1) + ' of ' + cards.length;
    prev.disabled = current === 0;
    next.disabled = current === cards.length - 1;
  }

  function go(index) {
    const card = cards[Math.max(0, Math.min(index, cards.length - 1))];
    const left = rail.scrollLeft + card.getBoundingClientRect().left - rail.getBoundingClientRect().left - 2;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollTo({ left, behavior: reduced ? 'auto' : 'smooth' });
  }

  prev.addEventListener('click', () => go(current - 1));
  next.addEventListener('click', () => go(current + 1));
  rail.addEventListener('scroll', () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { update(); pending = false; });
  }, { passive: true });
  window.addEventListener('resize', update);
  rail.addEventListener('keydown', event => {
    if (event.target !== rail || expanded) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      go(current + (event.key === 'ArrowRight' ? 1 : -1));
    }
  });

  function closeExpanded() {
    if (!expanded) return;
    const button = expanded.querySelector('.window-expand');
    expanded.classList.remove('is-expanded');
    expanded.removeAttribute('role');
    expanded.removeAttribute('aria-modal');
    expanded.removeAttribute('aria-label');
    button.textContent = 'Expand ↗';
    button.setAttribute('aria-label', 'Expand ' + expanded.dataset.name);
    backdrop.remove();
    document.body.style.overflow = previousOverflow;
    expanded = null;
    button.focus();
    update();
  }

  cards.forEach(card => {
    const start = card.querySelector('.demo-start');
    if (start) {
      const launchDemo = () => {
        const surface = card.querySelector('.demo-surface');
        if (surface.querySelector('iframe')) return;
        const frame = document.createElement('iframe');
        frame.title = card.dataset.name + ' live demo';
        frame.loading = 'eager';
        frame.src = card.dataset.demo;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        surface.querySelector('.demo-placeholder').hidden = true;
        surface.appendChild(frame);
        const note = document.createElement('p');
        note.className = 'window-note';
        note.textContent = 'If the app does not appear, use the link below to open it in a new tab.';
        const actions = card.querySelector('.showcase-actions');
        actions.after(note);
        const stop = document.createElement('button');
        stop.type = 'button';
        stop.className = 'showcase-action';
        stop.textContent = 'Close demo';
        actions.appendChild(stop);
        stop.addEventListener('click', () => {
          frame.remove();
          note.remove();
          stop.remove();
          surface.querySelector('.demo-placeholder').hidden = false;
          start.textContent = 'Reopen demo';
          start.focus();
        });
      };
      start.addEventListener('click', launchDemo);
      launchDemo();
    }
    const expand = card.querySelector('.window-expand');
    if (!expand) return;
    expand.addEventListener('click', () => {
      if (expanded === card) { closeExpanded(); return; }
      if (expanded) closeExpanded();
      expanded = card;
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      backdrop = document.createElement('div');
      backdrop.className = 'showcase-backdrop';
      backdrop.addEventListener('click', closeExpanded);
      document.body.appendChild(backdrop);
      card.classList.add('is-expanded');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.setAttribute('aria-label', card.dataset.name);
      expand.textContent = 'Close ✕';
      expand.setAttribute('aria-label', 'Close expanded ' + card.dataset.name);
      expand.focus();
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && expanded) closeExpanded();
  });
  update();
})();
