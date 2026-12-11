import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { AccountForm } from './PanelSession.jsx';
import { PROFILES } from './roles.js';
import { SectionHeading } from './ui.jsx';

export default function StaffAccount() {
  const { user } = useOutletContext();
  const [notice, setNotice] = useState('');

  return (
    <div className="account-layout">
      <section className="profile-card" aria-label="Mi cuenta">
        <span className="avatar" aria-hidden="true">{user.name.trim().charAt(0).toUpperCase()}</span>
        <h3>{user.name}</h3>
        <dl>
          <div><dt>Usuario</dt><dd>{user.username}</dd></div>
          <div><dt>Perfil de acceso</dt><dd>{PROFILES[user.role].label}</dd></div>
        </dl>
      </section>
      <section className="admin-panel">
        <SectionHeading icon={ShieldCheck} title="Cambiar contraseña" />
        <AccountForm changing onComplete={() => setNotice('Tu contraseña se guardó correctamente.')} />
        <p className="text-green mt-2" role="status">{notice}</p>
      </section>
    </div>
  );
}
