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
  let showCons = false;
  let showDet = false;
  let view = 'reporte'; // 'reporte' o 'forecast'  // tabla presupuestal completa: oculta tras "Más detalle" // tabla mensual por consultor: oculta hasta que se despliega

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
    // Cada rol guarda sus horas de presupuesto. Las configuraciones anteriores
    // guardaban las horas totales (`horas`): se convierten a presupuesto con la
    // misma fórmula del Excel (presupuesto = totales − provisión).
    const roles = Array.isArray(c.roles) && c.roles.length
      ? c.roles.filter(r => r && r.name).map(r => ({
          name: String(r.name),
          presupuesto: r.presupuesto !== undefined && r.presupuesto !== null
            ? Number(r.presupuesto) || 0
            : Math.round((Number(r.horas) || 0) * (1 - provPct / 100) * 100) / 100,
        }))
      : DEFAULT_ROLES.map(r => ({ ...r }));
    return {
      iniciativa: typeof c.iniciativa === 'string' ? c.iniciativa : '',
      inicio: typeof c.inicio === 'string' && c.inicio ? c.inicio : (firstDate || ''),
      semanas: Number(c.semanas) || 0,
      provPct,
      roles,
      asign: c.asign && typeof c.asign === 'object' ? { ...c.asign } : {},
    };
  }
  // La provisión es un % de las horas totales, así que no puede llegar a 100%.
  function clampPct(v) { return Math.min(99, Math.max(0, Number(v) || 0)); }
  // Fórmula del Excel: provisión = % de las horas totales, de modo que
  // horas totales = presupuesto / (1 − %). Ej.: 108 h al 25% → 144 h totales y 36 h de provisión.
  function totalDe(presupuesto) {
    const p = (cfg.provPct || 0) / 100;
    return (Number(presupuesto) || 0) / (1 - p);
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

    const rows = cfg.roles.map(r => rowCalc(r.name, totalDe(r.presupuesto), byRole[r.name] || 0));
    const sinRol = byRole[NO_ROLE] || 0;
    const tot = rows.reduce((a, r) => ({ total: a.total + r.total, consumo: a.consumo + r.consumo }), { total: 0, consumo: 0 });
    const totalRow = rowCalc('Total', tot.total, tot.consumo + sinRol);
    // El total de presupuesto suma filas; base/prov/provUsada se recalculan sobre el total.
    const totalHoras = inRange.reduce((s, e) => s + e.hours, 0);
    const consultants = Object.keys(byCons).sort((a, b) => byCons[b] - byCons[a]);
    const allConsultants = [...new Set(entries.map(e => e.consultant))].sort((a, b) => a.localeCompare(b, 'es'));
    return { rows, sinRol, totalRow, totalHoras, byCons, consultants, allConsultants, byConsMonth, byRoleMonth, monthList, roleOf };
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
    }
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
          <button class="rg-btn${view === 'forecast' ? ' rg-btn-on' : ''}" id="rg-forecast" type="button">${view === 'forecast' ? '← Volver al reporte' : '📈 Forecast'}</button>
          <button class="rg-btn" id="rg-toggle-cfg">${showConfig ? 'Ocultar configuración' : '⚙ Configurar roles y presupuesto'}</button>
        </div>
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
    const tbl = renderMonthTable('Consultor', d.consultants, d.byConsMonth, d.monthList);
    if (!tbl) return '';
    return `<button class="rg-cons-btn" type="button" id="rg-cons-toggle" aria-expanded="${showCons}" aria-controls="rg-cons-body">
        <span class="rg-cons-chev" aria-hidden="true">▸</span>
        <span>${showCons ? 'Ocultar horas por consultor' : 'Horas por consultor'}</span>
        <span class="rg-cons-meta">${d.consultants.length} consultor${d.consultants.length === 1 ? '' : 'es'} · ${fmtH(d.totalHoras)} h</span>
      </button>
      ${showCons ? `<div class="rg-cons-body" id="rg-cons-body">${tbl}</div>` : ''}`;
  }


  /* Barras de ejecución por rol: la pista son las horas totales, el relleno el
     consumo real y la marca las horas de presupuesto base. El relleno es verde
     mientras no supere las horas totales y rojo cuando las supera; en ese caso la
     barra se alarga y una línea punteada marca dónde terminaban las horas totales. */
  function barHTML(r) {
    if (r.total <= 0) return '<div class="rgb-bar"><div class="rgb-none">Sin presupuesto configurado</div></div>';
    const sc = Math.max(r.total, r.consumo);
    const over = r.consumo > r.total;
    return `<div class="rgb-bar" title="Consumo real ${fmtH(r.consumo)} h de ${fmtH(r.total)} h totales · presupuesto ${fmtH(r.base)} h">
      <div class="rgb-track" style="width:${r.total / sc * 100}%"></div>
      <div class="rgb-fill ${over ? 'over' : 'ok'}" style="width:${r.consumo / sc * 100}%"></div>
      ${over ? `<div class="rgb-limit" style="left:${r.total / sc * 100}%"></div>` : ''}
      <div class="rgb-mark" style="left:${r.base / sc * 100}%"></div>
    </div>`;
  }
  function renderBars(d) {
    const line = (r, cls) => {
      const over = r.total > 0 && r.consumo > r.total;
      return `<div class="rgb-row${cls ? ' ' + cls : ''}">
        <div class="rgb-name">${esc(r.name)}</div>
        ${barHTML(r)}
        <div class="rgb-num"><span><b class="${over ? 'rg-neg' : ''}">${fmtH(r.consumo)}</b> / ${r.total > 0 ? fmtH(r.total) : '—'} h</span>
          <small>${r.total > 0 ? fmtPct(r.consumo / r.total) + ' de las horas totales' : 'Sin horas totales'}</small></div>
        <div class="rgb-st">${estadoPill(r.estado)}</div>
      </div>`;
    };
    const sinRol = d.sinRol > 0 ? line({ name: NO_ROLE, total: 0, base: 0, consumo: d.sinRol, estado: null }, 'rg-norole') : '';
    return `<div class="rgb-legend">
        <span><i class="rgb-sw ok"></i>Consumo real (dentro de horas totales)</span>
        <span><i class="rgb-sw over"></i>Consumo real (supera horas totales)</span>
        <span><i class="rgb-sw tr"></i>Horas totales</span>
        <span><i class="rgb-sw lim"></i>Fin de horas totales (si se superan)</span>
        <span><i class="rgb-sw mk"></i>Horas presupuesto</span>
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
              <th colspan="3" class="rg-e rg-s">Ejecución presupuesto base</th>
              <th colspan="4" class="rg-c rg-s">Control de provisión</th>
            </tr>
            <tr class="rg-sub">
              <th class="l">Rol</th>
              <th class="rg-p rg-s">Horas presupuesto</th><th class="rg-p">Horas provisión ${fmtH(cfg.provPct)}%</th><th class="rg-p">Horas totales</th>
              <th class="rg-e rg-s">Horas consumo real</th><th class="rg-e">Horas saldo base</th><th class="rg-e">% Ejecución</th>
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
    const pres = r.base - r.consumo;   // horas para agotar el presupuesto base
    const totl = r.total - r.consumo;  // horas para agotar las horas totales (presupuesto + provisión)
    const exc = v => v < 0 ? 'Excedido ' : '';
    return `<div class="rg-fc-card${tot ? ' tot' : ''}${pres < 0 ? ' neg' : ''}">
      <div class="rg-fc-role"><span>${esc(r.name)}</span>${pres < 0 ? '<span class="rg-fc-tag">Excedido</span>' : ''}</div>
      <div class="rg-fc-big${pres < 0 ? ' rg-neg' : ''}">${fmtH(Math.abs(pres))} h</div>
      <div class="rg-fc-lbl">${pres < 0 ? 'por encima de' : 'para agotar'} las horas presupuestadas (${fmtH(r.base)} h)</div>
      <div class="rg-fc-sm"><b class="${totl < 0 ? 'rg-neg' : ''}">${exc(totl)}${fmtH(Math.abs(totl))} h</b> ${totl < 0 ? 'por encima de' : 'para agotar'} las horas totales (${fmtH(r.total)} h)</div>
    </div>`;
  }
  function renderForecast(d) {
    return `<div class="rg-block-title">Horas restantes por rol</div>
      <div class="rg-fc-grid">${d.rows.map(r => forecastCard(r)).join('')}${forecastCard(d.totalRow, true)}</div>
      <div class="rg-block-title">Forecast</div>
      ${renderMonthTable('Rol', [...cfg.roles.map(r => r.name), ...(d.byRoleMonth[NO_ROLE] ? [NO_ROLE] : [])], d.byRoleMonth, d.monthList)}
      ${renderConsToggle(d)}`;
  }

  function rowHTML(r, isTotal) {
    const sinPres = r.total <= 0;
    const neg = v => (!sinPres && v < 0 ? ' rg-neg' : '');
    return `<tr${isTotal ? ' class="rg-total"' : ''}>
      <td class="l">${esc(r.name)}</td>
      <td class="rg-p rg-s">${fmtH(r.base)}</td><td class="rg-p">${fmtH(r.prov)}</td><td class="rg-p">${fmtH(r.total)}</td>
      <td class="rg-e rg-s rg-strong">${fmtH(r.consumo)}</td>
      <td class="rg-e${neg(r.saldo)}">${sinPres ? '—' : fmtH(r.saldo)}</td>
      <td class="rg-e">${fmtPctEntero(r.ejec)}</td>
      <td class="rg-c rg-s">${sinPres ? '—' : fmtH(r.provUsada)}</td>
      <td class="rg-c${neg(r.provRest)}">${sinPres ? '—' : fmtH(r.provRest)}</td>
      <td class="rg-c">${sinPres ? '—' : fmtPctEntero(r.usoProv)}</td>
      <td class="l rg-c">${estadoPill(r.estado)}</td>
    </tr>`;
  }

  function renderMonthTable(label, names, data, months) {
    if (!names.length || !months.length) return '';
    const colTot = {};
    let grand = 0;
    const body = names.map(n => {
      let rowTot = 0;
      const cells = months.map(m => {
        const v = (data[n] || {})[m] || 0;
        rowTot += v; colTot[m] = (colTot[m] || 0) + v;
        return `<td class="${v ? '' : 'rg-muted'}">${v ? fmtH(v) : '·'}</td>`;
      }).join('');
      grand += rowTot;
      return `<tr><td class="l">${esc(n)}</td>${cells}<td class="rg-strong">${fmtH(rowTot)}</td></tr>`;
    }).join('');
    return `<div class="rg-tbl-wrap"><table class="rg-tbl rg-tbl-month">
      <thead><tr><th class="l">${label}</th>${months.map(m => `<th>${monthLabel(m)}</th>`).join('')}<th>Total</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><td class="l">Total</td>${months.map(m => `<td>${fmtH(colTot[m] || 0)}</td>`).join('')}<td>${fmtH(grand)}</td></tr></tfoot>
    </table></div>`;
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
              <input type="number" min="0" max="99" step="1" class="f-input" data-cfg="provPct" value="${cfg.provPct}">
            </label>
          </div>

          <div class="rg-cfg-title">Roles y presupuesto</div>
          <div class="rg-hint">Escribe las horas de presupuesto de cada rol. La provisión y las horas totales se calculan solas: la provisión es el ${fmtH(cfg.provPct)}% de las horas totales, como en la hoja de presupuesto del Excel.</div>
          <table class="rg-tbl rg-tbl-cfg">
            <thead><tr><th class="l">Rol</th><th>Presupuesto</th><th>Provisión</th><th>Horas totales</th><th></th></tr></thead>
            <tbody>
              ${cfg.roles.map((r, i) => `<tr>
                <td class="l"><input type="text" class="f-input rg-w" data-role-name="${i}" value="${esc(r.name)}"></td>
                <td><input type="number" min="0" step="any" class="f-input rg-num" data-role-pres="${i}" value="${r.presupuesto || ''}"></td>
                <td>${fmtH(totalDe(r.presupuesto) - (r.presupuesto || 0))}</td>
                <td class="rg-strong">${fmtH(totalDe(r.presupuesto))}</td>
                <td><button class="rg-x" data-role-del="${i}" title="Quitar rol">✕</button></td></tr>`).join('')}
            </tbody>
          </table>
          <button class="rg-btn rg-btn-sm" id="rg-add-role">+ Agregar rol</button>
        </div>
        <div class="rg-cfg-col">
          <div class="rg-cfg-title">Rol de cada consultor</div>
          <div class="rg-hint">Jira no guarda el rol. Asígnalo una vez por proyecto.</div>
          <div class="rg-asign">
            ${d.allConsultants.length ? d.allConsultants.map(c => `<label class="rg-asign-row">
              <span>${esc(c)}</span>
              <select class="f-select" data-asign="${esc(c)}">${roleOpts(cfg.asign[c])}</select>
            </label>`).join('') : '<div class="rg-muted">No hay consultores con horas en este proyecto.</div>'}
          </div>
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

  /* ── EVENTOS ─────────────────────────────────────────── */
  function bind(root, d) {
    const on = (sel, ev, fn) => root.querySelectorAll(sel).forEach(el => el.addEventListener(ev, fn));
    on('#rg-corte', 'change', e => { corte = e.target.value || todayISO(); render(); });
    on('#rg-det-toggle', 'click', () => { showDet = !showDet; render(); });
    on('#rg-cons-toggle', 'click', () => { showCons = !showCons; render(); });
    on('#rg-forecast', 'click', () => { view = view === 'forecast' ? 'reporte' : 'forecast'; render(); });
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
