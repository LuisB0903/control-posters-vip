import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { browserLocalPersistence, browserSessionPersistence, setPersistence, signInWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, correoDeId, db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { CampoClave, Icono } from '../components/ui';
import { MarcoAcceso } from '../components/Acceso';
import { BotonInstalar } from '../components/Instalar';
import { URL_PUBLICA } from '../lib/apps';
import { errorTexto } from '../lib/utilidades';
import {
  bloqueoRestante,
  limpiarFallos,
  marcarClaveDebil,
  MINUTOS_INACTIVIDAD,
  problemaClave,
  registrarFallo,
  tomarSesionExpirada,
} from '../lib/seguridad';

function minutos(ms: number): string {
  const m = Math.ceil(ms / 60000);
  return m + (m === 1 ? ' minuto' : ' minutos');
}

export default function Login() {
  const { usuario, admin, cargando } = useAuth();
  const [id, setId] = useState('');
  const [clave, setClave] = useState('');
  const [recordar, setRecordar] = useState(false);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [sinSetup, setSinSetup] = useState(false);
  const [bloqueo, setBloqueo] = useState(bloqueoRestante());
  const [expirada] = useState(tomarSesionExpirada);

  useEffect(() => {
    getDoc(doc(db, 'config', 'setup'))
      .then((s) => setSinSetup(!s.exists()))
      .catch(() => setSinSetup(false));
  }, []);

  // cuenta regresiva del bloqueo
  useEffect(() => {
    if (!bloqueo) return;
    const t = window.setInterval(() => setBloqueo(bloqueoRestante()), 1000);
    return () => window.clearInterval(t);
  }, [bloqueo > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!cargando && usuario && admin && admin.activo) return <Navigate to="/admin" replace />;

  const entrar = async (e: FormEvent) => {
    e.preventDefault();
    if (bloqueoRestante() > 0) return;
    setError('');
    setEnviando(true);
    try {
      // En equipos compartidos la sesión se borra al cerrar el navegador
      await setPersistence(auth, recordar ? browserLocalPersistence : browserSessionPersistence);
      await signInWithEmailAndPassword(auth, correoDeId(id), clave);
      limpiarFallos();
      marcarClaveDebil(!!problemaClave(clave, id));
    } catch (err) {
      const r = registrarFallo();
      setBloqueo(bloqueoRestante());
      setError(
        r.bloqueadoMs
          ? 'Demasiados intentos fallidos. El acceso se bloqueó por ' + minutos(r.bloqueadoMs) + '.'
          : errorTexto(err) + (r.restantes <= 2 ? ' Te quedan ' + r.restantes + ' intento(s) antes de un bloqueo temporal.' : ''),
      );
    } finally {
      setEnviando(false);
      setClave('');
    }
  };

  return (
    <MarcoAcceso
      titulo="Iniciar sesión"
      descripcion="Entra con tu ID y contraseña de administrador."
      pie={
        <>
          <BotonInstalar className="btn btn-chico" />
          <a href={URL_PUBLICA}>
            <Icono n="local_activity" /> Ir a la página de cinepolitos
          </a>
        </>
      }
    >
      {sinSetup && (
        <div className="ingreso-aviso">
          <Icono n="info" />
          <span>
            Aún no hay administradores. <Link to="/admin/configuracion-inicial">Crea el primero</Link>
          </span>
        </div>
      )}
      {expirada && (
        <div className="ingreso-aviso">
          <Icono n="schedule" />
          <span>Tu sesión se cerró tras {MINUTOS_INACTIVIDAD} minutos sin actividad. Vuelve a entrar.</span>
        </div>
      )}
      <form className="ingreso-form" onSubmit={entrar}>
        <label className="campo">
          <span>ID de administrador</span>
          <input value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label className="campo">
          <span>Contraseña</span>
          <CampoClave value={clave} onChange={setClave} autoComplete="current-password" required />
        </label>
        <label className="check chico">
          <input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} />
          Mantener la sesión en este equipo (solo si es tuyo)
        </label>
        {(error || bloqueo > 0) && (
          <div className="ingreso-error" role="alert">
            <Icono n={bloqueo > 0 ? 'lock_clock' : 'error'} />
            <span>{bloqueo > 0 ? 'Acceso bloqueado por intentos fallidos. Intenta de nuevo en ' + minutos(bloqueo) + '.' : error}</span>
          </div>
        )}
        <button className="btn btn-primario btn-bloque ingreso-enviar" disabled={enviando || bloqueo > 0}>
          {enviando ? (
            <>
              <span className="spinner" /> Entrando…
            </>
          ) : (
            <>
              Entrar <Icono n="arrow_forward" />
            </>
          )}
        </button>
      </form>
    </MarcoAcceso>
  );
}
