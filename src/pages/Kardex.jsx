import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';

import { useAuth } from '../context/AuthContext'; // <-- NUEVO

export default function Kardex() {
  const { perfil } = useAuth(); // <-- NUEVO
  const [ordenesPendientes, setOrdenesPendientes] = useState([]);
  const [otSeleccionada, setOtSeleccionada] = useState(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [modalImprimir, setModalImprimir] = useState(null); // Para el PDF
  const [autorizados, setAutorizados] = useState([]);
  const [pestanaActiva, setPestanaActiva] = useState('HISTORIAL');

  // Estados del cálculo
  const [montoBase, setMontoBase] = useState(0);
  const [esAlianza, setEsAlianza] = useState(false);
  const [incluyeFactura, setIncluyeFactura] = useState(true); 
  const [tipoTrabajo, setTipoTrabajo] = useState('CHAPISTA');
  const [costoMateriales, setCostoMateriales] = useState(0);
  const [listaMateriales, setListaMateriales] = useState([]);
  const [descuentoError, setDescuentoError] = useState(0); 
  const [huboRechazo, setHuboRechazo] = useState(false);
  const [montoChapistaOT, setMontoChapistaOT] = useState(0);
  const [montoRampleroOT, setMontoRampleroOT] = useState(0);
  const [guardando, setGuardando] = useState(false);
  
  useEffect(() => {
    cargarPendientes();
    cargarAutorizados();
  }, []);

  const cargarPendientes = async () => {
    const { data: ots } = await supabase.from('ordenes_trabajo')
      .select(`*, vehiculos(placa, marca, modelo), empleados!empleado_id(id, nombre)`)
      .in('estado', ['FINALIZADO', 'CERRADO']); 

    const { data: kardex } = await supabase.from('kardex_pagos').select('ot_id');
    const idsPagados = kardex?.map(k => k.ot_id) || [];

    if (ots) {
      const pendientes = ots.filter(ot => !idsPagados.includes(ot.id));
      setOrdenesPendientes(pendientes);
    }
  };

    const cargarAutorizados = async () => {
    let query = supabase.from('kardex_pagos')
      .select(`*, ordenes_trabajo(vehiculos(placa)), empleados!empleado_id(nombre)`)
      .order('fecha_pago', { ascending: false });

    // Si es un trabajador, solo ve sus propios pagos
    if (perfil && ['chapista', 'mecanico', 'ramplero'].includes(perfil.rol)) {
      query = query.eq('empleado_id', perfil.id);
    }

    const { data: pagos } = await query;
    if (pagos) setAutorizados(pagos);
  };

  const abrirKardex = async (ot) => {
    setOtSeleccionada(ot);
    
    const montoSeguro = ot.monto_aprobado_seguro || 0;
    const montoProforma = ot.proforma_total || 0;
    setMontoBase(montoSeguro > 0 ? montoSeguro : montoProforma);
    
    setEsAlianza(ot.nombre_seguro && ot.nombre_seguro.toUpperCase().includes('ALIANZA'));
    setIncluyeFactura(true); 
    setTipoTrabajo(ot.ramplero_id ? 'MIXTO' : 'CHAPISTA');
    setMontoChapistaOT(ot.monto_chapista || 0);
    setMontoRampleroOT(ot.monto_ramplero || 0);
    setDescuentoError(0);
    
    // 1. Verificar si hubo rechazo en calidad
    const { data: controles } = await supabase.from('control_calidad').select('aprobado').eq('ot_id', ot.id);
    const huboRechazoPrevio = controles?.some(c => c.aprobado === false) || false;
    setHuboRechazo(huboRechazoPrevio);

    // 2. Cargar Gastos Extras (Secretaria)
    const { data: gastos } = await supabase.from('ot_gastos').select('monto').eq('ot_id', ot.id);
    const totalGastosExtras = gastos?.reduce((acc, curr) => acc + curr.monto, 0) || 0;
    
        // 3. Cargar SOLO los Insumos Usados (Los repuestos no se descuentan al chapista)
        const { data: materiales } = await supabase.from('ot_materiales')
      .select(`*, insumos_taller(nombre, precio_unitario)`)
      .eq('ot_id', ot.id)
      .not('insumo_id', 'is', null);  // <-- SOLO TRAE INSUMOS
      
    let totalMateriales = 0;
    const listaMat = materiales?.map(mat => {
      const precio = mat.insumos_taller?.precio_unitario || 0; 
      const costo = precio * mat.cantidad_solicitada;
      totalMateriales += costo;
      return {
        nombre: mat.insumos_taller?.nombre || 'Insumo',
        cantidad: mat.cantidad_solicitada,
        costo: costo,
        precio_unitario: precio
      };
    }) || [];

    setListaMateriales(listaMat);
    setCostoMateriales(totalGastosExtras + totalMateriales); 
    setModalAbierto(true);
  };

  const calcularPago = () => {
    let montoPaso1 = parseFloat(montoBase);
    if (esAlianza) montoPaso1 = montoPaso1 - (montoPaso1 * 0.25);
    const montoPaso2 = incluyeFactura ? montoPaso1 - (montoPaso1 * 0.1494) : montoPaso1;
    const totalRestas = parseFloat(costoMateriales) + parseFloat(descuentoError);
    const montoNeto = montoPaso2 - totalRestas;

    let pagoChapista = 0;
    let pagoRamplero = 0;

    if (tipoTrabajo === 'CHAPISTA') {
      pagoChapista = montoNeto / 2; 
    } else if (tipoTrabajo === 'MIXTO') {
      const totalAsignado = montoChapistaOT + montoRampleroOT;
      if (totalAsignado > 0) {
        pagoChapista = (montoChapistaOT / totalAsignado) * (montoNeto / 2); 
        pagoRamplero = (montoRampleroOT / totalAsignado) * (montoNeto / 2);
      }
    }
    return { montoNeto, pagoChapista, pagoRamplero, totalRestas };
  };

  const autorizarPago = async () => {
    if (guardando) return;
    setGuardando(true);
    const calculos = calcularPago();
    
        const { error: errorChapista } = await supabase.from('kardex_pagos').insert([{
      ot_id: otSeleccionada.id,
      empleado_id: otSeleccionada.empleado_id, 
      monto_total_ot: montoBase,
      monto_chapista: calculos.pagoChapista,
      monto_ramplero: 0, 
      descuento_material_extra: descuentoError,
      detalle_insumos: listaMateriales, // <-- GUARDAMOS EL DESGLOSE AQUÍ
      estado: 'AUTORIZADO' 
    }]);

    if (errorChapista) { setGuardando(false); return alert("Error: " + errorChapista.message); }

    if (tipoTrabajo === 'MIXTO' && calculos.pagoRamplero > 0 && otSeleccionada.ramplero_id) {
      await supabase.from('kardex_pagos').insert([{
        ot_id: otSeleccionada.id,
        empleado_id: otSeleccionada.ramplero_id, 
        monto_total_ot: montoBase,
        monto_chapista: 0, 
        monto_ramplero: calculos.pagoRamplero,
        descuento_material_extra: 0,
        estado: 'AUTORIZADO' 
      }]);
    }
    
    alert("✅ Pago Autorizado y guardado en el historial.");
    setGuardando(false);
    setModalAbierto(false);
    cargarPendientes();
    cargarAutorizados();
  };

  const calculos = calcularPago();

  return (
    <div>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
        {['admin', 'gerente', 'jefe_taller', 'asesor', 'secretaria'].includes(perfil?.rol) && (
          <button onClick={() => setPestanaActiva('PENDIENTES')} style={{ padding: '10px 20px', background: pestanaActiva === 'PENDIENTES' ? '#1e4b8f' : '#ccc', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', fontWeight: 'bold' }}>Pendientes de Pago</button>
        )}
        <button onClick={() => setPestanaActiva('HISTORIAL')} style={{ padding: '10px 20px', background: pestanaActiva === 'HISTORIAL' ? '#1e4b8f' : '#ccc', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', fontWeight: 'bold' }}>Historial de Pagos</button>
      </div>

      {pestanaActiva === 'PENDIENTES' && (
        <div style={{ background: 'white', padding: '20px', borderRadius: '8px', boxShadow: '0 2px 5px rgba(0,0,0,0.1)' }}>
          <h3>Kardex - Autorización de Pagos</h3>
          {ordenesPendientes.length === 0 ? (
            <div style={{ padding: '40px', textAlign: 'center', background: '#f9f9f9', borderRadius: '8px' }}>
              <h3 style={{ color: '#27ae60' }}>✅ No hay pagos pendientes de autorización.</h3>
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', marginTop: '15px' }}>
              <thead>
                <tr style={{ background: '#eee' }}>
                  <th style={{ padding: '10px' }}>Vehículo</th>
                  <th style={{ padding: '10px' }}>Trabajador</th>
                  <th style={{ padding: '10px' }}>Monto Base</th>
                  <th style={{ padding: '10px' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {ordenesPendientes.map(ot => (
                  <tr key={ot.id} style={{ borderBottom: '1px solid #ddd' }}>
                    <td style={{ padding: '10px', fontWeight: 'bold' }}>{ot.vehiculos?.placa}</td>
                    <td style={{ padding: '10px' }}>{ot.empleados?.nombre}</td>
                    <td style={{ padding: '10px' }}>Bs. {ot.monto_aprobado_seguro > 0 ? ot.monto_aprobado_seguro : ot.proforma_total}</td>
                    <td style={{ padding: '10px' }}>
                      <button onClick={() => abrirKardex(ot)} style={{ padding: '5px 10px', background: '#3498db', color: 'white', border: 'none', borderRadius: '3px', cursor: 'pointer' }}>Revisar y Autorizar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {pestanaActiva === 'HISTORIAL' && (
        <div style={{ background: 'white', padding: '20px', borderRadius: '8px', boxShadow: '0 2px 5px rgba(0,0,0,0.1)' }}>
          <h3>Historial de Pagos Autorizados</h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', marginTop: '15px' }}>
            <thead>
              <tr style={{ background: '#eee' }}>
                <th style={{ padding: '10px' }}>Vehículo</th>
                <th style={{ padding: '10px' }}>Trabajador</th>
                <th style={{ padding: '10px' }}>Monto Pagado (Chapista)</th>
                <th style={{ padding: '10px' }}>Monto Pagado (Ramplero)</th>
                <th style={{ padding: '10px' }}>Fecha</th>
                <th style={{ padding: '10px' }}>Acción</th>
              </tr>
            </thead>
            <tbody>
              {autorizados.map(pago => (
                <tr key={pago.id} style={{ borderBottom: '1px solid #ddd' }}>
                  <td style={{ padding: '10px', fontWeight: 'bold' }}>{pago.ordenes_trabajo?.vehiculos?.placa}</td>
                  <td style={{ padding: '10px' }}>{pago.empleados?.nombre}</td>
                  <td style={{ padding: '10px' }}>{pago.monto_chapista > 0 ? `Bs. ${pago.monto_chapista.toFixed(2)}` : '-'}</td>
                  <td style={{ padding: '10px' }}>{pago.monto_ramplero > 0 ? `Bs. ${pago.monto_ramplero.toFixed(2)}` : '-'}</td>
                  <td style={{ padding: '10px' }}>{new Date(pago.fecha_pago).toLocaleDateString()}</td>
                  <td style={{ padding: '10px' }}>
                    <button onClick={() => setModalImprimir(pago)} style={{ padding: '5px 10px', background: '#e67e22', color: 'white', border: 'none', borderRadius: '3px', cursor: 'pointer' }}>🖨️ Ver PDF</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL DEL KARDEX (Autorizar) */}
      {modalAbierto && otSeleccionada && (
        <div style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.6)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000 }}>
          <div style={{ background: 'white', padding: '30px', borderRadius: '8px', width: '750px', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ marginBottom: '5px', color: '#1e4b8f' }}>Liquidación - {otSeleccionada.vehiculos?.placa}</h3>
            <p style={{ marginBottom: '20px', color: '#666' }}>Trabajador: <strong>{otSeleccionada.empleados?.nombre}</strong></p>

            <div style={{ background: '#f8fafc', padding: '15px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '13px', fontWeight: 'bold', marginBottom: '10px' }}>
                <input type="checkbox" checked={incluyeFactura} onChange={e => setIncluyeFactura(e.target.checked)} />
                Aplicar descuento de IVA (14.94%)
              </label>
              
              {huboRechazo && (
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', color: '#e74c3c', marginBottom: '5px' }}>Descuento por Error del Chapista (Habilitado por rechazo en Calidad):</label>
                  <input type="number" value={descuentoError} onChange={e => setDescuentoError(e.target.value)} style={{ width: '100%', padding: '8px', border: '1px solid #e74c3c', borderRadius: '5px' }} />
                </div>
              )}
            </div>

            <div style={{ marginBottom: '20px' }}>
              <h4 style={{ borderBottom: '1px solid #ccc', paddingBottom: '5px', fontSize: '14px' }}>Materiales Utilizados (Desde la OT):</h4>
              {listaMateriales.length === 0 ? (
                <p style={{ fontSize: '13px', color: '#666' }}>No hay materiales registrados.</p>
              ) : (
                <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#eee' }}>
                      <th style={{ padding: '5px', textAlign: 'left' }}>Material</th>
                      <th style={{ padding: '5px', textAlign: 'center' }}>Cant.</th>
                      <th style={{ padding: '5px', textAlign: 'right' }}>Costo Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listaMateriales.map((mat, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #ddd' }}>
                        <td style={{ padding: '5px' }}>{mat.nombre}</td>
                        <td style={{ padding: '5px', textAlign: 'center' }}>{mat.cantidad}</td>
                        <td style={{ padding: '5px', textAlign: 'right' }}>Bs. {mat.costo.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div style={{ background: '#f0fdf4', padding: '20px', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px' }}>
                <span>Monto Base ({esAlianza ? 'Alianza' : 'Proforma/Seguro'}):</span>
                <strong>Bs. {montoBase.toFixed(2)}</strong>
              </div>

              {esAlianza && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px', color: '#e74c3c' }}>
                  <span>Descuento Alianza (-25%):</span>
                  <strong>- Bs. {(montoBase * 0.25).toFixed(2)}</strong>
                </div>
              )}

              {incluyeFactura && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px', color: '#e74c3c' }}>
                  <span>Descuento IVA (14.94%):</span>
                  <strong>- Bs. {( (esAlianza ? montoBase * 0.75 : montoBase) * 0.1494).toFixed(2)}</strong>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px', fontSize: '14px', color: '#e74c3c', borderBottom: '1px solid #ccc', paddingBottom: '10px' }}>
                <span>Total Materiales / Gastos:</span>
                <strong>- Bs. {costoMateriales.toFixed(2)}</strong>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '15px', padding: '10px', background: '#dcfce7', borderRadius: '5px', fontSize: '18px', fontWeight: 'bold', color: '#15803d' }}>
                <span>Total a Pagar al Chapista:</span>
                <span>Bs. {calculos.pagoChapista.toFixed(2)}</span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
              <button onClick={() => setModalAbierto(false)} style={{ padding: '10px 20px', cursor: 'pointer', borderRadius: '5px', border: '1px solid #ccc' }}>Cancelar</button>
              <button onClick={autorizarPago} disabled={guardando} style={{ padding: '10px 20px', background: guardando ? '#94a3b8' : '#27ae60', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold' }}>
                {guardando ? '⏳ Procesando...' : '✅ Autorizar Pago'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE IMPRESIÓN (PDF) */}
      {modalImprimir && (
        <div className="print-hide" style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.8)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 2000 }}>
          <div style={{ background: 'white', padding: '20px', borderRadius: '8px', width: '800px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '15px' }}>
              <button onClick={() => setModalImprimir(null)} style={{ padding: '10px 20px', background: '#e74c3c', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', marginRight: '10px' }}>Cerrar</button>
              <button onClick={() => window.print()} style={{ padding: '10px 20px', background: '#27ae60', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer' }}>🖨️ Imprimir PDF</button>
            </div>
            
            <div className="paper-container" style={{ margin: 0 }}>
                                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '3px solid #1e4b8f', paddingBottom: '15px', marginBottom: '20px' }}>
                
                {/* LADO IZQUIERDO: LOGO Y DIRECCIÓN */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                  <img src="/logo-mecanicorp.png" alt="Logo" style={{ height: '70px', objectFit: 'contain', marginBottom: '5px' }} />
                  <p style={{ margin: 0, fontSize: '11px', color: '#333', fontWeight: 'bold' }}>RADIAL 27 B/ ENDE CALLE 3</p>
                  <p style={{ margin: 0, fontSize: '11px', color: '#555' }}>Telefono: (591-3) 340-6320 - Santa Cruz</p>
                </div>

                {/* LADO DERECHO: TÍTULO Y CÓDIGO */}
                <div style={{ textAlign: 'right' }}>
                  <h2 style={{ margin: 0, color: '#1e4b8f', fontSize: '24px', fontWeight: '800', letterSpacing: '1px' }}>LIQUIDACIÓN DE PAGO</h2>
                  <p style={{ margin: '5px 0 0 0', fontWeight: 'bold', fontSize: '14px', color: '#e74c3c' }}>Nº {modalImprimir.id.slice(0, 8).toUpperCase()}</p>
                  <p style={{ margin: 0, color: '#555', fontSize: '12px' }}>Fecha: {new Date(modalImprimir.fecha_pago).toLocaleDateString()}</p>
                </div>
                
              </div>

                                          <div style={{ marginBottom: '20px', fontSize: '14px', textAlign: 'left', paddingLeft: '10px' }}>
                <p style={{ margin: '5px 0' }}><strong>Vehículo:</strong> {modalImprimir.ordenes_trabajo?.vehiculos?.placa}</p>
                <p style={{ margin: '5px 0' }}><strong>Trabajador:</strong> {modalImprimir.empleados?.nombre}</p>
                <p style={{ margin: '5px 0' }}><strong>Monto Base OT:</strong> Bs. {modalImprimir.monto_total_ot}</p>
              </div>

              {/* DESGLOSE DE INSUMOS EN EL PDF */}
              {modalImprimir.detalle_insumos && modalImprimir.detalle_insumos.length > 0 && (
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ borderBottom: '1px solid #ccc', paddingBottom: '5px', margin: '0 0 10px 0', fontSize: '14px' }}>Insumos Utilizados:</h4>
                  <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc' }}>
                        <th style={{ border: '1px solid #ccc', padding: '5px', textAlign: 'left' }}>Insumo</th>
                        <th style={{ border: '1px solid #ccc', padding: '5px', textAlign: 'center' }}>Cant.</th>
                        <th style={{ border: '1px solid #ccc', padding: '5px', textAlign: 'right' }}>Costo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {modalImprimir.detalle_insumos.map((mat, i) => (
                        <tr key={i}>
                          <td style={{ border: '1px solid #ccc', padding: '5px' }}>{mat.nombre}</td>
                          <td style={{ border: '1px solid #ccc', padding: '5px', textAlign: 'center' }}>{mat.cantidad}</td>
                          <td style={{ border: '1px solid #ccc', padding: '5px', textAlign: 'right' }}>Bs. {mat.costo.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '20px' }}>
                <thead>
                  <tr style={{ background: '#e0e7ff' }}>
                    <th style={{ border: '1px solid #1e4b8f', padding: '5px', textAlign: 'left' }}>Concepto</th>
                    <th style={{ border: '1px solid #1e4b8f', padding: '5px', textAlign: 'right' }}>Monto (Bs.)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ border: '1px solid #1e4b8f', padding: '5px' }}>Pago al Chapista</td>
                    <td style={{ border: '1px solid #1e4b8f', padding: '5px', textAlign: 'right', fontWeight: 'bold' }}>{modalImprimir.monto_chapista.toFixed(2)}</td>
                  </tr>
                  {modalImprimir.monto_ramplero > 0 && (
                    <tr>
                      <td style={{ border: '1px solid #1e4b8f', padding: '5px' }}>Pago al Ramplero</td>
                      <td style={{ border: '1px solid #1e4b8f', padding: '5px', textAlign: 'right', fontWeight: 'bold' }}>{modalImprimir.monto_ramplero.toFixed(2)}</td>
                    </tr>
                  )}
                  {modalImprimir.descuento_material_extra > 0 && (
                    <tr>
                      <td style={{ border: '1px solid #1e4b8f', padding: '5px' }}>Descuento por Error</td>
                      <td style={{ border: '1px solid #1e4b8f', padding: '5px', textAlign: 'right', color: 'red' }}>- {modalImprimir.descuento_material_extra.toFixed(2)}</td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#dcfce7' }}>
                    <td style={{ border: '1px solid #1e4b8f', padding: '10px', textAlign: 'right', fontWeight: 'bold', fontSize: '16px' }}>TOTAL PAGADO:</td>
                    <td style={{ border: '1px solid #1e4b8f', padding: '10px', textAlign: 'right', fontWeight: 'bold', fontSize: '16px' }}>Bs. {(modalImprimir.monto_chapista + modalImprimir.monto_ramplero).toFixed(2)}</td>
                  </tr>
                </tfoot>
              </table>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '60px' }}>
                <div style={{ textAlign: 'center', width: '40%' }}>
                  <hr style={{ borderTop: '1px solid #000' }} />
                  <p style={{ fontSize: '12px' }}>Firma Jefe de Taller</p>
                </div>
                <div style={{ textAlign: 'center', width: '40%' }}>
                  <hr style={{ borderTop: '1px solid #000' }} />
                  <p style={{ fontSize: '12px' }}>Firma Trabajador (Recibí Conforme)</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}