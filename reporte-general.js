/* ══════════════════════════════════════════════════════════════════
   REPORTE GENERAL DE TIEMPOS (sección de Jira Live)
   Replica la pestaña "Reporte General" del Excel de control de tiempos:
   - Encabezado: inicio, duración inicial, fecha de corte, duración real, desviación
   - Control de ejecución presupuestal de horas por rol (base + provisión)
   - Consumo de horas por consultor y consumo mensual por rol
   Usa los datos ya cargados por live.html (CASES, WORKLOG_DATA, currentProject).
   La configuración (roles, presupuesto, asignación de consultores) se guarda
   en el navegador por proyecto, con opción de exportar/importar en JSON.
   ══════════════════════════════════════════════════════════════════ */
(function () {
  const DEFAULT_ROLES = [
    { name: 'Gestor PMO', presupuesto: 0 },
    { name: 'Consultor Funcional', presupuesto: 0 },
    { name: 'Consultor Técnico', presupuesto: 0 },
    { name: 'Consultor PO', presupuesto: 0 },
  ];
  // Paleta categórica validada (claro / oscuro) — un color fijo por posición de rol.
  const ROLE_COLORS_L = ['#0278D2', '#FC5E32', '#00897B', '#7A3CBF', '#C79100'];
  const ROLE_COLORS_D = ['#2E90E0', '#E8693A', '#15AAAA', '#A060E8', '#C08F00'];
  const NO_ROLE = 'Sin rol asignado';
  const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

  let cfg = null;
  let cfgProject = '';
  let corte = todayISO();
  let showConfig = false;
  let showCons = false;  // tabla mensual por consultor: oculta hasta que se despliega
  let showDet = false;   // tabla presupuestal completa: oculta tras "Más detalle"
  let view = 'reporte';  // 'reporte' o 'forecast'
  let fcDraft = null;    // copia de cfg.fc mientras se edita el forecast (null = sin editar)
  let manMsg = null;     // aviso de la tabla de consultores: { tipo: 'err' | 'warn', txt, pend? }
  let manMerge = null;   // unión pendiente de confirmar: { from, to }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function isDark() {
    const t = document.documentElement.getAttribute('data-theme');
    return t === 'dark' || (!t && window.matchMedia('(prefers-color-scheme:dark)').matches);
  }
  function fmtH(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (Math.round(n * 100) / 100).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (Math.round(n * 1000) / 10).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + '%';
  }
  // % entero redondeado "hacia arriba desde ,5": 43,8% → 44%, 216,4% → 216%, 12,5% → 13%.
  // Se corrige el error de coma flotante antes de redondear (0,145 × 100 = 14,4999…).
  function fmtPctEntero(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    const v = Math.round(n * 100 * 1e6) / 1e6;
    return Math.floor(v + 0.5).toLocaleString('es-CO') + '%';
  }
  function fmtFecha(iso) {
    if (!iso) return '—';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  function monthLabel(ym) {
    const [y, m] = ym.split('-');
    return `${MESES[parseInt(m, 10) - 1]} ${y}`;
  }

  /* ── DATOS ───────────────────────────────────────────── */
  // Todas las horas del proyecto, sin duplicados: una misma issue vinculada
  // a varios casos trae sus worklogs repetidos, así que cada issue se cuenta una vez.
  function allEntries() {
    const seen = new Set();
    const out = [];
    const data = (typeof WORKLOG_DATA !== 'undefined' && WORKLOG_DATA) || {};
    Object.keys(data).forEach(caseKey => {
      const byIssue = {};
      (data[caseKey] || []).forEach(e => {
        const k = e.issueKey || caseKey;
        (byIssue[k] = byIssue[k] || []).push(e);
      });
      Object.keys(byIssue).forEach(issueKey => {
        if (seen.has(issueKey)) return;
        seen.add(issueKey);
        byIssue[issueKey].forEach(e => out.push(e));
      });
    });
    return out;
  }

  /* ── CONFIGURACIÓN (por proyecto, en el navegador) ──── */
  function cfgKey(p) { return `jtc_rg_cfg_${p}`; }
  function loadCfg(project, entries) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(cfgKey(project)) || 'null'); } catch { saved = null; }
    const firstDate = entries.reduce((m, e) => (!m || e.date < m ? e.date : m), '');
    return normalizeCfg(saved, firstDate);
  }
  function normalizeCfg(c, firstDate) {
    c = c && typeof c === 'object' ? c : {};
    const provPct = c.provPct === undefined || c.provPct === null || c.provPct === '' ? 25 : clampPct(c.provPct);
    // Cada rol guarda sus horas de presupuesto (el 100%, provisión incluida).
    // Las configuraciones anteriores guardaban ese mismo total como `horas`.
    const roles = Array.isArray(c.roles) && c.roles.length
      ? c.roles.filter(r => r && r.name).map(r => ({
          name: String(r.name),
          presupuesto: r.presupuesto !== undefined && r.presupuesto !== null
            ? Number(r.presupuesto) || 0
            : Number(r.horas) || 0,
        }))
      : DEFAULT_ROLES.map(r => ({ ...r }));
    return {
      iniciativa: typeof c.iniciativa === 'string' ? c.iniciativa : '',
      inicio: typeof c.inicio === 'string' && c.inicio ? c.inicio : (firstDate || ''),
      semanas: Number(c.semanas) || 0,
      provPct,
      roles,
      asign: c.asign && typeof c.asign === 'object' ? { ...c.asign } : {},
      // Estado de cada consultor: sólo se guardan los retirados; el resto está activo.
      retirados: Array.isArray(c.retirados) ? [...new Set(c.retirados.filter(x => typeof x === 'string'))] : [],
      // Consultores agregados a mano para proyectarlos antes de que tengan horas en Jira.
      manuales: Array.isArray(c.manuales) ? [...new Set(c.manuales.filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean))] : [],
      fc: normalizeFc(c.fc),
      fcWarn: c.fcWarn !== false,
    };
  }
  // Forecast editado: valores escritos a mano por consultor y mes, y meses agregados para proyectar.
  // Un valor editado no cambia con Jira hasta sincronizarlo. El forecast por rol no se guarda:
  // se calcula sumando a los consultores de cada rol (las proyecciones por rol de versiones
  // anteriores se descartan al cargar).
  function normalizeFc(f) {
    f = f && typeof f === 'object' ? f : {};
    const tbl = t => {
      const out = {};
      if (t && typeof t === 'object') Object.keys(t).forEach(n => {
        const row = t[n];
        if (!row || typeof row !== 'object') return;
        Object.keys(row).forEach(m => {
          const v = Number(row[m]);
          if (/^\d{4}-\d{2}$/.test(m) && isFinite(v)) (out[n] = out[n] || {})[m] = Math.max(0, v);
        });
      });
      return out;
    };
    return {
      Consultor: tbl(f.Consultor),
      extra: Array.isArray(f.extra) ? [...new Set(f.extra.filter(m => /^\d{4}-\d{2}$/.test(m)))].sort() : [],
    };
  }
  // La provisión es un % del presupuesto: va de 0 a 100.
  function clampPct(v) { return Math.min(100, Math.max(0, Number(v) || 0)); }
  // El presupuesto es el 100%: provisión = presupuesto × %, y
  // horas sin provisión = presupuesto − provisión. Ej.: 56 h al 30% → 16,8 h de provisión y 39,2 h sin provisión.
  function esRetirado(c) { return cfg.retirados.includes(c); }
  function setRetirado(c, ret) {
    cfg.retirados = cfg.retirados.filter(x => x !== c);
    if (ret) cfg.retirados.push(c);
  }
  function estadoTag(c) {
    return esRetirado(c) ? '<span class="rg-cst ret">Retirado</span>' : '<span class="rg-cst act">Activo</span>';
  }
  function provDe(presupuesto) {
    return (Number(presupuesto) || 0) * (cfg.provPct || 0) / 100;
  }
  function saveCfg() {
    if (!cfgProject || !cfg) return;
    try { localStorage.setItem(cfgKey(cfgProject), JSON.stringify(cfg)); } catch { /* navegador sin almacenamiento */ }
  }

  /* ── CÁLCULOS (mismas fórmulas del Excel) ─────────── */
  function estadoDe(usoProv) {
    if (usoProv > 1) return 'SOBREPRESUPUESTO';
    if (usoProv >= 0.75) return 'CRÍTICO';
    if (usoProv >= 0.5) return 'EN RIESGO';
    return 'CONTROLADO';
  }
  // total = horas presupuesto (100%); base = horas sin provisión.
  function rowCalc(name, total, consumo) {
    const p = (cfg.provPct || 0) / 100;
    const prov = total * p;
    const base = total - prov;
    const provUsada = Math.max(0, consumo - base);
    const usoProv = prov > 0 ? provUsada / prov : (provUsada > 0 ? Infinity : 0);
    return {
      name, base, prov, total, consumo,
      saldo: base - consumo,
      ejec: base > 0 ? consumo / base : null,
      provUsada,
      provRest: prov - provUsada,
      usoProv: isFinite(usoProv) ? usoProv : null,
      estado: total > 0 ? estadoDe(usoProv) : null,
    };
  }
  function compute(entries) {
    const inRange = entries.filter(e => e.date && e.date <= corte);
    const roleNames = cfg.roles.map(r => r.name);
    const roleOf = c => (roleNames.includes(cfg.asign[c]) ? cfg.asign[c] : NO_ROLE);

    const byCons = {};
    const byRole = {};
    const byConsMonth = {};
    const byRoleMonth = {};
    const months = new Set();
    inRange.forEach(e => {
      const r = roleOf(e.consultant);
      const ym = e.date.slice(0, 7);
      months.add(ym);
      byCons[e.consultant] = (byCons[e.consultant] || 0) + e.hours;
      byRole[r] = (byRole[r] || 0) + e.hours;
      (byConsMonth[e.consultant] = byConsMonth[e.consultant] || {})[ym] = (byConsMonth[e.consultant][ym] || 0) + e.hours;
      (byRoleMonth[r] = byRoleMonth[r] || {})[ym] = (byRoleMonth[r][ym] || 0) + e.hours;
    });

    // Meses continuos entre el primero con horas y el último con horas
    const sorted = [...months].sort();
    const monthList = [];
    if (sorted.length) {
      let [y, m] = sorted[0].split('-').map(Number);
      const last = sorted[sorted.length - 1];
      for (;;) {
        const ym = `${y}-${String(m).padStart(2, '0')}`;
        monthList.push(ym);
        if (ym >= last) break;
        m++; if (m > 12) { m = 1; y++; }
      }
    }

    const rows = cfg.roles.map(r => rowCalc(r.name, Number(r.presupuesto) || 0, byRole[r.name] || 0));
    const sinRol = byRole[NO_ROLE] || 0;
    const tot = rows.reduce((a, r) => ({ total: a.total + r.total, consumo: a.consumo + r.consumo }), { total: 0, consumo: 0 });
    const totalRow = rowCalc('Total', tot.total, tot.consumo + sinRol);
    // El total de presupuesto suma filas; base/prov/provUsada se recalculan sobre el total.
    const totalHoras = inRange.reduce((s, e) => s + e.hours, 0);
    const consultants = Object.keys(byCons).sort((a, b) => byCons[b] - byCons[a]);
    const jiraConsultants = [...new Set(entries.map(e => e.consultant))].sort((a, b) => a.localeCompare(b, 'es'));
    // Agregados a mano que todavía no tienen horas en Jira (si ya las tienen, se juntan solos por nombre).
    const manual = cfg.manuales.filter(c => !jiraConsultants.includes(c));
    const allConsultants = [...jiraConsultants, ...manual].sort((a, b) => a.localeCompare(b, 'es'));
    // Consultores del forecast: los que tienen horas a la fecha de corte y los agregados a mano.
    const fcConsultants = [...consultants, ...manual];
    return { rows, sinRol, totalRow, totalHoras, byCons, consultants, fcConsultants, allConsultants, jiraConsultants, manual, byConsMonth, byRoleMonth, monthList, roleOf };
  }

  /* ── RENDER ──────────────────────────────────────────── */
  const ESTADO_ICON = { CONTROLADO: '✓', 'EN RIESGO': '!', 'CRÍTICO': '▲', SOBREPRESUPUESTO: '✕' };
  const ESTADO_CLS = { CONTROLADO: 'ok', 'EN RIESGO': 'warn', 'CRÍTICO': 'serious', SOBREPRESUPUESTO: 'crit' };
  function estadoPill(estado) {
    if (!estado) return '<span class="rg-muted" title="Sin presupuesto configurado">—</span>';
    return `<span class="rg-estado rg-${ESTADO_CLS[estado]}"><span aria-hidden="true">${ESTADO_ICON[estado]}</span>${estado}</span>`;
  }
  function roleColor(i) {
    const pal = isDark() ? ROLE_COLORS_D : ROLE_COLORS_L;
    return i < pal.length ? pal[i] : (isDark() ? '#6F8399' : '#8A97AF');
  }

  function render() {
    const root = document.getElementById('rg-root');
    if (!root) return;
    const project = typeof currentProject !== 'undefined' ? currentProject : '';
    if (!project) {
      root.innerHTML = `<div class="sect-title">Reporte general de tiempos</div>
        <div class="rg-empty">Busca un proyecto para ver su reporte general.</div>`;
      return;
    }
    const entries = allEntries();
    if (project !== cfgProject) {
      cfgProject = project;
      cfg = loadCfg(project, entries);
      fcDraft = null;
    }
    // Un consultor agregado a mano que ya aparece en Jira con el mismo nombre deja de ser manual.
    const yaEnJira = cfg.manuales.filter(c => entries.some(e => e.consultant === c));
    if (yaEnJira.length) { cfg.manuales = cfg.manuales.filter(c => !yaEnJira.includes(c)); saveCfg(); }
    const d = compute(entries);

    // Duración real y desviación (en semanas) a la fecha de corte
    let durReal = null, desv = null;
    if (cfg.inicio && corte) {
      const ms = new Date(corte + 'T00:00:00') - new Date(cfg.inicio + 'T00:00:00');
      durReal = Math.round((ms / 86400000 / 7) * 100) / 100;
      if (cfg.semanas) desv = Math.round((durReal - cfg.semanas) * 100) / 100;
    }
    const sinAsignar = d.allConsultants.filter(c => d.roleOf(c) === NO_ROLE);

    root.innerHTML = `
      <div class="rg-head">
        <div>
          <div class="rg-title">${esc(project)} / Reporte general de tiempos</div>
          <div class="rg-sub">${cfg.iniciativa ? esc(cfg.iniciativa) : '<span class="rg-muted">Sin nombre de iniciativa · configúralo abajo</span>'}</div>
        </div>
        <div class="rg-actions">
          <label class="rg-corte">Fecha de corte
            <input type="date" class="f-input" id="rg-corte" value="${esc(corte)}">
          </label>
          <button class="rg-btn" id="rg-toggle-cfg">${showConfig ? 'Ocultar configuración' : '⚙ Configurar roles y presupuesto'}</button>
        </div>
      </div>

      <div class="rg-tabs" role="tablist" aria-label="Vistas del reporte">
        <button type="button" role="tab" class="rg-tab${view === 'reporte' ? ' on' : ''}" data-rg-view="reporte" aria-selected="${view === 'reporte'}"><span aria-hidden="true">📊</span>Reporte general</button>
        <button type="button" role="tab" class="rg-tab${view === 'forecast' ? ' on' : ''}" data-rg-view="forecast" aria-selected="${view === 'forecast'}"><span aria-hidden="true">📈</span>Forecast</button>
      </div>

      <div class="rg-info">
        <div class="rg-info-i"><div class="rg-info-l">Fecha de inicio</div><div class="rg-info-v">${fmtFecha(cfg.inicio)}</div></div>
        <div class="rg-info-i"><div class="rg-info-l">Duración inicial</div><div class="rg-info-v">${cfg.semanas ? fmtH(cfg.semanas) + ' semanas' : '—'}</div></div>
        <div class="rg-info-i"><div class="rg-info-l">Fecha de corte</div><div class="rg-info-v">${fmtFecha(corte)}</div></div>
        <div class="rg-info-i"><div class="rg-info-l">Duración real</div><div class="rg-info-v">${durReal !== null ? fmtH(durReal) + ' semanas' : '—'}</div></div>
        <div class="rg-info-i"><div class="rg-info-l">Desviación</div><div class="rg-info-v ${desv > 0 ? 'rg-neg' : ''}">${desv !== null ? (desv > 0 ? '+' : '') + fmtH(desv) + ' semanas' : '—'}</div></div>
      </div>

      ${showConfig ? renderConfig(d) : ''}

      ${sinAsignar.length ? `<div class="rg-alert">⚠ ${sinAsignar.length} consultor(es) sin rol asignado: ${sinAsignar.map(esc).join(', ')}. Sus horas no cuentan en el presupuesto de ningún rol. <button class="rg-link" data-open-cfg>Asignar roles</button></div>` : ''}

      ${view === 'forecast' ? renderForecast(d) : `
      <div class="rg-block-title">Control de ejecución presupuestal de horas por rol</div>
      ${renderBars(d)}
      <button class="rg-cons-btn" type="button" id="rg-det-toggle" aria-expanded="${showDet}" aria-controls="rg-det-body">
        <span class="rg-cons-chev" aria-hidden="true">▸</span>
        <span>${showDet ? 'Ocultar detalle' : 'Más detalle'}</span>
        <span class="rg-cons-meta">Planificación, ejecución y control de provisión por rol</span>
      </button>
      ${showDet ? `<div class="rg-cons-body" id="rg-det-body">${renderPresTable(d)}</div>` : ''}

      <div class="rg-block-title">Control de ejecución de horas del equipo</div>
      <div class="rg-team">
        <div class="rg-chart-card">
          <div class="rg-chart-title">Consumo mensual de horas por rol</div>
          ${renderChart(d)}
        </div>
        <div class="rg-cons-card">
          <div class="rg-chart-title">Consumo de horas por consultor</div>
          <table class="rg-tbl rg-tbl-cons">
            <thead><tr><th class="l">Consultor</th><th class="l">Rol</th><th>Horas consumidas</th><th>% Consumo sobre el total</th></tr></thead>
            <tbody>
              ${d.consultants.length ? d.consultants.map(c => `<tr>
                <td class="l">${esc(c)}</td>
                <td class="l rg-muted">${esc(d.roleOf(c))}</td>
                <td>${fmtH(d.byCons[c])}</td>
                <td>${fmtPct(d.totalHoras ? d.byCons[c] / d.totalHoras : null)}</td></tr>`).join('')
                : '<tr><td colspan="4" class="l rg-muted">Sin horas registradas hasta la fecha de corte</td></tr>'}
            </tbody>
            <tfoot><tr><td class="l">Total</td><td></td><td>${fmtH(d.totalHoras)}</td><td>${d.totalHoras ? '100%' : '—'}</td></tr></tfoot>
          </table>
        </div>
      </div>

      `}
      <div class="rg-note">Incluye todas las horas del proyecto registradas hasta la fecha de corte (no aplica los filtros de la tabla de casos). Cada issue vinculada se cuenta una sola vez aunque esté enlazada a varios casos.</div>
    `;
    bind(root, d);
  }


  /* Tabla mensual por consultor, plegada detrás de un botón desplegable */
  function renderConsToggle(d) {
    const tbl = renderFcTable('Consultor', d.fcConsultants, d.byConsMonth, d);
    if (!tbl) return '';
    const consDiffs = fcDiffCount(d);
    return `<button class="rg-cons-btn" type="button" id="rg-cons-toggle" aria-expanded="${showCons}" aria-controls="rg-cons-body">
        <span class="rg-cons-chev" aria-hidden="true">▸</span>
        <span>${showCons ? 'Ocultar horas por consultor' : 'Horas por consultor'}</span>
        ${consDiffs && cfg.fcWarn ? `<span class="rg-cons-warn">⚠ ${consDiffs} diferencia${consDiffs === 1 ? '' : 's'} con Jira</span>` : ''}
        <span class="rg-cons-meta">${d.consultants.length} consultor${d.consultants.length === 1 ? '' : 'es'} · ${fmtH(d.totalHoras)} h</span>
      </button>
      ${showCons ? `<div class="rg-cons-body" id="rg-cons-body">${tbl}</div>` : ''}`;
  }


  /* Barras de ejecución por rol: la pista son las horas presupuesto (100%), el relleno el
     consumo real y la marca delgada las horas sin provisión. El relleno es verde
     mientras no supere las horas presupuesto y rojo cuando las supera; en ese caso la
     barra se alarga y una línea punteada marca dónde terminaban las horas presupuesto. */
  function barHTML(r) {
    if (r.total <= 0) return '<div class="rgb-bar"><div class="rgb-none">Sin presupuesto configurado</div></div>';
    const sc = Math.max(r.total, r.consumo);
    const over = r.consumo > r.total;
    const pT = r.total / sc * 100, pB = r.base / sc * 100;
    // Marca grande = horas presupuesto; marca delgada = horas sin provisión. Cada una con su etiqueta debajo:
    // la de provisión termina en su marca y la de presupuesto empieza en la suya (o termina, si está al final),
    // así no se montan aunque las marcas queden cerca.
    const totAlign = pT > 85 ? 'end' : 'start';
    return `<div class="rgb-bar" title="Consumo real ${fmtH(r.consumo)} h de ${fmtH(r.total)} h presupuesto · ${fmtH(r.base)} h sin provisión">
      <div class="rgb-track" style="width:${pT}%"></div>
      <div class="rgb-fill ${over ? 'over' : 'ok'}" style="width:${r.consumo / sc * 100}%"></div>
      <div class="rgb-limit" style="left:${pB}%"></div>
      <div class="rgb-mark" style="left:${pT}%"></div>
      <div class="rgb-lbl end" style="left:${pB}%">Provisión · ${fmtH(r.base)} h</div>
      <div class="rgb-lbl tot ${totAlign}" style="left:${pT}%">Horas presupuesto</div>
    </div>`;
  }
  function renderBars(d) {
    const line = (r, cls) => {
      const over = r.total > 0 && r.consumo > r.total;
      return `<div class="rgb-row${cls ? ' ' + cls : ''}">
        <div class="rgb-name">${esc(r.name)}</div>
        ${barHTML(r)}
        <div class="rgb-num"><span><span class="rgb-cons${over ? ' rg-neg' : ''}">${fmtH(r.consumo)}</span> / <b class="rgb-tot">${r.total > 0 ? fmtH(r.total) + ' h' : '—'}</b></span>
          <small>${r.total > 0 ? fmtPct(r.consumo / r.total) + ' de las horas presupuesto' : 'Sin horas presupuesto'}</small></div>
        <div class="rgb-st">${estadoPill(r.estado)}</div>
      </div>`;
    };
    const sinRol = d.sinRol > 0 ? line({ name: NO_ROLE, total: 0, base: 0, consumo: d.sinRol, estado: null }, 'rg-norole') : '';
    return `<div class="rgb-legend">
        <span><i class="rgb-sw ok"></i>Consumo real (dentro de horas presupuesto)</span>
        <span><i class="rgb-sw over"></i>Consumo real (supera horas presupuesto)</span>
        <span><i class="rgb-sw tr"></i>Horas presupuesto</span>
        <span><i class="rgb-sw mk"></i>Marca de horas presupuesto</span>
        <span><i class="rgb-sw lim"></i>Marca de provisión (horas sin provisión)</span>
      </div>
      <div class="rgb-list">${d.rows.map(r => line(r)).join('')}${sinRol}${line(d.totalRow, 'tot')}</div>`;
  }

  function renderPresTable(d) {
    return `<div class="rg-tbl-wrap">
        <table class="rg-tbl rg-tbl-pres">
          <thead>
            <tr class="rg-grp">
              <th></th>
              <th colspan="3" class="rg-p rg-s">Planificación presupuestal</th>
              <th colspan="3" class="rg-e rg-s">Ejecución horas sin provisión</th>
              <th colspan="4" class="rg-c rg-s">Control de provisión</th>
            </tr>
            <tr class="rg-sub">
              <th class="l">Rol</th>
              <th class="rg-p rg-s">Horas presupuesto</th><th class="rg-p">Horas provisión ${fmtH(cfg.provPct)}%</th><th class="rg-p">Horas sin provisión</th>
              <th class="rg-e rg-s">Horas consumo real</th><th class="rg-e">Horas saldo sin provisión</th><th class="rg-e">% Ejecución</th>
              <th class="rg-c rg-s">Provisión utilizada</th><th class="rg-c">Provisión restante</th><th class="rg-c">% Uso provisión</th><th class="l rg-c">Estado</th>
            </tr>
          </thead>
          <tbody>
            ${d.rows.map(r => rowHTML(r)).join('')}
            ${d.sinRol > 0 ? `<tr class="rg-norole"><td class="l">${NO_ROLE}</td><td class="rg-p rg-s">—</td><td class="rg-p">—</td><td class="rg-p">—</td><td class="rg-e rg-s">${fmtH(d.sinRol)}</td><td colspan="2" class="rg-e"></td><td colspan="4" class="l rg-c rg-s rg-muted">Asigna estos consultores a un rol</td></tr>` : ''}
          </tbody>
          <tfoot>${rowHTML(d.totalRow, true)}</tfoot>
        </table>
      </div>`;
  }


  /* ── FORECAST: horas que le quedan a cada rol + tablas mensuales ── */
  function forecastCard(r, tot) {
    if (r.total <= 0) return `<div class="rg-fc-card"><div class="rg-fc-role">${esc(r.name)}</div><div class="rg-muted">Sin presupuesto configurado</div></div>`;
    const pres = r.base - r.consumo; // horas para agotar las horas sin provisión (negativo = excedido)
    // Abajo: horas de provisión del rol y, si ya se superaron las horas presupuesto, cuánto se excedieron.
    const exceso = r.consumo - r.total;
    return `<div class="rg-fc-card${tot ? ' tot' : ''}${pres < 0 ? ' neg' : ''}">
      <div class="rg-fc-role"><span>${esc(r.name)}</span>${pres < 0 ? '<span class="rg-fc-tag">Excedido</span>' : ''}</div>
      <div class="rg-fc-big${pres < 0 ? ' rg-neg' : ''}">${fmtH(Math.abs(pres))} h</div>
      <div class="rg-fc-sm"><span>Provisión: <b>${fmtH(r.prov)} h</b></span>${exceso > 0 ? `<span class="rg-fc-exc">Excedido en ${fmtH(exceso)} h</span>` : ''}</div>
    </div>`;
  }
  function renderForecast(d) {
    return `<div class="rg-block-title">Horas disponibles por rol</div>
      <div class="rg-fc-grid">${d.rows.map(r => forecastCard(r)).join('')}${forecastCard(d.totalRow, true)}</div>
      <div class="rg-block-title">Forecast</div>
      ${renderFcTables(d)}`;
  }

  /* Tablas del forecast con edición manual, meses proyectados y avisos de diferencias con Jira */
  function fcData() { return fcDraft || cfg.fc; }
  function nextMonth(ym) {
    let [y, m] = ym.split('-').map(Number);
    m++; if (m > 12) { m = 1; y++; }
    return `${y}-${String(m).padStart(2, '0')}`;
  }
  function fcMonths(d) {
    return [...new Set([...d.monthList, ...fcData().extra])].sort();
  }
  function fcCell(kind, n, m, data, d) {
    if (kind === 'Rol') return fcRoleCell(n, m, d);
    const jira = (data[n] || {})[m] || 0;
    const proj = !d.monthList.includes(m); // mes agregado a mano, sin datos de Jira todavía
    // Un consultor retirado no se proyecta: en los meses proyectados vale 0 y su campo queda bloqueado.
    const locked = proj && esRetirado(n);
    const o = locked ? undefined : (fcData().Consultor[n] || {})[m];
    const edited = o !== undefined;
    return { v: edited ? o : jira, jira, edited, proj, locked, diff: edited && !proj && Math.abs(o - jira) > 0.004 };
  }
  // El proyectado de un rol es la suma de sus consultores (según la asignación de Configuración):
  // el valor editado de cada uno o, si no tiene, lo que trae Jira. Cuenta como proyectado si
  // al menos un consultor del rol tiene un valor editado en ese mes.
  function fcRoleCell(n, m, d) {
    const jira = (d.byRoleMonth[n] || {})[m] || 0;
    const proj = !d.monthList.includes(m);
    let v = 0, edited = false;
    d.fcConsultants.forEach(c => {
      if (d.roleOf(c) !== n) return;
      const cc = fcCell('Consultor', c, m, d.byConsMonth, d);
      v += cc.v;
      if (cc.edited) edited = true;
    });
    return { v, jira, edited, proj, diff: edited && !proj && Math.abs(v - jira) > 0.004 };
  }
  function fcNames(d) {
    return {
      Rol: [...cfg.roles.map(r => r.name), ...(d.byRoleMonth[NO_ROLE] ? [NO_ROLE] : [])],
      Consultor: d.fcConsultants,
    };
  }
  // Diferencias con Jira: sólo se cuentan por consultor (las del rol salen de las mismas).
  function fcDiffCount(d) {
    const months = fcMonths(d);
    let c = 0;
    d.fcConsultants.forEach(n => months.forEach(m => { if (fcCell('Consultor', n, m, d.byConsMonth, d).diff) c++; }));
    return c;
  }
  function renderFcEditTable(kind, names, data, d) {
    const months = fcMonths(d);
    if (!names.length || !months.length) return '';
    // La tabla por rol no se edita: muestra la suma de los consultores y se recalcula al escribir.
    const editing = !!fcDraft && kind === 'Consultor', warn = cfg.fcWarn;
    const colTot = {};
    let grand = 0;
    const body = names.map(n => {
      let rowTot = 0;
      const cells = months.map(m => {
        const c = fcCell(kind, n, m, data, d);
        rowTot += c.v; colTot[m] = (colTot[m] || 0) + c.v;
        const showW = c.diff && warn;
        const cls = [c.proj ? 'rg-fc-proj' : '', showW ? 'rg-fc-warn' : '', !c.v && !editing ? 'rg-muted' : ''].filter(Boolean).join(' ');
        const tip = c.diff ? ` title="${kind === 'Rol' ? 'Suma de consultores' : 'Editado'}: ${fmtH(c.v)} h · Jira: ${fmtH(c.jira)} h"` : '';
        if (editing && c.locked) {
          return `<td class="${cls} rg-fc-lock" title="Consultor retirado: no se proyecta. Márcalo Activo en Configuración para proyectarlo."><input class="rg-fc-in" value="" placeholder="0" disabled aria-label="${esc(n)} ${monthLabel(m)} (retirado)"></td>`;
        }
        if (editing) {
          return `<td class="${cls}"${tip}><input class="rg-fc-in" inputmode="decimal" value="${c.v ? fmtH(c.v) : ''}" placeholder="0"
              data-fc-kind="${kind}" data-fc-name="${esc(n)}" data-fc-month="${m}" aria-label="${esc(n)} ${monthLabel(m)}">${c.diff
            ? `<button class="rg-fc-sync" type="button" data-fc-sync="${kind}" data-fc-name="${esc(n)}" data-fc-month="${m}" title="Sincronizar con Jira (${fmtH(c.jira)} h)">↻</button>` : ''}</td>`;
        }
        return `<td class="${cls}"${tip}>${c.v ? fmtH(c.v) : '·'}${showW ? `<small class="rg-fc-jira">Jira ${fmtH(c.jira)}</small>` : ''}</td>`;
      }).join('');
      grand += rowTot;
      const st = kind === 'Consultor' ? `<td class="rg-fc-st">${estadoTag(n)}</td>` : '';
      return `<tr><td class="l">${esc(n)}</td>${st}${cells}${editing ? '<td></td>' : ''}<td class="rg-strong">${fmtH(rowTot)}</td></tr>`;
    }).join('');
    const head = months.map(m => {
      const proj = !d.monthList.includes(m);
      const del = editing && proj && fcData().extra.includes(m)
        ? ` <button class="rg-fc-delm" type="button" data-fc-delmonth="${m}" title="Quitar este mes proyectado">✕</button>` : '';
      return `<th class="${proj ? 'rg-fc-proj' : ''}">${monthLabel(m)}${del}${proj ? '<span class="rg-fc-projlbl">Proyectado</span>' : ''}</th>`;
    }).join('');
    return `<div class="rg-tbl-wrap"><table class="rg-tbl rg-tbl-month${editing ? ' rg-fc-editing' : ''}">
      <thead><tr><th class="l">${kind}</th>${kind === 'Consultor' ? '<th class="rg-fc-st">Estado</th>' : ''}${head}${editing ? '<th><button class="rg-fc-add" type="button" data-fc-addmonth>+ Agregar mes</button></th>' : ''}<th>Total</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><td class="l">Total</td>${kind === 'Consultor' ? '<td></td>' : ''}${months.map(m => `<td class="${d.monthList.includes(m) ? '' : 'rg-fc-proj'}">${fmtH(colTot[m] || 0)}</td>`).join('')}${editing ? '<td></td>' : ''}<td>${fmtH(grand)}</td></tr></tfoot>
    </table></div>`;
  }
  // Vista del forecast: por cada mes dos columnas, lo proyectado (valor editado) y lo que trae Jira,
  // para comprobar después si se cumplió la proyección. En edición se usa la tabla editable.
  function renderFcTable(kind, names, data, d) {
    if (fcDraft) return renderFcEditTable(kind, names, data, d);
    const months = fcMonths(d);
    if (!names.length || !months.length) return '';
    const warn = cfg.fcWarn;
    const tp = {}, tj = {};
    let gp = 0, gj = 0;
    const num = v => v === null ? '<span class="rg-muted">—</span>' : v ? fmtH(v) : '<span class="rg-muted">·</span>';
    const body = names.map(n => {
      let rp = 0, rj = 0, anyP = false;
      const cells = months.map(m => {
        const c = fcCell(kind, n, m, data, d);
        const plan = c.edited ? c.v : null;
        const jira = c.proj ? null : c.jira;
        if (plan !== null) { anyP = true; rp += plan; tp[m] = (tp[m] || 0) + plan; }
        if (jira !== null) { rj += jira; tj[m] = (tj[m] || 0) + jira; }
        const over = plan !== null && jira !== null && jira > plan + 0.004;
        const pcls = ['rg-fc-cp', c.proj ? 'rg-fc-proj' : '', c.diff && warn ? 'rg-fc-warn' : ''].filter(Boolean).join(' ');
        const tip = c.diff ? ` title="Proyectado: ${fmtH(plan)} h · Jira: ${fmtH(jira)} h"` : '';
        return `<td class="${pcls}"${tip}>${num(plan)}</td><td class="rg-fc-cj${c.proj ? ' rg-fc-proj' : ''}${over && warn ? ' rg-fc-over' : ''}">${num(jira)}</td>`;
      }).join('');
      gp += rp; gj += rj;
      return `<tr><td class="l">${esc(n)}</td>${cells}<td class="rg-fc-cp rg-strong">${anyP ? fmtH(rp) : '<span class="rg-muted">—</span>'}</td><td class="rg-fc-cj rg-strong">${fmtH(rj)}</td></tr>`;
    }).join('');
    const top = months.map(m => {
      const proj = !d.monthList.includes(m);
      return `<th colspan="2" class="rg-fc-mh${proj ? ' rg-fc-proj' : ''}">${monthLabel(m)}${proj ? '<span class="rg-fc-projlbl">Proyectado</span>' : ''}</th>`;
    }).join('');
    const sub = '<th class="rg-fc-cp">Proy.</th><th class="rg-fc-cj">Jira</th>';
    const foot = months.map(m => {
      const proj = !d.monthList.includes(m);
      return `<td class="rg-fc-cp${proj ? ' rg-fc-proj' : ''}">${tp[m] === undefined ? '—' : fmtH(tp[m])}</td><td class="rg-fc-cj${proj ? ' rg-fc-proj' : ''}">${proj ? '—' : fmtH(tj[m] || 0)}</td>`;
    }).join('');
    return `<div class="rg-tbl-wrap"><table class="rg-tbl rg-fc-cmp">
      <thead><tr class="rg-fc-grp"><th></th>${top}<th colspan="2" class="rg-fc-mh">Total</th></tr>
        <tr><th class="l">${kind}</th>${months.map(() => sub).join('')}${sub}</tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><td class="l">Total</td>${foot}<td class="rg-fc-cp">${Object.keys(tp).length ? fmtH(gp) : '—'}</td><td class="rg-fc-cj">${fmtH(gj)}</td></tr></tfoot>
    </table></div>`;
  }
  function renderFcTables(d) {
    const names = fcNames(d);
    const n = fcDiffCount(d);
    const editing = !!fcDraft;
    const hasProj = fcMonths(d).some(m => !d.monthList.includes(m));
    const warnBtn = n ? `<button class="rg-fc-pill${cfg.fcWarn ? ' on' : ''}" type="button" id="rg-fc-warn" aria-pressed="${cfg.fcWarn}">⚠ ${n} diferencia${n === 1 ? '' : 's'} con Jira · ${cfg.fcWarn ? 'Ocultar' : 'Mostrar'}</button>` : '';
    const legend = (n && cfg.fcWarn) || hasProj ? `<div class="rg-fc-legend">
        ${n && cfg.fcWarn ? '<span><i class="rg-fc-sw warn"></i>Proyectado que no coincide con Jira</span>' : ''}
        ${n && cfg.fcWarn && !editing ? '<span><i class="rg-fc-sw over"></i>Jira por encima de lo proyectado</span>' : ''}
        ${hasProj ? '<span><i class="rg-fc-sw proj"></i>Mes proyectado (aún sin datos de Jira)</span>' : ''}</div>` : '';
    const rolT = (editing ? '<div class="rg-chart-title rg-fc-sub">Horas por rol <span class="rg-muted">· suma de los consultores de cada rol, se calcula sola</span></div>' : '')
      + renderFcTable('Rol', names.Rol, d.byRoleMonth, d);
    const consT = editing
      ? `<div class="rg-chart-title rg-fc-sub">Horas por consultor</div>${renderFcTable('Consultor', names.Consultor, d.byConsMonth, d)}`
      : renderConsToggle(d);
    const bar = editing
      ? `<div class="rg-fc-bar editing">
          <span class="rg-fc-bar-t">✎ Editando forecast por consultor. Lo que escribas no cambia con Jira hasta que lo sincronices.</span>
          <span class="rg-fc-bar-b">
            <button class="rg-btn rg-btn-sm" type="button" id="rg-fc-syncall">↻ Sincronizar todo con Jira</button>
            <button class="rg-btn rg-btn-sm" type="button" id="rg-fc-cancel">Cancelar</button>
            <button class="rg-btn rg-btn-sm rg-fc-save" type="button" id="rg-fc-save">Guardar cambios</button>
          </span></div>`
      : `<div class="rg-fc-bar"><button class="rg-btn" type="button" id="rg-fc-edit">✎ Editar</button><span class="rg-muted rg-fc-hint">Proyecta las horas de cada consultor; el forecast por rol es la suma de sus consultores</span></div>`;
    return `<div class="rg-block-title rg-fc-title"><span>Forecast</span>${warnBtn}</div>
      ${legend}${rolT}${consT}${bar}`;
  }

  function rowHTML(r, isTotal) {
    const sinPres = r.total <= 0;
    const neg = v => (!sinPres && v < 0 ? ' rg-neg' : '');
    return `<tr${isTotal ? ' class="rg-total"' : ''}>
      <td class="l">${esc(r.name)}</td>
      <td class="rg-p rg-s">${fmtH(r.total)}</td><td class="rg-p">${fmtH(r.prov)}</td><td class="rg-p">${fmtH(r.base)}</td>
      <td class="rg-e rg-s rg-strong">${fmtH(r.consumo)}</td>
      <td class="rg-e${neg(r.saldo)}">${sinPres ? '—' : fmtH(r.saldo)}</td>
      <td class="rg-e">${fmtPctEntero(r.ejec)}</td>
      <td class="rg-c rg-s">${sinPres ? '—' : fmtH(r.provUsada)}</td>
      <td class="rg-c${neg(r.provRest)}">${sinPres ? '—' : fmtH(r.provRest)}</td>
      <td class="rg-c">${sinPres ? '—' : fmtPctEntero(r.usoProv)}</td>
      <td class="l rg-c">${estadoPill(r.estado)}</td>
    </tr>`;
  }

  /* Gráfico de columnas agrupadas: meses × rol (SVG, con tooltip por barra) */
  function renderChart(d) {
    const series = cfg.roles.map((r, i) => ({ name: r.name, color: roleColor(i) }));
    if (d.byRoleMonth[NO_ROLE]) series.push({ name: NO_ROLE, color: isDark() ? '#6F8399' : '#8A97AF' });
    const months = d.monthList;
    if (!months.length) return '<div class="rg-empty">Sin horas registradas hasta la fecha de corte.</div>';

    const W = 640, H = 260, padL = 40, padR = 8, padT = 12, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    let max = 0;
    months.forEach(m => series.forEach(s => { max = Math.max(max, (d.byRoleMonth[s.name] || {})[m] || 0); }));
    const step = niceStep(max / 4 || 1);
    const yMax = Math.max(step, Math.ceil(max / step) * step);
    const y = v => padT + plotH - (v / yMax) * plotH;
    const groupW = plotW / months.length;
    const gap = 2;
    const barW = Math.max(3, Math.min(22, (groupW * 0.78 - gap * (series.length - 1)) / series.length));
    const groupInner = barW * series.length + gap * (series.length - 1);

    let grid = '';
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      grid += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="rg-grid"/>
        <text x="${padL - 6}" y="${y(v) + 3}" class="rg-axis" text-anchor="end">${fmtH(v)}</text>`;
    }
    let bars = '';
    months.forEach((m, mi) => {
      const gx = padL + mi * groupW + (groupW - groupInner) / 2;
      series.forEach((s, si) => {
        const v = (d.byRoleMonth[s.name] || {})[m] || 0;
        if (v <= 0) return;
        const x = gx + si * (barW + gap);
        const top = y(v), h = padT + plotH - top;
        const r = Math.min(4, barW / 2, h);
        const path = `M${x},${padT + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${padT + plotH} Z`;
        bars += `<path d="${path}" fill="${s.color}" class="rg-bar" data-tip="${esc(s.name)} · ${esc(monthLabel(m))}: ${fmtH(v)} h"/>`;
      });
      const short = MESES[parseInt(m.slice(5), 10) - 1].slice(0, 3);
      bars += `<text x="${padL + mi * groupW + groupW / 2}" y="${H - padB + 16}" class="rg-axis" text-anchor="middle">${short}${months.length > 12 || m.slice(0, 4) !== months[0].slice(0, 4) ? ' ' + m.slice(2, 4) : ''}</text>`;
    });
    const legend = series.map(s => `<span class="rg-leg"><span class="rg-leg-sw" style="background:${s.color}"></span>${esc(s.name)}</span>`).join('');
    return `<div class="rg-legend">${legend}</div>
      <div class="rg-chart-box">
        <svg viewBox="0 0 ${W} ${H}" class="rg-svg" role="img" aria-label="Consumo mensual de horas por rol">
          ${grid}
          <line x1="${padL}" x2="${W - padR}" y1="${padT + plotH}" y2="${padT + plotH}" class="rg-base"/>
          ${bars}
        </svg>
        <div class="rg-tip" id="rg-tip"></div>
      </div>`;
  }
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }

  /* Panel de configuración */
  function renderConfig(d) {
    const roleOpts = sel => [`<option value="">— Sin rol —</option>`]
      .concat(cfg.roles.map(r => `<option value="${esc(r.name)}"${r.name === sel ? ' selected' : ''}>${esc(r.name)}</option>`)).join('');
    return `<div class="rg-cfg">
      <div class="rg-cfg-grid">
        <div class="rg-cfg-col">
          <div class="rg-cfg-title">Datos del proyecto</div>
          <label class="rg-field">Nombre de la iniciativa
            <input type="text" class="f-input rg-w" data-cfg="iniciativa" value="${esc(cfg.iniciativa)}" placeholder="Ej: Iniciativa I SAP + Drivin Integración">
          </label>
          <div class="rg-field-row">
            <label class="rg-field">Fecha de inicio
              <input type="date" class="f-input" data-cfg="inicio" value="${esc(cfg.inicio)}">
            </label>
            <label class="rg-field">Duración inicial (semanas)
              <input type="number" min="0" step="0.5" class="f-input" data-cfg="semanas" value="${cfg.semanas || ''}">
            </label>
            <label class="rg-field">Provisión (%)
              <input type="number" min="0" max="100" step="1" class="f-input" data-cfg="provPct" value="${cfg.provPct}">
            </label>
          </div>

          <div class="rg-cfg-title">Roles y presupuesto</div>
          <div class="rg-hint">Escribe las horas de presupuesto de cada rol: es el 100% e incluye la provisión. La provisión y las horas sin provisión se calculan solas: la provisión es el ${fmtH(cfg.provPct)}% del presupuesto y las horas sin provisión son el resto.</div>
          <table class="rg-tbl rg-tbl-cfg">
            <thead><tr><th class="l">Rol</th><th>Presupuesto</th><th>Provisión</th><th>Horas sin provisión</th><th></th></tr></thead>
            <tbody>
              ${cfg.roles.map((r, i) => `<tr>
                <td class="l"><input type="text" class="f-input rg-w" data-role-name="${i}" value="${esc(r.name)}"></td>
                <td><input type="number" min="0" step="any" class="f-input rg-num" data-role-pres="${i}" value="${r.presupuesto || ''}"></td>
                <td>${fmtH(provDe(r.presupuesto))}</td>
                <td class="rg-strong">${fmtH((Number(r.presupuesto) || 0) - provDe(r.presupuesto))}</td>
                <td><button class="rg-x" data-role-del="${i}" title="Quitar rol">✕</button></td></tr>`).join('')}
            </tbody>
          </table>
          <button class="rg-btn rg-btn-sm" id="rg-add-role">+ Agregar rol</button>
        </div>
        <div class="rg-cfg-col">
          <div class="rg-cfg-title">Rol y estado de cada consultor</div>
          <div class="rg-hint">Jira no guarda el rol ni si el consultor sigue en el proyecto. Asígnalos una vez por proyecto.</div>
          <div class="rg-asign">
            ${d.allConsultants.length ? renderAsign(d, roleOpts) : '<div class="rg-muted">No hay consultores con horas en este proyecto.</div>'}
          </div>
          ${renderManAdd()}
        </div>
      </div>
      <div class="rg-cfg-foot">
        <span class="rg-hint">Se guarda en este navegador. Para usarla en otro equipo o compartirla, exporta e importa el archivo.</span>
        <span class="rg-cfg-btns">
          <button class="rg-btn rg-btn-sm" id="rg-export">Exportar configuración</button>
          <label class="rg-btn rg-btn-sm">Importar configuración<input type="file" accept="application/json,.json" id="rg-import" hidden></label>
        </span>
      </div>
    </div>`;
  }

  // Tabla de consultores: rol y un interruptor Activo/Retirado (sólo informativo, no cambia cálculos)
  function renderAsign(d, roleOpts) {
    return `<table class="rg-tbl rg-tbl-cfg rg-asign-tbl">
        <thead><tr><th class="l">Consultor</th><th class="l">Rol</th><th>Activo</th></tr></thead>
        <tbody>${d.allConsultants.map(c => `<tr class="${esRetirado(c) ? 'ret' : ''}${d.manual.includes(c) ? ' rg-man' : ''}">
          <td class="l">${d.manual.includes(c) ? renderManName(c, d) : esc(c)}</td>
          <td class="l"><select class="f-select" data-asign="${esc(c)}" aria-label="Rol de ${esc(c)}">${roleOpts(cfg.asign[c])}</select></td>
          <td><label class="rg-sw" title="${esRetirado(c) ? 'Retirado' : 'Activo'}"><input type="checkbox" data-estado-chk="${esc(c)}" aria-label="${esc(c)} activo"${esRetirado(c) ? '' : ' checked'}><i></i></label>
            <small class="rg-sw-l">${esRetirado(c) ? 'Retirado' : 'Activo'}</small></td>
        </tr>${manMerge && manMerge.from === c ? renderManMerge(d) : ''}`).join('')}</tbody></table>`;
  }

  /* ── CONSULTORES AGREGADOS A MANO ─────────────────────── */
  // Para comparar nombres sin tildes, mayúsculas ni espacios de más.
  function normName(s) {
    return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function parecido(nombre, d, excepto) {
    const n = normName(nombre);
    return d.allConsultants.find(c => c !== excepto && c !== nombre && normName(c) === n);
  }
  // Nombre editable, etiqueta, botón para quitarlo y selector "Unir con…" (sólo con consultores de Jira)
  function renderManName(c, d) {
    const jira = d.jiraConsultants.filter(j => !d.manual.includes(j));
    return `<div class="rg-man-name">
        <input type="text" class="f-input rg-man-in" data-man-name="${esc(c)}" value="${esc(c)}" aria-label="Nombre de ${esc(c)}">
        <button class="rg-x" type="button" data-man-del="${esc(c)}" title="Quitar a ${esc(c)} (aún no tiene horas en Jira)">✕</button>
      </div>
      <div class="rg-man-meta"><span class="rg-cst man">Sin horas en Jira</span>${jira.length ? `
        <select class="f-select rg-man-merge" data-man-merge="${esc(c)}" aria-label="Unir ${esc(c)} con un consultor de Jira">
          <option value="">Unir con…</option>${jira.map(j => `<option value="${esc(j)}"${manMerge && manMerge.from === c && manMerge.to === j ? ' selected' : ''}>${esc(j)}</option>`).join('')}
        </select>` : ''}</div>`;
  }
  // Lo que se va a pasar al unir, para confirmarlo en la misma tabla
  function mergePlan(from, to) {
    const src = (cfg.fc.Consultor[from] || {}), dst = (cfg.fc.Consultor[to] || {});
    const meses = Object.keys(src).sort();
    return {
      pasan: meses.filter(m => dst[m] === undefined),
      quedan: meses.filter(m => dst[m] !== undefined),
      rol: !cfg.asign[to] && cfg.asign[from] ? cfg.asign[from] : null,
    };
  }
  function renderManMerge(d) {
    const { from, to } = manMerge;
    const p = mergePlan(from, to);
    const items = [];
    items.push(p.pasan.length ? `Se pasa lo proyectado de ${p.pasan.map(monthLabel).join(', ')}.` : 'No tiene horas proyectadas para pasar.');
    if (p.quedan.length) items.push(`En ${p.quedan.map(monthLabel).join(', ')} ${esc(to)} ya tiene un valor: se conserva el suyo.`);
    if (p.rol) items.push(`${esc(to)} queda con el rol ${esc(p.rol)} y estado ${esRetirado(from) ? 'Retirado' : 'Activo'}.`);
    else if (cfg.asign[to]) items.push(`${esc(to)} conserva su rol (${esc(cfg.asign[to])}) y su estado.`);
    return `<tr class="rg-man-conf"><td colspan="3">
        <div class="rg-man-conf-t">Unir <b>${esc(from)}</b> con <b>${esc(to)}</b>: queda una sola persona con el nombre de Jira.</div>
        <ul>${items.map(i => `<li>${i}</li>`).join('')}</ul>
        <div class="rg-man-conf-b"><button class="rg-btn rg-btn-sm" type="button" id="rg-man-merge-no">Cancelar</button>
          <button class="rg-btn rg-btn-sm rg-fc-save" type="button" id="rg-man-merge-ok">Unir</button></div>
      </td></tr>`;
  }
  function renderManAdd() {
    const msg = manMsg ? `<div class="rg-man-msg ${manMsg.tipo}">${esc(manMsg.txt)}</div>` : '';
    const val = manMsg && manMsg.pend ? manMsg.pend : '';
    manMsg = null; // el aviso se muestra una vez
    return `<div class="rg-man-add">
        <input type="text" class="f-input" id="rg-man-new" placeholder="Nombre como aparece en Jira" value="${esc(val)}" aria-label="Nombre del consultor a agregar">
        <button class="rg-btn rg-btn-sm" type="button" id="rg-man-add"${val ? ' data-force="1"' : ''}>${val ? 'Agregar de todas formas' : '+ Agregar consultor'}</button>
      </div>
      <div class="rg-hint">Agrega a quien vaya a trabajar en el proyecto aunque aún no tenga horas en Jira, para proyectarlo en el Forecast. Si lo escribes igual que en Jira, se junta solo cuando suba horas.</div>${msg}`;
  }
  // Pasa las proyecciones, el rol y el estado de un nombre a otro.
  // merge = true: une con alguien que ya existe (se conservan sus valores, rol y estado).
  function moverConsultor(from, to, merge) {
    [cfg.fc, fcDraft].filter(Boolean).forEach(f => {
      const src = f.Consultor[from];
      if (src) {
        const dst = f.Consultor[to] = f.Consultor[to] || {};
        Object.keys(src).forEach(m => { if (!merge || dst[m] === undefined) dst[m] = src[m]; });
      }
      delete f.Consultor[from];
    });
    const tomaConfig = !merge || !cfg.asign[to];
    if (tomaConfig && cfg.asign[from]) cfg.asign[to] = cfg.asign[from];
    if (tomaConfig) setRetirado(to, esRetirado(from));
    delete cfg.asign[from];
    setRetirado(from, false);
  }
  function quitarConsultor(c) {
    [cfg.fc, fcDraft].filter(Boolean).forEach(f => { delete f.Consultor[c]; });
    delete cfg.asign[c];
    setRetirado(c, false);
    cfg.manuales = cfg.manuales.filter(x => x !== c);
  }

  /* ── EVENTOS ─────────────────────────────────────────── */
  function bind(root, d) {
    const on = (sel, ev, fn) => root.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
    on('#rg-corte', 'change', e => { corte = e.target.value || todayISO(); render(); });
    on('#rg-det-toggle', 'click', () => { showDet = !showDet; render(); });
    on('#rg-cons-toggle', 'click', () => { showCons = !showCons; render(); });
    on('[data-rg-view]', 'click', e => { view = e.currentTarget.dataset.rgView; fcDraft = null; render(); });
    on('#rg-fc-warn', 'click', () => { cfg.fcWarn = !cfg.fcWarn; saveCfg(); render(); });
    on('#rg-fc-edit', 'click', () => { fcDraft = JSON.parse(JSON.stringify(cfg.fc)); render(); });
    on('#rg-fc-cancel', 'click', () => { fcDraft = null; render(); });
    on('#rg-fc-save', 'click', () => {
      commitFcInput();
      // Los retirados no se proyectan: se descartan sus valores en meses sin datos de Jira.
      cfg.retirados.forEach(c => {
        const row = fcDraft.Consultor[c];
        if (row) Object.keys(row).forEach(m => { if (!d.monthList.includes(m)) delete row[m]; });
      });
      cfg.fc = normalizeFc(fcDraft); fcDraft = null; saveCfg(); render();
    });
    on('#rg-fc-syncall', 'click', () => {
      commitFcInput();
      // Quita los valores editados de los meses con datos de Jira; los meses proyectados se conservan.
      Object.values(fcDraft.Consultor).forEach(row => {
        Object.keys(row).forEach(m => { if (d.monthList.includes(m)) delete row[m]; });
      });
      render();
    });
    on('[data-fc-sync]', 'click', e => {
      commitFcInput();
      const b = e.currentTarget, row = fcDraft[b.dataset.fcSync][b.dataset.fcName];
      if (row) delete row[b.dataset.fcMonth];
      render();
    });
    on('[data-fc-addmonth]', 'click', () => {
      commitFcInput();
      const ms = fcMonths(d);
      const last = ms.length ? ms[ms.length - 1] : todayISO().slice(0, 7);
      fcDraft.extra = [...new Set([...fcDraft.extra, nextMonth(last)])].sort();
      render();
    });
    on('[data-fc-delmonth]', 'click', e => {
      commitFcInput();
      const m = e.currentTarget.dataset.fcDelmonth;
      fcDraft.extra = fcDraft.extra.filter(x => x !== m);
      Object.values(fcDraft.Consultor).forEach(row => { delete row[m]; });
      render();
    });
    // Pasa al borrador el valor escrito en un campo del forecast. Devuelve false si no es un número válido.
    const readFcInput = el => {
      if (!fcDraft) return false; // la edición ya se cerró (guardar/cancelar)
      const txt = el.value.trim().replace(/\s/g, '').replace(',', '.');
      const v = txt === '' ? 0 : parseFloat(txt);
      if (!isFinite(v) || v < 0) { el.value = ''; return false; }
      const k = el.dataset.fcKind, n = el.dataset.fcName, m = el.dataset.fcMonth;
      (fcDraft[k][n] = fcDraft[k][n] || {})[m] = Math.round(v * 100) / 100;
      return true;
    };
    on('.rg-fc-in', 'change', e => {
      const el = e.target;
      if (!readFcInput(el)) return;
      const k = el.dataset.fcKind, n = el.dataset.fcName, m = el.dataset.fcMonth;
      render();
      root.querySelector(`.rg-fc-in[data-fc-kind="${k}"][data-fc-month="${m}"][data-fc-name="${CSS.escape(n)}"]`)?.closest('td')?.nextElementSibling?.querySelector('input')?.focus();
    });
    // Los botones de la edición no quitan el foco del campo al presionarlos: si lo quitaran, el campo
    // dispararía 'change' y redibujaría la tabla antes del clic, y el clic se perdería (había que darle dos veces).
    // El valor que se esté escribiendo se toma antes de ejecutar cada botón.
    on('#rg-fc-save, #rg-fc-cancel, #rg-fc-syncall, [data-fc-sync], [data-fc-addmonth], [data-fc-delmonth]', 'mousedown', e => e.preventDefault());
    const commitFcInput = () => {
      const el = document.activeElement;
      if (el && el.classList && el.classList.contains('rg-fc-in') && root.contains(el)) readFcInput(el);
    };
    on('#rg-toggle-cfg', 'click', () => { showConfig = !showConfig; render(); });
    on('[data-open-cfg]', 'click', () => { showConfig = true; render(); root.querySelector('.rg-cfg')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    on('[data-cfg]', 'change', e => {
      const k = e.target.dataset.cfg;
      cfg[k] = k === 'provPct' ? clampPct(e.target.value) : k === 'semanas' ? (parseFloat(e.target.value) || 0) : e.target.value;
      saveCfg(); render();
    });
    on('[data-role-pres]', 'change', e => {
      cfg.roles[+e.target.dataset.rolePres].presupuesto = Math.max(0, parseFloat(e.target.value) || 0);
      saveCfg(); render();
    });
    on('[data-role-name]', 'change', e => {
      const i = +e.target.dataset.roleName;
      const old = cfg.roles[i].name;
      const nu = e.target.value.trim();
      if (!nu || cfg.roles.some((r, j) => j !== i && r.name === nu)) { e.target.value = old; return; }
      cfg.roles[i].name = nu;
      Object.keys(cfg.asign).forEach(c => { if (cfg.asign[c] === old) cfg.asign[c] = nu; });
      saveCfg(); render();
    });
    on('[data-role-del]', 'click', e => {
      const i = +e.target.dataset.roleDel;
      const old = cfg.roles[i].name;
      cfg.roles.splice(i, 1);
      Object.keys(cfg.asign).forEach(c => { if (cfg.asign[c] === old) delete cfg.asign[c]; });
      saveCfg(); render();
    });
    on('#rg-add-role', 'click', () => {
      let n = 1;
      while (cfg.roles.some(r => r.name === `Nuevo rol ${n}`)) n++;
      cfg.roles.push({ name: `Nuevo rol ${n}`, presupuesto: 0 });
      saveCfg(); render();
    });
    on('[data-asign]', 'change', e => {
      const c = e.target.dataset.asign;
      if (e.target.value) cfg.asign[c] = e.target.value; else delete cfg.asign[c];
      saveCfg(); render();
    });
    on('#rg-man-add', 'click', e => {
      const inp = root.querySelector('#rg-man-new');
      const nombre = (inp ? inp.value : '').replace(/\s+/g, ' ').trim();
      if (!nombre) { manMsg = { tipo: 'err', txt: 'Escribe el nombre del consultor.' }; render(); return; }
      if (d.allConsultants.includes(nombre)) { manMsg = { tipo: 'err', txt: `${nombre} ya está en la lista.` }; render(); return; }
      const par = parecido(nombre, d);
      if (par && !e.currentTarget.dataset.force) {
        manMsg = { tipo: 'warn', txt: `Se parece a «${par}», que ya está en la lista. Si es la misma persona no lo agregues; si es otra, confirma.`, pend: nombre };
        render(); return;
      }
      cfg.manuales.push(nombre);
      saveCfg(); render();
    });
    on('#rg-man-new', 'keydown', e => { if (e.key === 'Enter') root.querySelector('#rg-man-add')?.click(); });
    on('[data-man-name]', 'change', e => {
      const old = e.target.dataset.manName;
      const nu = e.target.value.replace(/\s+/g, ' ').trim();
      if (nu === old) return;
      if (!nu) { manMsg = { tipo: 'err', txt: 'El nombre no puede quedar vacío.' }; render(); return; }
      if (d.allConsultants.includes(nu)) {
        manMsg = { tipo: 'err', txt: `${nu} ya está en la lista. Si es la misma persona, usa «Unir con…».` };
        render(); return;
      }
      const par = parecido(nu, d, old);
      moverConsultor(old, nu, false);
      cfg.manuales = cfg.manuales.map(x => (x === old ? nu : x));
      if (par) manMsg = { tipo: 'warn', txt: `Ojo: «${nu}» se parece a «${par}». Si es la misma persona, usa «Unir con…».` };
      saveCfg(); render();
    });
    on('[data-man-del]', 'click', e => { quitarConsultor(e.currentTarget.dataset.manDel); manMerge = null; saveCfg(); render(); });
    on('[data-man-merge]', 'change', e => {
      manMerge = e.target.value ? { from: e.target.dataset.manMerge, to: e.target.value } : null;
      render();
    });
    on('#rg-man-merge-no', 'click', () => { manMerge = null; render(); });
    on('#rg-man-merge-ok', 'click', () => {
      const { from, to } = manMerge;
      moverConsultor(from, to, true);
      cfg.manuales = cfg.manuales.filter(x => x !== from);
      manMerge = null;
      saveCfg(); render();
    });
    on('[data-estado-chk]', 'change', e => { setRetirado(e.target.dataset.estadoChk, !e.target.checked); saveCfg(); render(); });
    on('#rg-export', 'click', () => {
      const blob = new Blob([JSON.stringify({ project: cfgProject, ...cfg }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `reporte-general-${cfgProject}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    on('#rg-import', 'change', e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      file.text().then(txt => {
        const parsed = JSON.parse(txt);
        cfg = normalizeCfg(parsed, cfg.inicio);
        saveCfg(); render();
      }).catch(() => { e.target.value = ''; window.console && console.warn('Archivo de configuración inválido'); });
    });

    // Tooltip de las barras
    const box = root.querySelector('.rg-chart-box');
    const tip = root.querySelector('#rg-tip');
    if (box && tip) {
      box.addEventListener('mousemove', ev => {
        const t = ev.target.closest('.rg-bar');
        if (!t) { tip.style.display = 'none'; return; }
        const b = box.getBoundingClientRect();
        tip.textContent = t.dataset.tip;
        tip.style.display = 'block';
        const x = Math.min(ev.clientX - b.left + 12, b.width - tip.offsetWidth - 4);
        tip.style.left = Math.max(0, x) + 'px';
        tip.style.top = (ev.clientY - b.top - 34) + 'px';
      });
      box.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    }
  }

  /* ── VENTANA: se abre con el botón "Reporte general" del encabezado ── */
  function isOpen() {
    const ov = document.getElementById('rg-overlay');
    return !!ov && !ov.hidden;
  }
  function openModal() {
    const ov = document.getElementById('rg-overlay');
    if (!ov) return;
    ov.hidden = false;
    document.body.classList.add('rg-lock');
    ov.scrollTop = 0;
    render();
    document.getElementById('rg-close')?.focus();
  }
  function closeModal() {
    const ov = document.getElementById('rg-overlay');
    if (!ov) return;
    ov.hidden = true;
    document.body.classList.remove('rg-lock');
    document.getElementById('rg-open-btn')?.focus();
  }
  document.addEventListener('click', e => {
    if (e.target.closest('#rg-open-btn')) openModal();
    else if (e.target.closest('#rg-close') || e.target.id === 'rg-overlay') closeModal();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) closeModal(); });

  // Sólo se dibuja si la ventana está abierta (live.html la llama en cada actualización)
  window.renderReporteGeneral = () => { if (isOpen()) render(); };
})();
