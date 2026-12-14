// ══════════════════════════════════════════════════════════════════
// ETL: Saldos Iniciales — World Office Escritorio → World Office Cloud
// Archivo: saldos_woescritorio_to_wo_cloud.js
//
// MÓDULO INDEPENDIENTE: no modifica ni reutiliza lógica de los demás
// orígenes. Se "engancha" igual que los otros plugins de Saldos:
//   · agrega la opción de origen "World Office Escritorio"
//   · agrega sus propios slots de archivo (solo visibles con ese origen)
//   · envuelve routeSalETL / routeSalDownload / salGoFiles / salReset /
//     showPg y delega al comportamiento original para cualquier otro origen.
//
// ENTRADAS
//   · Balance de prueba por tercero (OBLIGATORIO)  — hoja "ExportarAExcel"
//   · Estado de cuenta de clientes      (opcional)
//   · Estado de cuenta de proveedores   (opcional)
//
// SALIDA  (misma estructura de la Plantilla de Saldos Iniciales)
//   Hoja "Contabilidad": Cuenta * | Concepto | Tercero * | Débito * |
//   Crédito * | Centro costos | Fecha de Vencimiento * | Base Ret | % Ret | Vendedor
//
// REGLAS
//   1. El BALANCE es la autoridad del saldo por cuenta+tercero.
//   2. Si existe estado de cuenta para esa cuenta+tercero, el saldo se
//      DESGLOSA documento por documento (Concepto = documento,
//      vencimiento = vencimiento del documento).
//   3. Si los documentos no suman el saldo del balance, se agrega UNA línea
//      de ajuste (Concepto = nombre de la cuenta) por la diferencia, de modo
//      que el total por cuenta+tercero siempre quede igual al balance.
//   4. Sin estado de cuenta → una línea por cuenta+tercero (Concepto = nombre
//      de la cuenta, vencimiento = fecha de corte).
//   5. Signos: clientes  → valor positivo = DÉBITO / negativo = CRÉDITO
//              proveedores → valor positivo = CRÉDITO / negativo = DÉBITO
// ══════════════════════════════════════════════════════════════════
(function(){
'use strict';

const ORIG = 'World Office Escritorio';
const DEST = 'World Office Cloud';
const TOL  = 0.005;

// ── Estado del módulo ────────────────────────────────────────────
const ST  = { bal:null, cli:null, prv:null };
let   WB  = null;
let   LOG = [];

// ── Utilidades ───────────────────────────────────────────────────
const r2   = n => parseFloat((Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2));
const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().trim();
const $    = id => document.getElementById(id);

function log(msg, lvl, fase){
  lvl = lvl || 'i';
  LOG.push({ ts:new Date().toISOString(), fase:fase||'', lvl, msg });
  const p = $('sal-logp'); if(!p) return;
  const css = {i:'li',w:'lw',o:'lo',e:'le-e'}[lvl] || 'li';
  const now = new Date().toLocaleTimeString('es-CO',{hour12:false});
  p.innerHTML += '<div class="le"><span class="lt">'+now+'</span><span class="'+css+'">'+msg+'</span></div>';
  p.scrollTop = p.scrollHeight;
}
function setStep(n){
  for(let i=1;i<=4;i++){
    const wz=$('sal-wt'+i); if(wz) wz.className='wz'+(i<n?' done':i===n?' on':'');
    const sec=$('sal-s'+i); if(sec) sec.style.display=(i===n)?'block':'none';
  }
}
function setPStep(n){
  for(let i=0;i<=5;i++){
    const el=$('sal-ps'+i); if(!el) continue;
    el.classList.toggle('act',i===n); el.classList.toggle('don',i<n);
  }
}
function setPct(pct,msg){
  const pb=$('sal-pbar'), pp=$('sal-ppct'), ph=$('sal-pph');
  if(pb) pb.style.width=pct+'%'; if(pp) pp.textContent=pct+'%'; if(ph&&msg) ph.textContent=msg;
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const fmtMoney = n => Number(n).toLocaleString('es-CO',{minimumFractionDigits:2,maximumFractionDigits:2});

// Fechas: se trabajan como {y,m,d} y se escriben como serial Excel (sin husos horarios)
function serialFromYMD(y,m,d){ return Math.round((Date.UTC(y,m-1,d)-Date.UTC(1899,11,30))/86400000); }
function ymdFromAny(v){
  if(v==null || v==='') return null;
  if(typeof v==='number' && isFinite(v) && v>20000 && v<80000){
    const o = XLSX.SSF.parse_date_code(v); return o ? {y:o.y,m:o.m,d:o.d} : null;
  }
  if(v instanceof Date && !isNaN(v)) return {y:v.getFullYear(),m:v.getMonth()+1,d:v.getDate()};
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);   // dd/mm/yyyy
  if(m) return {y:+m[3],m:+m[2],d:+m[1]};
  m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);        // yyyy-mm-dd
  if(m) return {y:+m[1],m:+m[2],d:+m[3]};
  return null;
}
const ymdStr = o => String(o.d).padStart(2,'0')+'/'+String(o.m).padStart(2,'0')+'/'+o.y;

function digitsOnly(s){ return String(s==null?'':s).replace(/\D/g,''); }

// ── Lectura de archivos ──────────────────────────────────────────
function readWB(file){
  return new Promise((resolve,reject)=>{
    const fr = new FileReader();
    fr.onload = e => { try{ resolve(XLSX.read(new Uint8Array(e.target.result),{type:'array',cellDates:false,raw:true})); }catch(err){ reject(err); } };
    fr.onerror = () => reject(new Error('No se pudo leer '+file.name));
    fr.readAsArrayBuffer(file);
  });
}
const sheetRows = ws => XLSX.utils.sheet_to_json(ws,{header:1,defval:null,raw:true});

// ── BALANCE DE PRUEBA ────────────────────────────────────────────
// Devuelve { rows:[{acct,aname,tid,tname,ini,deb,cre,fin}], nit, corte }
function parseBalance(wb){
  // Encabezado de la empresa (hoja "Tabla"): NIT y rango de fechas
  let nit=null, corte=null, empresa=null;
  const tabla = wb.Sheets['Tabla'];
  if(tabla){
    const top = sheetRows(tabla).slice(0,8);
    top.forEach((r,i)=>{
      const t = String((r&&r[0])==null?'':r[0]);
      if(i===0 && t) empresa=t.trim();
      let m = t.match(/NIT\s*[:\-]?\s*([\d\.]+)/i); if(m && !nit) nit = digitsOnly(m[1]);
      m = t.match(/entre\s+el\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+y\s+el\s+(\d{1,2}\/\d{1,2}\/\d{4})/i);
      if(m && !corte) corte = ymdFromAny(m[2]);
    });
  }
  // Hoja de detalle
  let ws = wb.Sheets['ExportarAExcel'];
  if(!ws){
    const nm = wb.SheetNames.find(n=>{
      const r = sheetRows(wb.Sheets[n]).slice(0,5);
      return r.some(row=>row&&row.some(c=>norm(c)==='saldofinaldet'));
    });
    if(nm) ws = wb.Sheets[nm];
  }
  if(!ws) throw new Error('El balance no tiene la hoja de detalle "ExportarAExcel" (columnas CodCuentaNivel…, SaldoFinalDet, Cuenta o Tercero P). Exporta el Balance de Prueba por Tercero desde World Office Escritorio.');

  const all = sheetRows(ws);
  let h = all.findIndex(r=>r&&r.some(c=>norm(c)==='saldofinaldet'));
  if(h<0) throw new Error('No se encontró la columna SaldoFinalDet en el balance.');
  const H = all[h].map(norm);
  const idxNivel = []; H.forEach((c,i)=>{ if(/^codcuentanivel\d+/.test(c)) idxNivel.push([parseInt(c.replace(/\D/g,''),10),i]); });
  idxNivel.sort((a,b)=>a[0]-b[0]);
  const iIni = H.indexOf('saldoinicialdet'), iDeb = H.indexOf('totaldebitosdet'),
        iCre = H.indexOf('totalcreditosdet'), iFin = H.indexOf('saldofinaldet');
  const iTer = H.findIndex(c=>c.startsWith('cuenta o tercero'));
  if(!idxNivel.length || iFin<0 || iTer<0) throw new Error('El balance no tiene las columnas esperadas (CodCuentaNivel…, SaldoFinalDet, Cuenta o Tercero P).');

  const num = v => { const n = typeof v==='number' ? v : parseFloat(String(v==null?'':v).replace(/[^\d.\-]/g,'')); return isFinite(n)?n:0; };
  const rows = [];
  for(let i=h+1;i<all.length;i++){
    const r = all[i]; if(!r) continue;
    let cod=null;
    for(let k=idxNivel.length-1;k>=0;k--){ const v=r[idxNivel[k][1]]; if(v!=null && String(v).trim()!==''){ cod=String(v).trim(); break; } }
    if(!cod) continue;
    const m = cod.match(/^(\d+)\s*(.*)$/); if(!m) continue;
    const tname = String(r[iTer]==null?'':r[iTer]).replace(/\s+/g,' ').trim();
    const tm = tname.match(/(\d{3,})\s*$/);
    rows.push({
      acct:m[1], aname:(m[2]||'').trim(), tname, tid: tm?tm[1]:null,
      ini:iIni>=0?num(r[iIni]):0, deb:iDeb>=0?num(r[iDeb]):0, cre:iCre>=0?num(r[iCre]):0, fin:num(r[iFin])
    });
  }
  if(!rows.length) throw new Error('El balance no contiene filas de detalle.');
  return { rows, nit, corte, empresa };
}

// Naturaleza (D/C) por cuenta: se deduce de los movimientos (ini±deb∓cre = fin);
// si no hay movimiento se usa la clase del PUC (2,3,4 = crédito; 1,5,6,7 = débito).
// En el balance de WO, el saldo viene con signo respecto a la naturaleza de la cuenta
// (una cuenta contra-activo como 1592 aparece NEGATIVA), por eso no se tratan aparte.
function buildNature(rows){
  const nat = {};
  rows.forEach(r=>{
    if(nat[r.acct]) return;
    const d = Math.abs(r.ini+r.deb-r.cre-r.fin) < 1, c = Math.abs(r.ini-r.deb+r.cre-r.fin) < 1;
    if(d && !c) nat[r.acct]='D'; else if(c && !d) nat[r.acct]='C';
  });
  return a => {
    if(nat[a]) return nat[a];
    return '234'.indexOf(a[0])>=0 ? 'C' : 'D';
  };
}

// ── ESTADO DE CUENTA (clientes / proveedores) ────────────────────
// signo: +1 clientes (positivo = débito) · -1 proveedores (positivo = crédito)
function parseEstado(wb, signo){
  const ws = wb.Sheets[wb.SheetNames[0]];
  const all = sheetRows(ws);
  const h = all.findIndex(r=>r&&r.some(c=>norm(c)==='valor total'));
  if(h<0) throw new Error('El estado de cuenta no tiene la columna "Valor Total".');
  const H = all[h].map(norm);
  const col = (...names) => { for(const n of names){ const i=H.indexOf(n); if(i>=0) return i; } return -1; };
  const iCod=col('codigo'), iCta=col('cuentacontable'), iId=col('identificacion'),
        iDoc=col('documento'), iFec=col('fecha'), iVen=col('vencimiento'), iVal=col('valor total');
  if(iCod<0||iId<0||iVal<0) throw new Error('El estado de cuenta no tiene las columnas Codigo / Identificación / Valor Total.');
  const out = [];
  for(let i=h+1;i<all.length;i++){
    const r = all[i]; if(!r) continue;
    const cod = String(r[iCod]==null?'':r[iCod]).trim(); if(!cod) continue;
    const tm = String(r[iId]==null?'':r[iId]).match(/(\d+)\s*$/); if(!tm) continue;
    let v = r[iVal]; v = typeof v==='number' ? v : parseFloat(String(v==null?'':v).replace(/[^\d.\-]/g,''));
    if(!isFinite(v) || Math.abs(v)<TOL) continue;
    out.push({
      acct:cod, aname: iCta>=0 ? String(r[iCta]==null?'':r[iCta]).trim() : '',
      tid:tm[1], doc: iDoc>=0 ? String(r[iDoc]==null?'':r[iDoc]).trim() : '',
      fec: iFec>=0 ? ymdFromAny(r[iFec]) : null, ven: iVen>=0 ? ymdFromAny(r[iVen]) : null,
      val: signo * v
    });
  }
  return out;
}

// Un mismo documento (cuenta+tercero+documento+vencimiento+valor) puede salir en el
// estado de cuenta de clientes Y en el de proveedores (p. ej. anticipos). Se cuenta una
// sola vez; los movimientos repetidos DENTRO de un mismo archivo se respetan todos.
function mergeEstados(cli, prv){
  const key = d => [d.acct,d.tid,d.doc,d.ven?ymdStr(d.ven):'',r2(d.val)].join('|');
  const cnt = list => { const m=new Map(); list.forEach(d=>{ const k=key(d); if(!m.has(k)) m.set(k,[]); m.get(k).push(d); }); return m; };
  const A = cnt(cli||[]), B = cnt(prv||[]);
  const out = []; let dup = 0;
  const keys = new Set([...A.keys(), ...B.keys()]);
  keys.forEach(k=>{
    const a = A.get(k)||[], b = B.get(k)||[];
    const keep = a.length >= b.length ? a : b;
    dup += a.length + b.length - keep.length;
    keep.forEach(d=>out.push(d));
  });
  return { docs: out, duplicados: dup };
}

// ── MOTOR DE CRUCE ───────────────────────────────────────────────
// bal: salida de parseBalance · docs: [] de parseEstado (ya con signo débito+)
// opts: { nit, corte:{y,m,d} }
function buildSaldos(bal, docs, opts){
  const natOf = buildNature(bal.rows);
  const stats = { filasBalance:bal.rows.length, ceros:0, orden:0, sinTercero:0, cuentas:new Set(), prefijo:0 };

  // 1) Consolidar balance por cuenta + tercero (saldo firmado: + débito, − crédito)
  const ent = new Map();
  bal.rows.forEach(r=>{
    if(r.acct[0]==='8' || r.acct[0]==='9'){ stats.orden++; return; }
    const fin = natOf(r.acct)==='C' ? -r.fin : r.fin;
    if(Math.abs(fin) < TOL){ stats.ceros++; return; }
    let tid = r.tid; if(!tid){ tid = opts.nit; stats.sinTercero++; }
    const k = r.acct+'|'+tid;
    let e = ent.get(k);
    if(!e){ e = { acct:r.acct, aname:r.aname, tid, signed:0 }; ent.set(k,e); }
    e.signed += fin;
  });
  ent.forEach(e=>{ e.signed = r2(e.signed); });

  // 2) Asignar documentos del estado de cuenta a su cuenta+tercero del balance
  const byTid = new Map();     // tid -> [entries]  (para empate por prefijo de cuenta)
  ent.forEach(e=>{ if(!byTid.has(e.tid)) byTid.set(e.tid,[]); byTid.get(e.tid).push(e); });
  const docsBy = new Map(), sinCruce = [];
  docs.forEach(d=>{
    let k = d.acct+'|'+d.tid, e = ent.get(k);
    if(!e){                                   // cuenta del estado más corta/larga que la del balance
      const c = (byTid.get(d.tid)||[]).filter(x=>x.acct.startsWith(d.acct)||d.acct.startsWith(x.acct));
      if(c.length===1){ e=c[0]; k=e.acct+'|'+e.tid; stats.prefijo++; }
    }
    if(!e){ sinCruce.push(d); return; }
    if(!docsBy.has(k)) docsBy.set(k,[]);
    docsBy.get(k).push(d);
  });

  // 3) Generar líneas
  const corte = opts.corte;
  const lineas = [], cruce = [];
  const keys = Array.from(ent.keys()).sort((a,b)=>{
    const A=ent.get(a), B=ent.get(b);
    return A.acct<B.acct?-1:A.acct>B.acct?1:(A.tid<B.tid?-1:A.tid>B.tid?1:0);
  });
  keys.forEach(k=>{
    const e = ent.get(k), ds = docsBy.get(k);
    stats.cuentas.add(e.acct);
    const push = (concepto, signed, ymd, tipo) => {
      const v = r2(Math.abs(signed)); if(v < TOL) return;
      lineas.push({ cuenta:e.acct, concepto, tercero:e.tid, deb:signed>0?v:0, cre:signed<0?v:0, ven:ymd, tipo });
    };
    if(!ds){ push(e.aname||e.acct, e.signed, corte, 'saldo'); return; }
    let suma = 0;
    ds.forEach(d=>{ suma = r2(suma + d.val); push(d.doc || e.aname || e.acct, d.val, d.ven || d.fec || corte, 'documento'); });
    const dif = r2(e.signed - suma);
    if(Math.abs(dif) >= TOL) push(e.aname||e.acct, dif, corte, 'ajuste');
    cruce.push({ cuenta:e.acct, nombre:e.aname, tercero:e.tid, balance:e.signed, estado:suma, ndocs:ds.length, ajuste:dif });
  });

  const totD = r2(lineas.reduce((a,l)=>a+l.deb,0)), totC = r2(lineas.reduce((a,l)=>a+l.cre,0));
  return { lineas, cruce, sinCruce, stats, totD, totC, nEntradas:ent.size };
}

// ── EXCEL DE SALIDA ──────────────────────────────────────────────
const HDR = ['Cuenta *','Concepto','Tercero *','Débito *','Crédito *','Centro costos','Fecha de Vencimiento *','Base Ret','% Ret','Vendedor '];
const NUMFMT = '#,##0.00;[Red]\\(#,##0.00\\);0.00';

function buildWorkbook(res, meta){
  const wb = XLSX.utils.book_new();
  // Hoja 1 — Contabilidad (estructura de la Plantilla de Saldos Iniciales)
  const aoa = [HDR.slice()];
  res.lineas.forEach(l=>aoa.push([l.cuenta,l.concepto,l.tercero,l.deb,l.cre,null,
    l.ven ? serialFromYMD(l.ven.y,l.ven.m,l.ven.d) : null, null,null,null]));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  for(let r=1;r<aoa.length;r++){
    ['A','B','C'].forEach(c=>{ const cell=ws[c+(r+1)]; if(cell){ cell.t='s'; cell.v=String(cell.v); cell.z='@'; } });
    ['D','E'].forEach(c=>{ const cell=ws[c+(r+1)]; if(cell){ cell.t='n'; cell.z=NUMFMT; } });
    const f = ws['G'+(r+1)]; if(f){ f.t='n'; f.z='dd/mm/yyyy'; }
  }
  ws['!cols'] = [{wch:12},{wch:42},{wch:14},{wch:16},{wch:16},{wch:14},{wch:22},{wch:10},{wch:8},{wch:12}];
  XLSX.utils.book_append_sheet(wb, ws, 'Contabilidad');

  // Hoja 2 — Resumen
  const dif = r2(res.totD - res.totC);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Métrica','Valor'],
    ['Origen → Destino', ORIG+' → '+DEST],
    ['Empresa', meta.empresa||''],
    ['NIT empresa (tercero para cuentas sin tercero)', meta.nit||''],
    ['Fecha de corte (vencimiento por defecto)', ymdStr(meta.corte)],
    ['Filas leídas del balance', res.stats.filasBalance],
    ['Saldos cuenta+tercero con valor', res.nEntradas],
    ['Filas en cero omitidas', res.stats.ceros],
    ['Cuentas de orden (8/9) omitidas', res.stats.orden],
    ['Cuentas distintas', res.stats.cuentas.size],
    ['Líneas generadas', res.lineas.length],
    ['  · por documento (estado de cuenta)', res.lineas.filter(l=>l.tipo==='documento').length],
    ['  · ajustes por diferencia con el balance', res.lineas.filter(l=>l.tipo==='ajuste').length],
    ['  · saldo directo del balance', res.lineas.filter(l=>l.tipo==='saldo').length],
    ['Documentos del estado de cuenta sin cruce (no incluidos)', res.sinCruce.length],
    ['Total Débitos', res.totD],
    ['Total Créditos', res.totC],
    ['Diferencia Débitos − Créditos', dif],
    ['Estado', Math.abs(dif)<1 ? 'CUADRADO' : 'DESCUADRADO — el balance de origen no cuadra']
  ]), 'Resumen');

  // Hoja 3 — Cruce de estados de cuenta
  const cr = [['Cuenta','Nombre cuenta','Tercero','Saldo balance (+D / −C)','Suma estado de cuenta','# documentos','Ajuste (balance − estado)']];
  res.cruce.forEach(c=>cr.push([c.cuenta,c.nombre,c.tercero,c.balance,c.estado,c.ndocs,c.ajuste]));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cr), 'Cruce estados de cuenta');

  // Hoja 4 — Sin cruce
  const sc = [['Cuenta','Nombre cuenta','Tercero','Documento','Vencimiento','Valor (+D / −C)','Motivo']];
  res.sinCruce.forEach(d=>sc.push([d.acct,d.aname,d.tid,d.doc,d.ven?ymdStr(d.ven):'',d.val,'La cuenta+tercero no tiene saldo en el balance']));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sc), 'Sin cruce');

  // Hoja 5 — Logs
  const lg = [['timestamp','fase','nivel','mensaje']];
  LOG.forEach(e=>lg.push([e.ts,e.fase,e.lvl==='e'?'ERROR':e.lvl==='w'?'WARN':'INFO',String(e.msg).replace(/<[^>]*>/g,'')]));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lg), 'Logs');
  return wb;
}

