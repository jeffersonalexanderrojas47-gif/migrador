// ══════════════════════════════════════════════════════════════════
// ETL: Inventarios — Novasoft → World Office Cloud
// Módulo: inventarios_novasoft_to_wo_cloud.js
//
// ARCHIVO NUEVO — NO MODIFICA NINGÚN ARCHIVO EXISTENTE DE LA PLATAFORMA.
// Mismo patrón que inventarios_siimed_erp_to_wo_cloud.js: inyecta la
// opción "Novasoft" en el selector de origen de Inventarios, agrega su
// propio slot de archivo y envuelve routeETL()/routeDownload()/showPg().
// Cuando el destino es "World Office Escritorio" deja pasar hacia
// inventarios_novasoft_to_wo_escritorio.js (archivo hermano, separado).
//
// AUTOCONTENIDO — no depende de otros módulos de "inventarios".
//
// ESTRUCTURA DEL ARCHIVO DE ORIGEN (Novasoft, hoja "Datos", 42 columnas,
// la primera columna viene vacía/sin encabezado en el Excel de
// referencia): Codigo, Nombre, Categoria, Unidad_Medida, Codigo-padre,
// Impuestos (texto tipo "IVA-19"), Retenciones, Marca, Codigo_Barra,
// Version, Modelo, Descripcion, Codigo_proveedor, Es controlado por
// inventario?, Es para venta?, Es para compra?, Es servicio?, Es
// materia prima?, Es fabricado?, Precio venta / Margen, Precio compra,
// Peso, Embalaje, Largo, Ancho, Alto, Nivel de re-orden (Cantidad
// minima), Cantidad de re-orden, Cuenta ingreso, Cuenta gasto, Cuenta
// inventario, Cuenta devolucion, Cuenta produccion, Precio por margen,
// Cantidad stock, Precio-Calculado, Costo, Campo personalizado 1-4.
//
// NOTA IMPORTANTE SOBRE "Unidad_Medida": en el archivo de referencia
// esta columna no trae unidades estándar (UND, KG, LT...) sino códigos
// cortos internos de Novasoft (p.ej. "W4", "LUN", "CA"). Este módulo
// los traslada tal cual al campo "Unidad Medida *" de World Office
// Cloud y los deja registrados en la hoja "Campos aplicados por
// defecto" para que los revises manualmente — World Office solo acepta
// las unidades de medida que ya existan configuradas en tu cuenta, así
// que probablemente necesites reemplazar estos códigos por una unidad
// real (UND, SERVICIO, etc.) antes de importar. ═══════════════════════

