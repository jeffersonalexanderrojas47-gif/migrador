// ══════════════════════════════════════════════════════════════════
// ETL: Inventarios — Novasoft → World Office Escritorio
// Módulo: inventarios_novasoft_to_wo_escritorio.js
//
// ARCHIVO NUEVO — NO MODIFICA NINGÚN ARCHIVO EXISTENTE DE LA PLATAFORMA.
// Hermano de inventarios_novasoft_to_wo_cloud.js, COMPLETAMENTE
// SEPARADO (no comparte funciones), solo el File subido por el usuario
// vía window.__NOVASOFT_INV_S. Ver ese archivo para el detalle de la
// estructura de origen (Novasoft, 42 columnas).
//
// AUTOCONTENIDO — no depende de otros módulos de "inventarios".
// ══════════════════════════════════════════════════════════════════

(function(){
  'use strict';

  const NOV_INV_ESC_S = { file:null };
  let NOV_INV_ESC_WB = null;
  const NOV_INV_ESC_LOG = [];

  function novInvEscLog(msg, lvl, fase){
    const ts=new Date().toISOString();
    NOV_INV_ESC_LOG.push({ts, fase:fase||'', lvl:lvl||'i', msg});
    const panel=document.getElementById('inv-logp');
    if(!panel) return;
    const now=new Date().toLocaleTimeString('es-CO',{hour12:false});
    const css={i:'li',w:'lw',o:'lo',e:'le-e'}[lvl]||'li';
    panel.innerHTML+='<div class="le"><span class="lt">'+now+'</span><span class="'+css+'">'+msg+'</span></div>';
    panel.scrollTop=panel.scrollHeight;
  }
  function novInvEscSleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
  function novInvEscLimpiarNum(x){
    if(x===undefined||x===null||x==='') return 0;
    const n=Number(String(x).replace(/[^0-9.\-]/g,''));
    return isNaN(n) ? 0 : n;
  }
  function novInvEscCol(hdrs, name){
    return hdrs.findIndex(h=>String(h||'').trim().toLowerCase()===name.toLowerCase());
  }
  function novInvEscEsX(v){ return String(v||'').trim().toUpperCase()==='X'; }

  function novInvEscParseIva(raw){
    const s=String(raw||'');
    const m=s.match(/IVA[\s-]*([0-9]+)/i);
    if(m) return { tipo:'Gravado', valor:Number(m[1])/100 };
    if(/exento/i.test(s)) return { tipo:'Exento', valor:0 };
    if(/exclu/i.test(s)) return { tipo:'Excluido', valor:0 };
    return { tipo:'Excluido', valor:0 };
  }

  // ── 88 columnas destino — misma plantilla WO Escritorio de
  //    Inventarios ya usada por SIIMED ERP → Escritorio
  //    (inventarios_siimed_erp_to_wo_escritorio.js). ──────────────────
  const NOV_INV_ESC_COLS = [
    'Código','Descripción','Activo','Exis. Máxima','Exis. Mínima',
    'Punto Reorden','Unid. Medida','Precio 1','Precio 2','Precio 3',
    'Precio 4','Grupo Uno','Iva ','Tipo Iva','Clasificación',
    'Clasificación Niif','Producto','Facturar sin Existen.','Pertenece Produc.',
    'Producto Proceso','Maneja Seriales','Observaciones','Verificar Utilidad',
    'Utilidad Estimada','Arancel','Impoconsumo','Porcentaje de impoconsumo',
    'ImpoConsumo al Costo','Iva Mayor Vr al costo','Gasto que afecta el Costo',
    'Centro Costos','Código Barras','Favorito POS','Imagen POS','Impresora',
    'Ocultar Imprimir','Código Internacional','Grupo Dos','Grupo Tres',
    'Grupo Cuatro','Grupo Cinco','Grupo Seis','Grupo Siete','Grupo Ocho',
    'Grupo Nueve','Grupo Diez',
    'Precio 5','Precio 6','Precio 7','Precio 8','Precio 9','Precio 10',
    'Precio 11','Precio 12','Precio 13','Precio 14','Precio 15','Precio 16',
    'Precio 17','Precio 18','Precio 19','Precio 20','Precio 21','Precio 22',
    'Precio 23','Precio 24','Precio 25','Precio 26','Precio 27','Precio 28',
    'Precio 29','Precio 30',
    'Personalizado 1','Personalizado 2','Personalizado 3','Personalizado 4',
    'Personalizado 5','Personalizado 6','Personalizado 7','Personalizado 8',
    'Personalizado 9','Personalizado 10','Personalizado 11','Personalizado 12',
    'Personalizado 13','Personalizado 14','Personalizado 15','Código Centro Costos'
  ];

  async function novInvEscReadXlsx(file){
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

  function novInvEscBuildWB(rows, logEntries, stats, excluded, defaults){
    const wb=XLSX.utils.book_new();
    const aoa=[NOV_INV_ESC_COLS.slice()];
    rows.forEach(r=>aoa.push(NOV_INV_ESC_COLS.map(c=>{const v=r[c]; return (v===''||v===undefined)?null:v??null;})));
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

  function novInvEscBuildFN(){
    const d=new Date();
    const p=x=>String(x).padStart(2,'0');
    return 'inventarios_novasoft_wo_escritorio_'+d.getFullYear()+'_'+p(d.getMonth()+1)+'_'+p(d.getDate())+'.xlsx';
  }

  // ── UI helpers propios — mismos ids que usa SIIMED en esta página. ─
  function novInvEscSetStep(n){
    for(let i=1;i<=4;i++){
      const wz=document.getElementById('inv-wt'+i);
      if(wz) wz.className='wz'+(i<n?' done':i===n?' on':'');
      const sec=document.getElementById('inv-s'+i);
      if(sec) sec.style.display=(i===n)?'block':'none';
    }
  }
  function novInvEscSetPStep(n){
    for(let i=0;i<=5;i++){
      const el=document.getElementById('inv-ps'+i);
      if(!el) continue;
      el.classList.toggle('act', i===n);
      el.classList.toggle('don', i<n);
    }
  }
  function novInvEscSetPct(pct, msg){
    const pb=document.getElementById('inv-pbar');
    const pp=document.getElementById('inv-ppct');
    const ph=document.getElementById('inv-pph');
    if(pb) pb.style.width=pct+'%';
    if(pp) pp.textContent=pct+'%';
    if(ph && msg) ph.textContent=msg;
  }

  async function startNovInvEscETL(){
    const file=NOV_INV_ESC_S.file || (window.__NOVASOFT_INV_S && window.__NOVASOFT_INV_S.file);
    if(!file){ alert('Carga el archivo de Novasoft (Exportación de Inventarios).'); return; }

    novInvEscSetStep(3);
    NOV_INV_ESC_LOG.length=0;
    const panel=document.getElementById('inv-logp'); if(panel) panel.innerHTML='';
    novInvEscSetPStep(0); novInvEscSetPct(0,'Iniciando...');
    const t0=Date.now();

    try{
      novInvEscLog('📂 Leyendo archivo de Novasoft...','i','Lectura');
      novInvEscSetPStep(1); novInvEscSetPct(15,'Leyendo archivo...');
      await novInvEscSleep(30);

      const data=await novInvEscReadXlsx(file);
      novInvEscLog('   '+data.rows.length+' registros encontrados','i','Lectura');

      const hdrs=data.hdrs;
      const cCod=novInvEscCol(hdrs,'Codigo');
      const cNom=novInvEscCol(hdrs,'Nombre');
      const cCat=novInvEscCol(hdrs,'Categoria');
      const cUni=novInvEscCol(hdrs,'Unidad_Medida');
      const cImp=novInvEscCol(hdrs,'Impuestos');
      const cBarras=novInvEscCol(hdrs,'Codigo_Barra');
      const cControlado=novInvEscCol(hdrs,'Es controlado por inventario?');
      const cServicio=novInvEscCol(hdrs,'Es servicio?');
      const cPrecioVenta=novInvEscCol(hdrs,'Precio venta / Margen');
      const cReorden=novInvEscCol(hdrs,'Nivel de re-orden (Cantidad minima)');
      const cCantReorden=novInvEscCol(hdrs,'Cantidad de re-orden');
      const cMarca=novInvEscCol(hdrs,'Marca');
      const cModelo=novInvEscCol(hdrs,'Modelo');
      const cDescLarga=novInvEscCol(hdrs,'Descripcion');

      novInvEscSetPStep(2); novInvEscSetPct(35,'Consolidando...');
      novInvEscLog('🔗 Consolidando registros...','i','Consolidación');
      await novInvEscSleep(30);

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

        const esServicio=novInvEscEsX(cServicio>=0?r[cServicio]:'');
        const controlado=novInvEscEsX(cControlado>=0?r[cControlado]:'');
        const iva=novInvEscParseIva(cImp>=0?r[cImp]:'');
        const unidad=(cUni>=0 && r[cUni]) ? String(r[cUni]).trim() : 'UND';
        const precioVenta=novInvEscLimpiarNum(cPrecioVenta>=0?r[cPrecioVenta]:0);

        unidadesVistas.add(unidad);

        const notas=[];
        if(cMarca>=0 && r[cMarca]) notas.push('Marca: '+String(r[cMarca]).trim());
        if(cModelo>=0 && r[cModelo]) notas.push('Modelo: '+String(r[cModelo]).trim());
        if(cDescLarga>=0 && r[cDescLarga]) notas.push(String(r[cDescLarga]).trim());

        const row = {
          'Código': cod,
          'Descripción': nom,
          'Activo': -1,
          'Exis. Máxima': 0,
          'Exis. Mínima': novInvEscLimpiarNum(cReorden>=0?r[cReorden]:0),
          'Punto Reorden': novInvEscLimpiarNum(cCantReorden>=0?r[cCantReorden]:0),
          'Unid. Medida': unidad,
          'Precio 1': precioVenta, 'Precio 2': null, 'Precio 3': null, 'Precio 4': null,
          'Grupo Uno': cCat>=0 ? String(r[cCat]||'').trim() : null,
          'Iva ': iva.valor,
          'Tipo Iva': iva.tipo,
          'Clasificación': esServicio ? 'Servicio' : 'Producto',
          'Clasificación Niif': null,
          'Producto': esServicio ? 'Servicio' : 'Producto',
          'Facturar sin Existen.': (esServicio || !controlado) ? -1 : 0,
          'Pertenece Produc.': 0,
          'Producto Proceso': 0,
          'Maneja Seriales': 0,
          'Observaciones': notas.join(' | ')||null,
          'Verificar Utilidad': 0,
          'Utilidad Estimada': null,
          'Arancel': null,
          'Impoconsumo': 0,
          'Porcentaje de impoconsumo': null,
          'ImpoConsumo al Costo': null,
          'Iva Mayor Vr al costo': null,
          'Gasto que afecta el Costo': null,
          'Centro Costos': null,
          'Código Barras': (cBarras>=0 && r[cBarras]) ? String(r[cBarras]).trim() : null,
          'Favorito POS': 0,
          'Imagen POS': null,'Impresora': null,'Ocultar Imprimir': null,
          'Código Internacional': null,
          'Grupo Dos': null,'Grupo Tres': null,'Grupo Cuatro': null,'Grupo Cinco': null,
          'Grupo Seis': null,'Grupo Siete': null,'Grupo Ocho': null,'Grupo Nueve': null,'Grupo Diez': null,
          'Precio 5': null,'Precio 6': null,'Precio 7': null,'Precio 8': null,'Precio 9': null,'Precio 10': null,
          'Precio 11': null,'Precio 12': null,'Precio 13': null,'Precio 14': null,'Precio 15': null,'Precio 16': null,
          'Precio 17': null,'Precio 18': null,'Precio 19': null,'Precio 20': null,'Precio 21': null,'Precio 22': null,
          'Precio 23': null,'Precio 24': null,'Precio 25': null,'Precio 26': null,'Precio 27': null,'Precio 28': null,
          'Precio 29': null,'Precio 30': null,
          'Personalizado 1': null,'Personalizado 2': null,'Personalizado 3': null,'Personalizado 4': null,
          'Personalizado 5': null,'Personalizado 6': null,'Personalizado 7': null,'Personalizado 8': null,
          'Personalizado 9': null,'Personalizado 10': null,'Personalizado 11': null,'Personalizado 12': null,
          'Personalizado 13': null,'Personalizado 14': null,'Personalizado 15': null,
          'Código Centro Costos': null
        };
        out.push(row);

        if(!precioVenta) defaults.push({cod, nombre:nom, campo:'Precio 1', valor:0, motivo:'Precio venta/Margen vacío o cero en origen'});
      }

      novInvEscSetPStep(3); novInvEscSetPct(60,'Transformando...');
      await novInvEscSleep(30);
      novInvEscLog('🔄 Transformados: '+out.length+' registros ('+excluded.length+' excluidos)','o','Transformación');

      const unidadesSospechosas = [...unidadesVistas].filter(u => u!=='UND' && !/^(und|unidad|kg|kilo|lt|litro|gr|gramo|mt|metro|caja|paquete|servicio)/i.test(u));
      if(unidadesSospechosas.length>0){
        novInvEscLog('   ⚠ '+unidadesSospechosas.length+' valor(es) distintos en "Unidad de Medida" no parecen unidades estándar de World Office: '+unidadesSospechosas.join(', ')+' — revísalos antes de importar.','w','Transformación');
        unidadesSospechosas.forEach(u=>defaults.push({cod:'(varios)', nombre:'', campo:'Unid. Medida', valor:u, motivo:'Código interno de Novasoft trasladado tal cual — verifica que exista esa unidad de medida en tu cuenta de World Office Escritorio, o reemplázalo por UND/SERVICIO antes de importar'}));
      }

      novInvEscSetPStep(4); novInvEscSetPct(80,'Generando Excel...');
      await novInvEscSleep(30);
      novInvEscLog('📊 Construyendo archivo Excel...','i','Escritura');

      NOV_INV_ESC_WB = novInvEscBuildWB(out, NOV_INV_ESC_LOG, {
        registros_entrada: total, registros_salida: out.length,
        errores: 0, warnings: unidadesSospechosas.length
      }, excluded, defaults);

      const dur=((Date.now()-t0)/1000).toFixed(1);
      novInvEscSetPct(100,'¡Listo!'); novInvEscSetPStep(5);
      novInvEscLog('✅ Excel generado en '+dur+'s — '+out.length+' registros','o','Escritura');

      const fn=novInvEscBuildFN();
      const fnEl=document.getElementById('inv-dl-fn'); if(fnEl) fnEl.textContent=fn;
      const lbl=document.getElementById('inv-dl-dest'); if(lbl) lbl.textContent='Para importar en World Office Escritorio';
      const stIn=document.getElementById('inv-st-in'); if(stIn) stIn.textContent=total;
      const stOk=document.getElementById('inv-st-ok'); if(stOk) stOk.textContent=out.length;

      try{
        await api('POST','/migrations',{
          filename_out:fn, orig_soft:'Novasoft', dest_soft:'World Office Escritorio',
          module:'Inventarios', records_in:total, records_out:out.length,
          errors:0, warnings:unidadesSospechosas.length, duration_sec:parseFloat(dur), status:'completed'
        }, AUTH.token);
      }catch(e){}

      novInvEscSetStep(4);
    }catch(err){
      novInvEscLog('❌ Error: '+err.message,'e','Pipeline');
      console.error(err);
    }
  }

  function novInvEscDoDownload(){
    if(!NOV_INV_ESC_WB){ alert('Primero ejecuta el proceso ETL'); return; }
    XLSX.writeFile(NOV_INV_ESC_WB, (document.getElementById('inv-dl-fn')||{}).textContent || novInvEscBuildFN());
  }

  // ══════════════════════════════════════════════════════════════
  // INSTALACIÓN EN LA PÁGINA
  // ══════════════════════════════════════════════════════════════
  function novInvEscInstall(){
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
      NOV_INV_ESC_S.file=f;
    };
    const _prevOnFile = window.__novInvOnFile;
    window.__novInvOnFile = function(input){
      _prevOnFile(input);
      if(window.__NOVASOFT_INV_S && window.__NOVASOFT_INV_S.file) NOV_INV_ESC_S.file = window.__NOVASOFT_INV_S.file;
    };
    if(window.__NOVASOFT_INV_S.file) NOV_INV_ESC_S.file = window.__NOVASOFT_INV_S.file;

    // Misma corrección de toggle "no forzar visible" que en el módulo
    // hermano Cloud (ver ese archivo para la explicación completa).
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
      if(orig==='Novasoft' && dest==='World Office Escritorio'){ startNovInvEscETL(); return; }
      if(typeof _origRouteInvETL==='function') _origRouteInvETL();
    };
    const _origRouteInvDownload = window.routeInvDownload;
    window.routeInvDownload = function(){
      const orig=(document.getElementById('inv-sorig')||{}).value;
      const dest=(document.getElementById('inv-sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Escritorio'){ novInvEscDoDownload(); return; }
      if(typeof _origRouteInvDownload==='function') _origRouteInvDownload();
    };
    const _origShowPg = window.showPg;
    window.showPg = function(name){
      if(typeof _origShowPg==='function') _origShowPg(name);
      if(name==='inventarios'){
        setTimeout(()=>{
          NOV_INV_ESC_S.file=null;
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
    document.addEventListener('DOMContentLoaded', novInvEscInstall);
  } else {
    novInvEscInstall();
  }

})();
