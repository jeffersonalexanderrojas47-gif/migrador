// ══════════════════════════════════════════════════════════════════
// ETL: Empleados — Novasoft → World Office Cloud
// Módulo: empleados_novasoft_to_wo_cloud.js
//
// ARCHIVO NUEVO — NO MODIFICA NINGÚN ARCHIVO EXISTENTE DE LA PLATAFORMA.
// La página de Empleados (frontend/index.html) hoy solo trae "Siigo
// Nube" como opción de #emp-sorig y despacha el proceso mediante las
// funciones globales routeEmpETL()/routeEmpDownload() definidas en
// app.js (NO existe todavía ningún módulo de Empleados con el patrón
// "autocontenido + instalación dinámica" que sí usan Terceros e
// Inventarios para SIIMED/Alegra/Logro). Este archivo sigue el MISMO
// criterio que esos módulos: agrega la opción "Novasoft" a #emp-sorig,
// agrega su propio slot de archivo dentro de #emp-s2 .fslots, y
// sobrescribe window.routeEmpETL / window.routeEmpDownload para
// interceptar solo cuando el origen es "Novasoft" — dejando pasar a la
// función original (Siigo Nube) en cualquier otro caso.
//
// DESTINO: la plantilla real y ya conectada de "World Office Cloud"
// para Empleados es la que ya usa empleados_siigo_nube_to_wo_cloud.js:
// dos hojas con la MISMA estructura de las plantillas de Siigo
// ("Modelo_Importacion_Empleados.xlsx" + "Modelo_Importacion_
// Contratos.xlsx"). Se reutiliza EXACTAMENTE esa misma estructura de
// columnas (EMP_CLD_COLS / EMP_CLD_CTR_COLS) para que el Excel de
// salida se importe igual que el de Siigo Nube.
//
// (Existe también un archivo empleados_siigo_cloud_to_wo_cloud.js en
// este proyecto con una plantilla de 54 columnas, "PlantillaFichaPersonal",
// que sí incluye un campo "Genero*" — pero ese archivo usa ids de HTML
// que NO existen en frontend/index.html (p.ej. "s-emp1"), por lo que
// hoy NO está conectado a la página real. Este módulo se conecta a la
// plantilla que SÍ está activa — ver la respuesta aparte sobre el
// campo de género/sexo para más contexto.)
//
// ESTRUCTURA DEL ARCHIVO DE ORIGEN (Novasoft, hoja "Empleados", 68
// columnas, encabezados en la fila 6): Tipo documento empleado, Numero
// documento empleado, Primer apellido, Segundo apellido, Primer
// nombre, Segundo nombre, Correo electronico, Numero telefono, Fecha
// nacimiento, Genero, Grupo sanguineno, Estado civil, Codigo/Nombre
// pais/departamento/ciudad, Direccion, Tipo Nómina, Cargo, Departamento,
// Localización, COD Contrato, COD Centro de costo, Area, Eps, Fondo
// pensiones, Fondo cesantías, Arl, Codigo/Nombre banco, Tipo cuenta, #
// Cuenta bancaria, Codigo tipo contrato, Fecha inicio/fin contrato,
// Tipo de salario, Fecha inicio salario, Valor salario, % Eps/Afp
// empleador/empleado, % Caja de compensacion, % ICBF, % SENA, Tipo/Sub
// tipo contribuyente, Es extranjero?, etc. A diferencia de Siigo (dos
// archivos separados: empleados + contratos), Novasoft trae TODO en
// una sola fila por empleado — este módulo separa esa única fila en
// las dos hojas de salida que exige la plantilla de World Office Cloud.
// ══════════════════════════════════════════════════════════════════

