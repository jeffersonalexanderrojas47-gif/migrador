// ══════════════════════════════════════════════════════════════════
// ETL: Empleados — Novasoft → World Office Escritorio
// Módulo: empleados_novasoft_to_wo_escritorio.js
//
// ARCHIVO NUEVO — NO MODIFICA NINGÚN ARCHIVO EXISTENTE DE LA PLATAFORMA.
// Hermano de empleados_novasoft_to_wo_cloud.js, COMPLETAMENTE SEPARADO
// (no comparte funciones), solo el File subido por el usuario vía
// window.__NOVASOFT_EMP_S. Ver ese archivo para el detalle de la
// estructura de origen (Novasoft, 68 columnas, un solo archivo con
// datos personales + contrato).
//
// DESTINO: plantilla "plantilla-nomina_woEscritorio.xlsx" → hoja
// "Información Empleados" (55 columnas), la misma que ya usa
// empleados_siigo_nube_to_wo_escritorio.js (EMP_ESC_COLS). Esta es la
// ÚNICA plantilla de Empleados de este proyecto que tiene un campo de
// sexo ("Sexo") — en Siigo Nube ese campo siempre queda vacío porque
// Siigo no lo exporta; Novasoft SÍ trae la columna "Genero" (valores
// vistos en el archivo de referencia: "M" y "F"), así que este módulo
// es el primero en poblar ese campo. Ver la respuesta en el chat sobre
// qué hacer con valores que no sean M/F.
//
// AUTOCONTENIDO — no depende de otros módulos de "empleados".
// ══════════════════════════════════════════════════════════════════

