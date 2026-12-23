// ══════════════════════════════════════════════════════════════════
// ETL: Terceros — Novasoft → World Office Cloud
// Módulo: terceros_novasoft_to_wo_cloud.js
//
// ARCHIVO NUEVO — NO MODIFICA NINGÚN ARCHIVO EXISTENTE DE LA PLATAFORMA.
// Sigue EXACTAMENTE el mismo patrón ya usado por SIIMED ERP / Alegra /
// Logro: se conecta a la página en tiempo de ejecución (inyecta la
// opción "Novasoft" en el selector de origen, agrega sus propios slots
// de archivo y "envuelve" routeETL()/routeDownload()/showPg() para
// interceptar el flujo solo cuando el origen elegido es "Novasoft" y el
// destino "World Office Cloud"). Cuando el destino es "World Office
// Escritorio" deja pasar hacia terceros_novasoft_to_wo_escritorio.js
// (archivo hermano, completamente separado, sin lógica compartida salvo
// los Files subidos — vía window.__NOVASOFT_TERC_S).
//
// AUTOCONTENIDO: no depende de ningún helper definido en otros módulos
// de "terceros" (ni Siigo, ni SIIMED, ni Alegra, ni Logro). Si alguno de
// esos archivos falla al cargar, este sigue funcionando igual. Solo usa
// utilidades realmente globales de la app (setStep, setPStep, setPct,
// api, AUTH), cargadas desde app.js antes que todos los módulos.
//
// ESTRUCTURA DEL ARCHIVO DE ORIGEN (Novasoft, hoja "Datos", 48 columnas):
// Razon social, Tipo Id, Identificacion, DV, Tipo (J/N), Codigos de
// responsabilidades fiscales, Codigo de responsable de, Le haces
// retencion en la fuente?, Te hacen retencion en la fuente?, Primer
// nombre, Segundo nombre, Primer apellido, Segundo apellido, Codigo de
// la actividad economica, Telefono principal, Otro telefono, E-mail, Es
// del exterior, Cliente, Proveedor, Propietario, Cuenta... , Etiquetas,
// Vendedor asignado, Aplica retencion ica?, Tarifa ica compra, Cuenta
// ica compra, Tarifa retencion iva venta, Fecha nacimiento, Ingresos
// anuales, Numero empleados, Moneda, Cupo de credito, Dias credito,
// Banco, Tipo de cuenta, Numero de cuenta, Nombre direccion, Direccion,
// Pais, Region, Ciudad, Barrio, Telefono, Codigo postal, Fecha de
// creacion.
//
// Novasoft exporta los Terceros en DOS archivos separados con esta
// MISMA estructura de 48 columnas: uno trae marcados con "X" los que
// son Proveedores (columna "Proveedor") y otro trae marcados con "X"
// los que son Clientes (columna "Cliente"). Un mismo tercero puede
// aparecer en ambos archivos (p.ej. es cliente Y proveedor a la vez).
// Este módulo acepta uno o los dos archivos, agrupa por
// "Identificacion" y consolida los roles (Cliente/Proveedor) antes de
// generar una sola fila de salida por tercero — mismo criterio que ya
// usa SIIMED ERP (que agrupa por Identificación × Tipo dentro de un
// solo archivo).
// ══════════════════════════════════════════════════════════════════