(function(){
  'use strict';

  const NOV_INV_CLD_S = { file:null };
  let NOV_INV_CLD_WB = null;
  const NOV_INV_CLD_LOG = [];

  function novInvCldLog(msg, lvl, fase){
    const ts=new Date().toISOString();
    NOV_INV_CLD_LOG.push({ts, fase:fase||'', lvl:lvl||'i', msg});
    const panel=document.getElementById('inv-logp');
    if(!panel) return;
    const now=new Date().toLocaleTimeString('es-CO',{hour12:false});
    const css={i:'li',w:'lw',o:'lo',e:'le-e'}[lvl]||'li';
    panel.innerHTML+='<div class="le"><span class="lt">'+now+'</span><span class="'+css+'">'+msg+'</span></div>';
    panel.scrollTop=panel.scrollHeight;
  }
  function novInvCldSleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
  function novInvCldLimpiarNum(x){
    if(x===undefined||x===null||x==='') return 0;
    const n=Number(String(x).replace(/[^0-9.\-]/g,''));
    return isNaN(n) ? 0 : n;
  }
  function novInvCldCol(hdrs, name){
    return hdrs.findIndex(h=>String(h||'').trim().toLowerCase()===name.toLowerCase());
  }
  function novInvCldEsX(v){ return String(v||'').trim().toUpperCase()==='X'; }

  // ── "Impuestos" viene como texto entre comillas, ej. '"IVA-19"' o
  //    '"IVA-19","Ret.Fuente 4%"' (puede traer varios separados por
  //    coma). Se toma el primer IVA-NN encontrado; si no hay ninguno,
  //    se asume Excluido (0%). ─────────────────────────────────────
  function novInvCldParseIva(raw){
    const s=String(raw||'');
    const m=s.match(/IVA[\s-]*([0-9]+)/i);
    if(m) return { tipo:'Gravado', valor:Number(m[1]) };
    if(/exento/i.test(s)) return { tipo:'Exento', valor:0 };
    if(/exclu/i.test(s)) return { tipo:'Excluido', valor:0 };
    return { tipo:'Excluido', valor:0 };
  }

  // ── 43 columnas destino — misma plantilla WO Cloud de Inventarios ya
  //    usada por SIIMED ERP → Cloud (inventarios_siimed_erp_to_wo_cloud.js). ─
  const NOV_INV_CLD_COLS = [
    'Código *','Descripción *','Unidad Medida *','Tipo Impuesto Ventas *',
    'Valor IVA *','Suma al Costo*','Bodega 1 *','Maneja Talla - Color',
    'Maneja Lotes','Maneja Seriales','Ver en POS*','Pertenece a un Producto*',
    'Facturar Sin Existencias','Centro de Costos','Grupo Inventario',
    'Existencia Máxima Permitida','Existencia Mínima Permitida','Existencia Mínima Reorden',
    'Otros impuestos 1','Valor Impuestos 1','Otros Impuestos 2','Valor Impuestos 2',
    'Bodega 2','Bodega 3','Utilidad Estimada','Favoritos POS','Código de Barras',
    'Codigo Fabricación','Activo',
    'Nombre Lista Precios 1','Valor Lista Precios 1',
    'Nombre Lista Precios 2','Valor Lista Precios 2',
    'Nombre Lista Precios 3','Valor Lista Precios 3',
    'Nombre Lista Precios 4','Valor Lista Precios 4',
    'Nombre Lista Precios 5','Valor Lista Precios 5',
    'Nombre Lista Precios 6','Valor Lista Precios 6',
    'Tallas','Colores'
  ];

  async function novInvCldReadXlsx(file){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=e=>{
        try{
          const wb=XLSX.read(new Uint8Array(e.target.result), {type:'array', raw:true});
          const ws=wb.Sheets[wb.SheetNames[0]];
          const all=XLSX.utils.sheet_to_json(ws, {header:1, defval:''});
          let hi=0;
          for(let i=0;i<Math.min(all.length,10);i++){
            const row=(all[i]||[]).map(v=>String(v||'').trim().toLowerCase());
            if(row.includes('codigo') && row.includes('nombre')){ hi=i; break; }
          }
          const hdrs=(all[hi]||[]).map(h=>String(h||'').trim());
          const rows=all.slice(hi+1).filter(r=>r.some(v=>v!==''&&v!==null&&v!==undefined));
          resolve({hdrs, rows});
        }catch(err){ reject(err); }
      };
      reader.onerror=()=>reject(new Error('No se pudo leer '+file.name));
      reader.readAsArrayBuffer(file);
    });
  }

  function novInvCldBuildWB(rows, logEntries, stats, excluded, defaults){
    const wb=XLSX.utils.book_new();
    const aoa=[NOV_INV_CLD_COLS.slice()];
    rows.forEach(r=>aoa.push(NOV_INV_CLD_COLS.map(c=>{const v=r[c]; return (v===''||v===undefined)?null:v??null;})));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'migrar productos');

    const tsNow=new Date().toISOString();
    const logsAoa=[['timestamp','fase','nivel','mensaje']];
    (logEntries||[]).forEach(e=>logsAoa.push([e.ts||tsNow, e.fase||'', e.lvl==='e'?'ERROR':e.lvl==='w'?'WARN':'INFO', e.msg||'']));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(logsAoa), 'Logs');

    const s=stats||{};
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Métrica','Valor'],
      ['registros_entrada', s.registros_entrada||0],
      ['registros_salida', rows.length],
      ['errores_validacion', s.errores||0],
      ['warnings_validacion', s.warnings||0]
    ]), 'Estadísticas');

    const exAoa=[['Código','Nombre','Motivo']];
    (excluded||[]).forEach(e=>exAoa.push([e.cod, e.nom, e.motivo]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exAoa), 'Excluidos');

    if(defaults && defaults.length>0){
      const defAoa=[['Código','Nombre','Campo','Valor Aplicado','Motivo']];
      defaults.forEach(d=>defAoa.push([d.cod, d.nombre, d.campo, d.valor, d.motivo]));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(defAoa), 'Campos aplicados por defecto');
    }
    return wb;
  }

  function novInvCldBuildFN(){
    const d=new Date();
    const p=x=>String(x).padStart(2,'0');
    return 'inventarios_novasoft_wo_cloud_'+d.getFullYear()+'_'+p(d.getMonth()+1)+'_'+p(d.getDate())+'.xlsx';
  }

  async function startNovInvCldETL(){
    const file=NOV_INV_CLD_S.file || (window.__NOVASOFT_INV_S && window.__NOVASOFT_INV_S.file);
    if(!file){ alert('Carga el archivo de Novasoft (Exportación de Inventarios).'); return; }

    novInvCldSetStep(3);
    NOV_INV_CLD_LOG.length=0;
    const panel=document.getElementById('inv-logp'); if(panel) panel.innerHTML='';
    novInvCldSetPStep(0); novInvCldSetPct(0,'Iniciando...');
    const t0=Date.now();

    try{
      novInvCldLog('📂 Leyendo archivo de Novasoft...','i','Lectura');
      novInvCldSetPStep(1); novInvCldSetPct(15,'Leyendo archivo...');
      await novInvCldSleep(30);

      const data=await novInvCldReadXlsx(file);
      novInvCldLog('   '+data.rows.length+' registros encontrados','i','Lectura');

      const hdrs=data.hdrs;
      const cCod=novInvCldCol(hdrs,'Codigo');
      const cNom=novInvCldCol(hdrs,'Nombre');
      const cCat=novInvCldCol(hdrs,'Categoria');
      const cUni=novInvCldCol(hdrs,'Unidad_Medida');
      const cImp=novInvCldCol(hdrs,'Impuestos');
      const cBarras=novInvCldCol(hdrs,'Codigo_Barra');
      const cControlado=novInvCldCol(hdrs,'Es controlado por inventario?');
      const cServicio=novInvCldCol(hdrs,'Es servicio?');
      const cPrecioVenta=novInvCldCol(hdrs,'Precio venta / Margen');
      const cReorden=novInvCldCol(hdrs,'Nivel de re-orden (Cantidad minima)');
      const cCantReorden=novInvCldCol(hdrs,'Cantidad de re-orden');
      const cMarca=novInvCldCol(hdrs,'Marca');
      const cModelo=novInvCldCol(hdrs,'Modelo');
      const cDescLarga=novInvCldCol(hdrs,'Descripcion');

      novInvCldSetPStep(2); novInvCldSetPct(35,'Consolidando...');
      novInvCldLog('🔗 Consolidando registros...','i','Consolidación');
      await novInvCldSleep(30);

      const seen=new Set(), out=[], excluded=[], defaults=[];
      const total=data.rows.length;
      const unidadesVistas=new Set();

      for(const r of data.rows){
        const cod=cCod>=0 ? String(r[cCod]||'').trim() : '';
        const nom=cNom>=0 ? String(r[cNom]||'').trim() : '';
        if(!cod){ excluded.push({cod:'', nom, motivo:'Sin código'}); continue; }
        if(seen.has(cod)){ excluded.push({cod, nom, motivo:'Código duplicado'}); continue; }
        seen.add(cod);
        if(!nom){ excluded.push({cod, nom:'', motivo:'Sin nombre/descripción'}); continue; }

        const esServicio=novInvCldEsX(cServicio>=0?r[cServicio]:'');
        const controlado=novInvCldEsX(cControlado>=0?r[cControlado]:'');
        const iva=novInvCldParseIva(cImp>=0?r[cImp]:'');
        const unidad=(cUni>=0 && r[cUni]) ? String(r[cUni]).trim() : 'UND';
        const precioVenta=novInvCldLimpiarNum(cPrecioVenta>=0?r[cPrecioVenta]:0);

        unidadesVistas.add(unidad);

        const notas=[];
        if(cMarca>=0 && r[cMarca]) notas.push('Marca: '+String(r[cMarca]).trim());
        if(cModelo>=0 && r[cModelo]) notas.push('Modelo: '+String(r[cModelo]).trim());
        if(cDescLarga>=0 && r[cDescLarga]) notas.push(String(r[cDescLarga]).trim());

        const row = {
          'Código *': cod,
          'Descripción *': nom,
          'Unidad Medida *': unidad,
          'Tipo Impuesto Ventas *': iva.tipo,
          'Valor IVA *': iva.valor,
          'Suma al Costo*': 'No',
          'Bodega 1 *': 'PRINCIPAL',
          'Maneja Talla - Color': 'No',
          'Maneja Lotes': 'No',
          'Maneja Seriales': 'No',
          'Ver en POS*': 'Si',
          'Pertenece a un Producto*': 'No',
          'Facturar Sin Existencias': (esServicio || !controlado) ? 'Si' : 'No',
          'Centro de Costos': '',
          'Grupo Inventario': cCat>=0 ? String(r[cCat]||'').trim() : '',
          'Existencia Máxima Permitida': 0,
          'Existencia Mínima Permitida': novInvCldLimpiarNum(cReorden>=0?r[cReorden]:0),
          'Existencia Mínima Reorden': novInvCldLimpiarNum(cCantReorden>=0?r[cCantReorden]:0),
          'Otros impuestos 1': '', 'Valor Impuestos 1': 0,
          'Otros Impuestos 2': '', 'Valor Impuestos 2': 0,
          'Bodega 2': '', 'Bodega 3': '',
          'Utilidad Estimada': '',
          'Favoritos POS': 'No',
          'Código de Barras': (cBarras>=0 && r[cBarras]) ? String(r[cBarras]).trim() : '',
          'Codigo Fabricación': '',
          'Activo': 'Si',
          'Nombre Lista Precios 1': 'Precio de Venta',
          'Valor Lista Precios 1': precioVenta,
          'Nombre Lista Precios 2': '', 'Valor Lista Precios 2': '',
          'Nombre Lista Precios 3': '', 'Valor Lista Precios 3': '',
          'Nombre Lista Precios 4': '', 'Valor Lista Precios 4': '',
          'Nombre Lista Precios 5': '', 'Valor Lista Precios 5': '',
          'Nombre Lista Precios 6': '', 'Valor Lista Precios 6': '',
          'Tallas': '', 'Colores': ''
        };
        out.push(row);

        if(!precioVenta) defaults.push({cod, nombre:nom, campo:'Precio de Venta', valor:0, motivo:'Precio venta/Margen vacío o cero en origen'});
      }

      novInvCldSetPStep(3); novInvCldSetPct(60,'Transformando...');
      await novInvCldSleep(30);
      novInvCldLog('🔄 Transformados: '+out.length+' registros ('+excluded.length+' excluidos)','o','Transformación');

      const unidadesSospechosas = [...unidadesVistas].filter(u => u!=='UND' && !/^(und|unidad|kg|kilo|lt|litro|gr|gramo|mt|metro|caja|paquete|servicio)/i.test(u));
      if(unidadesSospechosas.length>0){
        novInvCldLog('   ⚠ '+unidadesSospechosas.length+' valor(es) distintos en "Unidad de Medida" no parecen unidades estándar de World Office: '+unidadesSospechosas.join(', ')+' — revísalos en la hoja "Campos aplicados por defecto" antes de importar.','w','Transformación');
        unidadesSospechosas.forEach(u=>defaults.push({cod:'(varios)', nombre:'', campo:'Unidad Medida', valor:u, motivo:'Código interno de Novasoft trasladado tal cual — verifica que exista esa unidad de medida en tu cuenta de World Office Cloud, o reemplázalo por UND/SERVICIO antes de importar'}));
      }

      novInvCldSetPStep(4); novInvCldSetPct(80,'Generando Excel...');
      await novInvCldSleep(30);
      novInvCldLog('📊 Construyendo archivo Excel...','i','Escritura');

      NOV_INV_CLD_WB = novInvCldBuildWB(out, NOV_INV_CLD_LOG, {
        registros_entrada: total, registros_salida: out.length,
        errores: 0, warnings: unidadesSospechosas.length
      }, excluded, defaults);

      const dur=((Date.now()-t0)/1000).toFixed(1);
      novInvCldSetPct(100,'¡Listo!'); novInvCldSetPStep(5);
      novInvCldLog('✅ Excel generado en '+dur+'s — '+out.length+' registros','o','Escritura');

      const fn=novInvCldBuildFN();
      const fnEl=document.getElementById('inv-dl-fn'); if(fnEl) fnEl.textContent=fn;
      const stIn=document.getElementById('inv-st-in'); if(stIn) stIn.textContent=total;
      const stOk=document.getElementById('inv-st-ok'); if(stOk) stOk.textContent=out.length;

      try{
        await api('POST','/migrations',{
          filename_out:fn, orig_soft:'Novasoft', dest_soft:'World Office Cloud',
          module:'Inventarios', records_in:total, records_out:out.length,
          errors:0, warnings:unidadesSospechosas.length, duration_sec:parseFloat(dur), status:'completed'
        }, AUTH.token);
      }catch(e){}

      novInvCldSetStep(4);
    }catch(err){
      novInvCldLog('❌ Error: '+err.message,'e','Pipeline');
      console.error(err);
    }
  }

  function novInvCldDoDownload(){
    if(!NOV_INV_CLD_WB){ alert('Primero ejecuta el proceso ETL'); return; }
    XLSX.writeFile(NOV_INV_CLD_WB, (document.getElementById('inv-dl-fn')||{}).textContent || novInvCldBuildFN());
  }

  // ── UI helpers propios — misma convención de ids que usa SIIMED en
  //    esta página (inv-wt/inv-s/inv-ps/inv-pbar/inv-ppct/inv-pph, todos
  //    con prefijo "inv-" porque Inventarios tiene su propio wizard,
  //    separado del de Terceros). ─────────────────────────────────────
  function novInvCldSetStep(n){
    for(let i=1;i<=4;i++){
      const wz=document.getElementById('inv-wt'+i);
      if(wz) wz.className='wz'+(i<n?' done':i===n?' on':'');
      const sec=document.getElementById('inv-s'+i);
      if(sec) sec.style.display=(i===n)?'block':'none';
    }
  }
  function novInvCldSetPStep(n){
    for(let i=0;i<=5;i++){
      const el=document.getElementById('inv-ps'+i);
      if(!el) continue;
      el.classList.toggle('act', i===n);
      el.classList.toggle('don', i<n);
    }
  }
  function novInvCldSetPct(pct, msg){
    const pb=document.getElementById('inv-pbar');
    const pp=document.getElementById('inv-ppct');
    const ph=document.getElementById('inv-pph');
    if(pb) pb.style.width=pct+'%';
    if(pp) pp.textContent=pct+'%';
    if(ph && msg) ph.textContent=msg;
  }

  // ══════════════════════════════════════════════════════════════
  // INSTALACIÓN EN LA PÁGINA
  // ══════════════════════════════════════════════════════════════
  function novInvCldInstall(){
    const sorigEl = document.getElementById('inv-sorig');
    const fslotsEl = document.querySelector('#inv-s2 .fslots');
    if(!sorigEl || !fslotsEl) return;

    if(!sorigEl.querySelector('option[value="Novasoft"]')){
      const opt=document.createElement('option');
      opt.value='Novasoft'; opt.textContent='Novasoft';
      sorigEl.appendChild(opt);
    }

    window.__NOVASOFT_INV_S = window.__NOVASOFT_INV_S || { file:null };

    if(!document.getElementById('sl-nov-inv')){
      const slotHTML =
        '<div class="fslot" id="sl-nov-inv" style="display:none">'+
          '<input type="file" id="f-nov-inv" accept=".xlsx,.xls" onchange="window.__novInvOnFile(this)">'+
          '<div class="fs-badge badge-req">Obligatorio</div>'+
          '<div class="fs-ico">📦</div>'+
          '<div class="fs-name">Inventarios Novasoft.xlsx</div>'+
          '<div class="fs-desc">Exportación directa de Novasoft (Inventarios/Productos)</div>'+
          '<div class="fs-sel" id="nm-nov-inv"></div>'+
        '</div>';
      fslotsEl.insertAdjacentHTML('beforeend', slotHTML);
    }

    window.__novInvOnFile = window.__novInvOnFile || function(input){
      const f=input.files[0]; if(!f) return;
      const slot=document.getElementById('sl-nov-inv'), nm=document.getElementById('nm-nov-inv');
      if(slot) slot.className='fslot ok';
      if(nm) nm.textContent=f.name;
      window.__NOVASOFT_INV_S.file=f;
      NOV_INV_CLD_S.file=f;
    };
    const _prevOnFile = window.__novInvOnFile;
    window.__novInvOnFile = function(input){
      _prevOnFile(input);
      if(window.__NOVASOFT_INV_S && window.__NOVASOFT_INV_S.file) NOV_INV_CLD_S.file = window.__NOVASOFT_INV_S.file;
    };
    if(window.__NOVASOFT_INV_S.file) NOV_INV_CLD_S.file = window.__NOVASOFT_INV_S.file;

    // ── Alternar visibilidad: SOLO oculta el slot compartido de Siigo
    //    ("sl-inv-m") cuando el origen elegido ES Novasoft, y SOLO lo
    //    restaura cuando nosotros fuimos quienes lo ocultamos. Esto es
    //    DELIBERADAMENTE distinto del patrón que usa hoy
    //    inventarios_siimed_erp_to_wo_cloud.js
    //    (`siigoSlot.style.display = isSiimed ? 'none' : ''`), que
    //    fuerza ese slot visible para CUALQUIER otro origen — detectado
    //    en la revisión de este proyecto como un riesgo latente (hoy no
    //    causa síntomas visibles solo porque el toggle de Logro, que se
    //    carga después, lo vuelve a corregir). No se repite ese patrón
    //    aquí para no sumar un quinto origen compitiendo por el mismo
    //    slot sin dueño claro. ──────────────────────────────────────
    let _novInvHidBase = false;
    function novInvToggle(){
      const isNov = sorigEl.value === 'Novasoft';
      const siigoSlot = document.getElementById('sl-inv-m');
      const novSlot = document.getElementById('sl-nov-inv');
      if(isNov){
        if(siigoSlot){ siigoSlot.style.display='none'; _novInvHidBase=true; }
      } else if(_novInvHidBase){
        if(siigoSlot) siigoSlot.style.display='';
        _novInvHidBase=false;
      }
      if(novSlot) novSlot.style.display = isNov ? '' : 'none';
    }
    sorigEl.addEventListener('change', novInvToggle);
    novInvToggle();

    const _origRouteInvETL = window.routeInvETL;
    window.routeInvETL = function(){
      const orig=(document.getElementById('inv-sorig')||{}).value;
      const dest=(document.getElementById('inv-sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Cloud'){ startNovInvCldETL(); return; }
      if(typeof _origRouteInvETL==='function') _origRouteInvETL();
    };
    const _origRouteInvDownload = window.routeInvDownload;
    window.routeInvDownload = function(){
      const orig=(document.getElementById('inv-sorig')||{}).value;
      const dest=(document.getElementById('inv-sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Cloud'){ novInvCldDoDownload(); return; }
      if(typeof _origRouteInvDownload==='function') _origRouteInvDownload();
    };
    const _origShowPg = window.showPg;
    window.showPg = function(name){
      if(typeof _origShowPg==='function') _origShowPg(name);
      if(name==='inventarios'){
        setTimeout(()=>{
          NOV_INV_CLD_S.file=null;
          if(window.__NOVASOFT_INV_S) window.__NOVASOFT_INV_S.file=null;
          const slot=document.getElementById('sl-nov-inv'); if(slot) slot.className='fslot';
          const nm=document.getElementById('nm-nov-inv'); if(nm) nm.textContent='';
          const inp=document.getElementById('f-nov-inv'); if(inp) inp.value='';
          novInvToggle();
        }, 0);
      }
    };
  }

  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded', novInvCldInstall);
  } else {
    novInvCldInstall();
  }

})();