(function(){
  'use strict';

  const NOV_EMP_ESC_S = { file:null };
  let NOV_EMP_ESC_WB = null;
  const NOV_EMP_ESC_LOG = [];
  const NOV_EMP_ESC_EXCL = [];

  function novEmpEscLog(msg, lvl, fase){
    const ts=new Date().toISOString();
    NOV_EMP_ESC_LOG.push({ts, fase:fase||'', lvl:lvl||'i', msg});
    const panel=document.getElementById('emp-logp');
    if(!panel) return;
    const now=new Date().toLocaleTimeString('es-CO',{hour12:false});
    const css={i:'li',w:'lw',o:'lo',e:'le-e'}[lvl]||'li';
    panel.innerHTML+='<div class="le"><span class="lt">'+now+'</span><span class="'+css+'">'+msg+'</span></div>';
    panel.scrollTop=panel.scrollHeight;
  }
  function novEmpEscSleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
  function novEmpEscCol(hdrs, name){
    return hdrs.findIndex(h=>String(h||'').trim().toLowerCase()===name.toLowerCase());
  }
  function novEmpEscQuitarTildes(s){
    return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  }

  const NOV_EMP_ESC_TIPO_ID = {
    'cc':'CC','ce':'Cédula de extranjería','ti':'TI','pa':'PASAPORTE','pas':'PASAPORTE',
    'nit':'NIT','rc':'REGISTRO CIVIL','pep':'Permiso especial de permanencia'
  };
  function novEmpEscMapTipoDoc(raw){
    const k=String(raw||'').toLowerCase().trim().replace(/[^a-z]/g,'');
    return NOV_EMP_ESC_TIPO_ID[k] || 'CC';
  }

  const NOV_EMP_ESC_CONTRATO = {
    'tf':'Fijo','ti':'Indefinido','ol':'Labor Contratada',
    'ap':'Definido menos de un año','pr':'Definido menos de un año'
  };
  function novEmpEscMapContrato(raw){
    const k=String(raw||'').toLowerCase().trim();
    return NOV_EMP_ESC_CONTRATO[k] || (raw ? String(raw).trim() : 'Indefinido');
  }

  function novEmpEscMapArea(raw){
    const k = novEmpEscQuitarTildes(String(raw||'')).toLowerCase().trim();
    if(k.includes('admin')) return 'Administrativa';
    if(k.includes('produc')) return 'Produccion';
    if(k.includes('venta')) return 'Ventas';
    if(k.includes('operat')) return 'Produccion';
    return raw ? String(raw).trim() : 'Administrativa';
  }

  const NOV_EMP_ESC_ESTADO_CIVIL = {
    's':'Soltero','c':'Casado','m':'Casado','u':'Unión Libre','v':'Viudo','d':'Divorciado'
  };
  function novEmpEscMapEstadoCivil(raw){
    const k=String(raw||'').toLowerCase().trim();
    return NOV_EMP_ESC_ESTADO_CIVIL[k] || null;
  }

  // ── "Genero" (Novasoft) → "Sexo" (World Office Escritorio). La
  //    plantilla solo admite M/F. Si el valor viene vacío o es
  //    distinto de M/F, NO se adivina: se deja en blanco y se registra
  //    en "Campos aplicados por defecto" para revisión manual — mismo
  //    criterio conservador que usa el resto del proyecto para
  //    cualquier campo ambiguo (ver respuesta en el chat). ───────────
  function novEmpEscMapSexo(raw, id, nombre, defaults){
    const k=String(raw||'').trim().toUpperCase();
    if(k==='M'||k==='F') return k;
    if(!k){
      defaults.push({id, nombre, campo:'Sexo', valor:'(vacío)', motivo:'Campo "Genero" vacío en Novasoft — la plantilla de World Office solo acepta M/F; se deja en blanco para revisión manual'});
    } else {
      defaults.push({id, nombre, campo:'Sexo', valor:k+' (sin migrar)', motivo:'Valor de "Genero" distinto de M/F — la plantilla de World Office Escritorio solo acepta M o F; se deja en blanco para que lo confirmes manualmente'});
    }
    return null;
  }

  function novEmpEscFecha(x){
    if(!x) return null;
    return String(x).trim()||null;
  }

  // ── 55 columnas destino — misma plantilla WO Escritorio de
  //    Empleados ya usada por empleados_siigo_nube_to_wo_escritorio.js
  //    (EMP_ESC_COLS). ──────────────────────────────────────────────
  const NOV_EMP_ESC_COLS = [
    'Tipo Identificación','Identificación','Identificación Ciudad',
    'Primer Nombre','Segundo Nombre','Primer Apellido','Segundo Apellido',
    'Tipo Contrato','Fecha Ingreso','Area','Clase','Empresa','Cargo','Sueldo',
    'Periodo Pago','Centro Costos','Clasificación Dian',
    'Cesantias','IntCesantias','Prima ','Vacaciones','Ret. Fte',
    'Fecha Nacimiento','Ciudad','Tipo Dirección','Direccion','Teléfono','E_Mail',
    'Número hijos','Estado Civil','Declarante','Dotación',
    'Tipo Cuenta ','Número Cuenta ','Banco Cuenta',
    'Tipo Sena','Fecha Fin Periodo Prueba','Fecha Fin Contrato',
    'ARL','Fecha Afil. ARL','Tarifa ARL',
    'EPS','Fecha Afil. EPS',
    'Pensión','Fecha Afil. AFP',
    'Fondo Cesantias','Fecha Afil. Fondo Cesantías',
    'Caja de Compensacion','Fecha Afil. Caja',
    'Código Centro Costos','Libreta Militar No.','Sexo',
    'Centro De Trabajo','Tipo Cotizante','Sub tipo Cotizante'
  ];

  async function novEmpEscReadXlsx(file){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=e=>{
        try{
          const wb=XLSX.read(new Uint8Array(e.target.result), {type:'array', cellText:true, raw:false});
          const ws=wb.Sheets[wb.SheetNames[0]];
          const all=XLSX.utils.sheet_to_json(ws, {header:1, defval:''});
          let hi=0;
          for(let i=0;i<Math.min(all.length,10);i++){
            const row=(all[i]||[]).map(v=>String(v||'').trim().toLowerCase());
            if(row.includes('numero documento empleado') || (row.includes('tipo documento empleado')&&row.includes('primer nombre'))){ hi=i; break; }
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

  function novEmpEscBuildWB(rows, logEntries, stats, excluded, defaults){
    const wb=XLSX.utils.book_new();
    const aoa=[NOV_EMP_ESC_COLS.slice()];
    rows.forEach(r=>aoa.push(NOV_EMP_ESC_COLS.map(c=>r[c]??null)));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Información Empleados');

    const logsAoa=[['timestamp','fase','nivel','mensaje']];
    (logEntries||[]).forEach(e=>logsAoa.push([e.ts, e.fase, e.lvl==='e'?'ERROR':e.lvl==='w'?'WARN':'INFO', e.msg]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(logsAoa), 'Logs');

    const s=stats||{};
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Métrica','Valor'],
      ['registros_entrada', s.registros_entrada||0],
      ['registros_salida', rows.length]
    ]), 'Estadísticas');

    const exAoa=[['Identificación','Nombre','Motivo']];
    (excluded||[]).forEach(e=>exAoa.push([e.id, e.nombre, e.motivo]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exAoa), 'Excluidos');

    if(defaults && defaults.length>0){
      const defAoa=[['Identificación','Nombre','Campo','Valor Aplicado','Motivo']];
      defaults.forEach(d=>defAoa.push([d.id, d.nombre, d.campo, d.valor, d.motivo]));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(defAoa), 'Campos aplicados por defecto');
    }
    return wb;
  }

  function novEmpEscBuildFN(){
    const d=new Date();
    const p=x=>String(x).padStart(2,'0');
    return 'empleados_novasoft_wo_escritorio_'+d.getFullYear()+'_'+p(d.getMonth()+1)+'_'+p(d.getDate())+'.xlsx';
  }

  async function startNovEmpEscETL(){
    const file = NOV_EMP_ESC_S.file || (window.__NOVASOFT_EMP_S && window.__NOVASOFT_EMP_S.file);
    if(!file){ alert('Carga el archivo de Novasoft (Empleados con contratos vigentes).'); return; }

    empSetStep(3);
    NOV_EMP_ESC_LOG.length=0; NOV_EMP_ESC_EXCL.length=0;
    const panel=document.getElementById('emp-logp'); if(panel) panel.innerHTML='';
    empSetPStep(0); empSetPct(0,'Iniciando...');
    const t0=Date.now();

    try{
      novEmpEscLog('📂 Leyendo archivo de Novasoft...','i','Lectura');
      empSetPStep(1); empSetPct(15,'Leyendo archivo...');
      await novEmpEscSleep(30);

      const data = await novEmpEscReadXlsx(file);
      novEmpEscLog('   '+data.rows.length+' registros encontrados','i','Lectura');
      const hdrs=data.hdrs;

      const cTipoDoc=novEmpEscCol(hdrs,'Tipo documento empleado');
      const cId=novEmpEscCol(hdrs,'Numero documento empleado');
      const cA1=novEmpEscCol(hdrs,'Primer apellido');
      const cA2=novEmpEscCol(hdrs,'Segundo apellido');
      const cP1=novEmpEscCol(hdrs,'Primer nombre');
      const cP2=novEmpEscCol(hdrs,'Segundo nombre');
      const cEmail=novEmpEscCol(hdrs,'Correo electronico');
      const cTel=novEmpEscCol(hdrs,'Numero telefono');
      const cFNac=novEmpEscCol(hdrs,'Fecha nacimiento');
      const cGenero=novEmpEscCol(hdrs,'Genero');
      const cEstadoCivil=novEmpEscCol(hdrs,'Estado civil');
      const cCiudad=novEmpEscCol(hdrs,'Nombre ciudad');
      const cDir=novEmpEscCol(hdrs,'Direccion');
      const cBanco=novEmpEscCol(hdrs,'Nombre banco');
      const cTipoCta=novEmpEscCol(hdrs,'Tipo cuenta');
      const cNumCta=novEmpEscCol(hdrs,'# Cuenta bancaria');
      const cCargo=novEmpEscCol(hdrs,'Cargo');
      const cArea=novEmpEscCol(hdrs,'Area');
      const cCentroCosto=novEmpEscCol(hdrs,'COD Centro de costo');
      const cCodTipoContrato=novEmpEscCol(hdrs,'Codigo tipo contrato');
      const cFIni=novEmpEscCol(hdrs,'Fecha inicio contrato');
      const cFFin=novEmpEscCol(hdrs,'Fecha fin contrato');
      const cSalario=novEmpEscCol(hdrs,'Valor salario');
      const cEps=novEmpEscCol(hdrs,'Eps');
      const cFondoPension=novEmpEscCol(hdrs,'Fondo pensiones');
      const cArl=novEmpEscCol(hdrs,'Arl');
      const cFondoCesantias=novEmpEscCol(hdrs,'Fondo cesantías');

      empSetPStep(2); empSetPct(35,'Consolidando...');
      novEmpEscLog('🔗 Consolidando registros...','i','Consolidación');
      await novEmpEscSleep(30);

      const seen=new Set(), out=[], defaults=[];
      const total=data.rows.length;
      let sinSexo=0;

      for(const r of data.rows){
        const id=String(r[cId]||'').replace(/[^0-9]/g,'').trim();
        const nombreCompleto=[r[cP1],r[cP2],r[cA1],r[cA2]].filter(Boolean).join(' ').trim();
        if(!id){ NOV_EMP_ESC_EXCL.push({id:'', nombre:nombreCompleto, motivo:'sin-identificacion'}); continue; }
        if(seen.has(id)){ NOV_EMP_ESC_EXCL.push({id, nombre:nombreCompleto, motivo:'duplicado'}); continue; }
        seen.add(id);

        const fechaIngreso = novEmpEscFecha(cFIni>=0?r[cFIni]:null);
        const ciudad = (cCiudad>=0 && r[cCiudad]) ? String(r[cCiudad]).trim() : null;
        const dir = (cDir>=0 && r[cDir]) ? String(r[cDir]).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim() : null;
        const sexo = novEmpEscMapSexo(cGenero>=0?r[cGenero]:'', id, nombreCompleto, defaults);
        if(!sexo) sinSexo++;

        const row = {
          'Tipo Identificación': novEmpEscMapTipoDoc(r[cTipoDoc]),
          'Identificación': id,
          'Identificación Ciudad': ciudad,
          'Primer Nombre': String(r[cP1]||'').toUpperCase().trim(),
          'Segundo Nombre': String(r[cP2]||'').toUpperCase().trim()||null,
          'Primer Apellido': String(r[cA1]||'').toUpperCase().trim(),
          'Segundo Apellido': String(r[cA2]||'').toUpperCase().trim()||null,
          'Tipo Contrato': novEmpEscMapContrato(cCodTipoContrato>=0?r[cCodTipoContrato]:''),
          'Fecha Ingreso': fechaIngreso,
          'Area': novEmpEscMapArea(cArea>=0?r[cArea]:''),
          'Clase': 'Normal',
          'Empresa': null,
          'Cargo': (cCargo>=0 && r[cCargo]) ? String(r[cCargo]).trim() : null,
          'Sueldo': (cSalario>=0 && r[cSalario]) ? String(r[cSalario]).replace(/[^0-9]/g,'') : null,
          'Periodo Pago': 'Mensual',
          'Centro Costos': (cCentroCosto>=0 && r[cCentroCosto]) ? String(r[cCentroCosto]).trim() : null,
          'Clasificación Dian': 'Normal',
          'Cesantias': -1, 'IntCesantias': -1, 'Prima ': -1, 'Vacaciones': -1, 'Ret. Fte': -1,
          'Fecha Nacimiento': novEmpEscFecha(cFNac>=0?r[cFNac]:null),
          'Ciudad': ciudad,
          'Tipo Dirección': 'Casa',
          'Direccion': dir,
          'Teléfono': (cTel>=0 && r[cTel]) ? String(r[cTel]).replace(/\D/g,'') : null,
          'E_Mail': (cEmail>=0 && r[cEmail]) ? String(r[cEmail]).trim().toLowerCase() : null,
          'Número hijos': null,
          'Estado Civil': novEmpEscMapEstadoCivil(cEstadoCivil>=0?r[cEstadoCivil]:''),
          'Declarante': null,
          'Dotación': null,
          'Tipo Cuenta ': (cTipoCta>=0 && r[cTipoCta]) ? String(r[cTipoCta]).trim() : null,
          'Número Cuenta ': (cNumCta>=0 && r[cNumCta]) ? String(r[cNumCta]).trim() : null,
          'Banco Cuenta': (cBanco>=0 && r[cBanco]) ? String(r[cBanco]).trim() : null,
          'Tipo Sena': null,
          'Fecha Fin Periodo Prueba': null,
          'Fecha Fin Contrato': novEmpEscFecha(cFFin>=0?r[cFFin]:null),
          'ARL': (cArl>=0 && r[cArl]) ? String(r[cArl]).trim() : null,
          'Fecha Afil. ARL': fechaIngreso,
          'Tarifa ARL': null,
          'EPS': (cEps>=0 && r[cEps]) ? String(r[cEps]).trim() : null,
          'Fecha Afil. EPS': fechaIngreso,
          'Pensión': (cFondoPension>=0 && r[cFondoPension]) ? String(r[cFondoPension]).trim() : null,
          'Fecha Afil. AFP': fechaIngreso,
          'Fondo Cesantias': (cFondoCesantias>=0 && r[cFondoCesantias]) ? String(r[cFondoCesantias]).trim() : null,
          'Fecha Afil. Fondo Cesantías': fechaIngreso,
          'Caja de Compensacion': null,
          'Fecha Afil. Caja': null,
          'Código Centro Costos': null,
          'Libreta Militar No.': null,
          'Sexo': sexo,
          'Centro De Trabajo': null,
          'Tipo Cotizante': 'Dependiente',
          'Sub tipo Cotizante': 'Ninguno'
        };
        out.push(row);

        if(!dir) defaults.push({id, nombre:nombreCompleto, campo:'Dirección', valor:'(vacío)', motivo:'Dirección vacía en origen'});
        if(!row['Estado Civil']) defaults.push({id, nombre:nombreCompleto, campo:'Estado Civil', valor:'(vacío)', motivo:'Estado civil vacío o con código no reconocido en origen'});
      }

      novEmpEscLog('✅ Consolidados: '+out.length+' registros ('+NOV_EMP_ESC_EXCL.length+' excluidos)','o','Consolidación');
      if(sinSexo>0) novEmpEscLog('   ⚠ '+sinSexo+' empleado(s) sin "Sexo" asignado (campo "Genero" vacío o con un valor distinto de M/F) — revisa la hoja "Campos aplicados por defecto".','w','Consolidación');

      empSetPStep(3); empSetPct(65,'Transformando...');
      await novEmpEscSleep(30);
      novEmpEscLog('🔄 Datos transformados','o','Transformación');

      empSetPStep(4); empSetPct(85,'Generando Excel...');
      await novEmpEscSleep(30);
      novEmpEscLog('📊 Construyendo archivo Excel...','i','Escritura');

      NOV_EMP_ESC_WB = novEmpEscBuildWB(out, NOV_EMP_ESC_LOG, {
        registros_entrada: total, registros_salida: out.length
      }, NOV_EMP_ESC_EXCL, defaults);

      const dur=((Date.now()-t0)/1000).toFixed(1);
      empSetPct(100,'¡Listo!'); empSetPStep(5);
      novEmpEscLog('✅ Excel generado en '+dur+'s — '+out.length+' registros','o','Escritura');

      const fn=novEmpEscBuildFN();
      const fnEl=document.getElementById('emp-dl-fn'); if(fnEl) fnEl.textContent=fn;
      const stIn=document.getElementById('emp-st-in'); if(stIn) stIn.textContent=total;
      const stOk=document.getElementById('emp-st-ok'); if(stOk) stOk.textContent=out.length;

      try{
        await api('POST','/migrations',{
          filename_out:fn, orig_soft:'Novasoft', dest_soft:'World Office Escritorio',
          module:'Empleados', records_in:total, records_out:out.length,
          errors:0, warnings:sinSexo, duration_sec:parseFloat(dur), status:'completed'
        }, AUTH.token);
      }catch(e){}

      empSetStep(4);
    }catch(err){
      novEmpEscLog('❌ Error: '+err.message,'e','Pipeline');
      console.error(err);
    }
  }

  function novEmpEscDoDownload(){
    if(!NOV_EMP_ESC_WB){ alert('Primero ejecuta el proceso ETL'); return; }
    XLSX.writeFile(NOV_EMP_ESC_WB, novEmpEscBuildFN());
  }

  // ══════════════════════════════════════════════════════════════
  // INSTALACIÓN EN LA PÁGINA
  // ══════════════════════════════════════════════════════════════
  function novEmpEscInstall(){
    const sorigEl = document.getElementById('emp-sorig');
    const fslotsEl = document.querySelector('#emp-s2 .fslots');
    if(!sorigEl || !fslotsEl) return;

    if(!sorigEl.querySelector('option[value="Novasoft"]')){
      const opt=document.createElement('option');
      opt.value='Novasoft'; opt.textContent='Novasoft';
      sorigEl.appendChild(opt);
    }

    window.__NOVASOFT_EMP_S = window.__NOVASOFT_EMP_S || { file:null };

    if(!document.getElementById('sl-nov-emp')){
      const slotHTML =
        '<div class="fslot" id="sl-nov-emp" style="display:none">'+
          '<input type="file" id="f-nov-emp" accept=".xlsx,.xls" onchange="window.__novEmpOnFile(this)">'+
          '<div class="fs-badge badge-req">Obligatorio</div>'+
          '<div class="fs-ico">👥</div>'+
          '<div class="fs-name">Empleados (con contratos vigentes).xlsx</div>'+
          '<div class="fs-desc">Exportación directa de Novasoft — un solo archivo con datos personales y de contrato</div>'+
          '<div class="fs-sel" id="nm-nov-emp"></div>'+
        '</div>';
      fslotsEl.insertAdjacentHTML('beforeend', slotHTML);
    }

    window.__novEmpOnFile = window.__novEmpOnFile || function(input){
      const f=input.files[0]; if(!f) return;
      const slot=document.getElementById('sl-nov-emp'), nm=document.getElementById('nm-nov-emp');
      if(slot) slot.className='fslot ok';
      if(nm) nm.textContent=f.name;
      window.__NOVASOFT_EMP_S.file=f;
      NOV_EMP_ESC_S.file=f;
    };
    const _prevOnFile = window.__novEmpOnFile;
    window.__novEmpOnFile = function(input){
      _prevOnFile(input);
      if(window.__NOVASOFT_EMP_S && window.__NOVASOFT_EMP_S.file) NOV_EMP_ESC_S.file = window.__NOVASOFT_EMP_S.file;
    };
    if(window.__NOVASOFT_EMP_S.file) NOV_EMP_ESC_S.file = window.__NOVASOFT_EMP_S.file;

    let _novEmpHidBase = false;
    function novEmpToggle(){
      const isNov = sorigEl.value === 'Novasoft';
      const sm=document.getElementById('sl-emp-m'), sc=document.getElementById('sl-emp-c');
      const ns=document.getElementById('sl-nov-emp');
      if(isNov){
        if(sm){ sm.style.display='none'; _novEmpHidBase=true; }
        if(sc) sc.style.display='none';
      } else if(_novEmpHidBase){
        if(sm) sm.style.display='';
        if(sc) sc.style.display='';
        _novEmpHidBase=false;
      }
      if(ns) ns.style.display = isNov ? '' : 'none';
    }
    sorigEl.addEventListener('change', novEmpToggle);
    novEmpToggle();

    const _origRouteEmpETL = window.routeEmpETL;
    window.routeEmpETL = function(){
      const orig=(document.getElementById('emp-sorig')||{}).value;
      const dest=(document.getElementById('emp-sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Escritorio'){
        const lbl=document.getElementById('emp-dl-dest'); if(lbl) lbl.textContent='Para importar en World Office Escritorio';
        startNovEmpEscETL();
        return;
      }
      if(typeof _origRouteEmpETL==='function') _origRouteEmpETL();
    };
    const _origRouteEmpDownload = window.routeEmpDownload;
    window.routeEmpDownload = function(){
      const orig=(document.getElementById('emp-sorig')||{}).value;
      const dest=(document.getElementById('emp-sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Escritorio'){ novEmpEscDoDownload(); return; }
      if(typeof _origRouteEmpDownload==='function') _origRouteEmpDownload();
    };
    const _origShowPg = window.showPg;
    window.showPg = function(name){
      if(typeof _origShowPg==='function') _origShowPg(name);
      if(name==='empleados'){
        NOV_EMP_ESC_S.file=null;
        if(window.__NOVASOFT_EMP_S) window.__NOVASOFT_EMP_S.file=null;
        const slot=document.getElementById('sl-nov-emp'); if(slot) slot.className='fslot';
        const nm=document.getElementById('nm-nov-emp'); if(nm) nm.textContent='';
        const inp=document.getElementById('f-nov-emp'); if(inp) inp.value='';
        novEmpToggle();
      }
    };
  }

  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded', novEmpEscInstall);
  } else {
    novEmpEscInstall();
  }

})();
