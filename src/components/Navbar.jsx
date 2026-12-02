import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown, Heart, Menu, X } from 'lucide-react';
import { TOOLS, CATEGORIES } from '../data/tools';
import ToolIcon from './ToolIcon';

export default function Navbar({ activeToolId, onSelectTool, onGoHome }) {
  const [megaOpen, setMegaOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (navRef.current && !navRef.current.contains(e.target)) {
        setMegaOpen(false);
        setConvertOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const convertTools = TOOLS.filter((t) => t.category === 'convert');

  return (
    <header className="navbar" ref={navRef}>
      <div className="navbar-inner">
        <div className="navbar-left">
          <button type="button" className="brand-logo" onClick={onGoHome} aria-label="PDFMint Home">
            <span className="brand-text">PDF</span>
            <Heart className="brand-heart" size={20} fill="#10B981" color="#10B981" />
            <span className="brand-text" style={{ color: '#059669' }}>Mint</span>
          </button>

          <nav className="nav-links" aria-label="Primary Navigation">
            <button
              type="button"
              className={`nav-link ${activeToolId === 'merge' ? 'active' : ''}`}
              onClick={() => onSelectTool('merge')}
            >
              MERGE PDF
            </button>
            <button
              type="button"
              className={`nav-link ${activeToolId === 'split' ? 'active' : ''}`}
              onClick={() => onSelectTool('split')}
            >
              SPLIT PDF
            </button>
            <button
              type="button"
              className={`nav-link ${activeToolId === 'compress' ? 'active' : ''}`}
              onClick={() => onSelectTool('compress')}
            >
              COMPRESS PDF
            </button>

            <div
              className="nav-dropdown"
              onMouseEnter={() => setConvertOpen(true)}
              onMouseLeave={() => setConvertOpen(false)}
            >
              <button
                type="button"
                className="nav-link"
                onClick={() => setConvertOpen((v) => !v)}
              >
                CONVERT PDF <ChevronDown size={14} />
              </button>
              {convertOpen && (
                <div className="dropdown-panel">
                  {convertTools.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        onSelectTool(t.id);
                        setConvertOpen(false);
                      }}
                    >
                      <ToolIcon toolId={t.id} color={t.color} bg={t.bg} size={16} boxSize={30} />
                      <span>{t.title}</span>
                      {t.badge && <span className="mini-badge">{t.badge}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div
              className="nav-dropdown"
              onMouseEnter={() => setMegaOpen(true)}
              onMouseLeave={() => setMegaOpen(false)}
            >
              <button
                type="button"
                className="nav-link"
                onClick={() => setMegaOpen((v) => !v)}
              >
                ALL PDF TOOLS <ChevronDown size={14} />
              </button>
              {megaOpen && (
                <div className="mega-menu">
                  {CATEGORIES.filter((c) => c.id !== 'all').map((cat) => (
                    <div key={cat.id} className="mega-col">
                      <div className="mega-col-title">{cat.label}</div>
                      {TOOLS.filter((t) => t.category === cat.id).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className="dropdown-item"
                          onClick={() => {
                            onSelectTool(t.id);
                            setMegaOpen(false);
                          }}
                        >
                          <ToolIcon toolId={t.id} color={t.color} bg={t.bg} size={15} boxSize={28} />
                          <span>{t.title}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </nav>
        </div>

        <div className="navbar-right">
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Toggle Menu"
          >
            {mobileOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="mobile-drawer">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              className="dropdown-item"
              onClick={() => {
                onSelectTool(t.id);
                setMobileOpen(false);
              }}
            >
              <ToolIcon toolId={t.id} color={t.color} bg={t.bg} size={16} boxSize={30} />
              <span>{t.title}</span>
            </button>
          ))}
        </div>
      )}
    </header>
  );
}