function buildFN(){
  const d = new Date();
  return 'saldos_iniciales_woescritorio_wo_cloud_'+d.getFullYear()+'_'+String(d.getMonth()+1).padStart(2,'0')+'_'+String(d.getDate()).padStart(2,'0')+'.xlsx';
}

// ── PIPELINE (UI) ────────────────────────────────────────────────
async function startETL(){
  if(!ST.bal){ alert('Carga el archivo obligatorio: Balance de prueba por tercero.'); return; }
  LOG = []; WB = null;
  const panel = $('sal-logp'); if(panel) panel.innerHTML='';
  setStep(3); setPStep(0); setPct(0,'Iniciando...');
  const t0 = Date.now();
  try{
    log('📖 Leyendo balance de prueba...','i','Lectura'); setPStep(1); setPct(10,'Leyendo balance...'); await sleep(30);
    const bal = parseBalance(await readWB(ST.bal));
    log('   Balance: '+bal.rows.length+' filas de detalle'+(bal.empresa?' · '+bal.empresa:''),'i','Lectura');

    // NIT y fecha de corte (manual > detectado)
    const nitIn = digitsOnly(($('salwo-nit')||{}).value);
    const nit = nitIn || bal.nit;
    if(!nit) throw new Error('No se pudo detectar el NIT de la empresa en el balance. Escríbelo en el campo "NIT de la empresa".');
    const fIn = ymdFromAny(($('salwo-fecha')||{}).value);
    const corte = fIn || bal.corte;
    if(!corte) throw new Error('No se pudo detectar la fecha de corte en el balance. Indícala en el campo "Fecha de corte".');
    log('   NIT empresa: '+nit+' · Fecha de corte: '+ymdStr(corte)+(nitIn||fIn?' (indicado manualmente)':' (detectado en el balance)'),'i','Lectura');

    setPct(25,'Leyendo estados de cuenta...'); setPStep(2); await sleep(30);
    let cliD = [], prvD = [];
    if(ST.cli){ cliD = parseEstado(await readWB(ST.cli), +1); log('   Estado de cuenta clientes: '+cliD.length+' movimientos','i','Lectura'); }
    if(ST.prv){ prvD = parseEstado(await readWB(ST.prv), -1); log('   Estado de cuenta proveedores: '+prvD.length+' movimientos','i','Lectura'); }
    const mg = mergeEstados(cliD, prvD), docs = mg.docs;
    if(mg.duplicados) log('   '+mg.duplicados+' movimientos aparecían en ambos estados de cuenta (clientes y proveedores) y se contaron una sola vez','w','Lectura');
    if(!ST.cli && !ST.prv) log('ℹ️ Sin estados de cuenta: cada cuenta+tercero saldrá en una sola línea.','i','Lectura');

    setPct(50,'Cruzando balance con estados de cuenta...'); setPStep(3); await sleep(30);
    const res = buildSaldos(bal, docs, { nit, corte });
    log('✅ '+res.nEntradas+' saldos cuenta+tercero → '+res.lineas.length+' líneas','o','Cruce');
    const nDoc = res.lineas.filter(l=>l.tipo==='documento').length, nAj = res.lineas.filter(l=>l.tipo==='ajuste').length;
    if(docs.length) log('   '+nDoc+' líneas por documento · '+nAj+' ajustes contra el balance'+(res.stats.prefijo?' · '+res.stats.prefijo+' cruzados por prefijo de cuenta':''),'i','Cruce');
    if(res.sinCruce.length) log('⚠️ '+res.sinCruce.length+' movimientos del estado de cuenta no tienen saldo en el balance y NO se incluyen (ver hoja "Sin cruce").','w','Cruce');
    if(res.stats.sinTercero) log('   '+res.stats.sinTercero+' filas sin tercero → se usó el NIT de la empresa','i','Cruce');
    if(res.stats.orden) log('   '+res.stats.orden+' filas de cuentas de orden (8/9) omitidas','i','Cruce');
    const dif = r2(res.totD - res.totC);
    if(Math.abs(dif) >= 1) log('⚠️ El balance de origen NO cuadra: Débitos '+fmtMoney(res.totD)+' vs Créditos '+fmtMoney(res.totC)+' (diferencia '+fmtMoney(dif)+'). Se respetan los saldos del balance tal cual.','w','Validación');
    else log('✅ Débitos y créditos cuadrados ('+fmtMoney(res.totD)+')','o','Validación');

    setPct(80,'Generando Excel...'); setPStep(4); await sleep(30);
    WB = buildWorkbook(res, { nit, corte, empresa:bal.empresa });
    const dur = ((Date.now()-t0)/1000).toFixed(1);
    setPct(100,'¡Listo!'); setPStep(5);
    log('✅ Excel generado en '+dur+'s — '+res.lineas.length+' líneas','o','Escritura');

    const fn=$('sal-dl-fn'); if(fn) fn.textContent = buildFN();
    const a=$('sal-st-in'); if(a) a.textContent = bal.rows.length;
    const b=$('sal-st-ok'); if(b) b.textContent = res.lineas.length;
    const c=$('sal-st-deb'); if(c) c.textContent = fmtMoney(res.totD);
    try{ if(typeof api==='function' && typeof AUTH!=='undefined'){
      await api('POST','/migrations',{ filename_out:buildFN(), orig_soft:ORIG, dest_soft:DEST, module:'Saldos Iniciales',
        records_in:bal.rows.length, records_out:res.lineas.length, errors:0, warnings:(res.sinCruce.length?1:0)+(Math.abs(dif)>=1?1:0),
        duration_sec:parseFloat(dur), status:'completed' }, AUTH.token);
    } }catch(e){}
    setStep(4);
  }catch(err){
    log('❌ Error: '+err.message,'e','Pipeline'); console.error(err);
    setPct(0,'Error — revisa el log');
  }
}
function doDownload(){
  if(!WB){ alert('Primero ejecuta el proceso ETL'); return; }
  XLSX.writeFile(WB, buildFN());
}