(function(){
  'use strict';

  const NOV_TERC_CLD_S = { clientes:null, proveedores:null };
  let NOV_TERC_CLD_WB = null;
  const NOV_TERC_CLD_LOG = [];

  function novTercCldLog(msg, lvl, fase){
    const ts = new Date().toISOString();
    NOV_TERC_CLD_LOG.push({ ts, fase: fase||'', lvl: lvl||'i', msg });
    const panel = document.getElementById('logp');
    if(!panel) return;
    const now = new Date().toLocaleTimeString('es-CO',{hour12:false});
    const css = {i:'li', w:'lw', o:'lo', e:'le-e'}[lvl] || 'li';
    panel.innerHTML += '<div class="le"><span class="lt">'+now+'</span><span class="'+css+'">'+msg+'</span></div>';
    panel.scrollTop = panel.scrollHeight;
  }
  function novTercCldSleep(ms){ return new Promise(r=>setTimeout(r, ms)); }

  function novTercNormId(x){
    const s = String(x??'').replace(/[,\s.]/g,'').trim();
    if(!s || s==='nan' || s==='undefined') return '';
    return s.replace(/[^0-9A-Za-z\-]/g,'');
  }
  function novTercIdNum(id){
    if(/^[0-9]+$/.test(id) && id.length<=15) return Number(id);
    return id;
  }
  function novTercCleanTxt(s){
    return String(s||'').trim().toUpperCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  }
  function novTercCol(hdrs, name){
    return hdrs.findIndex(h=>String(h||'').trim().toLowerCase()===name.toLowerCase());
  }
  function novTercNormCiudad(raw){
    const s = String(raw||'').trim();
    if(!s) return 'Bogotá, D.C.';
    // Novasoft ya trae el nombre de ciudad en texto legible — a
    // diferencia de SIIMED, no hace falta un catálogo de 1000+
    // municipios para "adivinar" la ciudad: se respeta tal cual viene,
    // solo normalizando mayúsculas de cada palabra.
    return s.replace(/\s+/g,' ').split(' ').map(w=>w.charAt(0).toUpperCase()+w.slice(1).toLowerCase()).join(' ');
  }
  function novTercNormAddr(x){
    if(!x) return 'DIRECCION NO INFORMADA';
    let s = String(x).toUpperCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .replace(/[#°/.,\-()"']/g,' ')
      .replace(/\s+/g,' ').trim();
    return s || 'DIRECCION NO INFORMADA';
  }
  function novTercNormTel(x){
    if(!x) return null;
    const d = String(x).replace(/\D/g,'');
    return d || null;
  }

  // ── Tipo Id (Novasoft) → Tipo Identificación (World Office Cloud).
  //    Novasoft normalmente solo usa "NIT"/"CC" en la práctica (export
  //    revisado), pero se cubre el resto del catálogo típico DIAN por
  //    si tu base trae otros valores. Si el valor no se reconoce, se
  //    infiere por longitud del número (9 dígitos → NIT, si no → CC),
  //    igual que ya hace SIIMED ERP. ──────────────────────────────────
  const NOV_TIPO_ID_CLD = {
    'nit':'NIT', 'cc':'Cédula de ciudadanía', 'ti':'Tarjeta de Identidad',
    'ce':'Cédula de Extranjería', 'rc':'Registro Civil', 'pa':'Pasaporte',
    'pas':'Pasaporte', 'pep':'Permiso Especial de Permanencia',
    'te':'Tarjeta de Extranjería', 'de':'Documento de Identificación Extranjero'
  };
  function novTercMapTipoId(raw, idNorm){
    const k = String(raw||'').toLowerCase().trim().replace(/[^a-z]/g,'');
    if(NOV_TIPO_ID_CLD[k]) return NOV_TIPO_ID_CLD[k];
    const n = String(idNorm||'').replace(/\D/g,'');
    return n.length===9 ? 'NIT' : 'Cédula de ciudadanía';
  }

  // ── "Tipo" (Novasoft trae J=Jurídica / N=Natural EXPLÍCITO en cada
  //    fila) — mucho más confiable que inferirlo por el tipo de
  //    identificación, así que se usa directamente. ───────────────────
  function novTercEsJuridica(tipoRaw, tipoId){
    const t = String(tipoRaw||'').trim().toUpperCase();
    if(t==='J') return true;
    if(t==='N') return false;
    // Respaldo si la columna "Tipo" viniera vacía: NIT → jurídica.
    return tipoId === 'NIT';
  }

  // ── Tipo Contribuyente* — Novasoft no trae un campo DIAN tan
  //    detallado como SIIMED (responsabilidad fiscal "Responsable de
  //    IVA" explícita); se infiere de la columna "Codigos de
  //    responsabilidades fiscales" (texto libre tipo "O-13", "O-47",
  //    etc. del RUT) buscando menciones a IVA. Si no hay forma de
  //    determinarlo, se deja el valor más común y seguro: "Persona
  //    Natural No Responsable del IVA" / "Persona Juridica". REVISA
  //    ESTE CAMPO MANUALMENTE si tu base maneja Gran Contribuyente,
  //    Régimen Simple u otros regímenes especiales — Novasoft no separa
  //    esos casos en una columna dedicada. ─────────────────────────────
  function novTercTipoContrib(responsabilidadesRaw, esJuridica){
    if(esJuridica) return 'Persona Juridica';
    const k = String(responsabilidadesRaw||'').toLowerCase();
    if(k.includes('iva')) return 'Persona Natural Responsable del IVA';
    return 'Persona Natural No Responsable del IVA';
  }

  // ── 30 columnas destino — misma plantilla WO Cloud de Terceros ya
  //    usada por SIIMED ERP → Cloud (terceros_siimed_erp_to_wo_cloud.js). ─
  const NOV_TERC_CLD_COLS = [
    'Tipo Identificacion *','Identificacion *','Ciudad Identificacion*',
    'Primer Nombre o Razon Social*','Segundo Nombre','Primer Apellido *','Segundo Apellido',
    'Tipo Tercero *','Codigo','Activo','Actividad Economica','Tipo Contribuyente *',
    'Clasi. Administrador Impuesto *','Excepcion Impuesto','Tarifa Reteica Compras',
    'Aplica Reteica Ventas','Maneja Cupo Credito','Vendedor','Lista Precios','Forma Pago',
    'Plazo Dias','Porcentaje Descuento','Tipo Direccion *','Nombre Direccion *','Direccion *',
    'Telefonos *','Email *','Ciudad Direccion *','Zona','Barrio'
  ];

  async function novTercCldReadXlsx(file){
    return new Promise((resolve,reject)=>{
      const reader = new FileReader();
      reader.onload = e=>{
        try{
          const wb = XLSX.read(new Uint8Array(e.target.result), {type:'array', cellText:true, raw:false});
          const ws = wb.Sheets[wb.SheetNames[0]];
          const all = XLSX.utils.sheet_to_json(ws, {header:1, defval:''});
          let hi=0;
          for(let i=0;i<Math.min(all.length,10);i++){
            const row=(all[i]||[]).map(v=>String(v||'').trim().toLowerCase());
            if(row.includes('razon social') && row.includes('identificacion')){ hi=i; break; }
          }
          const hdrs = (all[hi]||[]).map(h=>String(h||'').trim());
          const rows = all.slice(hi+1).filter(r=>r.some(v=>v!==''&&v!==null&&v!==undefined));
          resolve({hdrs, rows});
        }catch(err){ reject(err); }
      };
      reader.onerror = ()=>reject(new Error('No se pudo leer '+file.name));
      reader.readAsArrayBuffer(file);
    });
  }

  function novTercCldBuildWB(rows, logEntries, stats, excluded, defaults){
    const wb = XLSX.utils.book_new();
    const aoa = [NOV_TERC_CLD_COLS.slice()];
    rows.forEach(r=>aoa.push(NOV_TERC_CLD_COLS.map(c=>{ const v=r[c]; return (v===''||v===undefined)?null:v??null; })));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'migrar terceros');

    const tsNow = new Date().toISOString();
    const logsAoa=[['timestamp','fase','nivel','mensaje']];
    (logEntries||[]).forEach(e=>logsAoa.push([e.ts||tsNow, e.fase||'', e.lvl==='e'?'ERROR':e.lvl==='w'?'WARN':'INFO', e.msg||'']));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(logsAoa), 'Logs');

    const s = stats||{};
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
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exAoa), 'Excluidos');

    if(defaults && defaults.length>0){
      const defAoa=[['Identificación','Nombre','Campo','Valor Aplicado','Motivo']];
      defaults.forEach(d=>defAoa.push([d.id, d.nombre, d.campo, d.valor, d.motivo]));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(defAoa), 'Campos aplicados por defecto');
    }
    return wb;
  }

  function novTercCldBuildFN(){
    const d=new Date();
    const p=x=>String(x).padStart(2,'0');
    return 'terceros_novasoft_wo_cloud_'+d.getFullYear()+'_'+p(d.getMonth()+1)+'_'+p(d.getDate())+'.xlsx';
  }

  // Estado pendiente entre fase 1 (archivos + modal de correo) y fase 2.
  let _novTercCldPending = null;

  async function startNovTercCldETL(){
    const fC = NOV_TERC_CLD_S.clientes, fP = NOV_TERC_CLD_S.proveedores;
    if(!fC && !fP){ alert('Carga al menos uno de los archivos de Novasoft (Clientes y/o Proveedores).'); return; }
    _novTercCldPending = { fC, fP };
    novTercCldShowConfigModal();
  }

  function novTercCldShowConfigModal(){
    let modal = document.getElementById('nov-terc-cld-config-modal');
    if(!modal){
      modal = document.createElement('div');
      modal.id = 'nov-terc-cld-config-modal';
      modal.style.cssText='position:fixed;inset:0;z-index:9500;overflow:auto;display:none';
      document.body.appendChild(modal);
    }
    modal.innerHTML = `
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:0" onclick="window.novTercCldCloseConfigModal()"></div>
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
            <input type="radio" name="nov-terc-cld-email-mode" id="nov-terc-cld-email-mode-blank" value="blank" checked>
            Dejar el correo en blanco
          </label>
          <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:rgba(255,255,255,.85);cursor:pointer">
            <input type="radio" name="nov-terc-cld-email-mode" id="nov-terc-cld-email-mode-default" value="default">
            Aplicar un correo predeterminado:
          </label>
          <input type="email" id="nov-terc-cld-email-default" placeholder="correo@ejemplo.com"
            style="width:100%;margin-top:8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);
            border-radius:8px;padding:10px 14px;color:#fff;font-size:13px;outline:none">
          <div style="display:flex;gap:12px;margin-top:24px">
            <button onclick="window.novTercCldCloseConfigModal()" style="flex:1;padding:12px;
              background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);
              border-radius:10px;color:#fff;font-size:14px;cursor:pointer">Cancelar</button>
            <button onclick="window.novTercCldConfirmConfigModal()" style="flex:2;padding:12px;
              background:linear-gradient(135deg,#5b4fcf,#7c6ef0);
              border:1px solid rgba(255,255,255,.15);border-radius:10px;
              color:#fff;font-size:14px;font-weight:700;cursor:pointer;
              box-shadow:0 4px 16px rgba(91,79,207,.4)">✅ Continuar Migración</button>
          </div>
        </div>
      </div>`;
    modal.style.display='block';
  }
  function novTercCldCloseConfigModal(){
    const modal=document.getElementById('nov-terc-cld-config-modal');
    if(modal) modal.style.display='none';
  }
  window.novTercCldCloseConfigModal = novTercCldCloseConfigModal;

  async function novTercCldConfirmConfigModal(){
    if(!_novTercCldPending) return;
    const modeEl = document.getElementById('nov-terc-cld-email-mode-default');
    const emailMode = (modeEl && modeEl.checked) ? 'default' : 'blank';
    const defEl = document.getElementById('nov-terc-cld-email-default');
    const emailDefault = defEl ? String(defEl.value||'').trim() : '';
    novTercCldCloseConfigModal();
    await _runNovTercCldETL(emailMode, emailDefault);
  }
  window.novTercCldConfirmConfigModal = novTercCldConfirmConfigModal;

  async function _runNovTercCldETL(emailMode, emailDefault){
    const { fC, fP } = _novTercCldPending || {};
    setStep(3);
    NOV_TERC_CLD_LOG.length=0;
    const panel=document.getElementById('logp'); if(panel) panel.innerHTML='';
    setPStep(0); setPct(0,'Iniciando...');
    const t0=Date.now();
    try{
      novTercCldLog('📂 Leyendo archivo(s) de Novasoft...','i','Lectura');
      setPStep(1); setPct(10,'Leyendo archivos...');
      await novTercCldSleep(30);

      const datasets = [];
      if(fC){ datasets.push(await novTercCldReadXlsx(fC)); novTercCldLog('   Archivo Clientes: '+datasets[datasets.length-1].rows.length+' filas','i','Lectura'); }
      if(fP){ datasets.push(await novTercCldReadXlsx(fP)); novTercCldLog('   Archivo Proveedores: '+datasets[datasets.length-1].rows.length+' filas','i','Lectura'); }

      setPStep(2); setPct(30,'Agrupando por tercero...');
      await novTercCldSleep(30);

      // ── Agrupar por Identificación a través de ambos archivos ───────
      const grupos = new Map(); // id -> { row, esCliente, esProveedor }
      let totalEntrada = 0;
      datasets.forEach(ds=>{
        const hdrs=ds.hdrs;
        const cId=novTercCol(hdrs,'Identificacion');
        const cCli=novTercCol(hdrs,'Cliente');
        const cProv=novTercCol(hdrs,'Proveedor');
        totalEntrada += ds.rows.length;
        ds.rows.forEach(r=>{
          const id = novTercNormId(r[cId]);
          if(!id) return;
          const esCli = cCli>=0 && String(r[cCli]||'').trim().toUpperCase()==='X';
          const esProv = cProv>=0 && String(r[cProv]||'').trim().toUpperCase()==='X';
          if(!grupos.has(id)) grupos.set(id, { row:r, hdrs, esCliente:false, esProveedor:false });
          const g = grupos.get(id);
          g.esCliente = g.esCliente || esCli;
          g.esProveedor = g.esProveedor || esProv;
        });
      });
      novTercCldLog('   '+totalEntrada+' filas → '+grupos.size+' terceros únicos (tras agrupar por Identificación)','i','Consolidación');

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
        const cNomDir=novTercCol(hdrs,'Nombre direccion');
        const cDir=novTercCol(hdrs,'Direccion');
        const cCiudad=novTercCol(hdrs,'Ciudad');
        const cBarrio=novTercCol(hdrs,'Barrio');

        if(!id){ excluded.push({id:'', nombre:String(r[cRazon]||''), motivo:'sin-identificacion'}); continue; }

        const tipoId = novTercMapTipoId(r[cTipoId], id);
        const esJuridica = novTercEsJuridica(r[cTipo], tipoId);

        let p1='', p2='', a1='', a2='';
        if(esJuridica){
          p1 = novTercCleanTxt(r[cRazon]);
        } else {
          p1 = novTercCleanTxt(r[cP1]);
          p2 = novTercCleanTxt(r[cP2]);
          a1 = novTercCleanTxt(r[cA1]);
          a2 = novTercCleanTxt(r[cA2]);
          if(!p1 && !a1){
            // Respaldo si no vienen nombre/apellido separados: usa Razón social completa.
            p1 = novTercCleanTxt(r[cRazon]);
            defaults.push({id, nombre:p1, campo:'Nombre', valor:p1, motivo:'Persona natural sin nombre/apellido separado en el origen — se usó la Razón social completa'});
          }
        }
        if(!p1){ excluded.push({id, nombre:'', motivo:'sin-nombre'}); continue; }

        const ciudad = novTercNormCiudad(r[cCiudad]);
        const dir = novTercNormAddr(r[cDir]);
        const telPrincipal = r[cTelPrin] || r[cTel3] || r[cTel2];
        const tel = novTercNormTel(telPrincipal);

        let esC = g.esCliente, esP = g.esProveedor;
        if(!esC && !esP){ esC = true; } // si ninguno de los 2 archivos lo marcó, se asume cliente por defecto
        const tipoTercero = (esC && esP) ? 'Cliente, Proveedor' : esP ? 'Proveedor' : 'Cliente';

        const correoOrigen = (cEmail>=0 && r[cEmail]) ? String(r[cEmail]).replace(/["']/g,'').trim() : '';
        let email;
        if(correoOrigen){
          email = correoOrigen;
        } else if(emailMode==='default' && emailDefault){
          email = emailDefault; emailsDefault++;
          defaults.push({id, nombre:p1, campo:'Email', valor:emailDefault, motivo:'Correo vacío en origen — se aplicó el correo predeterminado indicado por el usuario'});
        } else {
          email = null;
        }

        const cupoNum = Number(r[cCupo])||0;
        const diasCredito = Number(r[cDias])||0;
        const tarifaIca = Number(r[cTarIca])||null;
        const aplicaIca = cAplicaIca>=0 ? (String(r[cAplicaIca]||'').trim().toUpperCase()==='X' || /^s[ií]$/i.test(String(r[cAplicaIca]||'').trim())) : false;

        const row = {
          'Tipo Identificacion *': tipoId,
          'Identificacion *': novTercIdNum(id),
          'Ciudad Identificacion*': ciudad,
          'Primer Nombre o Razon Social*': p1,
          'Segundo Nombre': p2||null,
          'Primer Apellido *': a1||null,
          'Segundo Apellido': a2||null,
          'Tipo Tercero *': tipoTercero,
          'Codigo': null,
          'Activo': -1,
          'Actividad Economica': (cActEcon>=0 && r[cActEcon]) ? String(r[cActEcon]).trim() : null,
          'Tipo Contribuyente *': novTercTipoContrib(cResp>=0?r[cResp]:'', esJuridica),
          'Clasi. Administrador Impuesto *': 'Normal',
          'Excepcion Impuesto': null,
          'Tarifa Reteica Compras': tarifaIca,
          'Aplica Reteica Ventas': aplicaIca ? 'Si' : null,
          'Maneja Cupo Credito': cupoNum>0 ? 'Si' : null,
          'Vendedor': null,
          'Lista Precios': null,
          'Forma Pago': null,
          'Plazo Dias': diasCredito,
          'Porcentaje Descuento': null,
          'Tipo Direccion *': esJuridica ? 'Empresa/Oficina' : 'Casa',
          'Nombre Direccion *': (cNomDir>=0 && r[cNomDir]) ? String(r[cNomDir]).trim() : 'Principal',
          'Direccion *': dir,
          'Telefonos *': tel,
          'Email *': email,
          'Ciudad Direccion *': ciudad,
          'Zona': null,
          'Barrio': (cBarrio>=0 && r[cBarrio]) ? String(r[cBarrio]).trim() : null
        };
        out.push(row);

        if(!r[cCiudad]) defaults.push({id, nombre:p1, campo:'Ciudad', valor:'Bogotá, D.C.', motivo:'Ciudad vacía en origen'});
        if(!r[cDir] || String(r[cDir]).length<3) defaults.push({id, nombre:p1, campo:'Dirección', valor:'DIRECCION NO INFORMADA', motivo:'Dirección vacía en origen'});
        if(!tel){ defaults.push({id, nombre:p1, campo:'Teléfono', valor:'(vacío)', motivo:'Teléfono vacío en origen'}); warns++; }
      }

      novTercCldLog('✅ Consolidados: '+out.length+' registros ('+excluded.length+' excluidos)','o','Consolidación');
      setPStep(3); setPct(60,'Transformando...');
      await novTercCldSleep(30);
      novTercCldLog('🔄 Transformados: '+out.length+' registros','o','Transformación');
      if(emailsDefault>0) novTercCldLog('   '+emailsDefault+' correos completados con el valor predeterminado','i','Transformación');

      setPStep(4); setPct(80,'Generando Excel...');
      await novTercCldSleep(30);
      novTercCldLog('📊 Construyendo archivo Excel...','i','Escritura');

      NOV_TERC_CLD_WB = novTercCldBuildWB(out, NOV_TERC_CLD_LOG, {
        archivos_entrada: (fC?1:0)+(fP?1:0),
        registros_entrada: totalEntrada,
        registros_salida: out.length,
        errores: 0, warnings: warns
      }, excluded, defaults);

      const dur=((Date.now()-t0)/1000).toFixed(1);
      setPct(100,'¡Listo!'); setPStep(5);
      novTercCldLog('✅ Excel generado en '+dur+'s — '+out.length+' registros','o','Escritura');

      const fn = novTercCldBuildFN();
      const fnEl=document.getElementById('dl-fn'); if(fnEl) fnEl.textContent=fn;
      const lbl=document.getElementById('dl-dest-label'); if(lbl) lbl.textContent='Para importar en World Office Cloud';
      const stIn=document.getElementById('st-in'); if(stIn) stIn.textContent=totalEntrada;
      const stOk=document.getElementById('st-ok'); if(stOk) stOk.textContent=out.length;

      try{
        await api('POST','/migrations',{
          filename_out:fn, orig_soft:'Novasoft', dest_soft:'World Office Cloud',
          module:'Terceros', records_in:totalEntrada, records_out:out.length,
          errors:0, warnings:warns, duration_sec:parseFloat(dur), status:'completed'
        }, AUTH.token);
      }catch(e){}

      setStep(4);
    }catch(err){
      novTercCldLog('❌ Error: '+err.message,'e','Pipeline');
      console.error(err);
    }
  }

  function novTercCldDoDownload(){
    if(!NOV_TERC_CLD_WB){ alert('Primero ejecuta el proceso ETL'); return; }
    XLSX.writeFile(NOV_TERC_CLD_WB, (document.getElementById('dl-fn')||{}).textContent || novTercCldBuildFN());
  }

  // ══════════════════════════════════════════════════════════════
  // INSTALACIÓN EN LA PÁGINA
  // ══════════════════════════════════════════════════════════════
  function novTercCldInstall(){
    const sorigEl = document.getElementById('sorig');
    const s2card = document.querySelector('#s2 .card');
    if(!sorigEl || !s2card) return;

    if(!sorigEl.querySelector('option[value="Novasoft"]')){
      const opt=document.createElement('option');
      opt.value='Novasoft'; opt.textContent='Novasoft';
      sorigEl.appendChild(opt);
    }

    window.__NOVASOFT_TERC_S = window.__NOVASOFT_TERC_S || { clientes:null, proveedores:null };
    const siigoFslots = document.querySelector('#s2 .fslots');
    const siigoInfo = document.querySelector('#s2 .al.al-i');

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
      NOV_TERC_CLD_S[kind]=f;
    };
    if(window.__NOVASOFT_TERC_S.clientes) NOV_TERC_CLD_S.clientes = window.__NOVASOFT_TERC_S.clientes;
    if(window.__NOVASOFT_TERC_S.proveedores) NOV_TERC_CLD_S.proveedores = window.__NOVASOFT_TERC_S.proveedores;

    // ── Alternar visibilidad: SOLO oculta el bloque compartido de
    //    Siigo cuando el origen elegido ES Novasoft, y SOLO lo restaura
    //    cuando el origen ya NO es Novasoft Y nosotros fuimos quienes lo
    //    ocultaron (misma corrección ya aplicada a terceros_alegra.js —
    //    nunca forzar visible el bloque compartido para cualquier otro
    //    origen, porque eso reabre el bug ya corregido de "SIIMED
    //    abre el de Siigo"). ──────────────────────────────────────────
    let _novTercHidBase = false;
    function novTercToggle(){
      const isNov = sorigEl.value === 'Novasoft';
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

    const _origRouteETL = window.routeETL;
    window.routeETL = function(){
      const orig=(document.getElementById('sorig')||{}).value;
      const dest=(document.getElementById('sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Cloud'){ startNovTercCldETL(); return; }
      if(typeof _origRouteETL==='function') _origRouteETL();
    };
    const _origRouteDownload = window.routeDownload;
    window.routeDownload = function(){
      const orig=(document.getElementById('sorig')||{}).value;
      const dest=(document.getElementById('sdest')||{}).value;
      if(orig==='Novasoft' && dest==='World Office Cloud'){ novTercCldDoDownload(); return; }
      if(typeof _origRouteDownload==='function') _origRouteDownload();
    };
    const _origShowPg = window.showPg;
    window.showPg = function(name){
      if(typeof _origShowPg==='function') _origShowPg(name);
      if(name==='terceros'){
        NOV_TERC_CLD_S.clientes=null; NOV_TERC_CLD_S.proveedores=null;
        _novTercCldPending=null;
        novTercCldCloseConfigModal();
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
    document.addEventListener('DOMContentLoaded', novTercCldInstall);
  } else {
    novTercCldInstall();
  }

})();
