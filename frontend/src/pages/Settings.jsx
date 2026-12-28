import React, { useEffect, useState } from 'react';
import Shell from '../components/Shell.jsx';
import { PageHead, useAnimations } from '../art.jsx';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';

const LANGUAGES = ['English', 'Odia', 'Santali', 'Ho', 'Mundari', 'Kui', 'Hindi'];
export default function Settings() {
  const toast = useToast();
  const anim = useAnimations();
  const [s, setS] = useState(null);
  const [langs, setLangs] = useState([]);
  const [voice, setVoice] = useState(true);
  const [subtitles, setSubtitles] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api('/settings').then(d => {
      setS(d);
      setLangs(d.languages || []);
      setVoice(!!d.voice_enabled);
      setSubtitles(!!d.subtitles);
    }).catch(x => toast(x.message));
  }, [toast]);

  const toggleLang = l => setLangs(v => v.includes(l) ? v.filter(x => x !== l) : [...v, l]);

  const save = async () => {
    if (!langs.length) return toast('Choose at least one language');
    setSaving(true);
    try {
      await api('/settings', { method: 'PUT', body: { languages: langs, voice_enabled: voice, subtitles } });
      toast('Changes saved');
    } catch (x) { toast(x.message || 'Failed'); }
    setSaving(false);
  };

  return (
    <Shell active="settings">
      <PageHead title="Settings" />
      {!s ? <p className="sub">Loading settings…</p> : (
        <div className="card">
          <b>{s.name}</b>
          <p className="sub">{s.code}</p>
          <b>Supported languages</b>
          <div className="chips">
            {LANGUAGES.map(l => (
              <label key={l} style={{ display: 'flex', gap: 6, margin: 0, color: 'inherit' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={langs.includes(l)} onChange={() => toggleLang(l)} />{l}
              </label>
            ))}
          </div>
          <label style={{ display: 'flex', gap: 8, color: 'inherit' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={voice} onChange={e => setVoice(e.target.checked)} />Voice interaction
          </label>
          <label style={{ display: 'flex', gap: 8, color: 'inherit' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={subtitles} onChange={e => setSubtitles(e.target.checked)} />Subtitles
          </label>
          <label style={{ display: 'flex', gap: 8, color: 'inherit' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={anim.enabled} onChange={e => {
              anim.toggle(e.target.checked);
              toast(e.target.checked ? 'Animations on' : 'Animations off');
            }} />Animations
          </label>
          <div className="ctrls">
            <button className="btn" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
          </div>
        </div>
      )}
    </Shell>
  );
}
