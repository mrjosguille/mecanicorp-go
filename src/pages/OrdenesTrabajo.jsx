import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';

export default function OrdenesTrabajo() {
  const [recepciones, setRecepciones] = useState([]);
  const [empleados, setEmpleados] = useState([]);
  const [ordenesCreadas, setOrdenesCreadas] = useState([]);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  
  const [busqueda, setBusqueda] = useState('');
  const [otSeleccionada, setOtSeleccionada] = useState(null);
  const [detalleFases, setDetalleFases] = useState([]);
  
  const [nuevoGasto, setNuevoGasto] = useState({ descripcion: '', monto: '' });
  const [gastosExtra, setGastosExtra] = useState([]); 

  // NUEVOS ESTADOS PARA LA ASIGNACIÓN MÚLTIPLE
  const [nuevaOT, setNuevaOT] = useState({ 
    recepcion_id: '', 
    empleado_id: '', 
    ramplero_id: '',
    monto_chapista: '',
    monto_ramplero: '',
    fecha_estimada_entrega: '', 
    observaciones: '', 
    esSeguro: false, 
    montoSeguro: '' 
  });
  const [asignarRampla, setAsignarRampla] = useState(false);
    
  const [archivoSeguro, setArchivoSeguro] = useState(null);
  const [guardandoOT, setGuardandoOT] = useState(false); 

  useEffect(() => {
    cargarDatos();
  }, []);

    const cargarDatos = async () => {
    // 1. Cargar Recepciones
    const { data: recData } = await supabase.from('recepciones').select(`id, cliente_nombre, vehiculo_id, seguro, vehiculos (placa, marca, modelo)`);
    const { data: otData } = await supabase.from('ordenes_trabajo').select('recepcion_id');
    const recepcionesConOT = otData?.map(ot => ot.recepcion_id) || [];
    if (recData) setRecepciones(recData.filter(rec => !recepcionesConOT.includes(rec.id)));

    // 2. Cargar Empleados
    const { data: empData } = await supabase.from('empleados').select('id, nombre, cargo');
    if (empData) setEmpleados(empData);

        // 3. Cargar Órdenes (Aquí le decimos que use el ID del chapista)
    const { data: ordenesData, error } = await supabase.from('ordenes_trabajo')
      .select(`*, vehiculos (placa, marca, modelo), empleados!empleado_id (nombre)`)
      .order('fecha_asignacion', { ascending: false });
      
    if (error) {
      console.error("Error cargando órdenes:", error);
      alert("Hubo un error al cargar las órdenes. Revisa la consola.");
    } else if (ordenesData) {
      console.log("Órdenes encontradas:", ordenesData); // Para que veas en la consola si llegan
      setOrdenesCreadas(ordenesData);
    }
  };

  const crearOT = async (e) => {
    e.preventDefault();
    if (!nuevaOT.recepcion_id || !nuevaOT.empleado_id) return alert("Seleccione vehículo y empleado principal");
    
    setGuardandoOT(true);

    const recepcion = recepciones.find(r => r.id === nuevaOT.recepcion_id);
    const empleado = empleados.find(emp => emp.id === nuevaOT.empleado_id);
    const ramplero = asignarRampla ? empleados.find(emp => emp.id === nuevaOT.ramplero_id) : null;

    const { data: proforma } = await supabase.from('proformas').select('total').eq('vehiculo_id', recepcion.vehiculo_id).order('fecha', { ascending: false }).limit(1);
    const totalProforma = proforma && proforma.length > 0 ? proforma[0].total : 0;

    let urlSeguro = null;
    
    // Subida del archivo del seguro
    if (nuevaOT.esSeguro && archivoSeguro) {
      const fileExt = archivoSeguro.name.split('.').pop();
      const fileName = `seguro_${Date.now()}.${fileExt}`;
      const { error: uploadError } = await supabase.storage.from('recepciones_fotos').upload(fileName, archivoSeguro);
      
      if (!uploadError) {
        const { data: urlData } = await supabase.storage.from('recepciones_fotos').getPublicUrl(fileName);
        urlSeguro = urlData.publicUrl;
      } else {
        alert("Error al subir el archivo del seguro: " + uploadError.message);
        setGuardandoOT(false);
        return;
      }
    }

    // Creamos la OT con la división de montos
    const { data: otGuardada, error } = await supabase.from('ordenes_trabajo').insert([{
      recepcion_id: nuevaOT.recepcion_id, 
      vehiculo_id: recepcion.vehiculo_id, 
      empleado_id: nuevaOT.empleado_id,
      ramplero_id: asignarRampla ? nuevaOT.ramplero_id : null,
      monto_chapista: parseFloat(nuevaOT.monto_chapista) || totalProforma,
      monto_ramplero: asignarRampla ? (parseFloat(nuevaOT.monto_ramplero) || 0) : 0,
      fecha_estimada_entrega: nuevaOT.fecha_estimada_entrega || null, 
      observaciones: nuevaOT.observaciones.toUpperCase(), 
      proforma_total: totalProforma,
      archivo_seguro_url: urlSeguro,
      nombre_seguro: recepcion.seguro,
      monto_aprobado_seguro: nuevaOT.esSeguro ? parseFloat(nuevaOT.montoSeguro) || 0 : 0 
    }]).select();

    if (error) {
      alert("Error: " + error.message);
      setGuardandoOT(false);
      return;
    }

    // LÓGICA DE FASES DIVIDIDAS
    let fasesAInsertar = [];
    
    // Fases del Chapista / Mecánico
    if (empleado.cargo === 'MECANICO') {
      fasesAInsertar.push(...['DIAGNOSTICO', 'PRESUPUESTO', 'REPARACION', 'PRUEBA'].map(fase => ({ ot_id: otGuardada[0].id, nombre_fase: fase, estado: 'PENDIENTE', asignado_a: nuevaOT.empleado_id })));
    } else {
      fasesAInsertar.push(...['CHAPERIO', 'PREPARADO', 'PINTURA', 'PULIDO', 'ARMADO', 'LAVADO'].map(fase => ({ ot_id: otGuardada[0].id, nombre_fase: fase, estado: 'PENDIENTE', asignado_a: nuevaOT.empleado_id })));
    }

    // Fases del Ramplero (Si se asignó)
    if (asignarRampla && ramplero) {
      fasesAInsertar.push(
        { ot_id: otGuardada[0].id, nombre_fase: 'INICIO RAMPLA', estado: 'PENDIENTE', asignado_a: ramplero.id },
        { ot_id: otGuardada[0].id, nombre_fase: 'FIN RAMPLA', estado: 'PENDIENTE', asignado_a: ramplero.id }
      );
    }

    // Insertamos todas las fases juntas
    if (fasesAInsertar.length > 0) {
      await supabase.from('ot_fases').insert(fasesAInsertar);
    }

    alert("¡Orden creada exitosamente!");
    
    setMostrarFormulario(false);
    setNuevaOT({ recepcion_id: '', empleado_id: '', ramplero_id: '', monto_chapista: '', monto_ramplero: '', fecha_estimada_entrega: '', observaciones: '', esSeguro: false, montoSeguro: '' });
    setAsignarRampla(false);
    setArchivoSeguro(null);
    setGuardandoOT(false); 
    cargarDatos();
  };

  const abrirDetalle = async (ot) => {
    setOtSeleccionada(ot);
    const { data: fases } = await supabase.from('ot_fases').select('*, empleados(nombre)').eq('ot_id', ot.id);
    setDetalleFases(fases || []);

    const { data: gastos } = await supabase.from('ot_gastos').select('*').eq('ot_id', ot.id).order('fecha', { ascending: false });
    setGastosExtra(gastos || []);
  };

  const agregarGasto = async () => {
    if (!nuevoGasto.descripcion || !nuevoGasto.monto) return alert("Complete los datos del gasto");
    
    const { error } = await supabase.from('ot_gastos').insert([{
      ot_id: otSeleccionada.id,
      descripcion: nuevoGasto.descripcion.toUpperCase(),
      monto: parseFloat(nuevoGasto.monto)
    }]);

    if (error) return alert("Error al guardar gasto: " + error.message);
    
    setNuevoGasto({ descripcion: '', monto: '' });
    abrirDetalle(otSeleccionada);
  };

  const ordenesFiltradas = ordenesCreadas.filter(ot => {
    const texto = busqueda.toUpperCase();
    return ot.vehiculos?.placa?.toUpperCase().includes(texto);
  });

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginBottom: '20px' }}>
        <button onClick={() => setMostrarFormulario(true)} style={{ padding: '10px 20px', background: '#1e4b8f', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', fontSize: '16px', fontWeight: 'bold' }}>
          + Asignar Nueva Orden
        </button>
      </div>

            {mostrarFormulario && (
        <div style={{ background: 'white', padding: '20px', borderRadius: '8px', marginBottom: '20px' }}>
          <h3>Nueva Asignación</h3>
          <form onSubmit={crearOT} style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '650px' }}>
            
            {/* 1. VEHÍCULO */}
            <div>
              <label style={{ fontWeight: 'bold', fontSize: '14px' }}>1. Seleccionar Vehículo:</label>
              <select value={nuevaOT.recepcion_id} onChange={e => setNuevaOT({...nuevaOT, recepcion_id: e.target.value})} required style={{ padding: '10px', width: '100%', marginTop: '5px' }}>
                <option value="">Seleccione vehículo...</option>
                {recepciones.map(rec => <option key={rec.id} value={rec.id}>{rec.vehiculos?.placa} - {rec.seguro || 'PARTICULAR'}</option>)}
              </select>
            </div>

            {/* 2. SEGURO (Va arriba si aplica) */}
            <div style={{ background: '#f0f4ff', padding: '15px', borderRadius: '5px', border: '1px solid #d0dfff' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontWeight: 'bold', cursor: 'pointer' }}>
                <input type="checkbox" checked={nuevaOT.esSeguro} onChange={e => setNuevaOT({...nuevaOT, esSeguro: e.target.checked})} style={{ width: '18px', height: '18px' }} />
                2. ¿El trabajo ingresa por Seguro?
              </label>
              
              {nuevaOT.esSeguro && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '15px' }}>
                  <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontSize: '13px', fontWeight: 'bold' }}>Monto Aprobado por el Seguro (Bs.):</label>
                    <input type="number" value={nuevaOT.montoSeguro} onChange={e => setNuevaOT({...nuevaOT, montoSeguro: e.target.value})} placeholder="Ej. 5000" required style={{ width: '100%', padding: '8px', borderRadius: '5px', border: '1px solid #ccc' }} />
                  </div>
                  <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontSize: '13px', fontWeight: 'bold' }}>Adjuntar Orden del Seguro (PDF o Imagen):</label>
                    <input type="file" accept=".pdf,image/*" onChange={e => setArchivoSeguro(e.target.files[0])} style={{ width: '100%', padding: '8px', borderRadius: '5px', border: '1px solid #ccc' }} />
                  </div>
                </div>
              )}
            </div>

            {/* 3. MONTOS Y TRABAJADORES */}
            <div style={{ border: '1px solid #ddd', padding: '15px', borderRadius: '8px' }}>
              <h4 style={{ marginTop: 0, marginBottom: '15px', color: '#1e4b8f' }}>3. Asignación y Montos</h4>
              
              <div style={{ display: 'flex', gap: '10px', marginBottom: '15px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px' }}>Trabajador Principal (Chapista/Mecánico):</label>
                  <select value={nuevaOT.empleado_id} onChange={e => setNuevaOT({...nuevaOT, empleado_id: e.target.value})} required style={{ padding: '10px', width: '100%' }}>
                    <option value="">Seleccione empleado...</option>
                    {empleados.filter(e => ['CHAPISTA', 'MECANICO'].includes(e.cargo)).map(emp => <option key={emp.id} value={emp.id}>{emp.nombre}</option>)}
                  </select>
                </div>
              </div>

              {/* BOTÓN PARA DERIVAR A RAMPLA */}
              {!asignarRampla ? (
                <button type="button" onClick={() => setAsignarRampla(true)} style={{ padding: '10px', background: '#f8fafc', color: '#475569', border: '1px dashed #94a3b8', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer', width: '100%', marginBottom: '15px' }}>
                  + Añadir Ramplero al trabajo
                </button>
              ) : (
                <div style={{ background: '#f0fdf4', padding: '15px', borderRadius: '8px', border: '1px solid #bbf7d0', marginBottom: '15px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <h4 style={{ margin: 0, color: '#166534', fontSize: '14px' }}>Trabajo Compartido / Rampla</h4>
                    <button type="button" onClick={() => setAsignarRampla(false)} style={{ background: 'transparent', border: 'none', color: '#e74c3c', cursor: 'pointer', fontWeight: 'bold' }}>Quitar</button>
                  </div>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px' }}>Asignar Ramplero:</label>
                      <select value={nuevaOT.ramplero_id} onChange={e => setNuevaOT({...nuevaOT, ramplero_id: e.target.value})} required style={{ padding: '10px', width: '100%' }}>
                        <option value="">Seleccione ramplero...</option>
                        {empleados.filter(e => e.cargo === 'RAMPLERO' || e.cargo === 'CHAPISTA').map(emp => <option key={emp.id} value={emp.id}>{emp.nombre}</option>)}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px' }}>Monto para el Chapista (Bs.):</label>
                  <input type="number" placeholder="0.00" value={nuevaOT.monto_chapista} onChange={e => setNuevaOT({...nuevaOT, monto_chapista: e.target.value})} style={{ padding: '10px', width: '100%', background: '#fffbeb', border: '1px solid #fcd34d' }} />
                </div>
                {asignarRampla && (
                  <div style={{ flex: 1 }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px' }}>Monto para el Ramplero (Bs.):</label>
                    <input type="number" placeholder="0.00" value={nuevaOT.monto_ramplero} onChange={e => setNuevaOT({...nuevaOT, monto_ramplero: e.target.value})} style={{ padding: '10px', width: '100%', background: '#fffbeb', border: '1px solid #fcd34d' }} required />
                  </div>
                )}
              </div>
            </div>

            {/* 4. FECHAS Y OBSERVACIONES */}
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px' }}>Fecha Tentativa de Entrega:</label>
              <input type="date" value={nuevaOT.fecha_estimada_entrega} onChange={e => setNuevaOT({...nuevaOT, fecha_estimada_entrega: e.target.value})} style={{ padding: '10px', width: '100%', marginBottom: '15px' }} />
              
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px' }}>Observaciones de la Orden:</label>
              <textarea placeholder="Observaciones iniciales..." value={nuevaOT.observaciones} onChange={e => setNuevaOT({...nuevaOT, observaciones: e.target.value})} style={{ padding: '10px', width: '100%', minHeight: '60px' }} />
            </div>
            
            <button type="submit" disabled={guardandoOT} style={{ padding: '12px', background: guardandoOT ? '#94a3b8' : '#27ae60', color: 'white', border: 'none', borderRadius: '5px', cursor: guardandoOT ? 'not-allowed' : 'pointer', fontWeight: 'bold', fontSize: '16px' }}>
              {guardandoOT ? '⏳ GUARDANDO...' : 'Guardar Orden'}
            </button>
          </form>
        </div>
      )}

      {/* TABLA DE ÓRDENES */}
      <div style={{ background: 'white', padding: '20px', borderRadius: '8px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
          <h3>Historial de Órdenes</h3>
          <input type="text" placeholder="🔍 Buscar por Placa..." value={busqueda} onChange={e => setBusqueda(e.target.value)} style={{ padding: '10px', width: '300px', borderRadius: '5px', border: '1px solid #ccc' }} />
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ background: '#eee' }}>
              <th style={{ padding: '10px' }}>Fecha</th>
              <th style={{ padding: '10px' }}>Vehículo</th>
              <th style={{ padding: '10px' }}>Asignado a</th>
              <th style={{ padding: '10px' }}>Seguro</th>
              <th style={{ padding: '10px' }}>Estado</th>
              <th style={{ padding: '10px' }}>Acción</th>
            </tr>
          </thead>
          <tbody>
            {ordenesFiltradas.map(ot => (
              <tr key={ot.id} style={{ borderBottom: '1px solid #ddd' }}>
                <td style={{ padding: '10px' }}>{new Date(ot.fecha_asignacion).toLocaleDateString()}</td>
                <td style={{ padding: '10px', fontWeight: 'bold' }}>{ot.vehiculos?.placa}</td>
                <td style={{ padding: '10px' }}>{ot.empleados?.nombre}</td>
                <td style={{ padding: '10px', color: '#1e4b8f', fontWeight: 'bold' }}>{ot.nombre_seguro || 'PARTICULAR'}</td>
                <td style={{ padding: '10px' }}>
                  <span style={{ padding: '3px 8px', background: ot.estado === 'FINALIZADO' ? '#27ae60' : (ot.estado === 'EN_PROCESO' ? '#f39c12' : '#3498db'), color: 'white', borderRadius: '3px', fontSize: '12px' }}>{ot.estado}</span>
                </td>
                <td style={{ padding: '10px' }}><button onClick={() => abrirDetalle(ot)} style={{ padding: '5px 10px', background: '#3498db', color: 'white', border: 'none', borderRadius: '3px', cursor: 'pointer' }}>Ver Detalle</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* PANEL DE DETALLE */}
      {otSeleccionada && (
        <div style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'flex-end', zIndex: 1000 }}>
          <div style={{ background: 'white', width: '100%', maxWidth: '700px', height: '100%', display: 'flex', flexDirection: 'column', boxShadow: '-5px 0 15px rgba(0,0,0,0.1)' }}>
            
            <div style={{ padding: '20px 30px', borderBottom: '1px solid #eee', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fff', zIndex: 10 }}>
              <h3 style={{ margin: 0, color: '#1e4b8f' }}>Detalle OT: {otSeleccionada.vehiculos?.placa}</h3>
              <button onClick={() => setOtSeleccionada(null)} style={{ background: '#e74c3c', color: 'white', border: 'none', borderRadius: '5px', padding: '8px 15px', cursor: 'pointer', fontWeight: 'bold' }}>Cerrar</button>
            </div>

            <div style={{ padding: '30px', overflowY: 'auto', flex: 1 }}>
              
              <div style={{ background: '#f9f9f9', padding: '15px', borderRadius: '5px', marginBottom: '20px' }}>
                <p><strong>Seguro:</strong> {otSeleccionada.nombre_seguro || 'PARTICULAR'}</p>
                <p><strong>Total Proforma:</strong> Bs. {otSeleccionada.proforma_total}</p>
                {otSeleccionada.monto_aprobado_seguro > 0 && (
                  <p style={{ color: '#27ae60', fontWeight: 'bold' }}><strong>Monto Aprobado Seguro:</strong> Bs. {otSeleccionada.monto_aprobado_seguro}</p>
                )}
                <div style={{ display: 'flex', gap: '20px', marginTop: '10px', padding: '10px', background: '#e0f2fe', borderRadius: '5px' }}>
                  <p style={{ margin: 0 }}><strong>Monto Chapista:</strong> Bs. {otSeleccionada.monto_chapista || 'No asignado'}</p>
                  {otSeleccionada.monto_ramplero > 0 && (
                    <p style={{ margin: 0 }}><strong>Monto Ramplero:</strong> Bs. {otSeleccionada.monto_ramplero}</p>
                  )}
                </div>
              </div>

              <h4>Estado de Fases:</h4>
              <ul style={{ listStyle: 'none', padding: 0, marginBottom: '30px' }}>
                {detalleFases.map(fase => (
                  <li key={fase.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px', borderBottom: '1px solid #eee' }}>
                    <span>{fase.nombre_fase} <small style={{ color: '#666' }}>({fase.empleados?.nombre})</small></span>
                    <span style={{ fontWeight: 'bold', color: fase.estado === 'FINALIZADO' ? '#27ae60' : '#f39c12' }}>{fase.estado}</span>
                  </li>
                ))}
              </ul>

              <h4 style={{ borderTop: '2px solid #1e4b8f', paddingTop: '20px', color: '#1e4b8f' }}>Registrar Gastos Extra:</h4>
              <div style={{ display: 'flex', gap: '5px', marginBottom: '15px', flexWrap: 'wrap' }}>
                <input type="text" placeholder="Descripción..." value={nuevoGasto.descripcion} onChange={e => setNuevoGasto({...nuevoGasto, descripcion: e.target.value})} style={{ flex: 1, padding: '10px', borderRadius: '5px', border: '1px solid #ccc', minWidth: '150px' }} />
                <input type="number" placeholder="Bs." value={nuevoGasto.monto} onChange={e => setNuevoGasto({...nuevoGasto, monto: e.target.value})} style={{ width: '100px', padding: '10px', borderRadius: '5px', border: '1px solid #ccc' }} />
                <button onClick={agregarGasto} style={{ padding: '10px 20px', background: '#e67e22', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}>Agregar</button>
              </div>

              {gastosExtra.length > 0 && (
                <div style={{ background: '#fef3c7', padding: '15px', borderRadius: '5px', marginBottom: '20px' }}>
                  <strong>Gastos Registrados:</strong>
                  <ul style={{ paddingLeft: '20px', margin: '10px 0 0 0' }}>
                    {gastosExtra.map(g => (
                      <li key={g.id} style={{ marginBottom: '5px' }}>{g.descripcion} - Bs. {g.monto}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}