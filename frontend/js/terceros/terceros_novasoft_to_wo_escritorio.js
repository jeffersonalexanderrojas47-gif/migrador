// ══════════════════════════════════════════════════════════════════
// ETL: Terceros — Novasoft → World Office Escritorio
// Módulo: terceros_novasoft_to_wo_escritorio.js
//
// ARCHIVO NUEVO — NO MODIFICA NINGÚN ARCHIVO EXISTENTE DE LA PLATAFORMA.
// Hermano de terceros_novasoft_to_wo_cloud.js, COMPLETAMENTE SEPARADO
// (no comparte funciones), solo los Files subidos por el usuario a
// través de window.__NOVASOFT_TERC_S. Ver ese archivo para el detalle
// de la estructura de origen (Novasoft exporta Terceros en dos archivos
// — Clientes y Proveedores — con las mismas 48 columnas).
//
// AUTOCONTENIDO: no depende de ningún otro módulo de "terceros".
// ══════════════════════════════════════════════════════════════════

(function(){
  'use strict';

  const NOV_TERC_ESC_S = { clientes:null, proveedores:null };
  let NOV_TERC_ESC_WB = null;
  const NOV_TERC_ESC_LOG = [];

  function novTercEscLog(msg, lvl, fase){
    const ts=new Date().toISOString();
    NOV_TERC_ESC_LOG.push({ts, fase:fase||'', lvl:lvl||'i', msg});
    const panel=document.getElementById('logp');
    if(!panel) return;
    const now=new Date().toLocaleTimeString('es-CO',{hour12:false});
    const css={i:'li',w:'lw',o:'lo',e:'le-e'}[lvl]||'li';
    panel.innerHTML+='<div class="le"><span class="lt">'+now+'</span><span class="'+css+'">'+msg+'</span></div>';
    panel.scrollTop=panel.scrollHeight;
  }
  function novTercEscSleep(ms){ return new Promise(r=>setTimeout(r, ms)); }

  function novTercNormId(x){
    const s=String(x??'').replace(/[,\s.]/g,'').trim();
    if(!s||s==='nan'||s==='undefined') return '';
    return s.replace(/[^0-9A-Za-z\-]/g,'');
  }
  function novTercCleanTxt(s){
    return String(s||'').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  }
  function novTercCol(hdrs, name){
    return hdrs.findIndex(h=>String(h||'').trim().toLowerCase()===name.toLowerCase());
  }
  function novTercEscNormCiudad(raw){
    const s=String(raw||'').trim();
    if(!s) return 'Bogota D.C.';
    return s.replace(/\s+/g,' ').split(' ').map(w=>w.charAt(0).toUpperCase()+w.slice(1).toLowerCase()).join(' ');
  }
  function novTercEscNormAddr(x){
    if(!x) return 'DIRECCION NO INFORMADA';
    let s=String(x).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .replace(/[#°/.,\-()"']/g,' ').replace(/\s+/g,' ').trim();
    return s||'DIRECCION NO INFORMADA';
  }
  function novTercEscNormTel(x){
    if(!x) return '6050000000';
    const d=String(x).replace(/\D/g,'');
    return d||'6050000000';
  }
  function novTercEscFechaHoy(){
    const d=new Date();
    const dd=String(d.getDate()).padStart(2,'0');
    const mm=String(d.getMonth()+1).padStart(2,'0');
    return dd+'/'+mm+'/'+d.getFullYear();
  }

  const NOV_TIPO_ID_ESC = {
    'nit':'NIT', 'cc':'CC', 'ti':'TI', 'ce':'Cédula de extranjería',
    'rc':'REGISTRO CIVIL', 'pa':'PASAPORTE', 'pas':'PASAPORTE',
    'pep':'Permiso especial de permanencia', 'te':'TE',
    'de':'Documento de identificación extranjero'
  };
  function novTercMapTipoIdEsc(raw, idNorm){
    const k=String(raw||'').toLowerCase().trim().replace(/[^a-z]/g,'');
    if(NOV_TIPO_ID_ESC[k]) return NOV_TIPO_ID_ESC[k];
    const n=String(idNorm||'').replace(/\D/g,'');
    return n.length===9 ? 'NIT' : 'CC';
  }
  function novTercEsJuridica(tipoRaw, tipoId){
    const t=String(tipoRaw||'').trim().toUpperCase();
    if(t==='J') return true;
    if(t==='N') return false;
    return tipoId==='NIT';
  }
  function novTercRetencionEsc(responsabilidadesRaw, esJuridica){
    if(esJuridica) return 'Persona Juridica';
    const k=String(responsabilidadesRaw||'').toLowerCase();
    if(k.includes('iva')) return 'Persona Natural Responsable del IVA';
    return 'Persona Natural No Responsable del IVA';
  }

  // ── 60 columnas destino — misma plantilla WO Escritorio de Terceros
  //    ya usada por SIIMED ERP → Escritorio
  //    (terceros_siimed_erp_to_wo_escritorio.js). ─────────────────────
  const NOV_TERC_ESC_COLS = [
    'Tipo Identificación','No. Identificación','Ciudad Identificación',
    '1er. Nombre o Razón Social','2do. Nombre','1re. Apellido','2do.Apellido',
    'Propiedad Activa','Activo','Propiedad Retención','Fecha Creación',
    'Plazo','Clasificación Dian','Actividad Económica','Matricula',
    'Tipos_Responsabilidades','Aplica ReteIca','% Ica','Maneja Cupo Crédito',
    'Cupo Crédito','Código','Fecha Aniversario','Forma de Pago','Lista Precios',
    'Nota','% Descuento','Vendedor','Clasificación Uno','Clasificación Dos',
    'Clasificación Tres','Zona Uno','Zona Dos',
    'Personalizado 1','Personalizado 2','Personalizado 3','Personalizado 4',
    'Personalizado 5','Personalizado 6','Personalizado 7','Personalizado 8',
    'Personalizado 9','Personalizado 10','Personalizado 11','Personalizado 12',
    'Personalizado 13','Personalizado 14','Personalizado 15',
    'Tipo Dirección','Ciudad Dirección','Dirección','Dirección Principal',
    'Teléfonos','Código Postal','Fax','Movil 1','Movil 2',
    'E_Mail','E_Mail 2','E_Mail 3','Página Web','Observaciones','Sucursal'
  ];

  async function novTercEscReadXlsx(file){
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
            if(row.includes('razon social') && row.includes('identificacion')){ hi=i; break; }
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

  function novTercEscBuildWB(rows, logEntries, stats, excluded, defaults){
    const wb=XLSX.utils.book_new();
    const aoa=[NOV_TERC_ESC_COLS.slice()];
    rows.forEach(r=>aoa.push(NOV_TERC_ESC_COLS.map(c=>{const v=r[c]; return (v===''||v===undefined)?null:v??null;})));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'migrar clientes proveedores');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Identificación','Sucursal','']]), 'sucursales Clientes');

    const tsNow=new Date().toISOString();
    const logsAoa=[['timestamp','fase','nivel','mensaje']];
    (logEntries||[]).forEach(e=>logsAoa.push([e.ts||tsNow, e.fase||'', e.lvl==='e'?'ERROR':e.lvl==='w'?'WARN':'INFO', e.msg||'']));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(logsAoa), 'Logs');

    const s=stats||{};
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Métrica','Valor'],
      ['archivos_entrada', s.archivos_entrada||0],
      ['registros_entrada', s.registros_entrada||0],
      ['registros_salida', rows.length],
      ['errores_validacion', s.errores||0],
      ['warnings_validacion', s.warnings||0]
    ]), 'Estadísticas');

    const exAoa=[['Identificación','Nombre o Razón Social','Motivo']];
    (excluded||[]).forEach(e=>exAoa.push([e.id, e.nombre, e.motivo]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exAoa), 'IdentificacionesExcluidas');

    if(defaults && defaults.length>0){
      const defAoa=[['Identificación','Nombre','Campo','Valor Aplicado','Motivo']];
      defaults.forEach(d=>defAoa.push([d.id, d.nombre, d.campo, d.valor, d.motivo]));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(defAoa), 'Campos aplicados por defecto');
    }
    return wb;
  }

  function novTercEscBuildFN(){
    const d=new Date();
    const p=x=>String(x).padStart(2,'0');
    return 'terceros_novasoft_wo_escritorio_'+d.getFullYear()+'_'+p(d.getMonth()+1)+'_'+p(d.getDate())+'.xlsx';
  }

  let _novTercEscPending = null;

  async function startNovTercEscETL(){
    const fC=NOV_TERC_ESC_S.clientes, fP=NOV_TERC_ESC_S.proveedores;
    if(!fC && !fP){ alert('Carga al menos uno de los archivos de Novasoft (Clientes y/o Proveedores).'); return; }
    _novTercEscPending = { fC, fP };
    novTercEscShowConfigModal();
  }

  function novTercEscShowConfigModal(){
    let modal=document.getElementById('nov-terc-esc-config-modal');
    if(!modal){
      modal=document.createElement('div');
      modal.id='nov-terc-esc-config-modal';
      modal.style.cssText='position:fixed;inset:0;z-index:9500;overflow:auto;display:none';
      document.body.appendChild(modal);
    }
    modal.innerHTML = `
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:0" onclick="window.novTercEscCloseConfigModal()"></div>
      <div style="position:relative;z-index:1;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:40px 20px">
        <div style="width:100%;max-width:480px;background:linear-gradient(135deg,#1a1060,#2d1b8e,#4a2db8);
          border:1px solid rgba(255,255,255,.15);border-radius:16px;padding:32px;
          box-shadow:0 20px 60px rgba(0,0,0,.5);max-height:88vh;overflow:auto">
          <div style="text-align:center;margin-bottom:22px">
            <div style="font-size:20px;font-weight:700;color:#fff">Terceros sin correo electrónico</div>
            <div style="font-size:12px;color:rgba(255,255,255,.5);margin-top:6px">
              Indica qué hacer con los terceros que no traen correo en el archivo de Novasoft.
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12.5px;color:rgba(255,255,255,.85);cursor:pointer">
            <input type="radio" name="nov-terc-esc-email-mode" id="nov-terc-esc-email-mode-blank" value="blank" checked>
            Dejar el correo en blanco
          </label>
          <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:rgba(255,255,255,.85);cursor:pointer">
            <input type="radio" name="nov-terc-esc-email-mode" id="nov-terc-esc-email-mode-default" value="default">
            Aplicar un correo predeterminado:
          </label>
          <input type="email" id="nov-terc-esc-email-default" placeholder="correo@ejemplo.com"
            style="width:100%;margin-top:8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);
            border-radius:8px;padding:10px 14px;color:#fff;font-size:13px;outline:none">
          <div style="display:flex;gap:12px;margin-top:24px">
            <button onclick="window.novTercEscCloseConfigModal()" style="flex:1;padding:12px;
              background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);
              border-radius:10px;color:#fff;font-size:14px;cursor:pointer">Cancelar</button>
            <button onclick="window.novTercEscConfirmConfigModal()" style="flex:2;padding:12px;
              background:linear-gradient(135deg,#5b4fcf,#7c6ef0);
              border:1px solid rgba(255,255,255,.15);border-radius:10px;
              color:#fff;font-size:14px;font-weight:700;cursor:pointer;
              box-shadow:0 4px 16px rgba(91,79,207,.4)">✅ Continuar Migración</button>
          </div>
        </div>
      </div>`;
    modal.style.display='block';
  }
  function novTercEscCloseConfigModal(){
    const modal=document.getElementById('nov-terc-esc-config-modal');
    if(modal) modal.style.display='none';
  }
  window.novTercEscCloseConfigModal = novTercEscCloseConfigModal;

  async function novTercEscConfirmConfigModal(){
    if(!_novTercEscPending) return;
    const modeEl=document.getElementById('nov-terc-esc-email-mode-default');
    const emailMode=(modeEl && modeEl.checked) ? 'default' : 'blank';
    const defEl=document.getElementById('nov-terc-esc-email-default');
    const emailDefault=defEl ? String(defEl.value||'').trim() : '';
    novTercEscCloseConfigModal();
    await _runNovTercEscETL(emailMode, emailDefault);
  }
  window.novTercEscConfirmConfigModal = novTercEscConfirmConfigModal;

  async function _runNovTercEscETL(emailMode, emailDefault){
    const { fC, fP } = _novTercEscPending || {};
    setStep(3);
    NOV_TERC_ESC_LOG.length=0;
    const panel=document.getElementById('logp'); if(panel) panel.innerHTML='';
    setPStep(0); setPct(0,'Iniciando...');
    const t0=Date.now();
    try{
      novTercEscLog('📂 Leyendo archivo(s) de Novasoft...','i','Lectura');
      setPStep(1); setPct(10,'Leyendo archivos...');
      await novTercEscSleep(30);

      const datasets=[];
      if(fC){ datasets.push(await novTercEscReadXlsx(fC)); novTercEscLog('   Archivo Clientes: '+datasets[datasets.length-1].rows.length+' filas','i','Lectura'); }
      if(fP){ datasets.push(await novTercEscReadXlsx(fP)); novTercEscLog('   Archivo Proveedores: '+datasets[datasets.length-1].rows.length+' filas','i','Lectura'); }

      setPStep(2); setPct(30,'Agrupando por tercero...');
      await novTercEscSleep(30);

      const grupos=new Map();
      let totalEntrada=0;
      datasets.forEach(ds=>{
        const hdrs=ds.hdrs;
        const cId=novTercCol(hdrs,'Identificacion');
        const cCli=novTercCol(hdrs,'Cliente');
        const cProv=novTercCol(hdrs,'Proveedor');
        totalEntrada+=ds.rows.length;
        ds.rows.forEach(r=>{
          const id=novTercNormId(r[cId]);
          if(!id) return;
          const esCli=cCli>=0 && String(r[cCli]||'').trim().toUpperCase()==='X';
          const esProv=cProv>=0 && String(r[cProv]||'').trim().toUpperCase()==='X';
          if(!grupos.has(id)) grupos.set(id, {row:r, hdrs, esCliente:false, esProveedor:false});
          const g=grupos.get(id);
          g.esCliente=g.esCliente||esCli;
          g.esProveedor=g.esProveedor||esProv;
        });
      });
      novTercEscLog('   '+totalEntrada+' filas → '+grupos.size+' terceros únicos (tras agrupar por Identificación)','i','Consolidación');

      const out=[], excluded=[], defaults=[];
      let emailsDefault=0, warns=0;

      for(const [id, g] of grupos){
        const hdrs=g.hdrs, r=g.row;
        const cTipoId=novTercCol(hdrs,'Tipo Id');
        const cTipo=novTercCol(hdrs,'Tipo');
        const cRazon=novTercCol(hdrs,'Razon social');
        const cP1=novTercCol(hdrs,'Primer nombre');
        const cP2=novTercCol(hdrs,'Segundo nombre');
        const cA1=novTercCol(hdrs,'Primer apellido');
        const cA2=novTercCol(hdrs,'Segundo apellido');
        const cActEcon=novTercCol(hdrs,'Codigo de la actividad economica');
        const cResp=novTercCol(hdrs,'Codigos de responsabilidades fiscales');
        const cTelPrin=novTercCol(hdrs,'Telefono principal');
        const cTel2=novTercCol(hdrs,'Otro telefono');
        const cTel3=novTercCol(hdrs,'Telefono');
        const cEmail=novTercCol(hdrs,'E-mail');
        const cCupo=novTercCol(hdrs,'Cupo de credito');
        const cDias=novTercCol(hdrs,'Dias credito');
        const cTarIca=novTercCol(hdrs,'Tarifa ica compra');
        const cAplicaIca=novTercCol(hdrs,'Aplica retencion ica?');
        const cDir=novTercCol(hdrs,'Direccion');
        const cCiudad=novTercCol(hdrs,'Ciudad');

        if(!id){ excluded.push({id:'', nombre:String(r[cRazon]||''), motivo:'sin-identificacion'}); continue; }

        let tipoId=novTercMapTipoIdEsc(r[cTipoId], id);
        const esJuridica=novTercEsJuridica(r[cTipo], tipoId);

        let nitReclasificado=false;
        if(tipoId==='NIT'){
          const digitos=String(id).replace(/\D/g,'');
          if(digitos.length!==9){ tipoId='CC'; nitReclasificado=true; }
        }

        let p1='',p2='',a1='',a2='';
        if(esJuridica){
          p1=novTercCleanTxt(r[cRazon]);
        } else {
          p1=novTercCleanTxt(r[cP1]); p2=novTercCleanTxt(r[cP2]);
          a1=novTercCleanTxt(r[cA1]); a2=novTercCleanTxt(r[cA2]);
          if(!p1 && !a1){
            p1=novTercCleanTxt(r[cRazon]);
            defaults.push({id, nombre:p1, campo:'Nombre', valor:p1, motivo:'Persona natural sin nombre/apellido separado en el origen — se usó la Razón social completa'});
          }
        }
        if(!p1){ excluded.push({id, nombre:'', motivo:'sin-nombre'}); continue; }

        const ciudad=novTercEscNormCiudad(r[cCiudad]);
        const dir=novTercEscNormAddr(r[cDir]);
        const telPrincipal=r[cTelPrin]||r[cTel3]||r[cTel2];
        const tel=novTercEscNormTel(telPrincipal);

        let esC=g.esCliente, esP=g.esProveedor;
        if(!esC && !esP) esC=true;
        let propActiva=(esC?'Cliente;':'')+(esP?'Proveedor;':'');
        if(!propActiva) propActiva='Cliente;';

        const retencion=novTercRetencionEsc(cResp>=0?r[cResp]:'', esJuridica);

        const correoOrigen=(cEmail>=0 && r[cEmail]) ? String(r[cEmail]).replace(/["']/g,'').trim() : '';
        let email;
        if(correoOrigen){ email=correoOrigen; }
        else if(emailMode==='default' && emailDefault){
          email=emailDefault; emailsDefault++;
          defaults.push({id, nombre:p1, campo:'Email', valor:emailDefault, motivo:'Correo vacío en origen — se aplicó el correo predeterminado indicado por el usuario'});
        } else { email=null; }

        const cupoNum=Number(r[cCupo])||0;
        const diasCredito=Number(r[cDias])||0;
        const tarifaIca=Number(r[cTarIca])||null;
        const aplicaIca=cAplicaIca>=0 ? (String(r[cAplicaIca]||'').trim().toUpperCase()==='X' || /^s[ií]$/i.test(String(r[cAplicaIca]||'').trim())) : false;

        const row={
          'Tipo Identificación': tipoId,
          'No. Identificación': id,
          'Ciudad Identificación': ciudad,
          '1er. Nombre o Razón Social': p1,
          '2do. Nombre': p2||null,
          '1re. Apellido': a1||null,
          '2do.Apellido': a2||null,
          'Propiedad Activa': propActiva,
          'Activo': -1,
          'Propiedad Retención': retencion,
          'Fecha Creación': novTercEscFechaHoy(),
          'Plazo': diasCredito,
          'Clasificación Dian': 'Normal',
          'Actividad Económica': (cActEcon>=0 && r[cActEcon]) ? String(r[cActEcon]).trim() : null,
          'Matricula': null,
          'Tipos_Responsabilidades': null,
          'Aplica ReteIca': aplicaIca ? -1 : null,
          '% Ica': tarifaIca,
          'Maneja Cupo Crédito': cupoNum>0 ? 'Si' : null,
          'Cupo Crédito': cupoNum>0 ? cupoNum : null,
          'Código': null,
          'Fecha Aniversario': null,
          'Forma de Pago': null,
          'Lista Precios': null,
          'Nota': null,
          '% Descuento': null,
          'Vendedor': null,
          'Clasificación Uno': null,'Clasificación Dos': null,'Clasificación Tres': null,
          'Zona Uno': null,'Zona Dos': null,
          'Personalizado 1': null,'Personalizado 2': null,'Personalizado 3': null,
          'Personalizado 4': null,'Personalizado 5': null,'Personalizado 6': null,
          'Personalizado 7': null,'Personalizado 8': null,'Personalizado 9': null,
          'Personalizado 10': null,'Personalizado 11': null,'Personalizado 12': null,
          'Personalizado 13': null,'Personalizado 14': null,'Personalizado 15': null,
          'Tipo Dirección': esJuridica ? 'Empresa/Oficina' : 'Casa',
          'Ciudad Dirección': ciudad,
          'Dirección': dir,
          'Dirección Principal': -1,
          'Teléfonos': tel||null,
          'Código Postal': null,
          'Fax': null,
          'Movil 1': (cTel2>=0 && r[cTel2]) ? String(r[cTel2]).replace(/\D/g,'') : null,
          'Movil 2': null,
          'E_Mail': email,
          'E_Mail 2': null,
          'E_Mail 3': null,
          'Página Web': null,
          'Observaciones': null,
          'Sucursal': null
        };
        out.push(row);

        if(!r[cCiudad]) defaults.push({id, nombre:p1, campo:'Ciudad', valor:'Bogota D.C.', motivo:'Ciudad vacía en origen'});
        if(!r[cDir] || String(r[cDir]).length<3) defaults.push({id, nombre:p1, campo:'Dirección', valor:'DIRECCION NO INFORMADA', motivo:'Dirección vacía en origen'});
        if(!telPrincipal){ defaults.push({id, nombre:p1, campo:'Teléfono', valor:'6050000000', motivo:'Teléfono vacío en origen — se aplica 6050000000 por defecto'}); warns++; }
        if(nitReclasificado) defaults.push({id, nombre:p1, campo:'Tipo Identificación', valor:'CC', motivo:'Venía marcado como NIT pero el número no tiene 9 dígitos — se reclasificó como Cédula de ciudadanía (CC)'});
      }

      novTercEscLog('✅ Consolidados: '+out.length+' registros ('+excluded.length+' excluidos)','o','Consolidación');
      setPStep(3); setPct(60,'Transformando...');
      await novTercEscSleep(30);
      novTercEscLog('🔄 Transformados: '+out.length+' registros','o','Transformación');
      if(emailsDefault>0) novTercEscLog('   '+emailsDefault+' correos completados con el valor predeterminado','i','Transformación');

      setPStep(4); setPct(80,'Generando Excel...');
      await novTercEscSleep(30);
      novTercEscLog('📊 Construyendo archivo Excel...','i','Escritura');

      NOV_TERC_ESC_WB = novTercEscBuildWB(out, NOV_TERC_ESC_LOG, {
        archivos_entrada:(fC?1:0)+(fP?1:0),
        registros_entrada:totalEntrada,
        registros_salida:out.length,
        errores:0, warnings:warns
      }, excluded, defaults);

      const dur=((Date.now()-t0)/1000).toFixed(1);
      setPct(100,'¡Listo!'); setPStep(5);
      novTercEscLog('✅ Excel generado en '+dur+'s — '+out.length+' registros','o','Escritura');

      const fn=novTercEscBuildFN();
      const fnEl=document.getElementById('dl-fn'); if(fnEl) fnEl.textContent=fn;
      const lbl=document.getElementById('dl-dest-label'); if(lbl) lbl.textContent='Para importar en World Office Escritorio';
      const stIn=document.getElementById('st-in'); if(stIn) stIn.textContent=totalEntrada;
      const stOk=document.getElementById('st-ok'); if(stOk) stOk.textContent=out.length;

      try{
        await api('POST','/migrations',{
          filename_out:fn, orig_soft:'Novasoft', dest_soft:'World Office Escritorio',
          module:'Terceros', records_in:totalEntrada, records_out:out.length,
          errors:0, warnings:warns, duration_sec:parseFloat(dur), status:'completed'
        }, AUTH.token);
      }catch(e){}

      setStep(4);
    }catch(err){
      novTercEscLog('❌ Error: '+err.message,'e','Pipeline');
      console.error(err);
    }
  }

  function novTercEscDoDownload(){
    if(!NOV_TERC_ESC_WB){ alert('Primero ejecuta el proceso ETL'); return; }
    XLSX.writeFile(NOV_TERC_ESC_WB, (document.getElementById('dl-fn')||{}).textContent || novTercEscBuildFN());
  }

  // ══════════════════════════════════════════════════════════════
  // INSTALACIÓN EN LA PÁGINA
  // ══════════════════════════════════════════════════════════════
  function novTercEscInstall(){
    const sorigEl=document.getElementById('sorig');
    const s2card=document.querySelector('#s2 .card');
    if(!sorigEl || !s2card) return;

    if(!sorigEl.querySelector('option[value="Novasoft"]')){
      const opt=document.createElement('option');
      opt.value='Novasoft'; opt.textContent='Novasoft';
      sorigEl.appendChild(opt);
    }

    window.__NOVASOFT_TERC_S = window.__NOVASOFT_TERC_S || { clientes:null, proveedores:null };
    const siigoFslots=document.querySelector('#s2 .fslots');
    const siigoInfo=document.querySelector('#s2 .al.al-i');

    // Los slots de archivo (HTML) los crea quien se instale primero
    // entre este archivo y su hermano Cloud — ambos usan los mismos
    // ids (nov-terc-fslots / f-nov-terc-cli / f-nov-terc-prov), así que
    // solo se insertan una vez.
    if(!document.getElementById('nov-terc-fslots')){
      const infoHTML =
        '<div class="al al-i" id="nov-terc-info" style="display:none;margin-bottom:14px">'+
          '<span>ℹ️</span>'+
          '<span>Novasoft: carga el archivo de <strong>Clientes</strong> y/o el de <strong>Proveedores</strong> (puedes cargar uno solo o ambos — Novasoft los exporta por separado).</span>'+
        '</div>';
      const slotsHTML =
        '<div class="fslots" id="nov-terc-fslots" style="display:none">'+
          '<div class="fslot" id="sl-nov-terc-cli">'+
            '<input type="file" id="f-nov-terc-cli" accept=".xlsx,.xls" onchange="window.__novTercOnFile(this,\'clientes\')">'+
            '<div class="fs-badge">Opcional</div>'+
            '<div class="fs-ico">👥</div>'+
            '<div class="fs-name">Terceros — Clientes</div>'+
            '<div class="fs-desc">Exportación de Novasoft (Terceros marcados como Cliente)</div>'+
            '<div class="fs-sel" id="nm-nov-terc-cli"></div>'+
          '</div>'+
          '<div class="fslot" id="sl-nov-terc-prov">'+
            '<input type="file" id="f-nov-terc-prov" accept=".xlsx,.xls" onchange="window.__novTercOnFile(this,\'proveedores\')">'+
            '<div class="fs-badge">Opcional</div>'+
            '<div class="fs-ico">🏭</div>'+
            '<div class="fs-name">Terceros — Proveedores</div>'+
            '<div class="fs-desc">Exportación de Novasoft (Terceros marcados como Proveedor)</div>'+
            '<div class="fs-sel" id="nm-nov-terc-prov"></div>'+
          '</div>'+
        '</div>';
      if(siigoInfo) siigoInfo.insertAdjacentHTML('afterend', infoHTML);
      if(siigoFslots) siigoFslots.insertAdjacentHTML('afterend', slotsHTML);
    }

    window.__novTercOnFile = window.__novTercOnFile || function(input, kind){
      const f=input.files[0]; if(!f) return;
      const slot=document.getElementById('sl-nov-terc-'+(kind==='clientes'?'cli':'prov'));
      const nm=document.getElementById('nm-nov-terc-'+(kind==='clientes'?'cli':'prov'));
      if(slot) slot.className='fslot ok';
      if(nm) nm.textContent=f.name;
      window.__NOVASOFT_TERC_S[kind]=f;
      NOV_TERC_ESC_S[kind]=f;
    };
    if(window.__NOVASOFT_TERC_S.clientes) NOV_TERC_ESC_S.clientes=window.__NOVASOFT_TERC_S.clientes;
    if(window.__NOVASOFT_TERC_S.proveedores) NOV_TERC_ESC_S.proveedores=window.__NOVASOFT_TERC_S.proveedores;

    let _novTercHidBase=false;
    function novTercToggle(){
      const isNov=sorigEl.value==='Novasoft';
      const novFslots=document.getElementById('nov-terc-fslots');
      const novInfo=document.getElementById('nov-terc-info');
      if(isNov){
        if(siigoFslots){ siigoFslots.style.display='none'; _novTercHidBase=true; }
        if(siigoInfo) siigoInfo.style.display='none';
      } else if(_novTercHidBase){
        if(siigoFslots) siigoFslots.style.display='';
        if(siigoInfo) siigoInfo.style.display='';
        _novTercHidBase=false;
      }
      if(novFslots) novFslots.style.display = isNov ? '' : 'none';
      if(novInfo) novInfo.style.display = isNov ? '' : 'none';
    }
    sorigEl.addEventListener('change', novTercToggle);
    novTercToggle();

    const _origRouteETL=window.routeETL;
    window.routeETL=function(){
      const orig=(document.getElementById('sorig')||{}).value;
      const dest=(document.getElementById('sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Escritorio'){ startNovTercEscETL(); return; }
      if(typeof _origRouteETL==='function') _origRouteETL();
    };
    const _origRouteDownload=window.routeDownload;
    window.routeDownload=function(){
      const orig=(document.getElementById('sorig')||{}).value;
      const dest=(document.getElementById('sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Escritorio'){ novTercEscDoDownload(); return; }
      if(typeof _origRouteDownload==='function') _origRouteDownload();
    };
    const _origShowPg=window.showPg;
    window.showPg=function(name){
      if(typeof _origShowPg==='function') _origShowPg(name);
      if(name==='terceros'){
        NOV_TERC_ESC_S.clientes=null; NOV_TERC_ESC_S.proveedores=null;
        _novTercEscPending=null;
        novTercEscCloseConfigModal();
        if(window.__NOVASOFT_TERC_S){ window.__NOVASOFT_TERC_S.clientes=null; window.__NOVASOFT_TERC_S.proveedores=null; }
        ['cli','prov'].forEach(k=>{
          const slot=document.getElementById('sl-nov-terc-'+k); if(slot) slot.className='fslot';
          const nm=document.getElementById('nm-nov-terc-'+k); if(nm) nm.textContent='';
          const inp=document.getElementById('f-nov-terc-'+k); if(inp) inp.value='';
        });
        novTercToggle();
      }
    };
  }

  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded', novTercEscInstall);
  } else {
    novTercEscInstall();
  }

})();
