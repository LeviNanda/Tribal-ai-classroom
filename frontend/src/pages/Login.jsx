import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Scene } from '../art.jsx';
import { api, setAuth } from '../api.js';
import { SiteChrome } from '../components/Shell.jsx';

export default function Login() {
  const navigate = useNavigate();
  const [schoolId, setSchoolId] = useState(() => {
    try { return localStorage.getItem('tribal.login.school') || ''; } catch { return ''; }
  });
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!schoolId.trim() || !password) {
      setErr('Enter your school ID and password.');
      return;
    }
    setBusy(true); setErr('');
    try {
      const d = await api('/auth/login', { method: 'POST', body: { schoolId: schoolId.trim(), password } });
      try {
        if (remember) localStorage.setItem('tribal.login.school', schoolId.trim());
        else localStorage.removeItem('tribal.login.school');
      } catch { /* ignore */ }
      setAuth(d.token, d.user);
      navigate('/home');
    } catch (x) {
      setErr(x.message || 'Could not sign in.');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="login">
        <div className="lart">
          <div>
            <h1>Tribal AI Classroom</h1>
            <p>AI-powered multilingual virtual classroom. Learn in your own language.</p>
          </div>
          <Scene />
          <div className="band" aria-hidden="true" />
        </div>
        <form className="box" onSubmit={submit} noValidate>
          <h1>Welcome back</h1>
          <p className="sub">Sign in to your school account</p>
          <label htmlFor="school">School / Organization ID</label>
          <input id="school" value={schoolId} onChange={e => setSchoolId(e.target.value)} required />
          <label htmlFor="password">Password</label>
          <div className="mm-inline">
            <input id="password" type={show ? 'text' : 'password'}
              value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" />
            <button type="button" className="btn ghost" onClick={() => setShow(v => !v)}
              aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
          <label style={{ display: 'flex', gap: 8, color: 'inherit' }}>
            <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} style={{ width: 'auto' }} /> Remember me
          </label>
          <p className="err" role="alert">{err}</p>
          <button className="btn" style={{ width: '100%' }} disabled={busy}>{busy ? 'Signing in…' : 'Log in'}</button>
        </form>
      </div>
      <SiteChrome />
    </>
  );
}
