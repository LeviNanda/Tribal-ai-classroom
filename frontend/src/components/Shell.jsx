import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../art.jsx';
import { clearAuth, getUser } from '../api.js';

const NAV = [
  ['home', 'Home', 'home'],
  ['classes', 'Classroom', 'classroom'],
  ['ai-teacher', 'AI Teacher', 'quiz'],
  ['quiz', 'Quizzes', 'quiz'],
  ['reports', 'Reports', 'reports'],
  ['master', 'Master Management', 'master'],
  ['books', 'Book Repository', 'book'],
  ['settings', 'Settings', 'settings']
];

export function SiteChrome() {
  return (
    <>
      <div className="fixed-top-band" aria-hidden="true" />
      <div className="fixed-bottom-band" aria-hidden="true" />
      <footer className="site-footer">
        <span>© {new Date().getFullYear()} Tribal AI Classroom. All Rights Reserved.</span>
        <span className="dev">
          <img className="dev-logo" src="/img/emc.png" alt="EMC logo" width="38" height="22" loading="lazy" decoding="async" />
          Designed &amp; Developed by <b>Ecometrix</b>
        </span>
      </footer>
    </>
  );
}

export default function Shell({ children, active }) {
  const user = getUser();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('tribal.sidebar.collapsed') === '1');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const toggleCollapsed = () => {
    const v = !collapsed;
    setCollapsed(v);
    try { localStorage.setItem('tribal.sidebar.collapsed', v ? '1' : '0'); } catch { /* ignore */ }
  };
  const logout = () => { clearAuth(); navigate('/login'); };

  const links = NAV.filter(([k]) => !['master', 'books', 'reports'].includes(k) || user?.role !== 'student');

  useEffect(() => {
    document.body.style.overflow = drawerOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [drawerOpen]);

  return (
    <div className={'app' + (collapsed ? ' collapsed' : '') + (drawerOpen ? ' drawer-open' : '')}>
      <div className="backdrop" aria-hidden="true" onClick={() => setDrawerOpen(false)} />
      <nav id="nav-sidebar" aria-label="Main navigation">
        <div className="nav-top">
          <a className="brand" href="#/home" aria-label="Tribal AI Classroom home" onClick={(e) => { e.preventDefault(); setDrawerOpen(false); navigate('/home'); }}>
            <img className="brand-logo" src="/img/santali-logo.svg" alt="Santali AI Classroom logo" width="48" height="48" loading="eager" decoding="async" />
            <span className="brand-text">TRIBAL LEARNING<br />MANAGEMENT SYSTEM</span>
          </a>
        </div>
        <div className="nav-links">
          {links.map(([key, label, icon]) => {
            const on = active === key || (key === 'classes' && active === 'live');
            return (
              <a key={key} href={'#/' + key} className={'nav-link' + (on ? ' on' : '')} data-tip={label}
                aria-label={label} aria-current={on ? 'page' : undefined}
                onClick={(e) => { e.preventDefault(); setDrawerOpen(false); navigate('/' + key); }}>
                <Icon id={icon} /><span className="nav-label">{label}</span>
              </a>
            );
          })}
        </div>
        <span className="sp" />
        <div className="band band--thin side-band" aria-hidden="true" />
        <button type="button" className="nav-link logout-link" data-tip="Logout" aria-label="Logout" onClick={logout}>
          <Icon id="logout" /><span className="nav-label">Logout</span>
        </button>
      </nav>
      <button type="button" className="sidebar-edge-toggle" onClick={toggleCollapsed}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        <Icon id="chev" />
      </button>
      <div className="main-wrap">
        <header className="topbar">
          <button type="button" className="nav-toggle mobile-menu" onClick={() => setDrawerOpen(true)} aria-label="Open navigation menu">
            <Icon id="menu" />
          </button>
          <span className="topbar-title">Tribal AI Classroom</span>
        </header>
        <main>
          <div className="page">{children}</div>
        </main>
      </div>
      <SiteChrome />
    </div>
  );
}
