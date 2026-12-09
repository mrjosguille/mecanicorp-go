import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(() => {
    const savedSession = localStorage.getItem('mecanicorp_session');
    return savedSession ? JSON.parse(savedSession) : null;
  });
  
  const [perfil, setPerfil] = useState(() => {
    const savedPerfil = localStorage.getItem('mecanicorp_perfil');
    return savedPerfil ? JSON.parse(savedPerfil) : null;
  });
  
  const [loading, setLoading] = useState(false); 

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) {
        fetchPerfil(session.user.id);
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== 'TOKEN_REFRESHED') {
        setSession(session);
        if (session) {
          fetchPerfil(session.user.id);
        } else {
          setPerfil(null);
          setLoading(false);
        }
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const fetchPerfil = async (userId) => {
    try {
      const { data, error } = await supabase
        .from('perfiles')
        .select('*')
        .eq('id', userId)
        .single();
      
      if (!error && data) {
        setPerfil(data);
        localStorage.setItem('mecanicorp_perfil', JSON.stringify(data));
      }
    } catch (err) {
      console.error("Error perfil:", err);
    } finally {
      setLoading(false);
    }
  };

  const login = async (email, password) => {
    const emailLimpio = email.toLowerCase();
    const { data, error } = await supabase.auth.signInWithPassword({ email: emailLimpio, password });
    if (data && data.session) {
      localStorage.setItem('mecanicorp_session', JSON.stringify(data.session));
    }
    return { error };
  };
  
    const logout = () => {
    localStorage.removeItem('mecanicorp_session');
    localStorage.removeItem('mecanicorp_perfil');
    localStorage.removeItem('borrador_proforma');
    supabase.auth.signOut().then(() => {
      window.location.href = '/login'; // Fuerza la recarga y te manda al login
    });
  };

  return (
    <AuthContext.Provider value={{ session, perfil, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);