// ── INSTALACIÓN (opción de origen + slots + wrapping) ─────────────
function install(){
  const sorig = $('sal-sorig'), card = document.querySelector('#sal-s2 .card');
  if(!sorig || !card || $('salwo-fslots')) return;

  if(!sorig.querySelector('option[value="'+ORIG+'"]')){
    const o = document.createElement('option'); o.value=ORIG; o.textContent=ORIG; sorig.appendChild(o);
  }
  const baseSlots = document.querySelector('#sal-s2 .fslots');
  const baseInfo  = document.querySelector('#sal-s2 .al.al-i');

  const slot = (id,key,badge,bcls,ico,name,desc) =>
    '<div class="fslot" id="sl-'+id+'">'+
      '<input type="file" id="f-'+id+'" accept=".xlsx,.xls" onchange="window.__salWoEscOnFile(this,\''+key+'\',\'sl-'+id+'\',\'nm-'+id+'\')">'+
      '<div class="fs-badge '+bcls+'">'+badge+'</div><div class="fs-ico">'+ico+'</div>'+
      '<div class="fs-name">'+name+'</div><div class="fs-desc">'+desc+'</div>'+
      '<div class="fs-sel" id="nm-'+id+'"></div></div>';

  const html =
    '<div class="al al-i" id="salwo-info" style="display:none;margin-bottom:14px"><span>ℹ️</span><span>'+
      'World Office Escritorio: <strong>Balance de Prueba por Tercero</strong> (obligatorio). Los estados de cuenta de '+
      '<strong>clientes</strong> y <strong>proveedores</strong> son opcionales: si los cargas, los saldos de esas cuentas '+
      'salen desglosados documento por documento y cuadrados contra el balance.</span></div>'+
    '<div class="fslots" id="salwo-fslots" style="display:none">'+
      slot('salwo-bal','bal','Obligatorio','badge-req','📊','Balance_de_prueba_por_tercero.xlsx','Balance de prueba por tercero de WO Escritorio')+
      slot('salwo-cli','cli','Opcional','badge-opt','👥','Estado_cuenta_clientes.xlsx','Estado de cuenta de clientes (por documento)')+
      slot('salwo-prv','prv','Opcional','badge-opt','🏭','Estado_cuenta_proveedores.xlsx','Estado de cuenta de proveedores (por documento)')+
    '</div>'+
    '<div id="salwo-params" style="display:none;gap:16px;margin:0 0 16px 0;flex-wrap:wrap">'+
      '<div style="flex:1;min-width:200px"><div class="f-lbl">NIT de la empresa (opcional)</div>'+
        '<input class="f-sel" id="salwo-nit" type="text" placeholder="Se detecta del balance" style="width:100%"></div>'+
      '<div style="flex:1;min-width:200px"><div class="f-lbl">Fecha de corte (opcional)</div>'+
        '<input class="f-sel" id="salwo-fecha" type="date" style="width:100%"></div>'+
    '</div>';
  (baseSlots || card.firstElementChild).insertAdjacentHTML('afterend', html);

  window.__salWoEscOnFile = function(input,key,slotId,nameId){
    const f = input.files[0]; if(!f) return;
    ST[key] = f;
    const s=$(slotId), n=$(nameId); if(s) s.className='fslot ok'; if(n) n.textContent=f.name;
  };

  let hidBase = false;
  function toggle(){
    const mine = sorig.value === ORIG;
    ['salwo-fslots','salwo-info'].forEach(id=>{ const e=$(id); if(e) e.style.display = mine ? '' : 'none'; });
    const p=$('salwo-params'); if(p) p.style.display = mine ? 'flex' : 'none';
    if(mine){
      if(baseSlots){ baseSlots.style.display='none'; hidBase=true; }
      if(baseInfo)  baseInfo.style.display='none';
    } else if(hidBase && (sorig.value==='Siigo Nube' || sorig.value==='')){
      if(baseSlots) baseSlots.style.display='';
      if(baseInfo)  baseInfo.style.display='';
      hidBase=false;
    }
  }
  sorig.addEventListener('change', toggle);
  toggle();

  function resetMine(){
    ST.bal=ST.cli=ST.prv=null; WB=null; LOG=[];
    ['salwo-bal','salwo-cli','salwo-prv'].forEach(id=>{
      const s=$('sl-'+id), n=$('nm-'+id), i=$('f-'+id);
      if(s) s.className='fslot'; if(n) n.textContent=''; if(i) i.value='';
    });
    const a=$('salwo-nit'); if(a) a.value=''; const b=$('salwo-fecha'); if(b) b.value='';
  }

  const isMine = () => ($('sal-sorig')||{}).value===ORIG && ($('sal-sdest')||{}).value===DEST;

  const _goFiles = window.salGoFiles;
  window.salGoFiles = function(){
    if(($('sal-sorig')||{}).value===ORIG && ($('sal-sdest')||{}).value!==DEST){
      const a=$('sal-a1'); if(a){ a.textContent='Desde World Office Escritorio solo está disponible el destino World Office Cloud.'; a.style.display='block'; }
      return;
    }
    if(typeof _goFiles==='function') _goFiles.apply(this,arguments);
  };
  const _route = window.routeSalETL;
  window.routeSalETL = function(){ if(isMine()){ startETL(); return; } if(typeof _route==='function') return _route.apply(this,arguments); };
  const _down = window.routeSalDownload;
  window.routeSalDownload = function(){ if(isMine()){ doDownload(); return; } if(typeof _down==='function') return _down.apply(this,arguments); };
  const _reset = window.salReset;
  window.salReset = function(){ if(typeof _reset==='function') _reset.apply(this,arguments); resetMine(); toggle(); };
  const _show = window.showPg;
  window.showPg = function(name){ if(typeof _show==='function') _show.apply(this,arguments); if(name==='saldos'){ resetMine(); toggle(); } };
}

// API de pruebas (no usada por la interfaz)
window.__SalWoEscCloud = { parseBalance, parseEstado, mergeEstados, buildSaldos, buildWorkbook, buildNature, ymdFromAny };

if(typeof document !== 'undefined'){
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', install);
  else install();
}
})();
