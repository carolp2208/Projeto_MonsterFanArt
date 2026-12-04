/* ==========================================================================
   MONSTER FANART HUB — APP.JS
   Gestão das páginas Criar (criar.html) e Galeria (galeria.html)
   Ligado ao Supabase (https://ofclomnbwzzyfqgsqhgv.supabase.co) com fallback local
   ========================================================================== */

(function () {
  // Configuração do Supabase (cola a tua chave anon / publishable abaixo)
  const SUPABASE_URL = 'https://ofclomnbwzzyfqgsqhgv.supabase.co';
  const SUPABASE_ANON_KEY = 'COLA_AQUI_A_TUA_ANON_KEY';

  const STORAGE_ENTRIES_KEY = 'monster_fanart_entries_v2';
  const STORAGE_VOTES_KEY = 'monster_fanart_voted_ids_v2';
  const STORAGE_OWN_IDS_KEY = 'monster_fanart_own_ids_v2';

  let entries = loadLocalEntries();
  let votedIds = loadIdList(STORAGE_VOTES_KEY);
  let ownIds = loadIdList(STORAGE_OWN_IDS_KEY);
  let uploadedImageBase64 = '';
  let activeModalEntryId = null;
  let pendingDeleteId = null;
  let pendingDeleteTimer = null;
  let isVotingInProgress = false;

  const pageType = document.body.getAttribute('data-page');

  /* --------------------------------------------------------------------------
     CAMADA DE COMUNICAÇÃO COM O SUPABASE
     -------------------------------------------------------------------------- */
  function isSupabaseConfigured() {
    return (
      Boolean(SUPABASE_URL) &&
      Boolean(SUPABASE_ANON_KEY) &&
      SUPABASE_ANON_KEY !== 'COLA_AQUI_A_TUA_ANON_KEY'
    );
  }

  function getSupabaseHeaders() {
    return {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    };
  }

  function mapRowToEntry(row) {
    return {
      id: row.id,
      canId: row.can_id,
      name: row.name,
      title: row.title || 'Conceito Original',
      author: row.author,
      powers: row.powers,
      quote: row.quote || '',
      lore: row.lore,
      imageData: row.image_data,
      votes: Number(row.votes) || 0,
      createdAt: Number(row.created_at) || Date.now()
    };
  }

  async function fetchEntriesFromSupabase() {
    if (!isSupabaseConfigured()) return null;

    const response = await fetch(
      `${SUPABASE_URL}/rest/v1/fanarts?select=*&order=votes.desc,created_at.desc`,
      { headers: getSupabaseHeaders() }
    );

    if (!response.ok) {
      throw new Error(`Erro HTTP ${response.status} ao carregar fanarts`);
    }

    const rows = await response.json();
    return Array.isArray(rows) ? rows.map(mapRowToEntry) : [];
  }

  async function insertEntryInSupabase(entry) {
    if (!isSupabaseConfigured()) return true;

    const response = await fetch(`${SUPABASE_URL}/rest/v1/fanarts`, {
      method: 'POST',
      headers: getSupabaseHeaders(),
      body: JSON.stringify([
        {
          id: entry.id,
          can_id: entry.canId,
          name: entry.name,
          title: entry.title,
          author: entry.author,
          powers: entry.powers,
          quote: entry.quote,
          lore: entry.lore,
          image_data: entry.imageData,
          votes: entry.votes,
          created_at: entry.createdAt
        }
      ])
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Falha ao gravar no Supabase: ${errText}`);
    }

    return true;
  }

  async function incrementVoteInSupabase(entryId) {
    if (!isSupabaseConfigured()) return null;

    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_fanart_votes`, {
      method: 'POST',
      headers: getSupabaseHeaders(),
      body: JSON.stringify({ target_id: entryId })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Falha ao registar voto no Supabase: ${errText}`);
    }

    const updatedVotes = await response.json();
    return typeof updatedVotes === 'number' ? updatedVotes : null;
  }

  async function deleteEntryInSupabase(entryId) {
    if (!isSupabaseConfigured()) return true;

    const response = await fetch(
      `${SUPABASE_URL}/rest/v1/fanarts?id=eq.${encodeURIComponent(entryId)}`,
      {
        method: 'DELETE',
        headers: getSupabaseHeaders()
      }
    );

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Falha ao eliminar no Supabase: ${errText}`);
    }

    return true;
  }

  /* --------------------------------------------------------------------------
     UTILITÁRIOS DE LATAS, PROPRIEDADE E ARMAZENAMENTO LOCAL
     -------------------------------------------------------------------------- */
  function getCanById(id) {
    return MONSTER_CANS.find((c) => c.id === id) || MONSTER_CANS[0];
  }

  function isOwnEntry(id) {
    return ownIds.includes(id);
  }

  function loadLocalEntries() {
    try {
      const raw = localStorage.getItem(STORAGE_ENTRIES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveLocalEntries() {
    try {
      localStorage.setItem(STORAGE_ENTRIES_KEY, JSON.stringify(entries));
      return true;
    } catch {
      return false;
    }
  }

  function loadIdList(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || '[]');
    } catch {
      return [];
    }
  }

  function saveIdList(key, list) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch {
      // Ignora erro de quota caso ocorra
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function resetPendingDelete() {
    clearTimeout(pendingDeleteTimer);
    pendingDeleteId = null;
  }

  async function requestOrConfirmDelete(entryId, onStatusChangeCallback) {
    if (!isOwnEntry(entryId)) return;

    if (pendingDeleteId !== entryId) {
      pendingDeleteId = entryId;
      clearTimeout(pendingDeleteTimer);
      pendingDeleteTimer = setTimeout(() => {
        pendingDeleteId = null;
        if (typeof onStatusChangeCallback === 'function') onStatusChangeCallback(false);
      }, 3500);
      if (typeof onStatusChangeCallback === 'function') onStatusChangeCallback(false);
      return;
    }

    // Confirmado: eliminar no Supabase e localmente
    resetPendingDelete();

    try {
      await deleteEntryInSupabase(entryId);
    } catch (err) {
      console.error(err);
      alert('Não foi possível eliminar a fanart no servidor. Verifica a ligação e tenta novamente.');
      if (typeof onStatusChangeCallback === 'function') onStatusChangeCallback(false);
      return;
    }

    entries = entries.filter((item) => item.id !== entryId);
    ownIds = ownIds.filter((id) => id !== entryId);
    votedIds = votedIds.filter((id) => id !== entryId);

    saveLocalEntries();
    saveIdList(STORAGE_OWN_IDS_KEY, ownIds);
    saveIdList(STORAGE_VOTES_KEY, votedIds);

    if (typeof onStatusChangeCallback === 'function') {
      onStatusChangeCallback(true);
    }
  }

  /* --------------------------------------------------------------------------
     INICIALIZAÇÃO ASSÍNCRONA (SINCRONIZA COM SUPABASE ANTES DE RENDERIZAR)
     -------------------------------------------------------------------------- */
  async function bootstrapApp() {
    if (!isSupabaseConfigured()) {
      console.warn(
        '[Monster FanArt Hub] SUPABASE_ANON_KEY ainda não configurada em app.js. A usar armazenamento local.'
      );
    } else {
      try {
        const remoteEntries = await fetchEntriesFromSupabase();
        if (remoteEntries) {
          entries = remoteEntries;
          saveLocalEntries();
        }
      } catch (err) {
        console.warn('[Monster FanArt Hub] Não foi possível sincronizar com o Supabase; a usar cache local.', err);
      }
    }

    if (pageType === 'create') {
      initCreatePage();
    } else if (pageType === 'gallery') {
      initGalleryPage();
    }
  }

  /* ==========================================================================
     1. LÓGICA DA PÁGINA DE CRIAÇÃO (criar.html)
     ========================================================================== */
  function initCreatePage() {
    const fanartForm = document.getElementById('fanart-form');
    const submitBtn = fanartForm ? fanartForm.querySelector('button[type="submit"]') : null;
    const dropzone = document.getElementById('dropzone');
    const artInput = document.getElementById('art-input');
    const artPreview = document.getElementById('art-preview');
    const dropzonePlaceholder = document.getElementById('dropzone-placeholder');

    const canWrapper = document.getElementById('can-select-wrapper');
    const canHiddenInput = document.getElementById('can-select');
    const canSearchInput = document.getElementById('can-search-input');
    const canToggleBtn = document.getElementById('can-select-toggle');
    const canDropdown = document.getElementById('can-dropdown');

    const myUploadsGrid = document.getElementById('my-uploads-grid');
    const createMyCount = document.getElementById('create-my-count');

    let selectedCan = MONSTER_CANS[0];

    function renderMyUploadsOnCreate() {
      if (!myUploadsGrid || !createMyCount) return;
      const myEntries = entries.filter((item) => isOwnEntry(item.id));
      createMyCount.textContent = myEntries.length;

      if (myEntries.length === 0) {
        myUploadsGrid.innerHTML = `
          <div class="empty-state">
            <p>Ainda não fizeste upload de nenhuma fanart neste navegador.</p>
          </div>
        `;
        return;
      }

      myUploadsGrid.innerHTML = myEntries
        .map((item) => {
          const can = getCanById(item.canId);
          const isConfirming = pendingDeleteId === item.id;

          return `
            <article class="tcg-card" style="--can-accent: ${can.color}">
              <div class="tcg-card-media" data-open-mine="${escapeHtml(item.id)}">
                <span class="card-can-pill">${escapeHtml(can.name)}</span>
                <span class="card-own-badge">TUA FANART</span>
                <img src="${item.imageData}" alt="${escapeHtml(item.name)}" loading="lazy" />
              </div>

              <div class="tcg-card-body">
                <h3 class="tcg-card-name">${escapeHtml(item.name)}</h3>
                <p class="tcg-card-title">${escapeHtml(item.title)}</p>
                <p class="tcg-card-author">Criador: ${escapeHtml(item.author)}</p>

                <div class="tcg-card-footer">
                  <span class="vote-counter">▲ ${item.votes} votos</span>
                  <button
                    type="button"
                    class="btn-danger ${isConfirming ? 'confirming' : ''}"
                    data-delete-own="${escapeHtml(item.id)}"
                  >
                    ${isConfirming ? 'Confirmar?' : 'Eliminar'}
                  </button>
                </div>
              </div>
            </article>
          `;
        })
        .join('');
    }

    if (myUploadsGrid) {
      myUploadsGrid.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-delete-own]');
        if (delBtn) {
          e.stopPropagation();
          requestOrConfirmDelete(delBtn.getAttribute('data-delete-own'), () => {
            renderMyUploadsOnCreate();
          });
          return;
        }

        const mediaBox = e.target.closest('[data-open-mine]');
        if (mediaBox) {
          window.location.href = 'galeria.html?filtro=minhas';
        }
      });
    }

    function applySelectedCan(can) {
      if (!can) return;
      selectedCan = can;
      canHiddenInput.value = can.id;
      canSearchInput.value = can.name;
      canWrapper.style.setProperty('--selected-can-color', can.color);
    }

    function openCanDropdown(filterQuery) {
      canWrapper.classList.add('open');
      canSearchInput.setAttribute('aria-expanded', 'true');
      canDropdown.classList.remove('hidden');
      renderCanDropdown(filterQuery);
    }

    function closeCanDropdown() {
      canWrapper.classList.remove('open');
      canSearchInput.setAttribute('aria-expanded', 'false');
      canDropdown.classList.add('hidden');
      if (selectedCan) {
        canSearchInput.value = selectedCan.name;
      }
    }

    function renderCanDropdown(query) {
      const normalized = (query || '').trim().toLowerCase();
      canDropdown.innerHTML = '';

      const filtered = MONSTER_CANS.filter(
        (can) =>
          can.name.toLowerCase().includes(normalized) ||
          can.series.toLowerCase().includes(normalized)
      );

      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'can-dropdown-empty';
        empty.textContent = 'Nenhuma lata encontrada...';
        canDropdown.appendChild(empty);
        return;
      }

      const grouped = {};
      filtered.forEach((can) => {
        if (!grouped[can.series]) grouped[can.series] = [];
        grouped[can.series].push(can);
      });

      Object.keys(grouped).forEach((series) => {
        const groupLabel = document.createElement('div');
        groupLabel.className = 'can-group-label';
        groupLabel.textContent = series;
        canDropdown.appendChild(groupLabel);

        grouped[series].forEach((can) => {
          const optBtn = document.createElement('button');
          optBtn.type = 'button';
          optBtn.className = 'can-option' + (selectedCan && selectedCan.id === can.id ? ' active' : '');
          optBtn.setAttribute('role', 'option');
          optBtn.setAttribute('aria-selected', selectedCan && selectedCan.id === can.id ? 'true' : 'false');
          optBtn.style.setProperty('--opt-color', can.color);

          optBtn.innerHTML = `
            <span class="can-option-dot"></span>
            <span class="can-option-name">${escapeHtml(can.name)}</span>
          `;

          optBtn.addEventListener('click', () => {
            applySelectedCan(can);
            closeCanDropdown();
          });

          canDropdown.appendChild(optBtn);
        });
      });
    }

    applySelectedCan(MONSTER_CANS[0]);

    canSearchInput.addEventListener('focus', () => {
      canSearchInput.select();
      openCanDropdown('');
    });

    canSearchInput.addEventListener('input', (e) => {
      openCanDropdown(e.target.value);
    });

    canToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (canWrapper.classList.contains('open')) {
        closeCanDropdown();
      } else {
        canSearchInput.focus();
      }
    });

    document.addEventListener('click', (e) => {
      if (!canWrapper.contains(e.target)) {
        closeCanDropdown();
      }
    });

    canSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeCanDropdown();
        canSearchInput.blur();
      }
    });

    function handleImageFile(file) {
      if (!file || !file.type.startsWith('image/')) {
        alert('Seleciona um ficheiro de imagem válido (PNG, JPG ou WEBP).');
        return;
      }

      const reader = new FileReader();
      reader.onload = function (event) {
        const img = new Image();
        img.onload = function () {
          const maxWidth = 720;
          const scale = Math.min(1, maxWidth / img.width);
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);

          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          uploadedImageBase64 = canvas.toDataURL('image/jpeg', 0.84);
          artPreview.src = uploadedImageBase64;
          artPreview.classList.remove('hidden');
          dropzonePlaceholder.classList.add('hidden');
        };
        img.onerror = function () {
          alert('Não foi possível ler esta imagem. Tenta outro ficheiro.');
        };
        img.src = event.target.result;
      };
      reader.readAsDataURL(file);
    }

    artInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        handleImageFile(e.target.files[0]);
      }
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleImageFile(e.dataTransfer.files[0]);
      }
    });

    fanartForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      if (!uploadedImageBase64) {
        alert('Por favor, faz upload da imagem da tua fanart antes de publicar.');
        return;
      }

      const canId = canHiddenInput.value;
      if (!canId) {
        alert('Seleciona uma lata oficial da Monster.');
        return;
      }

      const newId = 'entry-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      const newEntry = {
        id: newId,
        canId,
        name: document.getElementById('char-name').value.trim(),
        title: document.getElementById('char-title').value.trim() || 'Conceito Original',
        author: document.getElementById('char-author').value.trim(),
        powers: document.getElementById('char-powers').value.trim(),
        quote: document.getElementById('char-quote').value.trim(),
        lore: document.getElementById('char-lore').value.trim(),
        imageData: uploadedImageBase64,
        votes: 0,
        createdAt: Date.now()
      };

      const originalBtnText = submitBtn ? submitBtn.textContent : 'Publicar na Galeria';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'A publicar...';
      }

      try {
        await insertEntryInSupabase(newEntry);

        entries.unshift(newEntry);
        ownIds.unshift(newId);

        saveLocalEntries();
        saveIdList(STORAGE_OWN_IDS_KEY, ownIds);

        window.location.href = 'galeria.html';
      } catch (err) {
        console.error(err);
        alert('Ocorreu um erro ao publicar a fanart. Verifica a ligação ao Supabase e tenta novamente.');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalBtnText;
        }
      }
    });

    renderMyUploadsOnCreate();
  }

  /* ==========================================================================
     2. LÓGICA DA PÁGINA DA GALERIA (galeria.html)
     ========================================================================== */
  function initGalleryPage() {
    const filterSeries = document.getElementById('filter-series');
    const filterCan = document.getElementById('filter-can');
    const sortBy = document.getElementById('sort-by');
    const winnerShowcase = document.getElementById('winner-showcase');
    const galleryGrid = document.getElementById('gallery-grid');
    const galleryCount = document.getElementById('gallery-count');
    const myFanartsCount = document.getElementById('my-fanarts-count');
    const tabAllFanarts = document.getElementById('tab-all-fanarts');
    const tabMyFanarts = document.getElementById('tab-my-fanarts');

    const inspectModal = document.getElementById('inspect-modal');
    const modalCard = document.getElementById('modal-card');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const modalVoteBtn = document.getElementById('modal-vote-btn');
    const modalDeleteBtn = document.getElementById('modal-delete-btn');
    const modalOwnBadge = document.getElementById('modal-own-badge');

    const params = new URLSearchParams(window.location.search);
    let ownerFilter = params.get('filtro') === 'minhas' ? 'MINE' : 'ALL';

    function syncOwnerTabs() {
      const isMine = ownerFilter === 'MINE';
      tabAllFanarts.classList.toggle('active', !isMine);
      tabAllFanarts.setAttribute('aria-selected', String(!isMine));
      tabMyFanarts.classList.toggle('active', isMine);
      tabMyFanarts.setAttribute('aria-selected', String(isMine));
    }

    tabAllFanarts.addEventListener('click', () => {
      resetPendingDelete();
      ownerFilter = 'ALL';
      syncOwnerTabs();
      renderGallery();
    });

    tabMyFanarts.addEventListener('click', () => {
      resetPendingDelete();
      ownerFilter = 'MINE';
      syncOwnerTabs();
      renderGallery();
    });

    const seriesList = [...new Set(MONSTER_CANS.map((c) => c.series))];
    seriesList.forEach((series) => {
      const opt = document.createElement('option');
      opt.value = series;
      opt.textContent = series;
      filterSeries.appendChild(opt);
    });

    MONSTER_CANS.forEach((can) => {
      const opt = document.createElement('option');
      opt.value = can.id;
      opt.textContent = can.name;
      filterCan.appendChild(opt);
    });

    function getTopThree() {
      if (entries.length === 0) return [];
      return [...entries]
        .sort((a, b) => {
          if (b.votes !== a.votes) return b.votes - a.votes;
          return b.createdAt - a.createdAt;
        })
        .slice(0, 3);
    }

    async function voteForEntry(entryId) {
      if (votedIds.includes(entryId) || isVotingInProgress) return;
      const target = entries.find((item) => item.id === entryId);
      if (!target) return;

      isVotingInProgress = true;

      try {
        const remoteVotes = await incrementVoteInSupabase(entryId);
        target.votes = remoteVotes !== null ? remoteVotes : target.votes + 1;
        votedIds.push(entryId);

        saveLocalEntries();
        saveIdList(STORAGE_VOTES_KEY, votedIds);
        renderAll();

        if (activeModalEntryId === entryId) {
          openInspectModal(entryId);
        }
      } catch (err) {
        console.error(err);
        alert('Não foi possível registar o voto agora. Tenta novamente dentro de instantes.');
      } finally {
        isVotingInProgress = false;
      }
    }

    function renderPodium() {
      const topThree = getTopThree();

      if (topThree.length === 0) {
        winnerShowcase.classList.add('is-empty');
        winnerShowcase.innerHTML = `
          <div style="text-align: center; padding: 1.5rem 0.5rem;">
            <p style="color: var(--text-muted); margin-bottom: 1rem;">
              O pódio ainda está vazio. Submete a primeira fanart para inaugurar o Hall of Fame!
            </p>
            <a href="criar.html" class="btn-primary" style="text-decoration: none; display: inline-block;">
              + Submeter Primeira Fanart
            </a>
          </div>
        `;
        return;
      }

      winnerShowcase.classList.remove('is-empty');

      const ranks = [
        { pos: 1, label: '★ 1.º LUGAR', cls: 'rank-1' },
        { pos: 2, label: '2.º LUGAR', cls: 'rank-2' },
        { pos: 3, label: '3.º LUGAR', cls: 'rank-3' }
      ];

      winnerShowcase.innerHTML = ranks
        .map((rankInfo, idx) => {
          const item = topThree[idx];

          if (!item) {
            return `
              <article class="podium-card ${rankInfo.cls} podium-vacant">
                <div class="podium-rank-header">
                  <span class="podium-rank-badge">${rankInfo.label}</span>
                  <span class="podium-votes-pill">— votos</span>
                </div>
                <div class="podium-vacant-body">
                  <p>Lugar disponível no pódio</p>
                  <a href="criar.html" class="btn-ghost" style="text-decoration: none; font-size: 0.8rem;">+ Concorrer</a>
                </div>
              </article>
            `;
          }

          const can = getCanById(item.canId);
          const hasVoted = votedIds.includes(item.id);
          const mine = isOwnEntry(item.id);

          return `
            <article class="podium-card ${rankInfo.cls}" style="--can-accent: ${can.color}">
              <div class="podium-rank-header">
                <span class="podium-rank-badge">${rankInfo.label}</span>
                <span class="podium-votes-pill">▲ ${item.votes} ${item.votes === 1 ? 'voto' : 'votos'}</span>
              </div>

              <div class="podium-art-box" data-inspect="${escapeHtml(item.id)}">
                ${mine ? '<span class="own-tag-pill">TUA FANART</span>' : ''}
                <img src="${item.imageData}" alt="${escapeHtml(item.name)}" />
                <span class="podium-can-badge">
                  <span class="winner-can-dot" style="background:${can.color}"></span>
                  ${escapeHtml(can.name)}
                </span>
              </div>

              <div class="podium-body">
                <h3 data-inspect="${escapeHtml(item.id)}">${escapeHtml(item.name)}</h3>
                <p class="podium-subtitle">${escapeHtml(item.title)}</p>
                <p class="podium-author">Por <strong>${escapeHtml(item.author)}</strong></p>

                <div class="podium-actions">
                  <button
                    type="button"
                    class="btn-vote ${hasVoted ? 'voted' : ''}"
                    data-vote="${escapeHtml(item.id)}"
                    ${hasVoted ? 'disabled' : ''}
                  >
                    ${hasVoted ? '✓ Votado' : '▲ Votar'}
                  </button>
                  <button type="button" class="btn-ghost btn-sm" data-inspect="${escapeHtml(item.id)}">
                    Ficha
                  </button>
                </div>
              </div>
            </article>
          `;
        })
        .join('');
    }

    function renderGallery() {
      const selectedSeries = filterSeries.value;
      const selectedCan = filterCan.value;
      const order = sortBy.value;
      const topThree = getTopThree();

      const totalMine = entries.filter((item) => isOwnEntry(item.id)).length;
      galleryCount.textContent = entries.length;
      if (myFanartsCount) myFanartsCount.textContent = totalMine;

      let list = [...entries];

      if (ownerFilter === 'MINE') {
        list = list.filter((item) => isOwnEntry(item.id));
      }

      if (selectedSeries !== 'ALL') {
        list = list.filter((item) => getCanById(item.canId).series === selectedSeries);
      }

      if (selectedCan !== 'ALL') {
        list = list.filter((item) => item.canId === selectedCan);
      }

      list.sort((a, b) => {
        if (order === 'recent') return b.createdAt - a.createdAt;
        if (b.votes !== a.votes) return b.votes - a.votes;
        return b.createdAt - a.createdAt;
      });

      if (list.length === 0) {
        let emptyMessage = 'Nenhuma fanart encontrada com os filtros selecionados.';
        if (ownerFilter === 'MINE' && totalMine === 0) {
          emptyMessage = 'Ainda não fizeste upload de nenhuma fanart.';
        } else if (entries.length === 0) {
          emptyMessage = 'A galeria está vazia. Ainda ninguém submeteu uma fanart.';
        }

        galleryGrid.innerHTML = `
          <div class="empty-state">
            <p style="margin-bottom: 1rem;">${emptyMessage}</p>
            ${
              entries.length === 0 || (ownerFilter === 'MINE' && totalMine === 0)
                ? '<a href="criar.html" class="btn-primary" style="text-decoration: none; display: inline-block;">Criar Fanart Agora</a>'
                : ''
            }
          </div>
        `;
        return;
      }

      galleryGrid.innerHTML = list
        .map((item) => {
          const can = getCanById(item.canId);
          const hasVoted = votedIds.includes(item.id);
          const mine = isOwnEntry(item.id);
          const isConfirming = pendingDeleteId === item.id;
          const podiumIndex = topThree.findIndex((top) => top.id === item.id);
          const rankLabel =
            podiumIndex === 0
              ? '★ 1.º LUGAR'
              : podiumIndex === 1
                ? '2.º LUGAR'
                : podiumIndex === 2
                  ? '3.º LUGAR'
                  : '';

          return `
            <article class="tcg-card ${podiumIndex === 0 ? 'is-leader' : ''}" style="--can-accent: ${can.color}">
              <div class="tcg-card-media" data-inspect="${escapeHtml(item.id)}">
                <span class="card-can-pill">${escapeHtml(can.name)}</span>
                ${rankLabel ? `<span class="leader-ribbon rank-badge-${podiumIndex + 1}">${rankLabel}</span>` : ''}
                ${mine ? '<span class="card-own-badge">TUA FANART</span>' : ''}
                <img src="${item.imageData}" alt="${escapeHtml(item.name)}" loading="lazy" />
                <span class="card-inspect-hint">Ver poderes</span>
              </div>

              <div class="tcg-card-body">
                <h3 class="tcg-card-name" data-inspect="${escapeHtml(item.id)}">${escapeHtml(item.name)}</h3>
                <p class="tcg-card-title">${escapeHtml(item.title)}</p>
                <p class="tcg-card-author">Criador: ${escapeHtml(item.author)}</p>

                <div class="tcg-card-footer">
                  <span class="vote-counter">▲ ${item.votes} votos</span>
                  <div class="card-footer-actions">
                    ${
                      mine
                        ? `
                      <button
                        type="button"
                        class="btn-danger ${isConfirming ? 'confirming' : ''}"
                        data-delete-own="${escapeHtml(item.id)}"
                        title="Eliminar a tua fanart"
                      >
                        ${isConfirming ? 'Confirmar?' : 'Eliminar'}
                      </button>
                    `
                        : ''
                    }
                    <button
                      type="button"
                      class="btn-vote ${hasVoted ? 'voted' : ''}"
                      data-vote="${escapeHtml(item.id)}"
                      ${hasVoted ? 'disabled' : ''}
                    >
                      ${hasVoted ? '✓ Votado' : 'Votar'}
                    </button>
                  </div>
                </div>
              </div>
            </article>
          `;
        })
        .join('');
    }

    function openInspectModal(entryId) {
      const entry = entries.find((item) => item.id === entryId);
      if (!entry) return;

      activeModalEntryId = entryId;
      const can = getCanById(entry.canId);
      const hasVoted = votedIds.includes(entry.id);
      const mine = isOwnEntry(entry.id);
      const isConfirming = pendingDeleteId === entry.id;

      modalCard.style.setProperty('--can-accent', can.color);
      document.getElementById('modal-img').src = entry.imageData;
      document.getElementById('modal-img').alt = entry.name;
      document.getElementById('modal-can-badge').textContent = can.name;
      document.getElementById('modal-series-badge').textContent = can.series;
      document.getElementById('modal-char-name').textContent = entry.name;
      document.getElementById('modal-char-title').textContent = entry.title;
      document.getElementById('modal-char-author').textContent = entry.author;

      if (modalOwnBadge) {
        modalOwnBadge.classList.toggle('hidden', !mine);
      }

      if (modalDeleteBtn) {
        modalDeleteBtn.classList.toggle('hidden', !mine);
        modalDeleteBtn.classList.toggle('confirming', isConfirming);
        modalDeleteBtn.textContent = isConfirming ? 'Confirmar eliminação?' : 'Eliminar Fanart';
      }

      const quoteEl = document.getElementById('modal-char-quote');
      if (entry.quote) {
        quoteEl.textContent = entry.quote;
        quoteEl.classList.remove('hidden');
      } else {
        quoteEl.classList.add('hidden');
      }

      document.getElementById('modal-char-powers').textContent = entry.powers;
      document.getElementById('modal-char-lore').textContent = entry.lore;
      document.getElementById('modal-vote-count').textContent = entry.votes;

      modalVoteBtn.textContent = hasVoted ? '✓ Já votaste neste conceito' : '▲ Votar neste Conceito';
      modalVoteBtn.classList.toggle('voted', hasVoted);
      modalVoteBtn.disabled = hasVoted;

      inspectModal.classList.remove('hidden');
    }

    function closeInspectModal() {
      resetPendingDelete();
      activeModalEntryId = null;
      inspectModal.classList.add('hidden');
      renderAll();
    }

    function renderAll() {
      syncOwnerTabs();
      renderPodium();
      renderGallery();
    }

    filterSeries.addEventListener('change', () => {
      resetPendingDelete();
      renderGallery();
    });
    filterCan.addEventListener('change', () => {
      resetPendingDelete();
      renderGallery();
    });
    sortBy.addEventListener('change', () => {
      resetPendingDelete();
      renderGallery();
    });

    document.addEventListener('click', (e) => {
      const deleteBtn = e.target.closest('[data-delete-own]');
      if (deleteBtn) {
        e.stopPropagation();
        const targetId = deleteBtn.getAttribute('data-delete-own');
        requestOrConfirmDelete(targetId, (wasDeleted) => {
          if (wasDeleted && activeModalEntryId === targetId) {
            closeInspectModal();
          }
          renderAll();
        });
        return;
      }

      const voteBtn = e.target.closest('[data-vote]');
      if (voteBtn) {
        e.stopPropagation();
        voteForEntry(voteBtn.getAttribute('data-vote'));
        return;
      }

      const inspectTrigger = e.target.closest('[data-inspect]');
      if (inspectTrigger) {
        openInspectModal(inspectTrigger.getAttribute('data-inspect'));
      }
    });

    if (modalDeleteBtn) {
      modalDeleteBtn.addEventListener('click', () => {
        if (!activeModalEntryId) return;
        const targetId = activeModalEntryId;
        requestOrConfirmDelete(targetId, (wasDeleted) => {
          if (wasDeleted) {
            closeInspectModal();
          } else {
            openInspectModal(targetId);
            renderAll();
          }
        });
      });
    }

    modalVoteBtn.addEventListener('click', () => {
      if (activeModalEntryId) {
        voteForEntry(activeModalEntryId);
      }
    });

    btnCloseModal.addEventListener('click', closeInspectModal);
    inspectModal.addEventListener('click', (e) => {
      if (e.target === inspectModal) closeInspectModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !inspectModal.classList.contains('hidden')) {
        closeInspectModal();
      }
    });

    renderAll();
  }

  // Arranca a aplicação
  bootstrapApp();
})();