(function(){
  'use strict';

  const NOV_EMP_CLD_S = { file:null };
  let NOV_EMP_CLD_WB = null;
  const NOV_EMP_CLD_LOG = [];
  const NOV_EMP_CLD_EXCL = [];

  function novEmpCldLog(msg, lvl, fase){
    const ts=new Date().toISOString();
    NOV_EMP_CLD_LOG.push({ts, fase:fase||'', lvl:lvl||'i', msg});
    const panel=document.getElementById('emp-logp');
    if(!panel) return;
    const now=new Date().toLocaleTimeString('es-CO',{hour12:false});
    const css={i:'li',w:'lw',o:'lo',e:'le-e'}[lvl]||'li';
    panel.innerHTML+='<div class="le"><span class="lt">'+now+'</span><span class="'+css+'">'+msg+'</span></div>';
    panel.scrollTop=panel.scrollHeight;
  }
  function novEmpCldSleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
  function novEmpCol(hdrs, name){
    return hdrs.findIndex(h=>String(h||'').trim().toLowerCase()===name.toLowerCase());
  }
  function novEmpFecha(x){
    if(!x) return null;
    const s=String(x).trim();
    const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if(m) return s; // ya viene dd/mm/aaaa, formato aceptado por la plantilla
    return s||null;
  }

  const NOV_EMP_TIPO_DOC = {
    'cc':'Cédula de ciudadanía','ce':'Cédula de Extranjería','ti':'Tarjeta de Identidad',
    'pa':'Pasaporte','pas':'Pasaporte','nit':'NIT','rc':'Registro Civil',
    'pep':'Permiso Especial de Permanencia'
  };
  function novEmpMapTipoDoc(raw){
    const k=String(raw||'').toLowerCase().trim().replace(/[^a-z]/g,'');
    return NOV_EMP_TIPO_DOC[k] || 'Cédula de ciudadanía';
  }

  const NOV_EMP_TIPO_CONTRATO = {
    'tf':'Término Fijo','ti':'Término Indefinido','ol':'Obra o Labor',
    'ap':'Aprendizaje','pr':'Prácticas'
  };
  function novEmpMapContrato(raw){
    const k=String(raw||'').toLowerCase().trim();
    return NOV_EMP_TIPO_CONTRATO[k] || (raw ? String(raw).trim() : 'Término Indefinido');
  }

  function novEmpPct(raw){
    if(raw===undefined||raw===null||raw==='') return null;
    const n=Number(raw);
    if(isNaN(n)) return null;
    // Algunos registros de Novasoft traen el porcentaje en negativo
    // (aparente artefacto del export, ej. "-0,085"); se usa el valor
    // absoluto y se deja registrado en "Campos aplicados por defecto"
    // para que lo confirmes manualmente.
    return Math.abs(n);
  }

  // ── Columnas salida empleados Cloud (misma estructura ya usada por
  //    empleados_siigo_nube_to_wo_cloud.js — EMP_CLD_COLS). ──────────
  const NOV_EMP_CLD_COLS = [
    'Primer nombre (Obligatorio)','Segundo nombre ','Primer apellido (Obligatorio)',
    'Segundo apellido ','Tipo de documento (Obligatorio)','Número de documento (Obligatorio)',
    'Correo electrónico (Obligatorio)','Número de celular (Obligatorio)',
    'Pais de residencia (Obligatorio)','Departamento de residencia (Obligatorio)',
    'Ciudad de residencia (Obligatorio)','Dirección de residencia (Obligatorio)',
    'Método de pago (Obligatorio)','Entidad Bancaria','Tipo de cuenta','Número de cuenta',
    'Número de telefono celular','Dirección de oficina (Obligatorio)',
    'Pais de oficina (Obligatorio)','Departamento de oficina (Obligatorio)',
    'Ciudad de oficina (Obligatorio)'
  ];

  // ── Columnas salida contratos Cloud (EMP_CLD_CTR_COLS). ───────────
  const NOV_EMP_CLD_CTR_COLS = [
    'Nombre del empleado','Número de identificación (Obligatorio)',
    'Tipo de contrato (Obligatorio)','Fecha inicio de contrato (Obligatorio)',
    'Fecha fin de contrato','Sueldo (Obligatorio)','Salario integral',
    'Número de contrato (Obligatorio)','Grupo de nómina (Obligatorio)',
    'Cargo (Obligatorio)','Centro de costo','Tipo de cotizante (Obligatorio)',
    'Subtipo de Cotizante (Obligatorio)','Fondo de salud (Obligatorio)',
    '% Salud (Obligatorio)','Fondo de pensión','% pensión',
    'Fondo ARL','Clase de riesgo','Codigo CIIU','Código',
    'Caja de compensación','Fondo de cesantías',
    'Deducción de vivienda','Deducción medicina prepagada',
    'Aportes voluntarios a fondos de pensiones obligatorias',
    'Aporte voluntario de pensión (Renta exenta)',
    'Aporte voluntario AFC','Aplica deducción para dependientes'
  ];

  async function novEmpCldReadXlsx(file){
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

  function novEmpCldBuildWB(empRows, ctrRows, logEntries, stats, excluded){
    const wb=XLSX.utils.book_new();

    const empAoa=[NOV_EMP_CLD_COLS.slice()];
    empRows.forEach(r=>empAoa.push(NOV_EMP_CLD_COLS.map(c=>r[c]??null)));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(empAoa), 'Plantilla de empleados');

    const ctrAoa=[NOV_EMP_CLD_CTR_COLS.slice()];
    ctrRows.forEach(r=>ctrAoa.push(NOV_EMP_CLD_CTR_COLS.map(c=>r[c]??null)));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ctrAoa), 'Plantilla de contratos');

    const logsAoa=[['timestamp','fase','nivel','mensaje']];
    (logEntries||[]).forEach(e=>logsAoa.push([e.ts, e.fase, e.lvl==='e'?'ERROR':e.lvl==='w'?'WARN':'INFO', e.msg]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(logsAoa), 'Logs');

    const s=stats||{};
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Métrica','Valor'],
      ['Empleados entrada', s.registros_entrada||0],
      ['Empleados salida', empRows.length],
      ['Contratos salida', ctrRows.length]
    ]), 'Estadísticas');

    const exAoa=[['Identificación','Nombre','Motivo']];
    (excluded||[]).forEach(e=>exAoa.push([e.id, e.nombre, e.motivo]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exAoa), 'Excluidos');

    if(stats && stats.defaults && stats.defaults.length>0){
      const defAoa=[['Identificación','Nombre','Campo','Valor Aplicado','Motivo']];
      stats.defaults.forEach(d=>defAoa.push([d.id, d.nombre, d.campo, d.valor, d.motivo]));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(defAoa), 'Campos aplicados por defecto');
    }

    return wb;
  }

  function novEmpCldBuildFN(){
    const d=new Date();
    const p=x=>String(x).padStart(2,'0');
    return 'empleados_novasoft_wo_cloud_'+d.getFullYear()+'_'+p(d.getMonth()+1)+'_'+p(d.getDate())+'.xlsx';
  }

  async function startNovEmpCldETL(){
    const file = NOV_EMP_CLD_S.file || (window.__NOVASOFT_EMP_S && window.__NOVASOFT_EMP_S.file);
    if(!file){ alert('Carga el archivo de Novasoft (Empleados con contratos vigentes).'); return; }

    empSetStep(3);
    NOV_EMP_CLD_LOG.length=0; NOV_EMP_CLD_EXCL.length=0;
    const panel=document.getElementById('emp-logp'); if(panel) panel.innerHTML='';
    empSetPStep(0); empSetPct(0,'Iniciando...');
    const t0=Date.now();

    try{
      novEmpCldLog('📂 Leyendo archivo de Novasoft...','i','Lectura');
      empSetPStep(1); empSetPct(15,'Leyendo archivo...');
      await novEmpCldSleep(30);

      const data = await novEmpCldReadXlsx(file);
      novEmpCldLog('   '+data.rows.length+' registros encontrados','i','Lectura');
      const hdrs=data.hdrs;

      const cTipoDoc=novEmpCol(hdrs,'Tipo documento empleado');
      const cId=novEmpCol(hdrs,'Numero documento empleado');
      const cA1=novEmpCol(hdrs,'Primer apellido');
      const cA2=novEmpCol(hdrs,'Segundo apellido');
      const cP1=novEmpCol(hdrs,'Primer nombre');
      const cP2=novEmpCol(hdrs,'Segundo nombre');
      const cEmail=novEmpCol(hdrs,'Correo electronico');
      const cTel=novEmpCol(hdrs,'Numero telefono');
      const cPais=novEmpCol(hdrs,'Nombre pais');
      const cDepto=novEmpCol(hdrs,'Nombre departamento');
      const cCiudad=novEmpCol(hdrs,'Nombre ciudad');
      const cDir=novEmpCol(hdrs,'Direccion');
      const cBanco=novEmpCol(hdrs,'Nombre banco');
      const cTipoCta=novEmpCol(hdrs,'Tipo cuenta');
      const cNumCta=novEmpCol(hdrs,'# Cuenta bancaria');
      const cCargo=novEmpCol(hdrs,'Cargo');
      const cTipoNomina=novEmpCol(hdrs,'Tipo Nómina');
      const cCentroCosto=novEmpCol(hdrs,'COD Centro de costo');
      const cCodContrato=novEmpCol(hdrs,'COD Contrato');
      const cCodTipoContrato=novEmpCol(hdrs,'Codigo tipo contrato');
      const cFIni=novEmpCol(hdrs,'Fecha inicio contrato');
      const cFFin=novEmpCol(hdrs,'Fecha fin contrato');
      const cSalario=novEmpCol(hdrs,'Valor salario');
      const cEps=novEmpCol(hdrs,'Eps');
      const cPctEpsEmp=novEmpCol(hdrs,'% Eps empleado');
      const cFondoPension=novEmpCol(hdrs,'Fondo pensiones');
      const cPctAfpEmp=novEmpCol(hdrs,'% Afp empleado');
      const cArl=novEmpCol(hdrs,'Arl');
      const cFondoCesantias=novEmpCol(hdrs,'Fondo cesantías');

      empSetPStep(2); empSetPct(35,'Consolidando...');
      novEmpCldLog('🔗 Consolidando registros...','i','Consolidación');
      await novEmpCldSleep(30);

      const seen=new Set(), outEmp=[], outCtr=[], defaults=[];
      const total=data.rows.length;

      for(const r of data.rows){
        const id = String(r[cId]||'').replace(/[^0-9]/g,'').trim();
        const nombreCompleto = [r[cP1],r[cP2],r[cA1],r[cA2]].filter(Boolean).join(' ').trim();
        if(!id){ NOV_EMP_CLD_EXCL.push({id:'', nombre:nombreCompleto, motivo:'sin-identificacion'}); continue; }
        if(seen.has(id)){ NOV_EMP_CLD_EXCL.push({id, nombre:nombreCompleto, motivo:'duplicado'}); continue; }
        seen.add(id);

        const pais = (cPais>=0 && r[cPais]) ? String(r[cPais]).trim() : 'Colombia';
        const depto = (cDepto>=0 && r[cDepto]) ? String(r[cDepto]).trim() : null;
        const ciudad = (cCiudad>=0 && r[cCiudad]) ? String(r[cCiudad]).trim() : null;
        const dir = (cDir>=0 && r[cDir]) ? String(r[cDir]).trim() : null;
        const banco = (cBanco>=0 && r[cBanco]) ? String(r[cBanco]).trim() : null;

        const rowEmp = {
          'Primer nombre (Obligatorio)': String(r[cP1]||'').trim(),
          'Segundo nombre ': String(r[cP2]||'').trim()||null,
          'Primer apellido (Obligatorio)': String(r[cA1]||'').trim(),
          'Segundo apellido ': String(r[cA2]||'').trim()||null,
          'Tipo de documento (Obligatorio)': novEmpMapTipoDoc(r[cTipoDoc]),
          'Número de documento (Obligatorio)': id,
          'Correo electrónico (Obligatorio)': (cEmail>=0 && r[cEmail]) ? String(r[cEmail]).trim() : null,
          'Número de celular (Obligatorio)': (cTel>=0 && r[cTel]) ? String(r[cTel]).replace(/\D/g,'') : null,
          'Pais de residencia (Obligatorio)': pais,
          'Departamento de residencia (Obligatorio)': depto,
          'Ciudad de residencia (Obligatorio)': ciudad,
          'Dirección de residencia (Obligatorio)': dir,
          'Método de pago (Obligatorio)': banco ? 'Transferencia Debito' : null,
          'Entidad Bancaria': banco,
          'Tipo de cuenta': (cTipoCta>=0 && r[cTipoCta]) ? String(r[cTipoCta]).trim() : null,
          'Número de cuenta': (cNumCta>=0 && r[cNumCta]) ? String(r[cNumCta]).trim() : null,
          'Número de telefono celular': (cTel>=0 && r[cTel]) ? String(r[cTel]).replace(/\D/g,'') : null,
          // Novasoft no trae una dirección de oficina separada de la de
          // residencia — se usa la misma (criterio documentado).
          'Dirección de oficina (Obligatorio)': dir,
          'Pais de oficina (Obligatorio)': pais,
          'Departamento de oficina (Obligatorio)': depto,
          'Ciudad de oficina (Obligatorio)': ciudad
        };
        outEmp.push(rowEmp);

        const pctEps = novEmpPct(cPctEpsEmp>=0?r[cPctEpsEmp]:null);
        const pctAfp = novEmpPct(cPctAfpEmp>=0?r[cPctAfpEmp]:null);

        const rowCtr = {
          'Nombre del empleado': nombreCompleto,
          'Número de identificación (Obligatorio)': id,
          'Tipo de contrato (Obligatorio)': novEmpMapContrato(cCodTipoContrato>=0?r[cCodTipoContrato]:''),
          'Fecha inicio de contrato (Obligatorio)': novEmpFecha(cFIni>=0?r[cFIni]:null),
          'Fecha fin de contrato': novEmpFecha(cFFin>=0?r[cFFin]:null),
          'Sueldo (Obligatorio)': (cSalario>=0 && r[cSalario]) ? Number(r[cSalario])||null : null,
          'Salario integral': 'No',
          'Número de contrato (Obligatorio)': (cCodContrato>=0 && r[cCodContrato]) ? String(r[cCodContrato]).trim() : id,
          'Grupo de nómina (Obligatorio)': (cTipoNomina>=0 && r[cTipoNomina]) ? String(r[cTipoNomina]).trim() : null,
          'Cargo (Obligatorio)': (cCargo>=0 && r[cCargo]) ? String(r[cCargo]).trim() : null,
          'Centro de costo': (cCentroCosto>=0 && r[cCentroCosto]) ? String(r[cCentroCosto]).trim() : null,
          'Tipo de cotizante (Obligatorio)': 'Dependiente',
          'Subtipo de Cotizante (Obligatorio)': 'Ninguno',
          'Fondo de salud (Obligatorio)': (cEps>=0 && r[cEps]) ? String(r[cEps]).trim() : null,
          '% Salud (Obligatorio)': pctEps,
          'Fondo de pensión': (cFondoPension>=0 && r[cFondoPension]) ? String(r[cFondoPension]).trim() : null,
          '% pensión': pctAfp,
          'Fondo ARL': (cArl>=0 && r[cArl]) ? String(r[cArl]).trim() : null,
          'Clase de riesgo': null,
          'Codigo CIIU': null,
          'Código': null,
          'Caja de compensación': null,
          'Fondo de cesantías': (cFondoCesantias>=0 && r[cFondoCesantias]) ? String(r[cFondoCesantias]).trim() : null,
          'Deducción de vivienda': null,
          'Deducción medicina prepagada': null,
          'Aportes voluntarios a fondos de pensiones obligatorias': null,
          'Aporte voluntario de pensión (Renta exenta)': null,
          'Aporte voluntario AFC': null,
          'Aplica deducción para dependientes': 'No'
        };
        outCtr.push(rowCtr);

        if(cPctEpsEmp>=0 && Number(r[cPctEpsEmp])<0) defaults.push({id, nombre:nombreCompleto, campo:'% Salud', valor:pctEps, motivo:'Porcentaje de EPS venía negativo en Novasoft — se tomó el valor absoluto'});
        if(cPctAfpEmp>=0 && Number(r[cPctAfpEmp])<0) defaults.push({id, nombre:nombreCompleto, campo:'% pensión', valor:pctAfp, motivo:'Porcentaje de AFP venía negativo en Novasoft — se tomó el valor absoluto'});
        if(!dir) defaults.push({id, nombre:nombreCompleto, campo:'Dirección', valor:'(vacío)', motivo:'Dirección vacía en origen'});
        if(!ciudad) defaults.push({id, nombre:nombreCompleto, campo:'Ciudad', valor:'(vacío)', motivo:'Ciudad vacía en origen'});
      }

      novEmpCldLog('✅ Consolidados: '+outEmp.length+' empleados, '+outCtr.length+' contratos ('+NOV_EMP_CLD_EXCL.length+' excluidos)','o','Consolidación');
      empSetPStep(3); empSetPct(65,'Transformando...');
      await novEmpCldSleep(30);
      novEmpCldLog('🔄 Datos transformados','o','Transformación');

      empSetPStep(4); empSetPct(85,'Generando Excel...');
      await novEmpCldSleep(30);
      novEmpCldLog('📊 Construyendo archivo Excel...','i','Escritura');

      NOV_EMP_CLD_WB = novEmpCldBuildWB(outEmp, outCtr, NOV_EMP_CLD_LOG, {
        registros_entrada: total, registros_salida: outEmp.length, defaults
      }, NOV_EMP_CLD_EXCL);

      const dur=((Date.now()-t0)/1000).toFixed(1);
      empSetPct(100,'¡Listo!'); empSetPStep(5);
      novEmpCldLog('✅ Excel generado en '+dur+'s — '+outEmp.length+' empleados, '+outCtr.length+' contratos','o','Escritura');

      const fn=novEmpCldBuildFN();
      const fnEl=document.getElementById('emp-dl-fn'); if(fnEl) fnEl.textContent=fn;
      const stIn=document.getElementById('emp-st-in'); if(stIn) stIn.textContent=total;
      const stOk=document.getElementById('emp-st-ok'); if(stOk) stOk.textContent=outEmp.length;

      try{
        await api('POST','/migrations',{
          filename_out:fn, orig_soft:'Novasoft', dest_soft:'World Office Cloud',
          module:'Empleados', records_in:total, records_out:outEmp.length,
          errors:0, warnings:defaults.length, duration_sec:parseFloat(dur), status:'completed'
        }, AUTH.token);
      }catch(e){}

      empSetStep(4);
    }catch(err){
      novEmpCldLog('❌ Error: '+err.message,'e','Pipeline');
      console.error(err);
    }
  }

  function novEmpCldDoDownload(){
    if(!NOV_EMP_CLD_WB){ alert('Primero ejecuta el proceso ETL'); return; }
    XLSX.writeFile(NOV_EMP_CLD_WB, novEmpCldBuildFN());
  }

  // ══════════════════════════════════════════════════════════════
  // INSTALACIÓN EN LA PÁGINA
  // ══════════════════════════════════════════════════════════════
  function novEmpCldInstall(){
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
      NOV_EMP_CLD_S.file=f;
    };
    const _prevOnFile = window.__novEmpOnFile;
    window.__novEmpOnFile = function(input){
      _prevOnFile(input);
      if(window.__NOVASOFT_EMP_S && window.__NOVASOFT_EMP_S.file) NOV_EMP_CLD_S.file = window.__NOVASOFT_EMP_S.file;
    };
    if(window.__NOVASOFT_EMP_S.file) NOV_EMP_CLD_S.file = window.__NOVASOFT_EMP_S.file;

    // ── Alternar visibilidad de los 2 slots existentes de Siigo
    //    ("sl-emp-m","sl-emp-c") vs. el slot único de Novasoft — mismo
    //    criterio "no forzar visible" ya aplicado en Terceros e
    //    Inventarios (ver esos archivos para la explicación completa). ─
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
      if(orig==='Novasoft' && dest==='World Office Cloud'){
        const lbl=document.getElementById('emp-dl-dest'); if(lbl) lbl.textContent='Para importar en World Office Cloud';
        startNovEmpCldETL();
        return;
      }
      if(typeof _origRouteEmpETL==='function') _origRouteEmpETL();
    };
    const _origRouteEmpDownload = window.routeEmpDownload;
    window.routeEmpDownload = function(){
      const orig=(document.getElementById('emp-sorig')||{}).value;
      const dest=(document.getElementById('emp-sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Cloud'){ novEmpCldDoDownload(); return; }
      if(typeof _origRouteEmpDownload==='function') _origRouteEmpDownload();
    };
    const _origShowPg = window.showPg;
    window.showPg = function(name){
      if(typeof _origShowPg==='function') _origShowPg(name);
      if(name==='empleados'){
        NOV_EMP_CLD_S.file=null;
        if(window.__NOVASOFT_EMP_S) window.__NOVASOFT_EMP_S.file=null;
        const slot=document.getElementById('sl-nov-emp'); if(slot) slot.className='fslot';
        const nm=document.getElementById('nm-nov-emp'); if(nm) nm.textContent='';
        const inp=document.getElementById('f-nov-emp'); if(inp) inp.value='';
        novEmpToggle();
      }
    };
  }

  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded', novEmpCldInstall);
  } else {
    novEmpCldInstall();
  }

})();
