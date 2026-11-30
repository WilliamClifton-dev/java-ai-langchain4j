import { ArrowLeft, Utensils } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import './admin.css';

export function AdminLayout() {
  const { session } = useAuth();
  return (
    <div className="app-frame admin-frame">
      <header className="topbar">
        <div className="brand-lockup"><span className="brand-mark" aria-hidden="true">H</span><span>HBTI Coach</span></div>
        <span className="account-email">{session?.user.email}</span>
      </header>
      <nav className="primary-nav admin-nav" aria-label="管理导航">
        <NavLink to="/admin/foods" end><Utensils size={16} aria-hidden="true" />食物目录</NavLink>
        <Link to="/" className="admin-return"><ArrowLeft size={16} aria-hidden="true" />返回用户端</Link>
      </nav>
      <Outlet />
    </div>
  );
}
